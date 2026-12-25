import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterAll } from "vitest";

/**
 * Sandbox the home directory so no test can touch the developer's real config.
 *
 * Several code paths resolve config dirs from the environment rather than from
 * options -- e.g. the link/unlink, push, and pull commands call
 * getEnabledEnvironmentInstances(), whose getConfigDir() is os.homedir()-based.
 * A test that drove `link` through the CLI once moved the real ~/.claude into
 * its temp dir and then deleted it in afterEach, wiping the developer's config.
 *
 * os.homedir() reads HOME on POSIX and USERPROFILE on Windows; the OpenCode and
 * Codex envs prefer XDG_CONFIG_HOME / CODEX_HOME when set, so those are cleared
 * to fall back to the sandboxed home. setupFiles run before each test file's
 * imports, so every module sees the sandbox.
 */
const realHome = os.homedir();
const sandboxHome = fs.mkdtempSync(path.join(os.tmpdir(), "ai-sync-test-home-"));
process.env.HOME = sandboxHome;
process.env.USERPROFILE = sandboxHome;
delete process.env.XDG_CONFIG_HOME;
delete process.env.CODEX_HOME;
// Make git's global config the sandbox file below, not one named by the caller.
delete process.env.GIT_CONFIG_GLOBAL;

// Fail closed: abort the run rather than risk the real home if redirection failed.
if (os.homedir() !== sandboxHome || os.homedir() === realHome) {
	throw new Error(
		`Test home sandbox failed: os.homedir() is ${os.homedir()}, expected ${sandboxHome}`,
	);
}

/**
 * Give git a deterministic identity and default branch through the sandbox's
 * own global gitconfig.
 *
 * - Identity: several integration tests commit through the product code (init
 *   command, commitFiles). CI runners have no global `user.name` /
 *   `user.email`, so those commits fail with "Author identity unknown".
 * - Default branch: several fixtures `git init` a (bare) repo and then
 *   push/clone `main`. On a git that defaults to `master`, a later
 *   `push origin main` fails with "src refspec main does not match any".
 *
 * This used to be done with GIT_AUTHOR_* / GIT_COMMITTER_* / GIT_CONFIG_* env
 * vars. simple-git 4 no longer passes those through to the git processes it
 * spawns, so they reached execSync() callers only. A file in the sandboxed
 * HOME reaches every git process -- simple-git and execSync() alike -- and
 * still never touches the developer's real git configuration.
 */
fs.writeFileSync(
	path.join(sandboxHome, ".gitconfig"),
	[
		"[user]",
		"\tname = ai-sync test",
		"\temail = test@ai-sync.invalid",
		"[init]",
		"\tdefaultBranch = main",
		"",
	].join("\n"),
);

afterAll(() => {
	fs.rmSync(sandboxHome, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});
