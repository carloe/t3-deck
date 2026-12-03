import type { CommandResult } from "../backend.js";
import type { ShellItem } from "./wire.js";

type TimerHandle = unknown;

export interface SocketDeps {
	WebSocket: typeof WebSocket;
	fetch: typeof fetch;
	timers: {
		setInterval(fn: () => void, ms: number): TimerHandle;
		clearInterval(h: any): void;
		setTimeout(fn: () => void, ms: number): TimerHandle;
		clearTimeout(h: any): void;
	};
	now(): number;
	logger: { info(m: string): void; warn(m: string): void };
}

export type SocketEvent =
	| { type: "item"; item: ShellItem }
	| { type: "open" }
	| { type: "stale" }
	| { type: "closed"; reason: "exit" | "close" | "error" | "unauthorized" | "update"; needs?: string };

type ClosedReason = Extract<SocketEvent, { type: "closed" }>["reason"];

const PING_MS = 10_000;
const STALE_MS = 20_000;
const CONNECT_MS = 10_000;
const SUBSCRIBE_ID = "1";
const FAILED = "failed";

function firstString(...vals: unknown[]): string | undefined {
	return vals.find((v): v is string => typeof v === "string");
}

/**
 * PROVISIONAL shape (live command check not run yet): Exit is `{_tag:"Success"}` or
 * `{_tag:"Failure", cause}`. The error text never includes the command payload.
 */
export function exitToResult(exit: unknown): CommandResult {
	const e = exit as { _tag?: unknown; cause?: any } | null | undefined;
	if (e && typeof e === "object") {
		if (e._tag === "Success") return { ok: true };
		if (e._tag === "Failure") {
			const c = e.cause;
			const text = firstString(c?.failure?.message, c?.error?.message, c?.defect?.message, c?.message) ?? FAILED;
			return { ok: false, error: text.slice(0, 80) };
		}
	}
	return { ok: false, error: FAILED };
}

interface Pending {
	resolve(r: CommandResult): void;
	timer: TimerHandle;
}

export class ShellSocket {
	private ws: WebSocket | undefined;
	private closed = true;
	private opened = false;
	private nextId = 2;
	private pending = new Map<string, Pending>();
	private pingTimer: TimerHandle | undefined;
	private staleTimer: TimerHandle | undefined;
	private origin = "";
	private gen = 0;
	private probing = false;
	private connectTimer: TimerHandle | undefined;

	constructor(private readonly deps: SocketDeps, private readonly onEvent: (e: SocketEvent) => void) {}

	async connect(origin: string, token: string, afterSequence?: number): Promise<void> {
		this.teardown();
		const gen = ++this.gen;
		this.closed = false;
		this.opened = false;
		this.probing = false;
		this.nextId = 2;
		this.origin = origin;

		let ticket: string;
		try {
			const res = await this.timedFetch(`${origin}/api/auth/websocket-ticket/rpc`, {
				method: "POST",
				headers: { Authorization: `Bearer ${token}` },
			});
			if (gen !== this.gen) return;
			if (res.status === 401) return this.finish("unauthorized");
			if (!res.ok) {
				this.deps.logger.warn(`ticket request failed: HTTP ${res.status}`);
				return this.finish("error");
			}
			const body = (await res.json()) as { ticket?: unknown };
			if (gen !== this.gen) return;
			if (typeof body?.ticket !== "string" || body.ticket === "") return this.finish("error");
			ticket = body.ticket;
		} catch {
			if (gen !== this.gen) return;
			this.deps.logger.warn("ticket request failed");
			return this.finish("error");
		} finally {
			if (gen === this.gen) this.clearConnectTimer();
		}

		let ws: WebSocket;
		try {
			ws = new this.deps.WebSocket(`${origin.replace(/^http/, "ws")}/ws?orchestrationProtocol=2&wsTicket=${encodeURIComponent(ticket)}`);
		} catch {
			this.deps.logger.warn("websocket could not be created");
			return this.finish("error");
		}
		this.ws = ws;
		this.connectTimer = this.deps.timers.setTimeout(() => {
			this.connectTimer = undefined;
			down();
		}, CONNECT_MS);
		ws.addEventListener("open", () => {
			if (gen !== this.gen || this.ws !== ws) return;
			this.clearConnectTimer();
			this.opened = true;
			this.sendFrame({ _tag: "Request", id: SUBSCRIBE_ID, tag: "orchestration.subscribeShell", payload: afterSequence === undefined ? {} : { afterSequence }, headers: [] });
			this.pingTimer = this.deps.timers.setInterval(() => this.sendFrame({ _tag: "Ping" }), PING_MS);
			this.armStale();
			this.onEvent({ type: "open" });
		});
		ws.addEventListener("message", (ev: MessageEvent) => {
			if (gen !== this.gen || this.ws !== ws) return;
			this.onMessage(ev.data);
		});
		const down = () => {
			if (gen !== this.gen || this.ws !== ws) return;
			if (this.opened) return this.finish("close");
			if (this.probing) return;
			this.probing = true;
			this.clearConnectTimer();
			try { ws.close(); } catch { /* already closed */ }
			void this.probe(gen);
		};
		ws.addEventListener("error", down);
		ws.addEventListener("close", down);
	}

	dispatch(command: object, timeoutMs = 10_000): Promise<CommandResult> {
		if (this.closed || !this.opened) return Promise.resolve({ ok: false, error: "disconnected" });
		const id = String(this.nextId++);
		return new Promise<CommandResult>((resolve) => {
			const timer = this.deps.timers.setTimeout(() => {
				this.pending.delete(id);
				resolve({ ok: false, error: "timed out" });
			}, timeoutMs);
			this.pending.set(id, { resolve, timer });
			this.sendFrame({ _tag: "Request", id, tag: "orchestration.dispatchCommand", payload: command, headers: [] });
		});
	}

	close(): void {
		if (this.closed) return;
		this.finish("close");
	}

	private onMessage(data: unknown): void {
		let f: any;
		try {
			f = JSON.parse(typeof data === "string" ? data : String(data));
		} catch {
			return;
		}
		switch (f?._tag) {
			case "Chunk":
				this.sendFrame({ _tag: "Ack", requestId: f.requestId });
				if (f.requestId === SUBSCRIBE_ID && Array.isArray(f.values)) {
					for (const item of f.values as ShellItem[]) {
						if (this.closed) return;
						this.onEvent({ type: "item", item });
					}
				}
				return;
			case "Exit": {
				if (f.requestId === SUBSCRIBE_ID) return this.finish("exit");
				const p = this.pending.get(f.requestId);
				if (!p) return;
				this.pending.delete(f.requestId);
				this.deps.timers.clearTimeout(p.timer);
				p.resolve(exitToResult(f.exit));
				return;
			}
			case "Pong":
				this.armStale();
				return;
		}
	}

	private armStale(): void {
		if (this.staleTimer !== undefined) this.deps.timers.clearTimeout(this.staleTimer);
		this.staleTimer = this.deps.timers.setTimeout(() => {
			this.staleTimer = undefined;
			if (this.closed) return;
			this.onEvent({ type: "stale" });
			this.finish("close");
		}, STALE_MS);
	}

	private sendFrame(frame: object): void {
		try {
			this.ws?.send(JSON.stringify(frame));
		} catch {
			// a failed send surfaces as a close or stale event
		}
	}

	/** The socket died before `open`: ask the server (no ticket) whether the protocol version is the cause. */
	private async probe(gen: number): Promise<void> {
		try {
			const res = await this.timedFetch(`${this.origin}/ws?orchestrationProtocol=2`);
			if (gen !== this.gen) return;
			if (res.status === 426) {
				const body = (await res.json()) as { code?: unknown; orchestrationProtocolVersion?: unknown };
				if (gen !== this.gen) return;
				const v = body?.orchestrationProtocolVersion;
				const valid = (typeof v === "number" && Number.isInteger(v) && v >= 0) || (typeof v === "string" && /^\d{1,3}$/.test(v));
				if (body?.code === "orchestration_protocol_incompatible" && valid) return this.finish("update", String(v));
			}
		} catch {
			if (gen !== this.gen) return;
		} finally {
			if (gen === this.gen) this.clearConnectTimer();
		}
		this.finish("error");
	}

	/** fetch with a 10 s abort driven by the injected timers (so close() can cancel it). */
	private timedFetch(url: string, init: RequestInit = {}): Promise<Response> {
		this.clearConnectTimer();
		const ctl = new AbortController();
		this.connectTimer = this.deps.timers.setTimeout(() => { this.connectTimer = undefined; ctl.abort(); }, CONNECT_MS);
		return this.deps.fetch(url, { ...init, signal: ctl.signal });
	}

	private clearConnectTimer(): void {
		if (this.connectTimer !== undefined) this.deps.timers.clearTimeout(this.connectTimer);
		this.connectTimer = undefined;
	}

	private teardown(): void {
		const { timers } = this.deps;
		if (this.pingTimer !== undefined) timers.clearInterval(this.pingTimer);
		if (this.staleTimer !== undefined) timers.clearTimeout(this.staleTimer);
		this.clearConnectTimer();
		this.pingTimer = undefined;
		this.staleTimer = undefined;
		for (const p of this.pending.values()) {
			timers.clearTimeout(p.timer);
			p.resolve({ ok: false, error: "disconnected" });
		}
		this.pending.clear();
		const ws = this.ws;
		this.ws = undefined;
		if (ws) {
			try { ws.close(); } catch { /* already closed */ }
		}
	}

	private finish(reason: ClosedReason, needs?: string): void {
		if (this.closed) return;
		this.closed = true;
		this.gen++;
		this.teardown();
		this.onEvent(needs === undefined ? { type: "closed", reason } : { type: "closed", reason, needs });
	}
}
