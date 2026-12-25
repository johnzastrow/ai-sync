import { describe, expect, it } from "vitest";
import {
	DEFAULT_SYNC_TARGETS,
	isPathAllowed,
	isRepoLevelPathAllowed,
	PLUGIN_IGNORE_PATTERNS,
	PLUGIN_SYNC_PATTERNS,
	REPO_LEVEL_SYNC_TARGETS,
} from "../../src/core/manifest.js";

describe("manifest", () => {
	describe("DEFAULT_SYNC_TARGETS", () => {
		it("contains exactly 11 sync targets", () => {
			expect(DEFAULT_SYNC_TARGETS).toHaveLength(11);
		});

		it("contains the expected sync targets", () => {
			const expected = [
				"settings.json",
				"CLAUDE.md",
				"agents/",
				"commands/",
				"hooks/",
				"get-shit-done/",
				"package.json",
				"gsd-file-manifest.json",
				"skills/",
				"rules/",
				"keybindings.json",
			];
			expect([...DEFAULT_SYNC_TARGETS].sort()).toEqual([...expected].sort());
		});
	});

	describe("PLUGIN_SYNC_PATTERNS", () => {
		it("contains 3 plugin sync patterns", () => {
			expect(PLUGIN_SYNC_PATTERNS).toHaveLength(3);
		});

		it("contains the expected plugin sync patterns", () => {
			const expected = [
				"plugins/blocklist.json",
				"plugins/known_marketplaces.json",
				"plugins/installed_plugins.json",
			];
			expect([...PLUGIN_SYNC_PATTERNS].sort()).toEqual([...expected].sort());
		});

		it("does NOT sync the machine-local plugin cache or data dirs", () => {
			expect(PLUGIN_SYNC_PATTERNS).not.toContain("plugins/cache/");
			expect(PLUGIN_SYNC_PATTERNS).not.toContain("plugins/data/");
			expect(PLUGIN_SYNC_PATTERNS).not.toContain("plugins/marketplaces/");
		});
	});

	describe("PLUGIN_IGNORE_PATTERNS", () => {
		it("contains the plugin ignore pattern", () => {
			expect(PLUGIN_IGNORE_PATTERNS).toContain("plugins/install-counts-cache.json");
		});

		it("ignores the machine-local plugin cache and data dirs", () => {
			expect(PLUGIN_IGNORE_PATTERNS).toContain("plugins/cache/");
			expect(PLUGIN_IGNORE_PATTERNS).toContain("plugins/data/");
		});

		it("ignores the account-managed skill dirs", () => {
			expect(PLUGIN_IGNORE_PATTERNS).toContain("skills/synced/");
			expect(PLUGIN_IGNORE_PATTERNS).toContain("skills/.trash/");
		});
	});

	describe("isPathAllowed", () => {
		it("allows settings.json", () => {
			expect(isPathAllowed("settings.json")).toBe(true);
		});

		it("allows CLAUDE.md", () => {
			expect(isPathAllowed("CLAUDE.md")).toBe(true);
		});

		it("allows nested files under allowed directories", () => {
			expect(isPathAllowed("agents/my-skill/SKILL.md")).toBe(true);
		});

		it("allows files under skills/ directory", () => {
			expect(isPathAllowed("skills/autoresearch/SKILL.md")).toBe(true);
		});

		it("allows files under rules/ directory", () => {
			expect(isPathAllowed("rules/context7.md")).toBe(true);
		});

		it("allows nested files under rules/ directory", () => {
			expect(isPathAllowed("rules/team/coding-standards.md")).toBe(true);
		});

		it("allows keybindings.json", () => {
			expect(isPathAllowed("keybindings.json")).toBe(true);
		});

		it("allows plugins/installed_plugins.json", () => {
			expect(isPathAllowed("plugins/installed_plugins.json")).toBe(true);
		});

		it("rejects files under plugins/cache/ directory (machine-local, not synced)", () => {
			expect(
				isPathAllowed("plugins/cache/claude-plugins-official/superpowers/5.0.5/package.json"),
			).toBe(false);
		});

		it("rejects files in projects/ directory", () => {
			expect(isPathAllowed("projects/foo.md")).toBe(false);
		});

		it("rejects files in debug/ directory", () => {
			expect(isPathAllowed("debug/logs.txt")).toBe(false);
		});

		it("rejects files in telemetry/ directory", () => {
			expect(isPathAllowed("telemetry/data.json")).toBe(false);
		});

		it("allows plugin sync patterns", () => {
			expect(isPathAllowed("plugins/blocklist.json")).toBe(true);
		});

		it("rejects plugin ignore patterns", () => {
			expect(isPathAllowed("plugins/install-counts-cache.json")).toBe(false);
		});

		it("rejects files under plugins/marketplaces/ (machine-local clones, not synced)", () => {
			expect(isPathAllowed("plugins/marketplaces/some-repo/file.md")).toBe(false);
		});

		it("rejects files under plugins/data/ directory (machine-local, not synced)", () => {
			expect(isPathAllowed("plugins/data/superpowers-claude-plugins-official/state.json")).toBe(
				false,
			);
		});

		it("rejects account-managed skills even though skills/ is a sync target", () => {
			expect(isPathAllowed("skills/synced/account-id/pdf/SKILL.md")).toBe(false);
			expect(isPathAllowed("skills/.trash/old-skill/SKILL.md")).toBe(false);
			expect(isPathAllowed("skills\\synced\\account-id\\pdf\\SKILL.md")).toBe(false);
		});

		it("still allows user skills whose names resemble the ignored dirs", () => {
			expect(isPathAllowed("skills/synced-notes/SKILL.md")).toBe(true);
			expect(isPathAllowed("skills/my-skill/synced/data.md")).toBe(true);
			expect(isPathAllowed("skills/trash/SKILL.md")).toBe(true);
		});

		it("applies directory ignore patterns to nested files, over sync and plugin patterns", () => {
			expect(isPathAllowed("a/b/c/deep.txt", ["a/"], [], ["a/b/"])).toBe(false);
			expect(isPathAllowed("p/cache/x.json", [], ["p/"], ["p/cache/"])).toBe(false);
			expect(isPathAllowed("a/other.txt", ["a/"], [], ["a/b/"])).toBe(true);
		});

		it("keeps file ignore patterns exact", () => {
			expect(isPathAllowed("a/skip.json", ["a/"], [], ["a/skip.json"])).toBe(false);
			expect(isPathAllowed("a/skip.json.bak", ["a/"], [], ["a/skip.json"])).toBe(true);
		});

		it("rejects unknown directories", () => {
			expect(isPathAllowed("unknown-new-directory/file.txt")).toBe(false);
		});

		describe("defensive normalisation", () => {
			it("rejects an absolute POSIX path even if it resembles an allowed target", () => {
				expect(isPathAllowed("/settings.json")).toBe(false);
				expect(isPathAllowed("/agents/foo.md")).toBe(false);
			});

			it("rejects paths containing '..' segments", () => {
				expect(isPathAllowed("agents/../../etc/passwd")).toBe(false);
				expect(isPathAllowed("../settings.json")).toBe(false);
			});

			it("rejects paths containing '.' segments", () => {
				expect(isPathAllowed("./settings.json")).toBe(false);
				expect(isPathAllowed("agents/./foo.md")).toBe(false);
			});

			it("rejects the empty path", () => {
				expect(isPathAllowed("")).toBe(false);
			});

			it("rejects paths with empty interior segments", () => {
				expect(isPathAllowed("agents//foo.md")).toBe(false);
			});

			it("treats backslash-separated paths as forward-slash equivalents", () => {
				// Scanner is meant to normalise before calling, but the allowlist
				// also normalises defensively so a Windows-style raw path can't
				// sneak through if some future caller forgets to.
				expect(isPathAllowed("agents\\foo.md")).toBe(true);
				expect(isPathAllowed("settings.json\\..\\evil")).toBe(false);
			});
		});
	});

	describe("REPO_LEVEL_SYNC_TARGETS", () => {
		it("contains shared/ and tools/", () => {
			expect(REPO_LEVEL_SYNC_TARGETS).toContain("shared/");
			expect(REPO_LEVEL_SYNC_TARGETS).toContain("tools/");
		});
	});

	describe("isRepoLevelPathAllowed", () => {
		it("allows files nested under shared/", () => {
			expect(isRepoLevelPathAllowed("shared/standards/tdd.md")).toBe(true);
		});

		it("allows files nested under tools/", () => {
			expect(isRepoLevelPathAllowed("tools/manifest.json")).toBe(true);
		});

		it("rejects paths not in repo-level targets", () => {
			expect(isRepoLevelPathAllowed("random/file.txt")).toBe(false);
		});

		it("rejects paths that are prefix matches but not under a target dir", () => {
			expect(isRepoLevelPathAllowed("shared-other/file.txt")).toBe(false);
		});
	});
});
