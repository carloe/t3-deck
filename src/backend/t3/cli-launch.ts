import { join } from "node:path";
import { expandHome } from "../../settings.js";
import { resolveT3Home } from "./discovery.js";

/** "darwin" covers every non-Windows platform: macOS behaviour is the default. Windows support is experimental. */
export type Platform = "darwin" | "win32";

/** What T3 Code's Windows `t3.cmd` launcher runs, read from the file it wrote. */
export interface CmdLauncher {
	executable: string;
	entry: string;
	env: Record<string, string>;
	envIfUnset: Record<string, string>;
}

export type CliCommand = { file: string; args: string[]; env?: Record<string, string> };

const MARKER = "Written by T3 Code: runs the desktop app's bundled t3 CLI.";
const SET = /^(?:if not defined ([A-Za-z_][A-Za-z0-9_]*) )?set "([A-Za-z_][A-Za-z0-9_]*)=(.*)"$/;
const RUN = /^"([^"]+)" "([^"]+)" %\*$/;
// cmd.exe expands `%` even inside quotes, so T3 Code writes it as `%%`.
const unescape = (v: string): string => v.replaceAll("%%", "%");

/**
 * Parses the launcher T3 Code (0.1.13, DesktopCliShim.ts) writes on Windows. Returns null for anything
 * else, so a changed format fails closed. Node cannot execFile a .cmd without a shell; this lets the
 * plugin run the launcher's target directly instead.
 */
export function parseT3CmdLauncher(text: string): CmdLauncher | null {
	const lines = text.split(/\r?\n/).map((l) => l.trim());
	if (!lines.some((l) => l.includes(MARKER))) return null;
	const runAt = lines.indexOf(":run");
	if (runAt < 0) return null;
	const env: Record<string, string> = {};
	const envIfUnset: Record<string, string> = {};
	for (const line of lines.slice(0, runAt)) {
		const m = SET.exec(line);
		if (!m) continue;
		const [, guard, name, value] = m;
		if (guard !== undefined && guard !== name) continue;
		(guard ? envIfUnset : env)[name] = unescape(value);
	}
	for (const line of lines.slice(runAt + 1)) {
		const m = RUN.exec(line);
		if (m) return { executable: unescape(m[1]), entry: unescape(m[2]), env, envIfUnset };
	}
	return null;
}

/** Where the t3 CLI lives when the setting is left empty ("Automatic"). */
export function defaultT3Path(platform: Platform, t3Home: string): string {
	return platform === "win32" ? join(resolveT3Home(t3Home), "bin", "t3.cmd") : "~/.local/bin/t3";
}

/**
 * How to run the t3 CLI. A .cmd/.bat path is parsed as T3's launcher and its target run directly
 * (never through a shell). Error strings never carry the file's contents.
 */
export async function resolveCli(
	settings: { t3Path: string; t3Home: string },
	platform: Platform,
	readFile: (p: string) => Promise<string>,
	processEnv: Record<string, string | undefined>,
): Promise<CliCommand | { error: string }> {
	const path = expandHome(settings.t3Path.trim() || defaultT3Path(platform, settings.t3Home));
	if (!/\.(cmd|bat)$/i.test(path)) return { file: path, args: [] };
	let text: string;
	try {
		text = await readFile(path);
	} catch {
		return { error: "the t3 launcher could not be read" };
	}
	const l = parseT3CmdLauncher(text);
	if (!l) return { error: "the t3 launcher has an unknown format" };
	const env = { ...l.env };
	for (const [k, v] of Object.entries(l.envIfUnset)) if (!processEnv[k]) env[k] = v;
	return { file: l.executable, args: [l.entry], env };
}
