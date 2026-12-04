import { describe, expect, it, vi } from "vitest";
import { exec, isAlive, launch, nodeDeps } from "../../src/backend/t3/node-deps.js";
import { parseGlobal } from "../../src/settings.js";

describe("node deps", () => {
	it("isAlive: this process yes, a free pid no, non-positive pids never", () => {
		expect(isAlive(process.pid)).toBe(true);
		expect(isAlive(2_147_483_000)).toBe(false);
		expect(isAlive(0)).toBe(false);
		expect(isAlive(-1)).toBe(false);
		expect(isAlive(1.5)).toBe(false);
	});

	it("isAlive treats EPERM (someone else's process) as alive", () => {
		const kill = vi.spyOn(process, "kill").mockImplementation(() => {
			throw Object.assign(new Error("EPERM"), { code: "EPERM" });
		});
		try {
			expect(isAlive(1)).toBe(true);
		} finally {
			kill.mockRestore();
		}
	});

	it("exec passes arguments without a shell and returns stdout", async () => {
		const r = await exec("/bin/echo", ["a;b", "$HOME", "`x`"], { timeout: 5000 });
		expect(r).toEqual({ stdout: "a;b $HOME `x`\n" });
	});

	it("exec passes env merged over process.env", async () => {
		const r = await exec(process.execPath, ["-e", "process.stdout.write(String(process.env.T3DECK_TEST) + ':' + String(Boolean(process.env.PATH)))"], { timeout: 10000, env: { T3DECK_TEST: "x" } });
		expect(r.stdout).toBe("x:true");
	});

	it("launch reports a program that cannot start, without throwing", async () => {
		const failed = await new Promise<boolean>((resolve) => {
			launch("/nonexistent/T3 Code.exe", [], () => resolve(true));
			setTimeout(() => resolve(false), 2000);
		});
		expect(failed).toBe(true);
	});

	it("exec rejects on a non-zero exit", async () => {
		await expect(exec("/usr/bin/false", [], { timeout: 5000 })).rejects.toBeDefined();
	});

	it("nodeDeps wires settings, saveSettings and the logger through", async () => {
		const g = parseGlobal({});
		const save = vi.fn(async () => {});
		const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
		const d = nodeDeps({ settings: () => g, saveSettings: save, logger });
		expect(d.settings()).toBe(g);
		await d.saveSettings({ issuedToken: "x" });
		expect(save).toHaveBeenCalledWith({ issuedToken: "x" });
		expect(d.logger).toBe(logger);
		expect(d.fetch).toBe(globalThis.fetch);
		expect(d.WebSocket).toBe(globalThis.WebSocket);
		expect(typeof d.randomUUID?.()).toBe("string");
		expect(await d.fs.readFile(import.meta.filename)).toContain("nodeDeps wires");
	});
});
