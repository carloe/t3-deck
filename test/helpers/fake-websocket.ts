import { loadFrames } from "./fixtures.js";

type Listener = (ev: any) => void;

export class FakeWebSocket {
	static instances: FakeWebSocket[] = [];
	static reset(): void { FakeWebSocket.instances = []; }
	static get last(): FakeWebSocket { return FakeWebSocket.instances[FakeWebSocket.instances.length - 1]!; }

	readyState = 0;
	sent: any[] = [];
	closeCalls = 0;
	private listeners = new Map<string, Listener[]>();

	constructor(public url: string) { FakeWebSocket.instances.push(this); }

	addEventListener(type: string, fn: Listener): void {
		const list = this.listeners.get(type) ?? [];
		list.push(fn);
		this.listeners.set(type, list);
	}
	removeEventListener(type: string, fn: Listener): void {
		this.listeners.set(type, (this.listeners.get(type) ?? []).filter((f) => f !== fn));
	}
	send(data: string): void {
		if (this.readyState === 0 || this.readyState === 3) throw new Error("InvalidStateError: socket is not open");
		this.sent.push(JSON.parse(data));
	}
	close(): void {
		this.closeCalls++;
		if (this.readyState >= 2) return;
		this.readyState = 2;
		void Promise.resolve().then(() => { this.readyState = 3; this.emit("close", { code: 1000 }); });
	}

	private emit(type: string, ev: object = {}): void {
		for (const fn of [...(this.listeners.get(type) ?? [])]) fn({ type, ...ev });
	}

	/** Simulate the server accepting the upgrade. */
	open(): void {
		if (this.readyState !== 0) return;
		this.readyState = 1; this.emit("open"); }
	/** Deliver one inbound frame. */
	receive(frame: unknown): void { this.emit("message", { data: JSON.stringify(frame) }); }
	/** Replay every inbound frame of a recorded fixture. */
	replay(name: string): void {
		for (const f of loadFrames(name)) if (f.dir === "in") this.receive(f.frame);
	}
	simulateClose(code = 1006): void { this.readyState = 3; this.emit("close", { code }); }
	simulateError(): void { this.emit("error"); }

	framesByTag(tag: string): any[] { return this.sent.filter((f) => f._tag === tag); }
}
