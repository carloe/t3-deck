import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Anim, KeyFace } from "../../src/render/face";
import { loadFonts } from "../../src/render/font";
import { KeyPainter, toDataUrl } from "../../src/render/painter";

const fonts = loadFonts("com.relaunch.t3-deck.sdPlugin/fonts");
const face = (anim: Anim, word = "WORKING", symbol: "dots" | "check" = anim === "ripple" ? "dots" : "check"): KeyFace => ({
	border: "#333333",
	band: { word, symbol, bg: null, fg: "#ffffff", rule: true },
	anim,
});
const mk = () => new KeyPainter(fonts, { setInterval, clearInterval, now: () => Date.now() });
const rec = () => {
	const calls: { t: number; url: string }[] = [];
	return { calls, apply: async (url: string) => void calls.push({ t: Date.now(), url }) };
};

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("KeyPainter", () => {
	it("paints once for a static face and never again for the same face", () => {
		const p = mk();
		const r = rec();
		for (let i = 0; i < 50; i++) {
			p.paint("a", face(null), r.apply);
			vi.advanceTimersByTime(40);
		}
		expect(r.calls).toHaveLength(1);
		expect(r.calls[0]!.url.startsWith("data:image/svg+xml;base64,")).toBe(true);
		p.dispose();
	});

	it("ripple keys apply 4 distinct frames over 1200 ms and stay in phase with each other", () => {
		const p = mk();
		const a = rec();
		const b = rec();
		p.paint("a", face("ripple"), a.apply);
		vi.advanceTimersByTime(130);
		p.paint("b", face("ripple"), b.apply);
		vi.advanceTimersByTime(1200);
		expect(new Set(a.calls.slice(0, 5).map((c) => c.url)).size).toBe(4);
		expect(a.calls.length).toBeGreaterThanOrEqual(4);
		const aAt = (t: number) => [...a.calls].reverse().find((c) => c.t <= t)!.url;
		const bAt = (t: number) => [...b.calls].reverse().find((c) => c.t <= t)!.url;
		const t0 = b.calls[0]!.t;
		for (let t = t0; t < t0 + 1200; t += 100) expect(bAt(t)).toBe(aAt(t));
		p.dispose();
	});

	it("blink applies at most 2 times per second", () => {
		const p = mk();
		const r = rec();
		p.paint("a", face("blink"), r.apply);
		vi.advanceTimersByTime(5000);
		expect(r.calls.length).toBeGreaterThanOrEqual(9);
		for (let t = 0; t < 4000; t += 100) expect(r.calls.filter((c) => c.t - r.calls[0]!.t > t && c.t - r.calls[0]!.t <= t + 1000).length).toBeLessThanOrEqual(2);
		p.dispose();
	});

	it("no key gets more than 10 applies in any 1 s window", () => {
		const p = mk();
		const anims: Anim[] = [null, "blink", "ripple", "drawIn", "bounce"];
		const recs = Array.from({ length: 15 }, () => rec());
		for (let step = 0; step < 100; step++) {
			recs.forEach((r, i) => p.paint(`k${i}`, face(anims[i % 5]!, `W${(step + i) % 7}`), r.apply));
			vi.advanceTimersByTime(50);
		}
		for (const r of recs) {
			expect(r.calls.length).toBeGreaterThan(10);
			for (const c of r.calls) expect(r.calls.filter((d) => d.t > c.t - 1000 && d.t <= c.t).length).toBeLessThanOrEqual(10);
		}
		p.dispose();
	});

	it("drawIn plays 3 frames once then stops", () => {
		const p = mk();
		const r = rec();
		p.paint("a", face("drawIn"), r.apply);
		vi.advanceTimersByTime(3000);
		expect(r.calls).toHaveLength(3);
		expect(new Set(r.calls.map((c) => c.url)).size).toBe(3);
		expect(vi.getTimerCount()).toBe(0);
		p.dispose();
	});

	it("the interval stops when the last animated key is forgotten", () => {
		const p = mk();
		p.paint("a", face("ripple"), rec().apply);
		p.paint("b", face("blink"), rec().apply);
		expect(vi.getTimerCount()).toBe(1);
		p.forget("a");
		expect(vi.getTimerCount()).toBe(1);
		p.forget("b");
		expect(vi.getTimerCount()).toBe(0);
	});

	it("forget then paint repaints even an identical face", () => {
		const p = mk();
		const r = rec();
		p.paint("a", face(null), r.apply);
		p.forget("a");
		vi.advanceTimersByTime(200);
		p.paint("a", face(null), r.apply);
		expect(r.calls).toHaveLength(2);
		p.dispose();
	});

	it("toDataUrl base64-encodes UTF-8", () => {
		expect(toDataUrl("<svg/>")).toBe("data:image/svg+xml;base64,PHN2Zy8+");
	});
});
