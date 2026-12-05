import { describe, expect, it } from "vitest";
import type { DerivedThread } from "../../src/core/types";
import type { KeyFace } from "../../src/render/face";
import { liveLines } from "../../src/core/live";
import { projectFace, armedFace, BLANK, controlFace, flashFace, liveFace, promptFace, statusFace, targetFace, threadFace } from "../../src/render/faces";
import { loadFonts } from "../../src/render/font";
import { bandWordSize, renderSvg } from "../../src/render/svg";

const fonts = loadFonts("com.relaunch.t3-deck.sdPlugin/fonts");
const now = Date.parse("2026-12-03T12:00:00Z");
const thread = (o: Partial<DerivedThread> = {}): DerivedThread => ({
	id: "t1", openId: "t1", projectId: "p1", projectTitle: "atlas", title: "Window ordering", state: "APPROVE", bucket: 1,
	since: "2026-12-03T11:54:00Z", blinks: true, seen: false, usageLimitResetAt: null, badge: "C", pinned: false,
	updatedAt: "2026-12-03T11:54:00Z", activeRunId: null, openedAt: null, listed: true, fresh: false, shown: true, counted: true, ...o,
});
const opts = { selected: true, now, blink: true, animate: true, drawIn: true };
const working = threadFace(thread({ state: "WORKING", blinks: false }), opts);

const faces: KeyFace[] = [
	...(["APPROVE", "ASK", "FAILED", "DONE", "WORKING", "IDLE"] as const).map((state) => threadFace(thread({ state }), opts)),
	statusFace("OFFLINE"), statusFace("UPDATE", "2"), statusFace("STALE", "45s"), statusFace("SIGN IN"), statusFace("T3"),
	...(["MORE", "NEXT", "CLEAR", "PROJECTS", "BACK", "ALL", "STOP", "PROMPTS"] as const).map((k) => controlFace(k, "x")),
	armedFace("atlas", 0.33), flashFace("SENT", "a"), flashFace("QUEUED", "a"), flashFace("REFUSED", "a"),
	liveFace(["3 waiting", "2 done", "3 working"]), liveFace(null, "OFFLINE"), promptFace("Run tests", "atlas"),
	targetFace(thread(), now), targetFace(null, now), BLANK,
];

describe("renderSvg", () => {
	it("every face contains no <text>, filter, mask or style", () => {
		for (const f of faces) {
			const s = renderSvg(f, fonts);
			expect(s).not.toMatch(/<text|<filter|<mask|<style|<clipPath|class=/);
			expect(s).not.toMatch(/<(?!\/?(svg|g|rect|path|circle)[\s>/])/);
		}
	});
	it("output starts with <svg and has viewBox 0 0 144 144", () => {
		const s = renderSvg(faces[0], fonts);
		expect(s.startsWith("<svg")).toBe(true);
		expect(s).toContain('viewBox="0 0 144 144"');
		expect(s).toContain('width="144" height="144"');
	});
	it("the same face gives a byte-identical string", () => {
		expect(renderSvg(faces[0], fonts)).toBe(renderSvg(faces[0], fonts));
	});
	it("ripple frames 0..3 differ and frame 3 has all dots at 0.4", () => {
		const s = ([0, 1, 2, 3] as const).map((ripple) => renderSvg(working, fonts, { ripple }));
		expect(new Set(s).size).toBe(4);
		expect(s[3].match(/<circle[^>]*opacity="0.4"/g)).toHaveLength(3);
		expect(s[0].match(/<circle[^>]*cy="10"/g)).toHaveLength(1);
		expect(renderSvg(working, fonts).match(/<circle[^>]*cy="12"/g)).toHaveLength(3);
		expect(renderSvg(working, fonts)).not.toContain('opacity="0.4"');
	});
	it("blink frame dims only the band", () => {
		const f = threadFace(thread(), opts);
		const a = renderSvg(f, fonts);
		const b = renderSvg(f, fonts, { blinkDim: true });
		expect(b).toContain('<g opacity="0.3">');
		expect(b.replace('<g opacity="0.3">', "<g>")).toBe(a);
	});
	it("bar 0.67 fills two thirds of a track inside the content column", () => {
		const s = renderSvg(armedFace("atlas", 0.67), fonts);
		expect(s).toMatch(/<rect x="14" y="135" width="116" height="4" rx="2"[^>]*opacity="0.15"/);
		expect(s).toMatch(/<rect x="14" y="135" width="77.72" height="4" rx="2"[^>]*opacity="0.6"/);
	});
	it("follows the deck's rounded mask: rounded ring, banded fills with rounded top corners", () => {
		for (const f of faces) {
			const s = renderSvg(f, fonts);
			// The ring: outer edge 1.5 in at radius MASK_R (14).
			expect(s, JSON.stringify(f)).toContain(`<rect x="3" y="3" width="138" height="138" rx="12.5" fill="none" stroke="${f.border}" stroke-width="3"/>`);
			// No square fill reaches an edge except the whole-key background.
			expect(s.match(/<rect x="0" y="0"/g)).toHaveLength(1);
			if (f.band?.bg) expect(s).toContain(`<path d="M3 38V15.5A12.5 12.5 0 0 1 15.5 3H128.5A12.5 12.5 0 0 1 141 15.5V38Z" fill="${f.band.bg}"/>`);
		}
	});
	it("drawIn and bounce frames change the output", () => {
		const done = threadFace(thread({ state: "DONE", blinks: false }), opts);
		const d = ([0, 1, 2] as const).map((drawIn) => renderSvg(done, fonts, { drawIn }));
		expect(new Set(d).size).toBe(3);
		expect(d[2]).toBe(renderSvg(done, fonts));
		const c = controlFace("CLEAR", "nobody", { bounce: true });
		expect(renderSvg(c, fonts, { bounce: 1 })).not.toBe(renderSvg(c, fonts, { bounce: 0 }));
		expect(renderSvg(c, fonts, { bounce: 2 })).toBe(renderSvg(c, fonts, { bounce: 0 }));
	});
});

describe("legibility", () => {
	const long = thread({ projectTitle: "orchestrator", title: "Menu bar clock thing" });
	const o = { now, blink: true, animate: true };
	const set: KeyFace[] = [
		...(["APPROVE", "ASK", "FAILED", "DONE", "WORKING", "IDLE"] as const).map((state) => threadFace({ ...long, state }, opts)),
		projectFace({ projectId: "p", title: "orchestrator", count: 12, top: long }, o),
		armedFace("orchestrator", 1), armedFace("atlas", 0.33),
		promptFace("Run all the tests", "orchestrator"), promptFace("x", null),
		...(["MORE", "NEXT", "CLEAR", "PROJECTS", "BACK", "ALL", "STOP", "PROMPTS"] as const).flatMap((k) => [
			controlFace(k, "page 1/2"), controlFace(k, "orchestrator".slice(0, 8)),
		]),
		flashFace("SENT", "orchestr"), flashFace("QUEUED", "queued"), flashFace("REFUSED", "changed"),
		statusFace("OFFLINE"), statusFace("UPDATE", "2"), statusFace("STALE", "45s"), statusFace("SIGN IN"), statusFace("T3"),
		targetFace(long, now), targetFace(null, now),
		liveFace(liveLines({ waiting: 12, done: 3, working: 100 })), liveFace(null, "OFFLINE"),
	];
	it("band words over 7 characters render at 18", () => {
		expect(bandWordSize("PROJECTS")).toBe(18);
		expect(bandWordSize("APPROVE")).toBe(20);
	});
	it("status and project lines are not cut", () => {
		for (const k of ["OFFLINE", "UPDATE", "STALE", "SIGN IN"] as const) {
			const l = statusFace(k).lines!;
			expect(l.top).not.toContain("…");
			expect(l.bottom).not.toContain("…");
		}
		expect(statusFace("SIGN IN").lines?.bottom).toBe("no access");
		const pk = (count: number) => projectFace({ projectId: "p", title: "x", count, top: long }, o).lines?.bottom;
		expect(pk(1)).toBe("1 thread");
		expect(pk(9)).toBe("9 threads");
		expect(pk(12)).toBe("12 total");
	});
	it("text fits its box in every builder", () => {
		for (const f of set) {
			const ctx = JSON.stringify(f);
			if (f.lines) {
				expect(fonts.advance(f.lines.top, 700, 20), ctx).toBeLessThanOrEqual(118);
				expect(fonts.advance(f.lines.bottom, 500, 20), ctx).toBeLessThanOrEqual(118);
			}
			if (f.footer) expect(fonts.advance(f.footer.text, 700, 22), ctx).toBeLessThanOrEqual(f.badge ? 88 : 116);
			if (f.band) expect(fonts.advance(f.band.word, 800, bandWordSize(f.band.word), 0.04), ctx).toBeLessThanOrEqual(93);
			f.counts?.lines.forEach((l) => expect(fonts.advance(l, 700, 21), ctx).toBeLessThanOrEqual(118));
		}
	});
});
