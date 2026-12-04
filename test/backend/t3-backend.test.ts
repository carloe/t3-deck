import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { T3Backend, type T3BackendDeps } from "../../src/backend/t3/t3-backend.js";
import { FakeWebSocket } from "../helpers/fake-websocket.js";
import { shellItems } from "../helpers/fixtures.js";
import type { ConnectionStatus } from "../../src/backend/backend.js";
import { applyItem, emptyShell, type ShellState } from "../../src/core/shell-store.js";
import type { GlobalSettings } from "../../src/settings.js";

const O = "http://127.0.0.1:3773";
const TOKEN = "SECRET-TOKEN-XYZ";
const RT = "/h/userdata/server-runtime.json";
const logs: string[] = [];

interface World {
	files: Map<string, string>;
	alive: Set<number>;
	protocol: number;
	ticketStatus: number[]; // queue of statuses for ticket requests; empty = 200
	sessionStatus: number;
	settings: GlobalSettings;
	execCalls: Array<{ file: string; args: string[]; opts: { timeout: number } }>;
	platform?: "darwin" | "win32";
	launches?: Array<{ file: string; args: string[] }>;
	noLaunch?: boolean;
	launchFails?: boolean;
	execImpl: (file: string, args: string[]) => Promise<{ stdout: string }>;
	uuid: number;
	on401?: () => void;
	rejected: Set<string>;
	ticketAuth: string[];
}

function world(over: Partial<World> = {}): World {
	return {
		files: new Map([[RT, JSON.stringify({ pid: 7, host: "127.0.0.1", port: 3773, origin: O })]]),
		alive: new Set([7]),
		protocol: 2,
		ticketStatus: [],
		sessionStatus: 200,
		settings: { pastedToken: TOKEN, showWorking: true, showIdle: false, blink: true, animateWorking: true, prompts: "", t3Path: "/bin/t3", t3Home: "/h" },
		execCalls: [],
		execImpl: async () => ({ stdout: "" }),
		uuid: 0,
		rejected: new Set(),
		ticketAuth: [],
		...over,
	};
}

function make(w: World) {
	const rec = (m: string) => { logs.push(m); };
	const fetchFn = async (url: string | URL | Request, init?: RequestInit): Promise<Response> => {
		const auth = String((init?.headers as Record<string, string> | undefined)?.Authorization ?? "");
		const u = String(url);
		if (u.endsWith("/.well-known/t3/environment")) return new Response(JSON.stringify({ environmentId: "env-1", serverVersion: "1.2.3", orchestrationProtocolVersion: w.protocol }));
		if (u.endsWith("/api/auth/session")) return w.sessionStatus === 200 && ![...w.rejected].some((t) => auth.endsWith(t))
			? new Response(JSON.stringify({ sessionId: "s1", expiresAt: new Date(Date.now() + 20 * 86_400_000).toISOString(), scopes: ["orchestration:read", "orchestration:operate"] }))
			: new Response("", { status: w.sessionStatus === 200 ? 401 : w.sessionStatus });
		if (u.endsWith("/api/auth/websocket-ticket/rpc")) {
			w.ticketAuth.push(auth);
			const st = w.ticketStatus.shift() ?? 200;
			if (st === 401) w.on401?.();
			return st === 200 ? new Response(JSON.stringify({ ticket: "TICKET-1" })) : new Response("", { status: st });
		}
		return new Response("", { status: 500 });
	};
	const deps: T3BackendDeps = {
		settings: () => w.settings,
		saveSettings: async (p) => { w.settings = { ...w.settings, ...p }; },
		exec: async (file, args, opts) => { w.execCalls.push({ file, args, opts }); return w.execImpl(file, args); },
		fs: {
			readFile: async (p) => { const c = w.files.get(p); if (c === undefined) throw new Error("ENOENT"); return c; },
			isAlive: (pid) => w.alive.has(pid),
		},
		fetch: fetchFn as unknown as typeof fetch,
		WebSocket: FakeWebSocket as unknown as typeof WebSocket,
		timers: { setTimeout, clearTimeout, setInterval, clearInterval },
		now: () => Date.now(),
		logger: { info: rec, warn: rec, error: rec },
		randomUUID: () => `uuid-${++w.uuid}`,
		platform: w.platform,
		processEnv: {},
		launch: w.noLaunch ? undefined : (file, args, onError) => { (w.launches ??= []).push({ file, args }); if (w.launchFails) onError(); },
	};
	const b = new T3Backend(deps);
	const statuses: ConnectionStatus[] = [];
	b.status.subscribe((s) => statuses.push(s));
	return { b, statuses, w };
}

const settle = () => vi.advanceTimersByTimeAsync(0);
const tick = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const kinds = (s: ConnectionStatus[]) => s.map((x) => x.kind);

async function live(w = world()) {
	const m = make(w);
	m.b.start();
	await settle();
	FakeWebSocket.last.open();
	FakeWebSocket.last.replay("initial.jsonl");
	await settle();
	return { ...m, ws: FakeWebSocket.last };
}

beforeEach(() => { FakeWebSocket.reset(); vi.useFakeTimers(); });
afterEach(() => {
	for (const l of logs) {
		for (const bad of [TOKEN, "TICKET-1", "wsTicket", "/ws?", "NEWTOKEN"]) expect(l).not.toContain(bad);
	}
	logs.length = 0;
	vi.useRealTimers();
});

describe("T3Backend", () => {
	it("runtime file missing -> offline, retries every 5 s, goes live when it appears", async () => {
		const w = world();
		const rt = w.files.get(RT)!;
		w.files.delete(RT);
		const { b, statuses } = make(w);
		b.start();
		await settle();
		expect(b.status.value).toEqual({ kind: "offline" });
		await tick(4900);
		expect(FakeWebSocket.instances).toHaveLength(0);
		w.files.set(RT, rt);
		await tick(200);
		expect(FakeWebSocket.instances).toHaveLength(1);
		FakeWebSocket.last.open();
		FakeWebSocket.last.replay("initial.jsonl");
		await settle();
		expect(kinds(statuses)).toEqual(["offline", "connecting", "live"]);
		b.dispose();
	});

	it("app quit while live (close + dead pid) -> offline within 5 s; relaunch on a new port -> live", async () => {
		const w = world();
		const { b, ws } = await live(w);
		expect(b.status.value.kind).toBe("live");
		w.alive.delete(7);
		ws.simulateClose();
		await tick(5000);
		expect(b.status.value.kind).toBe("offline");
		w.alive.add(8);
		w.files.set(RT, JSON.stringify({ pid: 8, host: "127.0.0.1", port: 4000, origin: "http://127.0.0.1:4000" }));
		await tick(5000);
		expect(FakeWebSocket.last.url.startsWith("ws://127.0.0.1:4000/ws?")).toBe(true);
		FakeWebSocket.last.open();
		FakeWebSocket.last.replay("initial.jsonl");
		await settle();
		expect(b.status.value.kind).toBe("live");
		b.dispose();
	});

	it("socket closes -> reconnect after 1 s with afterSequence", async () => {
		const { b, ws } = await live();
		const seq = b.shell.value.lastSequence;
		expect(seq).toBeGreaterThan(0);
		ws.simulateClose();
		await settle();
		expect(b.status.value.kind).toBe("connecting");
		await tick(900);
		expect(FakeWebSocket.instances).toHaveLength(1);
		await tick(200);
		expect(FakeWebSocket.instances).toHaveLength(2);
		FakeWebSocket.last.open();
		expect(FakeWebSocket.last.framesByTag("Request")[0].payload).toEqual({ afterSequence: seq });
		b.dispose();
	});

	it("backoff 1,2,5,10,30,30", async () => {
		const { b, ws } = await live();
		ws.simulateClose();
		for (const expected of [1000, 2000, 5000, 10000, 30000, 30000]) {
			const n = FakeWebSocket.instances.length;
			await tick(expected - 100);
			expect(FakeWebSocket.instances).toHaveLength(n);
			await tick(100);
			expect(FakeWebSocket.instances).toHaveLength(n + 1);
			FakeWebSocket.last.simulateClose(); // closed before open -> probe, then error
			await tick(0);
		}
		b.dispose();
	});

	it("backoff resets after 60 s live", async () => {
		const { b, ws } = await live();
		ws.simulateClose();
		await tick(1000); // attempt 2 (1 s)
		FakeWebSocket.last.open();
		FakeWebSocket.last.replay("initial.jsonl");
		await settle();
		for (let i = 0; i < 7; i++) { await tick(10_000); FakeWebSocket.last.receive({ _tag: "Pong" }); }
		FakeWebSocket.last.simulateClose();
		await tick(1000);
		expect(FakeWebSocket.instances).toHaveLength(3);
		b.dispose();
	});

	it("snapshot-required -> fresh subscribe", async () => {
		const { b, ws } = await live();
		ws.simulateClose();
		await tick(1000);
		const resumed = FakeWebSocket.last;
		resumed.open();
		expect(resumed.framesByTag("Request")[0].payload).toHaveProperty("afterSequence");
		resumed.receive({ _tag: "Chunk", requestId: "1", values: [{ kind: "snapshot-required" }] });
		await settle();
		await tick(2000);
		expect(FakeWebSocket.instances).toHaveLength(3);
		FakeWebSocket.last.open();
		expect(FakeWebSocket.last.framesByTag("Request")[0].payload).toEqual({});
		b.dispose();
	});

	it("resumed connection closing before its first item -> next attempt is fresh", async () => {
		const { b, ws } = await live();
		ws.simulateClose();
		await tick(1000);
		FakeWebSocket.last.open();
		FakeWebSocket.last.simulateClose();
		await tick(2000);
		FakeWebSocket.last.open();
		expect(FakeWebSocket.last.framesByTag("Request")[0].payload).toEqual({});
		b.dispose();
	});

	const issuedWorld = () => {
		const w = world();
		w.settings = { ...w.settings, pastedToken: undefined, issuedToken: "OLD-TOKEN", issuedSessionId: "s0", issuedExpiresAt: new Date(Date.now() + 20 * 86_400_000).toISOString() };
		w.ticketStatus = [401];
		w.on401 = () => { w.rejected.add("OLD-TOKEN"); };
		return w;
	};

	it("unauthorized -> real reissue (session 401, exec issues) -> live with the new token", async () => {
		const w = issuedWorld();
		w.execImpl = async (_f, args) => ({ stdout: args.includes("issue") ? "NEWTOKEN\n" : "" });
		const { b } = make(w);
		b.start();
		for (let i = 0; i < 6; i++) await settle();
		expect(w.execCalls.some((c) => c.args.includes("issue"))).toBe(true);
		expect(w.ticketAuth).toEqual(["Bearer OLD-TOKEN", "Bearer NEWTOKEN"]);
		expect(FakeWebSocket.instances).toHaveLength(1);
		FakeWebSocket.last.open();
		FakeWebSocket.last.replay("initial.jsonl");
		await settle();
		expect(b.status.value.kind).toBe("live");
		b.dispose();
	});

	it("issued token rejected and exec fails -> signin", async () => {
		const w = issuedWorld();
		w.execImpl = async () => { throw new Error("boom"); };
		const { b } = make(w);
		b.start();
		for (let i = 0; i < 6; i++) await settle();
		expect(b.status.value.kind).toBe("signin");
		expect(FakeWebSocket.instances).toHaveLength(0);
		b.dispose();
	});

	it("sign-in command fails -> signin, retried every 30 s", async () => {
		const w2 = world();
		w2.settings = { ...w2.settings, pastedToken: undefined };
		w2.execImpl = async () => { throw new Error("boom NEWTOKEN"); };
		const m = make(w2);
		m.b.start();
		await settle();
		expect(m.b.status.value.kind).toBe("signin");
		expect(FakeWebSocket.instances).toHaveLength(0);
		const calls = w2.execCalls.length;
		await tick(29_000);
		expect(w2.execCalls).toHaveLength(calls);
		w2.execImpl = async () => ({ stdout: "NEWTOKEN\n" });
		await tick(1_500);
		expect(FakeWebSocket.instances).toHaveLength(1);
		expect(m.b.status.value.kind).toBe("connecting");
		m.b.dispose();
	});

	it("unauthorized then the token is rejected -> signin", async () => {
		const w = world();
		w.ticketStatus = [401];
		w.on401 = () => { w.sessionStatus = 401; };
		const { b } = make(w);
		b.start();
		await settle();
		await settle();
		expect(b.status.value.kind).toBe("signin");
		b.dispose();
	});

	it('descriptor protocol 3 -> update "3", no socket, retries every 30 s', async () => {
		const w = world({ protocol: 3 });
		const { b } = make(w);
		b.start();
		await settle();
		expect(b.status.value).toEqual({ kind: "update", needs: "3" });
		expect(FakeWebSocket.instances).toHaveLength(0);
		w.protocol = 2;
		await tick(29_000);
		expect(FakeWebSocket.instances).toHaveLength(0);
		await tick(1_100);
		expect(FakeWebSocket.instances).toHaveLength(1);
		b.dispose();
	});

	it("socket dies before open and the probe fails -> connecting (retry)", async () => {
		const w = world();
		const { b } = make(w);
		b.start();
		await settle();
		FakeWebSocket.last.simulateClose();
		// the probe fetch answers 500 in this world, so it is a plain error -> connecting
		await tick(0);
		expect(b.status.value.kind).toBe("connecting");
		b.dispose();
	});

	it("shell emits the replayed initial.jsonl state; server info is emitted", async () => {
		const { b } = await live();
		let expected: ShellState = emptyShell;
		for (const it of shellItems("initial.jsonl")) expected = applyItem(expected, it);
		expect(b.shell.value).toEqual(expected);
		expect(b.info.value).toEqual({ serverVersion: "1.2.3", environmentId: "env-1", scopes: ["orchestration:read", "orchestration:operate"] });
		b.dispose();
	});

	it("stale socket event -> stale status, no duplicate statuses", async () => {
		const { b, statuses, ws } = await live();
		await tick(10_000);
		await tick(10_100); // no Pong ever arrives
		expect(kinds(statuses)).toContain("stale");
		for (let i = 1; i < statuses.length; i++) expect(statuses[i]!.kind).not.toBe(statuses[i - 1]!.kind);
		expect(ws.closeCalls).toBeGreaterThan(0);
		b.dispose();
	});

	it('stop sends the thread.stop command with reason "Stream Deck"', async () => {
		const { b, ws } = await live();
		const p = b.stop("t:1");
		await settle();
		const req = ws.framesByTag("Request").find((f) => f.tag === "orchestration.dispatchCommand");
		expect(req.payload).toEqual({ type: "thread.stop", commandId: "uuid-1", threadId: "t:1", reason: "Stream Deck" });
		ws.receive({ _tag: "Exit", requestId: req.id, exit: { _tag: "Success" } });
		expect(await p).toEqual({ ok: true });
		b.dispose();
	});

	it("prompt queue sends queue_after_active; start sends start_immediately", async () => {
		const { b, ws } = await live();
		void b.prompt("t:1", "hello", "queue");
		void b.prompt("t:1", "hi", "start");
		await settle();
		const reqs = ws.framesByTag("Request").filter((f) => f.tag === "orchestration.dispatchCommand");
		expect(reqs[0].payload).toEqual({
			type: "message.dispatch", createdBy: "user", creationSource: "web", commandId: "uuid-1", threadId: "t:1",
			messageId: "uuid-2", text: "hello", attachments: [], dispatchMode: { type: "queue_after_active" },
		});
		expect(reqs[1].payload.dispatchMode).toEqual({ type: "start_immediately" });
		b.dispose();
	});

	it("commands while offline -> offline error immediately", async () => {
		const w = world();
		w.files.clear();
		const { b } = make(w);
		b.start();
		await settle();
		expect(await b.stop("t")).toEqual({ ok: false, error: "offline" });
		expect(await b.prompt("t", "x", "start")).toEqual({ ok: false, error: "offline" });
		b.dispose();
	});

	describe("on Windows (experimental)", () => {
		const EXE = "C:\\T3 Code\\T3 Code.exe";
		const ENTRY = "C:\\T3 Code\\resources\\app.asar\\apps\\server\\dist\\bin.mjs";
		const SHIM = "C:\\h\\bin\\t3.cmd";
		const LAUNCHER = ["rem Written by T3 Code: runs the desktop app's bundled t3 CLI.", 'set "ELECTRON_RUN_AS_NODE=1"', ":run", `"${EXE}" "${ENTRY}" %*`].join("\n");
		const winWorld = (over: Partial<World> = {}) => {
			const w = world({ platform: "win32", ...over });
			w.settings = { ...w.settings, t3Path: SHIM };
			w.files.set(SHIM, LAUNCHER);
			return w;
		};

		it("openThread hands the t3code link to rundll32, never a shell", async () => {
			const { b, w } = await live(winWorld());
			await b.open("import:claudeAgent:abc-123");
			expect(w.execCalls.at(-1)).toEqual({ file: "rundll32.exe", args: ["url.dll,FileProtocolHandler", "t3code://threads/env-1/import:claudeAgent:abc-123"], opts: { timeout: 5000 } });
			const n = w.execCalls.length;
			await b.open("a b/../c?x=1");
			expect(w.execCalls).toHaveLength(n);
			b.dispose();
		});

		it("openApp launches the T3 Code executable named in the launcher", async () => {
			const { b, w } = await live(winWorld());
			await b.openApp();
			expect(w.launches).toEqual([{ file: EXE, args: [] }]);
			b.dispose();
		});

		it("openApp logs when T3 Code cannot be started (moved or uninstalled)", async () => {
			const { b } = await live(winWorld({ launchFails: true }));
			await b.openApp();
			expect(logs.some((l) => l.includes("could not open T3 Code: it did not start"))).toBe(true);
			b.dispose();
		});

		it("openApp without a launcher warns and does not throw", async () => {
			const w = winWorld();
			w.files.delete(SHIM);
			const { b } = await live(w);
			await expect(b.openApp()).resolves.toBeUndefined();
			expect(w.launches ?? []).toEqual([]);
			expect(logs.some((l) => l.includes("could not open T3 Code"))).toBe(true);
			b.dispose();
		});
	});

	it("open runs open with the t3code URL, thread id unescaped; malformed ids are refused", async () => {
		const { b, w } = await live();
		await b.open("import:claudeAgent:abc-123");
		expect(w.execCalls.at(-1)).toEqual({ file: "open", args: ["t3code://threads/env-1/import:claudeAgent:abc-123"], opts: { timeout: 5000 } });
		const n = w.execCalls.length;
		await b.open("a b/../c?x=1");
		await b.open("");
		expect(w.execCalls).toHaveLength(n);
		await b.openApp();
		expect(w.execCalls.at(-1)).toEqual({ file: "open", args: ["-b", "com.t3tools.t3code"], opts: { timeout: 5000 } });
		w.execImpl = async () => { throw new Error("stdout NEWTOKEN"); };
		await expect(b.open("x")).resolves.toBeUndefined();
		b.dispose();
	});

	it("reconnect while live closes the old socket, shows connecting, resets the backoff", async () => {
		const { b, ws } = await live();
		ws.simulateClose();
		await tick(1000);
		FakeWebSocket.last.simulateClose(); // second failure: next wait would be 2 s
		await settle();
		const old = FakeWebSocket.last;
		b.reconnect();
		expect(b.status.value.kind).toBe("connecting");
		await settle();
		expect(old.closeCalls).toBeGreaterThan(0);
		const n = FakeWebSocket.instances.length;
		expect(n).toBe(3);
		FakeWebSocket.last.open();
		FakeWebSocket.last.replay("initial.jsonl");
		await settle();
		b.reconnect();
		await settle();
		FakeWebSocket.last.simulateClose();
		await tick(1000);
		expect(FakeWebSocket.instances.length).toBe(n + 2);
		b.dispose();
	});

	it("reconnect keeps stale status", async () => {
		const { b } = await live();
		await tick(20_100);
		expect(b.status.value.kind).toBe("stale");
		b.reconnect();
		expect(b.status.value.kind).toBe("stale");
		b.dispose();
	});

	it("socket update close -> update status and 30 s discovery retry", async () => {
		const w = world();
		const base = make(w);
		const orig = globalThis.fetch;
		void orig;
		base.b.start();
		await settle();
		// the probe (no ticket) answers 426 with a protocol mismatch
		const probeBody = JSON.stringify({ code: "orchestration_protocol_incompatible", orchestrationProtocolVersion: 3 });
		const realFetch = (base.b as any).deps.fetch as typeof fetch;
		(base.b as any).deps.fetch = async (u: string, i?: RequestInit) => String(u).includes("/ws?") ? new Response(probeBody, { status: 426 }) : realFetch(u, i);
		FakeWebSocket.last.simulateClose();
		await settle();
		expect(base.b.status.value).toEqual({ kind: "update", needs: "3" });
		const n = FakeWebSocket.instances.length;
		await tick(29_000);
		expect(FakeWebSocket.instances).toHaveLength(n);
		await tick(1_100);
		expect(FakeWebSocket.instances).toHaveLength(n + 1);
		base.b.dispose();
	});

	it("fresh subscribe takes its sequence from the new snapshot; shell content is kept", async () => {
		const { b, ws } = await live();
		const before = b.shell.value;
		ws.simulateClose();
		await tick(1000);
		FakeWebSocket.last.open();
		FakeWebSocket.last.receive({ _tag: "Chunk", requestId: "1", values: [{ kind: "snapshot-required" }] });
		await settle();
		expect(b.shell.value).toBe(before);
		await tick(2000);
		FakeWebSocket.last.open();
		FakeWebSocket.last.receive({ _tag: "Chunk", requestId: "1", values: [{ kind: "snapshot", snapshot: { schemaVersion: 2, snapshotSequence: 5, threads: [], projects: [] } }] });
		await settle();
		expect(b.shell.value.lastSequence).toBe(5);
		FakeWebSocket.last.simulateClose();
		await tick(5000);
		FakeWebSocket.last.open();
		expect(FakeWebSocket.last.framesByTag("Request")[0].payload).toEqual({ afterSequence: 5 });
		b.dispose();
	});

	it("offline resets the backoff so a later quit reaches discovery within 5 s", async () => {
		const w = world();
		const { b, ws } = await live(w);
		ws.simulateClose();
		await tick(1000); FakeWebSocket.last.simulateClose();
		await tick(2000); FakeWebSocket.last.simulateClose();
		await tick(5000); // backoff index is now 3
		w.alive.delete(7);
		FakeWebSocket.last.simulateClose();
		await tick(10_000);
		expect(b.status.value.kind).toBe("offline");
		w.alive.add(7);
		await tick(5000);
		FakeWebSocket.last.open();
		FakeWebSocket.last.replay("initial.jsonl");
		await settle();
		FakeWebSocket.last.simulateClose();
		w.alive.delete(7);
		await tick(1000);
		await tick(5000);
		expect(b.status.value.kind).toBe("offline");
		b.dispose();
	});

	it("dispose leaves 0 timers and emits nothing afterwards", async () => {
		const { b, statuses, ws } = await live();
		const n = statuses.length;
		b.dispose();
		expect(vi.getTimerCount()).toBe(0);
		ws.simulateClose();
		await tick(60_000);
		expect(statuses).toHaveLength(n);
		expect(vi.getTimerCount()).toBe(0);
		expect(await b.stop("t")).toEqual({ ok: false, error: "offline" });
	});

	it("dispose while offline leaves 0 timers", async () => {
		const w = world();
		w.files.clear();
		const { b } = make(w);
		b.start();
		await settle();
		b.dispose();
		expect(vi.getTimerCount()).toBe(0);
	});
});
