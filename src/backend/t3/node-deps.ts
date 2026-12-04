import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { promisify } from "node:util";
import type { ExecFn } from "./auth.js";
import type { T3BackendDeps } from "./t3-backend.js";

const execFileAsync = promisify(execFile);

/**
 * Runs a program with an argument array, never through a shell. Neither the arguments nor the
 * output are logged here: the output can be a sign-in token.
 */
export const exec: ExecFn = async (file, args, { timeout, env }) => {
	const { stdout } = await execFileAsync(file, args, { timeout, encoding: "utf8", windowsHide: true, env: env ? { ...process.env, ...env } : undefined });
	return { stdout };
};

/** Signal 0 probes a pid without touching it; EPERM means it exists but belongs to someone else. */
export function isAlive(pid: number): boolean {
	// 0 and negative pids address process groups, which would always "exist".
	if (!Number.isInteger(pid) || pid <= 0) return false;
	try {
		process.kill(pid, 0);
		return true;
	} catch (e) {
		return (e as NodeJS.ErrnoException).code === "EPERM";
	}
}

/** Starts a program detached and forgets it; never through a shell. Used on Windows (experimental) to bring T3 Code forward. */
export function launch(file: string, args: string[], onError: () => void): void {
	const child = spawn(file, args, { detached: true, stdio: "ignore" });
	child.on("error", () => onError()); // e.g. T3 Code moved or uninstalled; must not crash the plugin
	child.unref();
}

/** Production dependencies for T3Backend on Node 24 (global fetch and WebSocket). */
export function nodeDeps(o: Pick<T3BackendDeps, "settings" | "saveSettings" | "logger">): T3BackendDeps {
	return {
		settings: o.settings,
		saveSettings: o.saveSettings,
		logger: o.logger,
		exec,
		launch,
		platform: process.platform === "win32" ? "win32" : "darwin",
		processEnv: process.env,
		fs: { readFile: (p) => readFile(p, "utf8"), isAlive },
		fetch: globalThis.fetch,
		WebSocket: globalThis.WebSocket,
		timers: {
			setTimeout: (fn, ms) => setTimeout(fn, ms),
			clearTimeout: (h) => clearTimeout(h),
			setInterval: (fn, ms) => setInterval(fn, ms),
			clearInterval: (h) => clearInterval(h),
		},
		now: () => Date.now(),
		randomUUID: () => randomUUID(),
	};
}
