import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ShellSocket, exitToResult, type SocketDeps, type SocketEvent } from "../../src/backend/t3/rpc-socket.js";
import { FakeWebSocket } from "../helpers/fake-websocket.js";
import { loadFrames, shellItems } from "../helpers/fixtures.js";

const O = "http://127.0.0.1:3773";
const TOKEN = "SECRET-TOKEN-XYZ";
const logs: string[] = [];
const tickets = new Set<string>(["T-1"]);
const ticketRes = (t: string) => { tickets.add(t); return new Response(JSON.stringify({ ticket: t }), { status: 200 }); };

function setup(over: { fetch?: (url: string, init?: RequestInit) => Promise<Response> } = {}) {
	const fetchFn = vi.fn(over.fetch ?? (async () => ticketRes("T-1")));
	const rec = (m: string) => { logs.push(m); };
	const deps: SocketDeps = {
		WebSocket: FakeWebSocket as unknown as typeof WebSocket,
		fetch: fetchFn as unknown as typeof fetch,
		timers: { setInterval, clearInterval, setTimeout, clearTimeout },
		now: () => Date.now(),
		logger: { info: rec, warn: rec },
	};
	const events: SocketEvent[] = [];
	const sock = new ShellSocket(deps, (e) => events.push(e));
	return { sock, events, fetchFn };
}

async function opened(over: Parameters<typeof setup>[0] = {}, after?: number) {
	const s = setup(over);
	await s.sock.connect(O, TOKEN, after);
	FakeWebSocket.last.open();
	return { ...s, ws: FakeWebSocket.last };
}

const closedEvents = (events: SocketEvent[]) => events.filter((e) => e.type === "closed");

beforeEach(() => { FakeWebSocket.reset(); vi.useFakeTimers(); });
afterEach(() => {
	for (const l of logs) { expect(l).not.toContain("wsTicket"); expect(l).not.toContain("SECRET-TOKEN"); for (const t of tickets) expect(l).not.toContain(t); }
	logs.length = 0;
	vi.useRealTimers();
});

describe("ShellSocket connect", () => {
	it("requests a fresh ticket on every connect", async () => {
		const n = { i: 0 };
		const { sock, fetchFn } = setup({ fetch: async () => ticketRes(`T-${++n.i}`) });
		await sock.connect(O, TOKEN);
		sock.close();
		await sock.connect(O, TOKEN);
		expect(fetchFn).toHaveBeenCalledTimes(2);
		const [url, init] = fetchFn.mock.calls[0] as [string, RequestInit];
		expect(url).toBe(`${O}/api/auth/websocket-ticket/rpc`);
		expect(init.method).toBe("POST");
		expect((init.headers as Record<string, string>).Authorization).toBe(`Bearer ${TOKEN}`);
		expect(FakeWebSocket.instances.map((w) => w.url)).toEqual([
			"ws://127.0.0.1:3773/ws?orchestrationProtocol=2&wsTicket=T-1",
			"ws://127.0.0.1:3773/ws?orchestrationProtocol=2&wsTicket=T-2",
		]);
	});

	it("subscribe frame matches t3-protocol.md exactly", async () => {
		const { ws } = await opened();
		expect(ws.sent).toEqual([{ _tag: "Request", id: "1", tag: "orchestration.subscribeShell", payload: {}, headers: [] }]);
	});

	it("with afterSequence the payload carries it", async () => {
		const { ws } = await opened({}, 9355);
		expect(ws.sent[0].payload).toEqual({ afterSequence: 9355 });
	});

	it("emits open when the socket opens", async () => {
		const { events } = await opened();
		expect(events).toEqual([{ type: "open" }]);
	});

	it("ticket 401 -> closed unauthorized, no websocket", async () => {
		const { sock, events } = setup({ fetch: async () => new Response("", { status: 401 }) });
		await sock.connect(O, TOKEN);
		expect(events).toEqual([{ type: "closed", reason: "unauthorized" }]);
		expect(FakeWebSocket.instances).toHaveLength(0);
	});

	it("ticket failure (500, throw, bad body) -> closed error", async () => {
		for (const f of [
			async () => new Response("", { status: 500 }),
			async () => { throw new Error("boom http://x/ws?wsTicket=T-1"); },
			async () => new Response("not json", { status: 200 }),
		]) {
			const { sock, events } = setup({ fetch: f });
			await sock.connect(O, TOKEN);
			expect(events).toEqual([{ type: "closed", reason: "error" }]);
		}
		expect(FakeWebSocket.instances).toHaveLength(0);
	});
});

describe("ShellSocket stream", () => {
	it("acks every Chunk and emits every value as an item in order", async () => {
		const { ws, events } = await opened();
		ws.replay("initial.jsonl");
		const chunks = loadFrames("initial.jsonl").filter((f) => f.dir === "in" && f.frame._tag === "Chunk");
		const acks = ws.framesByTag("Ack");
		expect(acks.length).toBe(chunks.length);
		expect(acks.map((a) => a.requestId)).toEqual(chunks.map((c) => c.frame.requestId));
		const items = events.filter((e) => e.type === "item").map((e) => (e as any).item);
		expect(items).toEqual(shellItems("initial.jsonl"));
		expect(items.length).toBeGreaterThan(0);
	});

	it("Exit for the subscribe request -> closed exit", async () => {
		const { ws, events } = await opened();
		ws.receive({ _tag: "Exit", requestId: "1", exit: { _tag: "Success" } });
		expect(closedEvents(events)).toEqual([{ type: "closed", reason: "exit" }]);
	});

	it("ws close after open -> closed close", async () => {
		const { ws, events } = await opened();
		ws.simulateClose(1000);
		expect(closedEvents(events)).toEqual([{ type: "closed", reason: "close" }]);
	});
});

describe("ShellSocket keepalive", () => {
	it("pings every 10 s", async () => {
		const { ws } = await opened();
		expect(ws.framesByTag("Ping")).toHaveLength(0);
		vi.advanceTimersByTime(10_000);
		expect(ws.framesByTag("Ping")).toHaveLength(1);
		ws.receive({ _tag: "Pong" });
		vi.advanceTimersByTime(10_000);
		expect(ws.framesByTag("Ping")).toHaveLength(2);
		expect(ws.sent.find((f) => f._tag === "Ping")).toEqual({ _tag: "Ping" });
	});

	it("stale after 20 s without Pong, then closed (once)", async () => {
		const { ws, events } = await opened();
		vi.advanceTimersByTime(19_999);
		expect(events.some((e) => e.type === "stale")).toBe(false);
		vi.advanceTimersByTime(1);
		expect(events.map((e) => e.type)).toEqual(["open", "stale", "closed"]);
		expect(closedEvents(events)).toEqual([{ type: "closed", reason: "close" }]);
		expect(ws.closeCalls).toBe(1);
		ws.simulateClose(1006);
		expect(closedEvents(events)).toHaveLength(1);
	});

	it("a Pong resets the stale timer", async () => {
		const { ws, events } = await opened();
		vi.advanceTimersByTime(15_000);
		ws.receive({ _tag: "Pong" });
		vi.advanceTimersByTime(19_999);
		expect(events.some((e) => e.type === "stale")).toBe(false);
		vi.advanceTimersByTime(1);
		expect(events.some((e) => e.type === "stale")).toBe(true);
	});

	it("no timers remain after close", async () => {
		const { sock } = await opened();
		const p = sock.dispatch({ type: "x" });
		expect(vi.getTimerCount()).toBeGreaterThan(0);
		sock.close();
		await p;
		expect(vi.getTimerCount()).toBe(0);
	});
});

describe("exitToResult", () => {
	it("maps success and failure shapes", () => {
		expect(exitToResult({ _tag: "Success" })).toEqual({ ok: true });
		expect(exitToResult({ _tag: "Failure", cause: { failure: { message: "nope" } } })).toEqual({ ok: false, error: "nope" });
		expect(exitToResult({ _tag: "Failure", cause: { error: { message: "e" } } })).toEqual({ ok: false, error: "e" });
		expect(exitToResult({ _tag: "Failure", cause: { defect: { message: "d" } } })).toEqual({ ok: false, error: "d" });
		expect(exitToResult({ _tag: "Failure", cause: { message: "m" } })).toEqual({ ok: false, error: "m" });
		expect(exitToResult({ _tag: "Failure", cause: {} })).toEqual({ ok: false, error: "failed" });
		expect(exitToResult({ _tag: "Failure" })).toEqual({ ok: false, error: "failed" });
		expect(exitToResult("weird")).toEqual({ ok: false, error: "failed" });
		expect(exitToResult(null)).toEqual({ ok: false, error: "failed" });
		const long = exitToResult({ _tag: "Failure", cause: { failure: { message: "x".repeat(200) } } });
		expect(long.ok === false && long.error.length).toBe(80);
	});
});

describe("ShellSocket dispatch", () => {
	// PROVISIONAL: replace with recorded commands.jsonl frames (Task 2)
	const SUCCESS = (id: string) => ({ _tag: "Exit", requestId: id, exit: { _tag: "Success", value: {} } });
	const FAILURE = (id: string) => ({ _tag: "Exit", requestId: id, exit: { _tag: "Failure", cause: { failure: { message: "thread not found" } } } });

	it("resolves ok on the success Exit and error on the failure Exit", async () => {
		const { sock, ws } = await opened();
		const cmd = { type: "thread.turn.interrupt", threadId: "t1" };
		const a = sock.dispatch(cmd);
		expect(ws.sent[1]).toEqual({ _tag: "Request", id: "2", tag: "orchestration.dispatchCommand", payload: cmd, headers: [] });
		const b = sock.dispatch({ type: "other" });
		expect(ws.sent[2].id).toBe("3");
		ws.receive(SUCCESS("2"));
		ws.receive(FAILURE("3"));
		expect(await a).toEqual({ ok: true });
		expect(await b).toEqual({ ok: false, error: "thread not found" });
	});

	it("dispatch times out after 10 s (default) and honours a custom timeout", async () => {
		const { sock } = await opened();
		const a = sock.dispatch({ type: "x" });
		vi.advanceTimersByTime(9_999);
		let settled = false;
		void a.then(() => { settled = true; });
		await Promise.resolve();
		expect(settled).toBe(false);
		vi.advanceTimersByTime(1);
		expect((await a).ok).toBe(false);
		const b = sock.dispatch({ type: "y" }, 500);
		vi.advanceTimersByTime(500);
		expect((await b).ok).toBe(false);
	});

	it("error text never includes the command payload", async () => {
		const { sock } = await opened();
		const a = sock.dispatch({ type: "prompt", text: "TOP-SECRET-PROMPT" }, 100);
		vi.advanceTimersByTime(100);
		expect(JSON.stringify(await a)).not.toContain("TOP-SECRET-PROMPT");
	});

	it("pending dispatch on close -> disconnected", async () => {
		const { sock, ws } = await opened();
		const a = sock.dispatch({ type: "x" });
		ws.simulateClose();
		expect(await a).toEqual({ ok: false, error: "disconnected" });
	});

	it("dispatch when not connected -> disconnected", async () => {
		const { sock } = setup();
		expect(await sock.dispatch({ type: "x" })).toEqual({ ok: false, error: "disconnected" });
	});
});

describe("ShellSocket close and UPDATE probe", () => {
	it("close() is idempotent and emits a single closed event", async () => {
		const { sock, ws, events } = await opened();
		sock.close();
		sock.close();
		ws.simulateClose(1000);
		expect(closedEvents(events)).toHaveLength(1);
		const n = events.length;
		ws.receive({ _tag: "Chunk", requestId: "1", values: shellItems("initial.jsonl").slice(0, 1) });
		expect(events.length).toBe(n);
	});

	it("close() during an in-flight ticket request never opens a socket", async () => {
		let release!: (r: Response) => void;
		const { sock, events } = setup({ fetch: () => new Promise<Response>((r) => { release = r; }) });
		const p = sock.connect(O, TOKEN);
		sock.close();
		release(new Response(JSON.stringify({ ticket: "T-1" }), { status: 200 }));
		await p;
		expect(FakeWebSocket.instances).toHaveLength(0);
		expect(closedEvents(events)).toHaveLength(1);
	});

	it("percent-encodes the ticket in the ws URL", async () => {
		const { sock } = setup({ fetch: async () => ticketRes("a+b/c=") });
		await sock.connect(O, TOKEN);
		expect(FakeWebSocket.last.url).toBe("ws://127.0.0.1:3773/ws?orchestrationProtocol=2&wsTicket=a%2Bb%2Fc%3D");
	});

	function deferredFetch() {
		const calls: Array<(r: Response) => void> = [];
		return { calls, fetch: (): Promise<Response> => new Promise((r) => { calls.push(r); }) };
	}

	it("connect -> close -> connect: the stale first ticket fetch creates nothing", async () => {
		const d = deferredFetch();
		const { sock, events } = setup({ fetch: d.fetch });
		const p1 = sock.connect(O, TOKEN);
		sock.close();
		const p2 = sock.connect(O, TOKEN);
		d.calls[0]!(ticketRes("T-OLD"));
		await p1;
		expect(FakeWebSocket.instances).toHaveLength(0);
		d.calls[1]!(ticketRes("T-NEW"));
		await p2;
		expect(FakeWebSocket.instances).toHaveLength(1);
		expect(FakeWebSocket.last.url).toContain("wsTicket=T-NEW");
		expect(closedEvents(events)).toHaveLength(1); // only the owner's close()
	});

	it("connect twice without close: only the second ticket is used, no spurious closed", async () => {
		const d = deferredFetch();
		const { sock, events } = setup({ fetch: d.fetch });
		const p1 = sock.connect(O, TOKEN);
		const p2 = sock.connect(O, TOKEN);
		d.calls[0]!(new Response("", { status: 401 }));
		await p1;
		d.calls[1]!(ticketRes("T-NEW"));
		await p2;
		expect(events).toEqual([]);
		expect(FakeWebSocket.instances).toHaveLength(1);
		expect(FakeWebSocket.last.url).toContain("wsTicket=T-NEW");
	});

	it("close() after the ws exists but before open: nothing sent, no timers, one closed", async () => {
		const { sock, events } = setup();
		await sock.connect(O, TOKEN);
		const ws = FakeWebSocket.last;
		sock.close();
		ws.open();
		await Promise.resolve();
		expect(ws.sent).toEqual([]);
		expect(vi.getTimerCount()).toBe(0);
		expect(events).toEqual([{ type: "closed", reason: "close" }]);
	});

	it("ticket fetch that hangs is aborted after 10 s -> closed error", async () => {
		const { sock, events } = setup({ fetch: (_u, init) => new Promise<Response>((_r, rej) => init!.signal!.addEventListener("abort", () => rej(new Error("aborted")))) });
		const p = sock.connect(O, TOKEN);
		vi.advanceTimersByTime(9_999);
		expect(events).toEqual([]);
		vi.advanceTimersByTime(1);
		await p;
		expect(events).toEqual([{ type: "closed", reason: "error" }]);
		expect(vi.getTimerCount()).toBe(0);
	});

	it("ws that never opens: after 10 s it is closed and probed -> closed error, no timers", async () => {
		const { sock, events, fetchFn } = probeSetup(async () => new Response("", { status: 400 }));
		await sock.connect(O, TOKEN);
		const ws = FakeWebSocket.last;
		vi.advanceTimersByTime(9_999);
		expect(fetchFn).toHaveBeenCalledTimes(1);
		vi.advanceTimersByTime(1);
		await vi.waitFor(() => expect(closedEvents(events)).toHaveLength(1));
		expect(ws.closeCalls).toBeGreaterThan(0);
		expect(fetchFn).toHaveBeenCalledTimes(2);
		expect(events).toEqual([{ type: "closed", reason: "error" }]);
		expect(vi.getTimerCount()).toBe(0);
	});

	it("426 with an implausible version -> closed error", async () => {
		for (const v of ["12345", "x", -1, 1.5, {}, null]) {
			const { sock, events } = probeSetup(async () => new Response(JSON.stringify({ code: "orchestration_protocol_incompatible", orchestrationProtocolVersion: v }), { status: 426 }));
			await sock.connect(O, TOKEN);
			FakeWebSocket.last.simulateClose(1006);
			await vi.waitFor(() => expect(closedEvents(events)).toHaveLength(1));
			expect(closedEvents(events)).toEqual([{ type: "closed", reason: "error" }]);
		}
	});

	const probeSetup = (probe: () => Promise<Response>) => setup({
		fetch: async (url) => url.includes("/api/auth/") ? ticketRes("T-1") : probe(),
	});

	it("error before open + probe 426 -> closed update with needs", async () => {
		const { sock, events, fetchFn } = probeSetup(async () => new Response(JSON.stringify({ code: "orchestration_protocol_incompatible", orchestrationProtocolVersion: 3 }), { status: 426 }));
		await sock.connect(O, TOKEN);
		const ws = FakeWebSocket.last;
		ws.simulateError();
		ws.simulateClose(1006);
		await vi.waitFor(() => expect(closedEvents(events)).toHaveLength(1));
		expect(closedEvents(events)).toEqual([{ type: "closed", reason: "update", needs: "3" }]);
		expect(fetchFn).toHaveBeenCalledTimes(2);
		expect(fetchFn.mock.calls[1]![0]).toBe(`${O}/ws?orchestrationProtocol=2`);
		expect(String(fetchFn.mock.calls[1]![0])).not.toContain("wsTicket");
	});

	it("error before open + probe not 426 / throws -> closed error", async () => {
		for (const probe of [async () => new Response("", { status: 400 }), async () => { throw new Error("x"); }, async () => new Response("nope", { status: 426 })]) {
			const { sock, events } = probeSetup(probe);
			await sock.connect(O, TOKEN);
			FakeWebSocket.last.simulateClose(1006);
			await vi.waitFor(() => expect(closedEvents(events)).toHaveLength(1));
			expect(closedEvents(events)).toEqual([{ type: "closed", reason: "error" }]);
		}
	});

	it("owner close during the probe emits no second closed event", async () => {
		let release!: (r: Response) => void;
		const { sock, events } = probeSetup(() => new Promise<Response>((r) => { release = r; }));
		await sock.connect(O, TOKEN);
		FakeWebSocket.last.simulateClose(1006);
		sock.close();
		release(new Response(JSON.stringify({ orchestrationProtocolVersion: 3 }), { status: 426 }));
		await Promise.resolve(); await Promise.resolve();
		expect(closedEvents(events)).toHaveLength(1);
	});
});
