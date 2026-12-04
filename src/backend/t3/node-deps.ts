import { execFile } from "node:child_process";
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
export const exec: ExecFn = async (file, args, { timeout }) => {
	const { stdout } = await execFileAsync(file, args, { timeout, encoding: "utf8", windowsHide: true });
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

/** Production dependencies for T3Backend on Node 24 (global fetch and WebSocket). */
export function nodeDeps(o: Pick<T3BackendDeps, "settings" | "saveSettings" | "logger">): T3BackendDeps {
	return {
		settings: o.settings,
		saveSettings: o.saveSettings,
		logger: o.logger,
		exec,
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
