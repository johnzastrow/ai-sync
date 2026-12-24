import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { simpleGit } from "simple-git";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { handleStatusDrift } from "../../src/cli/commands/status.js";
import { classifyDriftForEnv } from "../../src/core/drift.js";
import { ClaudeEnvironment } from "../../src/core/environment.js";
import { type SyncOptions, syncPull, syncPush } from "../../src/core/sync-engine.js";
import { addFiles, addRemote, commitFiles, initRepo } from "../../src/git/repo.js";

const SYNCED = "skills/synced/account-id/pdf/SKILL.md";
const TRASHED = "skills/.trash/old-skill/SKILL.md";
const OWN = "skills/my-skill/SKILL.md";

/** The real Claude environment (real ignore list), pointed at a temp config dir. */
class TempClaudeEnvironment extends ClaudeEnvironment {
	constructor(private readonly dir: string) {
		super();
	}
	override getConfigDir(): string {
		return this.dir;
	}
}

/** Reproduces ai-sync <= 0.3.0, where these directories were not ignored. */
class LegacyClaudeEnvironment extends TempClaudeEnvironment {
	override getIgnorePatterns(): readonly string[] {
		return [];
	}
}

async function write(root: string, relativePath: string, content: string): Promise<void> {
	const dest = path.join(root, relativePath);
	await fs.mkdir(path.dirname(dest), { recursive: true });
	await fs.writeFile(dest, content);
}

async function exists(root: string, relativePath: string): Promise<boolean> {
	return fs.access(path.join(root, relativePath)).then(
		() => true,
		() => false,
	);
}

describe("account-managed skills are left alone by sync", () => {
	let tmpDir: string;
	let bareDir: string;
	let syncRepoDir: string;
	let homeDir: string;
	let configDir: string;

	/** Sync repo that already holds account skills, as repos written by 0.3.0 do. */
	beforeEach(async () => {
		tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "account-skills-"));
		bareDir = path.join(tmpDir, "bare.git");
		syncRepoDir = path.join(tmpDir, "sync-repo");
		homeDir = path.join(tmpDir, "home");
		configDir = path.join(homeDir, ".claude");

		await fs.mkdir(bareDir, { recursive: true });
		await simpleGit(bareDir).init(true, ["--initial-branch=main"]);
		await fs.mkdir(syncRepoDir, { recursive: true });
		await initRepo(syncRepoDir);
		await simpleGit(syncRepoDir).addConfig("user.email", "test@test.com");
		await simpleGit(syncRepoDir).addConfig("user.name", "Test");
		await addRemote(syncRepoDir, "origin", bareDir);

		await write(syncRepoDir, ".sync-version", "2");
		for (const file of [SYNCED, TRASHED, OWN]) {
			await write(syncRepoDir, `claude/${file}`, "v1");
			await write(configDir, file, "v1");
		}
		await addFiles(syncRepoDir, [
			".sync-version",
			...[SYNCED, TRASHED, OWN].map((f) => `claude/${f}`),
		]);
		await commitFiles(syncRepoDir, "initial commit");
		await simpleGit(syncRepoDir).push("origin", "main");
		await simpleGit(syncRepoDir).branch(["--set-upstream-to=origin/main", "main"]);
	});

	afterEach(async () => {
		await fs.rm(tmpDir, { recursive: true, force: true });
	});

	function optionsFor(env: ClaudeEnvironment): SyncOptions {
		return { syncRepoDir, homeDir, environments: [env] };
	}

	/** Another machine edits the remote. */
	async function changeRemote(edit: (cloneDir: string) => Promise<void>): Promise<void> {
		const cloneDir = path.join(tmpDir, "clone");
		await fs.mkdir(cloneDir, { recursive: true });
		const git = simpleGit(cloneDir);
		await git.clone(bareDir, ".");
		await git.addConfig("user.email", "test@test.com");
		await git.addConfig("user.name", "Test");
		await edit(cloneDir);
		await git.raw(["add", "-A"]);
		await git.commit("remote change");
		await git.push("origin", "main");
	}

	async function removeAccountSkills(cloneDir: string): Promise<void> {
		await fs.rm(path.join(cloneDir, "claude/skills/synced"), { recursive: true });
		await fs.rm(path.join(cloneDir, "claude/skills/.trash"), { recursive: true });
	}

	it("pull keeps local account skills after they are removed from the repo", async () => {
		await changeRemote(removeAccountSkills);

		await syncPull(optionsFor(new TempClaudeEnvironment(configDir)));

		expect(await exists(syncRepoDir, `claude/${SYNCED}`)).toBe(false);
		expect(await exists(configDir, SYNCED)).toBe(true);
		expect(await exists(configDir, TRASHED)).toBe(true);
	});

	it("control: without the ignore entries, the same pull deletes them", async () => {
		await changeRemote(removeAccountSkills);

		await syncPull(optionsFor(new LegacyClaudeEnvironment(configDir)));

		expect(await exists(configDir, SYNCED)).toBe(false);
		expect(await exists(configDir, TRASHED)).toBe(false);
		expect(await exists(configDir, OWN)).toBe(true);
	});

	it("pull does not write account skills from the repo, but still applies user skills", async () => {
		await changeRemote(async (cloneDir) => {
			await write(cloneDir, `claude/${SYNCED}`, "v2");
			await write(cloneDir, `claude/${OWN}`, "v2");
		});

		await syncPull(optionsFor(new TempClaudeEnvironment(configDir)));

		expect(await fs.readFile(path.join(configDir, SYNCED), "utf-8")).toBe("v1");
		expect(await fs.readFile(path.join(configDir, OWN), "utf-8")).toBe("v2");
	});

	it("push sends only user skills and leaves committed account skills in place", async () => {
		await write(configDir, SYNCED, "v2");
		await write(configDir, "skills/synced/account-id/new/SKILL.md", "new");
		await fs.rm(path.join(configDir, TRASHED));
		await write(configDir, OWN, "v2");

		const result = await syncPush(optionsFor(new TempClaudeEnvironment(configDir)));

		expect(result.fileChanges.map((c) => c.path)).toEqual([`claude/${OWN}`]);
		expect(await fs.readFile(path.join(syncRepoDir, "claude", SYNCED), "utf-8")).toBe("v1");
		expect(await exists(syncRepoDir, `claude/${TRASHED}`)).toBe(true);
	});

	it("status reports drift in user skills only", async () => {
		await write(configDir, SYNCED, "v2");
		await write(configDir, "skills/.trash/another/SKILL.md", "new");
		await write(configDir, OWN, "v2");

		const report = await classifyDriftForEnv(
			new TempClaudeEnvironment(configDir),
			syncRepoDir,
			homeDir,
		);

		expect(report.localOnly).toEqual([OWN]);
		expect(report.remoteOnly).toEqual([]);
		expect(report.bothChanged).toEqual([]);
	});

	it("status headline counts use the real ignore list when --claude-dir is given", async () => {
		// The CLI always passes --claude-dir (it has a default), so this is the usual path.
		await write(configDir, SYNCED, "v2");
		await write(configDir, OWN, "v2");
		await write(configDir, "plugins/blocklist.json", "{}");

		const [report] = await handleStatusDrift({
			repoPath: syncRepoDir,
			claudeDir: configDir,
			homeDir,
		});

		expect(report?.localOnly).toEqual(["plugins/blocklist.json", OWN]);
	});
});
