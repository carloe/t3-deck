import type { KeyFace } from "./face.js";
import type { FontSet } from "./font.js";
import { framesFor, type FrameSet } from "./frames.js";

export type Apply = (svgDataUrl: string) => Promise<void>;

export interface Timers {
	setInterval: typeof setInterval;
	clearInterval: typeof clearInterval;
	now: () => number;
	logger?: { warn(m: string): void };
}

const TICK_MS = 50;
const MIN_GAP_MS = 100;

export function toDataUrl(svg: string): string {
	return "data:image/svg+xml;base64," + Buffer.from(svg, "utf8").toString("base64");
}

interface Entry {
	json: string;
	set: FrameSet;
	apply: Apply;
	startedAt: number;
	lastSvg: string | null;
	lastApplyAt: number;
}

export class KeyPainter {
	private readonly keys = new Map<string, Entry>();
	private readonly timers: Timers;
	private readonly epoch: number;
	private handle: ReturnType<typeof setInterval> | null = null;

	private readonly warned = new Set<string>();

	constructor(private readonly fonts: FontSet, timers?: Timers) {
		this.timers = timers ?? { setInterval, clearInterval, now: () => Date.now() };
		this.epoch = this.timers.now();
	}

	paint(keyId: string, face: KeyFace, apply: Apply): void {
		const json = JSON.stringify(face);
		const prev = this.keys.get(keyId);
		const now = this.timers.now();
		if (prev && prev.json === json) {
			prev.apply = apply;
			return;
		}
		this.keys.set(keyId, {
			json,
			set: framesFor(face, this.fonts),
			apply,
			startedAt: now,
			lastSvg: prev?.lastSvg ?? null,
			lastApplyAt: prev?.lastApplyAt ?? -Infinity,
		});
		this.step(keyId, this.keys.get(keyId)!, now);
		this.syncTimer();
	}

	forget(keyId: string): void {
		this.keys.delete(keyId);
		this.warned.delete(keyId);
		this.syncTimer();
	}

	dispose(): void {
		this.keys.clear();
		this.warned.clear();
		this.syncTimer();
	}

	private frameFor(e: Entry, now: number): string {
		const { frames, stepMs, loop } = e.set;
		if (frames.length === 1) return frames[0]!;
		if (loop) return frames[Math.floor((now - this.epoch) / stepMs) % frames.length]!;
		return frames[Math.min(frames.length - 1, Math.floor((now - e.startedAt) / stepMs))]!;
	}

	private fail(id: string, e: Entry): void {
		// A failed apply must not count as applied: let the next tick retry the same frame.
		if (this.keys.get(id) === e) e.lastSvg = null;
		if (!this.warned.has(id)) {
			this.warned.add(id);
			this.timers.logger?.warn(`key image update failed (${id}); will retry`);
		}
		this.syncTimer();
	}

	private step(id: string, e: Entry, now: number): void {
		const svg = this.frameFor(e, now);
		if (svg === e.lastSvg || now - e.lastApplyAt < MIN_GAP_MS) return;
		e.lastSvg = svg;
		e.lastApplyAt = now;
		try {
			Promise.resolve(e.apply(toDataUrl(svg))).catch(() => this.fail(id, e));
		} catch {
			this.fail(id, e);
		}
	}

	private tick = (): void => {
		const now = this.timers.now();
		for (const [id, e] of [...this.keys]) this.step(id, e, now);
		this.syncTimer();
	};

	/** Interval runs while any key still has frames to step through (or a deferred change pending). */
	private needsTimer(): boolean {
		const now = this.timers.now();
		for (const e of this.keys.values()) {
			if (e.set.frames.length > 1 && (e.set.loop || now - e.startedAt < e.set.stepMs * e.set.frames.length)) return true;
			if (this.frameFor(e, now) !== e.lastSvg) return true;
		}
		return false;
	}

	private syncTimer(): void {
		const need = this.needsTimer();
		if (need && this.handle === null) this.handle = this.timers.setInterval(this.tick, TICK_MS);
		else if (!need && this.handle !== null) {
			this.timers.clearInterval(this.handle);
			this.handle = null;
		}
	}
}
