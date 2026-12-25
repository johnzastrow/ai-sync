import * as path from "node:path";

/**
 * Default sync targets: the allowlist of files and directories to sync from ~/.claude.
 *
 * Files are matched exactly. Directories (ending with /) match any file nested underneath.
 */
export const DEFAULT_SYNC_TARGETS: readonly string[] = [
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
] as const;

/**
 * Plugin-specific paths to include in sync.
 * These are checked in addition to DEFAULT_SYNC_TARGETS.
 */
export const PLUGIN_SYNC_PATTERNS: readonly string[] = [
	"plugins/blocklist.json",
	"plugins/known_marketplaces.json",
	"plugins/installed_plugins.json",
] as const;

/**
 * Paths to explicitly exclude from sync, for plugins and account-managed skills.
 * These take priority over both DEFAULT_SYNC_TARGETS and PLUGIN_SYNC_PATTERNS.
 *
 * Files are matched exactly. Directories (ending with /) match any file nested underneath.
 *
 * plugins/cache/ and plugins/data/ are deliberately NOT synced: they are
 * machine-local, reconstructable plugin payloads plus churny bookkeeping
 * (.in_use/.orphaned_at/.gcs-sha). Each machine rebuilds them from the synced
 * declarations (installed_plugins.json, known_marketplaces.json).
 * Syncing them only adds cross-machine churn and bloat.
 *
 * plugins/marketplaces/ is likewise left out of PLUGIN_SYNC_PATTERNS rather
 * than listed here: it is a clone of each marketplace that Claude Code
 * refreshes on its own schedule, so copies on different machines drift and
 * every pull turned into hundreds of meaningless conflicts. Each machine
 * re-clones it from known_marketplaces.json.
 *
 * skills/synced/ and skills/.trash/ sit inside the synced skills/ target but are
 * not user-authored: Claude maintains them itself on each machine (skills from the
 * signed-in account, and copies it has retired). Syncing them duplicates that work
 * and buries real drift under hundreds of files.
 */
export const PLUGIN_IGNORE_PATTERNS: readonly string[] = [
	"plugins/install-counts-cache.json",
	"plugins/cache/",
	"plugins/data/",
	"skills/synced/",
	"skills/.trash/",
] as const;

/**
 * Normalises a relative path for allowlist checks.
 *
 * Returns the cleaned forward-slash form, or `null` if the input is unsafe
 * (absolute, contains `..` or `.` segments, or empty after cleaning). The
 * caller treats `null` as "deny".
 */
function normaliseForAllowlist(relativePath: string): string | null {
	if (typeof relativePath !== "string" || relativePath === "") return null;
	const cleaned = relativePath.replaceAll("\\", "/");
	if (path.posix.isAbsolute(cleaned)) return null;
	const segments = cleaned.split("/");
	for (const seg of segments) {
		if (seg === "" || seg === "." || seg === "..") return null;
	}
	return segments.join("/");
}

/**
 * Repo-level sync targets that live outside any environment subdirectory.
 * These paths are relative to the sync repo root, not to any env subdirectory.
 */
export const REPO_LEVEL_SYNC_TARGETS: readonly string[] = [
	"shared/", // All shared fragments
	"tools/", // Tool manifest directory
] as const;

/**
 * Checks whether a repo-root-relative path is in the repo-level sync targets.
 * Used for paths like "shared/standards/tdd.md" and "tools/manifest.json".
 */
export function isRepoLevelPathAllowed(relativePath: string): boolean {
	for (const target of REPO_LEVEL_SYNC_TARGETS) {
		if (target.endsWith("/") && relativePath.startsWith(target)) return true;
		if (relativePath === target) return true;
	}
	return false;
}

/**
 * Checks whether a relative path is allowed by the sync manifest.
 *
 * Allowlist behavior: only known paths are included, everything else is rejected.
 * Ignore patterns take priority over sync patterns.
 *
 * Defensive normalisation: absolute paths, paths containing `..` or `.`
 * segments, paths with embedded backslashes that survive `normalizePath`,
 * and empty paths are rejected up front. Today's only caller builds
 * relative paths from `readdir` basenames so traversal segments can't
 * appear; this guard is for external callers and any future code path.
 */
export function isPathAllowed(
	relativePath: string,
	syncTargets?: readonly string[],
	pluginPatterns?: readonly string[],
	ignorePatterns?: readonly string[],
): boolean {
	const rel = normaliseForAllowlist(relativePath);
	if (rel === null) return false;

	const targets = syncTargets ?? DEFAULT_SYNC_TARGETS;
	const plugins = pluginPatterns ?? PLUGIN_SYNC_PATTERNS;
	const ignores = ignorePatterns ?? PLUGIN_IGNORE_PATTERNS;

	// Check ignore patterns first (these always win)
	for (const pattern of ignores) {
		if (pattern.endsWith("/")) {
			// Directory pattern: ignore any file nested under it
			if (rel.startsWith(pattern)) {
				return false;
			}
		} else if (rel === pattern) {
			return false;
		}
	}

	// Check sync targets
	for (const target of targets) {
		if (target.endsWith("/")) {
			// Directory target: match any file nested under it
			if (rel.startsWith(target)) {
				return true;
			}
		} else {
			// File target: exact match
			if (rel === target) {
				return true;
			}
		}
	}

	// Check plugin sync patterns
	for (const pattern of plugins) {
		if (pattern.endsWith("/")) {
			// Directory pattern: match any file nested under it
			if (rel.startsWith(pattern)) {
				return true;
			}
		} else {
			// File pattern: exact match
			if (rel === pattern) {
				return true;
			}
		}
	}

	// Allowlist behavior: reject anything not explicitly matched
	return false;
}
