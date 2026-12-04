import { afterEach, describe, expect, it, vi } from "vitest";
import { TokenManager, type ExecFn, type TokenDeps } from "../../src/backend/t3/auth.js";
import type { GlobalSettings } from "../../src/settings.js";

const NOW = Date.parse("2026-12-04T12:00:00Z");
const DAY = 86_400_000;
const iso = (ms: number) => new Date(ms).toISOString();
const SECRET = "SECRET-TOKEN-ABCDEF";
const STDOUT = `${SECRET}\n`;

const base: GlobalSettings = {
	showWorking: true, showIdle: false, blink: true, animateWorking: true, prompts: "",
	t3Path: "/bin/t3", t3Home: "~/.t3",
};

const logs: string[] = [];
afterEach(() => {
	for (const l of logs) {
		expect(l).not.toContain("SECRET-TOKEN");
		expect(l).not.toContain("OLD-TOKEN");
	}
	logs.length = 0;
});

function session(status: number, expiresAt = iso(NOW + 30 * DAY), scopes = ["orchestration:read", "orchestration:operate"], sessionId = "sess-new") {
	return new Response(status === 200 ? JSON.stringify({ sessionId, expiresAt, scopes }) : "", { status });
}

function setup(settings: Partial<GlobalSettings>, over: { exec?: ExecFn; fetch?: typeof fetch; now?: () => number } = {}, extra: Partial<TokenDeps> = {}) {
	let current: GlobalSettings = { ...base, ...settings };
	const exec = vi.fn(over.exec ?? (async () => ({ stdout: STDOUT })));
	const fetchFn = vi.fn(over.fetch ?? (async () => session(200)));
	const rec = (m: string) => { logs.push(m); };
	const deps: TokenDeps = {
		exec: exec as ExecFn,
		fetch: fetchFn as unknown as typeof fetch,
		getSettings: () => current,
		saveSettings: async (p) => { current = { ...current, ...p }; },
		logger: { info: rec, warn: rec, error: rec },
		now: over.now ?? (() => NOW),
		...extra,
	};
	const saveSpy = vi.fn(deps.saveSettings);
	deps.saveSettings = saveSpy;
	return { tm: new TokenManager(deps), exec, fetchFn, saveSpy, get: () => current, set: (p: Partial<GlobalSettings>) => { current = { ...current, ...p }; } };
}

const ARGS = ["auth", "session", "issue", "--scope", "orchestration:read", "--scope", "orchestration:operate", "--label", "Stream Deck", "--ttl", "30d", "--token-only"];
const O = "http://127.0.0.1:3773";

describe("TokenManager", () => {
	it("no token → issues with exactly the Global Constraints args, saves, returns", async () => {
		const s = setup({});
		const r = await s.tm.token(O);
		expect(r).toEqual({ ok: true, token: SECRET, scopes: ["orchestration:read", "orchestration:operate"] });
		expect(s.exec).toHaveBeenCalledTimes(1);
		expect(s.exec).toHaveBeenCalledWith("/bin/t3", ARGS, { timeout: 15000 });
		expect(s.get()).toMatchObject({ issuedToken: SECRET, issuedSessionId: "sess-new", issuedExpiresAt: iso(NOW + 30 * DAY) });
		const [url, init] = s.fetchFn.mock.calls[0]!;
		expect(url).toBe(`${O}/api/auth/session`);
		expect((init as RequestInit).headers).toMatchObject({ Authorization: `Bearer ${SECRET}` });
	});

	it("valid token → no exec", async () => {
		const s = setup({ issuedToken: "OLD-TOKEN", issuedSessionId: "s1", issuedExpiresAt: iso(NOW + 20 * DAY) });
		const r = await s.tm.token(O);
		expect(r).toMatchObject({ ok: true, token: "OLD-TOKEN" });
		expect(s.exec).not.toHaveBeenCalled();
	});

	it("does not re-check within 10 minutes, re-checks after", async () => {
		let t = NOW;
		const s = setup({ issuedToken: "OLD-TOKEN", issuedExpiresAt: iso(NOW + 20 * DAY) }, { now: () => t });
		await s.tm.token(O);
		await s.tm.token(O);
		expect(s.fetchFn).toHaveBeenCalledTimes(1);
		t += 11 * 60_000;
		await s.tm.token(O);
		expect(s.fetchFn).toHaveBeenCalledTimes(2);
	});

	it("401 → reissue once → revoke old session", async () => {
		let n = 0;
		const s = setup({ issuedToken: "OLD-TOKEN", issuedSessionId: "old-sess", issuedExpiresAt: iso(NOW + 20 * DAY) }, {
			fetch: async () => (n++ === 0 ? session(401) : session(200)),
		});
		const r = await s.tm.token(O);
		expect(r).toMatchObject({ ok: true, token: SECRET });
		await new Promise((r) => setImmediate(r));
		expect(s.exec).toHaveBeenCalledTimes(2);
		expect(s.exec.mock.calls[0]![1]).toEqual(ARGS);
		expect(s.exec).toHaveBeenLastCalledWith("/bin/t3", ["auth", "session", "revoke", "old-sess"], { timeout: 15000 });
		expect(s.get().issuedToken).toBe(SECRET);
	});

	it("revoke failure is swallowed", async () => {
		const s = setup({ issuedToken: "OLD-TOKEN", issuedSessionId: "old", issuedExpiresAt: iso(NOW + DAY) }, {
			exec: async (_f, a) => { if (a[1] === "revoke") throw new Error(`boom ${STDOUT}`); return { stdout: STDOUT }; },
		});
		expect(await s.tm.token(O)).toMatchObject({ ok: true, token: SECRET });
		await new Promise((r) => setImmediate(r));
		expect(s.exec).toHaveBeenCalledTimes(2);
	});

	it("expiring in 2 days → reissue", async () => {
		const s = setup({ issuedToken: "OLD-TOKEN", issuedSessionId: "o", issuedExpiresAt: iso(NOW + 2 * DAY) });
		const r = await s.tm.token(O);
		expect(r).toMatchObject({ ok: true, token: SECRET });
		expect(s.exec.mock.calls[0]![1]).toEqual(ARGS);
	});

	it("session lacking operate scope is returned as valid, not reissued", async () => {
		const s = setup({ issuedToken: "OLD-TOKEN", issuedExpiresAt: iso(NOW + 20 * DAY) }, { fetch: async () => session(200, iso(NOW + 20 * DAY), ["orchestration:read"]) });
		expect(await s.tm.token(O)).toEqual({ ok: true, token: "OLD-TOKEN", scopes: ["orchestration:read"] });
		expect(s.exec).not.toHaveBeenCalled();
	});

	it("pasted token is never reissued", async () => {
		const s = setup({ pastedToken: "OLD-TOKEN" }, { fetch: async () => session(401) });
		expect(await s.tm.token(O)).toEqual({ ok: false });
		expect(s.exec).not.toHaveBeenCalled();
	});

	it("pasted token takes precedence and is used when valid", async () => {
		const s = setup({ pastedToken: "OLD-TOKEN", issuedToken: "other" });
		expect(await s.tm.token(O)).toMatchObject({ ok: true, token: "OLD-TOKEN" });
		expect(s.exec).not.toHaveBeenCalled();
	});

	it("exec failure → {ok:false} and a second call within 30 s does not exec again", async () => {
		let t = NOW;
		const s = setup({}, { now: () => t, exec: async () => { throw new Error(`failed: ${STDOUT}`); } });
		expect(await s.tm.token(O)).toEqual({ ok: false });
		t += 29_000;
		expect(await s.tm.token(O)).toEqual({ ok: false });
		expect(s.exec).toHaveBeenCalledTimes(1);
		t += 2_000;
		await s.tm.token(O);
		expect(s.exec).toHaveBeenCalledTimes(2);
	});

	it("empty stdout → {ok:false}", async () => {
		const s = setup({}, { exec: async () => ({ stdout: " \n" }) });
		expect(await s.tm.token(O)).toEqual({ ok: false });
		expect(s.get().issuedToken).toBeUndefined();
	});

	it("two concurrent calls issue once", async () => {
		const s = setup({});
		const [a, b] = await Promise.all([s.tm.token(O), s.tm.token(O)]);
		expect(a).toEqual(b);
		expect(s.exec).toHaveBeenCalledTimes(1);
	});

	it("invalidate forces a re-check", async () => {
		const s = setup({ issuedToken: "OLD-TOKEN", issuedExpiresAt: iso(NOW + 20 * DAY) });
		await s.tm.token(O);
		s.tm.invalidate();
		await s.tm.token(O);
		expect(s.fetchFn).toHaveBeenCalledTimes(2);
	});

	it("empty t3Path uses the default", async () => {
		const s = setup({ t3Path: "" });
		await s.tm.token(O);
		expect(s.exec.mock.calls[0]![0]).toMatch(/\/\.local\/bin\/t3$/);
		expect(s.exec.mock.calls[0]![0]).not.toContain("~");
	});

	it("network failure while checking → {ok:false} without reissue", async () => {
		const s = setup({ issuedToken: "OLD-TOKEN", issuedExpiresAt: iso(NOW + 20 * DAY) }, { fetch: async () => { throw new Error("down"); } });
		expect(await s.tm.token(O)).toEqual({ ok: false });
		expect(s.exec).not.toHaveBeenCalled();
	});

	it("a successful issue also counts toward the 30 s throttle", async () => {
		let n = 0;
		const s = setup({}, { fetch: async () => (n++ === 0 ? session(200) : session(401)) });
		expect(await s.tm.token(O)).toMatchObject({ ok: true });
		s.tm.invalidate();
		expect(await s.tm.token(O)).toEqual({ ok: false });
		expect(s.exec).toHaveBeenCalledTimes(1);
	});

	it("throttle does not apply when the effective t3Path changed", async () => {
		let n = 0;
		const s = setup({}, { fetch: async () => (++n === 1 || n === 4 ? session(200) : session(401)) });
		await s.tm.token(O);
		s.tm.invalidate();
		expect(await s.tm.token(O)).toEqual({ ok: false });
		s.set({ t3Path: "/other/t3" });
		s.tm.invalidate();
		expect(await s.tm.token(O)).toMatchObject({ ok: true });
		expect(s.exec.mock.calls[1]![0]).toBe("/other/t3");
	});

	it("saveSettings failure → {ok:false} and throttled", async () => {
		const s = setup({});
		s.saveSpy.mockRejectedValue(new Error(`disk ${STDOUT}`));
		expect(await s.tm.token(O)).toEqual({ ok: false });
		expect(await s.tm.token(O)).toEqual({ ok: false });
		expect(s.exec).toHaveBeenCalledTimes(1);
	});

	it("unconfirmed new token is kept, confirmed on the next call, old session revoked only after", async () => {
		let n = 0;
		const s = setup({ issuedToken: "OLD-TOKEN", issuedSessionId: "old", issuedExpiresAt: iso(NOW + DAY) }, {
			// 1: old check (valid but expiring), 2: new token check fails, 3: re-check of kept token
			fetch: async () => { n++; if (n === 2) throw new Error("down"); return session(200); },
		});
		expect(await s.tm.token(O)).toMatchObject({ ok: true, token: "OLD-TOKEN" });
		expect(s.get()).toMatchObject({ issuedToken: SECRET, issuedSessionId: "", issuedExpiresAt: "" });
		expect(s.saveSpy).toHaveBeenCalledTimes(1);
		await new Promise((r) => setImmediate(r));
		expect(s.exec).toHaveBeenCalledTimes(1); // no revoke
		expect(await s.tm.token(O)).toMatchObject({ ok: true, token: SECRET });
		expect(s.get()).toMatchObject({ issuedToken: SECRET, issuedSessionId: "sess-new", issuedExpiresAt: iso(NOW + 30 * DAY) });
		await new Promise((r) => setImmediate(r));
		expect(s.exec).toHaveBeenCalledTimes(2);
		expect(s.exec).toHaveBeenLastCalledWith("/bin/t3", ["auth", "session", "revoke", "old"], { timeout: 15000 });
	});

	it("unconfirmed token with no usable old token → {ok:false}, nothing else saved", async () => {
		let n = 0;
		const s = setup({}, { fetch: async () => { n++; if (n === 1) throw new Error("down"); return session(200); } });
		expect(await s.tm.token(O)).toEqual({ ok: false });
		expect(s.saveSpy).toHaveBeenCalledTimes(1);
		expect(s.saveSpy).toHaveBeenCalledWith({ issuedToken: SECRET, issuedSessionId: "", issuedExpiresAt: "" });
		expect(await s.tm.token(O)).toMatchObject({ ok: true, token: SECRET });
	});

	it("new token rejected with 401 is dropped", async () => {
		const s = setup({}, { fetch: async () => session(401) });
		expect(await s.tm.token(O)).toEqual({ ok: false });
		expect(s.saveSpy).not.toHaveBeenCalled();
	});

	it("invalidate discards in-flight work", async () => {
		let release!: (r: Response) => void;
		let n = 0;
		const s = setup({ issuedToken: "OLD-TOKEN", issuedSessionId: "x", issuedExpiresAt: iso(NOW + 20 * DAY) }, {
			fetch: () => (n++ === 0 ? new Promise<Response>((r) => { release = r; }) : Promise.resolve(session(200))),
		});
		const p1 = s.tm.token(O);
		s.tm.invalidate();
		const p2 = s.tm.token(O);
		expect(s.fetchFn).toHaveBeenCalledTimes(2); // not joined
		await p2;
		release(session(200));
		await p1;
		s.tm.invalidate();
		await s.tm.token(O);
		expect(s.fetchFn).toHaveBeenCalledTimes(3);
	});

	it("stale in-flight result is not remembered", async () => {
		let release!: (r: Response) => void;
		let n = 0;
		const s = setup({ issuedToken: "OLD-TOKEN", issuedSessionId: "x", issuedExpiresAt: iso(NOW + 20 * DAY) }, {
			fetch: () => (n++ === 0 ? new Promise<Response>((r) => { release = r; }) : Promise.resolve(session(200))),
		});
		const p1 = s.tm.token(O);
		s.tm.invalidate();
		release(session(200));
		await p1;
		await s.tm.token(O);
		expect(s.fetchFn).toHaveBeenCalledTimes(2);
	});

	it("reissue fails while the old token still checks valid → old token returned", async () => {
		const s = setup({ issuedToken: "OLD-TOKEN", issuedSessionId: "o", issuedExpiresAt: iso(NOW + DAY) }, { exec: async () => { throw new Error("x"); } });
		expect(await s.tm.token(O)).toMatchObject({ ok: true, token: "OLD-TOKEN" });
	});

	it("5xx on the session check → {ok:false}, no exec", async () => {
		const s = setup({ issuedToken: "OLD-TOKEN", issuedExpiresAt: iso(NOW + 20 * DAY) }, { fetch: async () => session(503) });
		expect(await s.tm.token(O)).toEqual({ ok: false });
		expect(s.exec).not.toHaveBeenCalled();
	});
});

describe("TokenManager on Windows (experimental)", () => {
	const EXE = "C:\\Users\\Jane Doe\\AppData\\Local\\Programs\\T3 Code\\T3 Code.exe";
	const ENTRY = "C:\\Users\\Jane Doe\\AppData\\Local\\Programs\\T3 Code\\resources\\app.asar\\apps\\server\\dist\\bin.mjs";
	const SHIM = "C:\\t3\\bin\\t3.cmd";
	const LAUNCHER = [
		"@echo off",
		"rem Written by T3 Code: runs the desktop app's bundled t3 CLI.",
		"setlocal EnableExtensions DisableDelayedExpansion",
		`set "T3CODE_CLI_PATH=${SHIM}"`,
		'if not defined T3CODE_HOME set "T3CODE_HOME=C:\\t3"',
		'set "ELECTRON_RUN_AS_NODE=1"',
		'set "T3CODE_DESKTOP_CLI_LAUNCHER=1"',
		`if exist "${EXE}" goto run`,
		"exit /b 127",
		":run",
		`"${EXE}" "${ENTRY}" %*`,
	].join("\r\n");
	const reads: string[] = [];
	const readFile = async (p: string) => { reads.push(p); if (p === SHIM) return LAUNCHER; throw new Error("ENOENT"); };

	it("signs in through the parsed launcher, with no shell", async () => {
		const s = setup({ t3Path: SHIM }, {}, { platform: "win32", readFile, processEnv: {} });
		expect(await s.tm.token(O)).toMatchObject({ ok: true, token: SECRET });
		const [file, args, opts] = s.exec.mock.calls[0]!;
		expect(file).toBe(EXE);
		expect(args).toEqual([ENTRY, ...ARGS]);
		expect(opts).toMatchObject({ timeout: 15000, env: { ELECTRON_RUN_AS_NODE: "1", T3CODE_DESKTOP_CLI_LAUNCHER: "1", T3CODE_HOME: "C:\\t3" } });
	});

	it("empty t3Path on Windows reads <T3 home>/bin/t3.cmd", async () => {
		reads.length = 0;
		const s = setup({ t3Path: "" }, {}, { platform: "win32", readFile, processEnv: {} });
		await s.tm.token(O);
		expect(reads).toHaveLength(1);
		expect(reads[0]).toMatch(/bin[\\/]t3\.cmd$/);
		expect(s.exec).not.toHaveBeenCalled();
	});

	it("a missing launcher fails sign-in and logs the reason, never the contents", async () => {
		const s = setup({ t3Path: "C:\\nowhere\\t3.cmd" }, {}, { platform: "win32", readFile, processEnv: {} });
		expect(await s.tm.token(O)).toEqual({ ok: false });
		expect(s.exec).not.toHaveBeenCalled();
		expect(logs.some((l) => l.includes("could not be read"))).toBe(true);
		expect(logs.join("\n")).not.toContain("Written by T3 Code");
	});

	it("revoke goes through the launcher too", async () => {
		const s = setup({ t3Path: SHIM, issuedToken: "OLD-TOKEN", issuedSessionId: "old", issuedExpiresAt: iso(NOW + DAY) }, {}, { platform: "win32", readFile, processEnv: {} });
		expect(await s.tm.token(O)).toMatchObject({ ok: true });
		await new Promise((r) => setTimeout(r, 0));
		const revoke = s.exec.mock.calls.find((c) => (c[1] as string[]).includes("revoke"));
		expect(revoke?.[0]).toBe(EXE);
		expect(revoke?.[1]).toEqual([ENTRY, "auth", "session", "revoke", "old"]);
	});
});
