import { describe, expect, it } from "vitest";
import { formatClock } from "../../src/core/format";
import type { DerivedThread } from "../../src/core/types";
import {
	armedFace, BLANK, controlFace, flashFace, liveFace, projectFace, promptFace, statusFace, targetFace, threadFace,
} from "../../src/render/faces";

const now = Date.parse("2026-12-03T12:00:00Z");
const thread = (o: Partial<DerivedThread> = {}): DerivedThread => ({
	id: "t1", openId: "t1", projectId: "p1", projectTitle: "atlas", title: "Window ordering", state: "APPROVE", bucket: 1,
	since: "2026-12-03T11:54:00Z", blinks: true, seen: false, usageLimitResetAt: null, badge: "C", pinned: false,
	updatedAt: "2026-12-03T11:54:00Z", activeRunId: null, openedAt: null, listed: true, fresh: false, shown: true, counted: true, ...o,
});
const opts = { selected: false, now, blink: true, animate: true, drawIn: false };

describe("threadFace", () => {
	it("APPROVE band, blink, badge, age", () => {
		const f = threadFace(thread(), opts);
		expect(f.band).toMatchObject({ word: "APPROVE", bg: "#FF9F43", fg: "#1C1105", symbol: "alert" });
		expect(f.anim).toBe("blink");
		expect(f.badge).toBe("C");
		expect(f.footer?.text).toBe("6m");
		expect(f.lines).toMatchObject({ top: "atlas", bottom: "Window o…", topColor: "#F2F4F8", bottomColor: "#B8C0CE" });
	});
	it("blink off gives anim null", () => {
		expect(threadFace(thread(), { ...opts, blink: false }).anim).toBeNull();
		expect(threadFace(thread({ blinks: false }), opts).anim).toBeNull();
	});
	it("WORKING dims lines and ripples; animate off gives null", () => {
		const f = threadFace(thread({ state: "WORKING", blinks: false }), opts);
		expect(f.lines).toMatchObject({ topColor: "#9AA2B1", bottomColor: "#7E8796" });
		expect(f.anim).toBe("ripple");
		expect(f.band?.symbol).toBe("dots");
		expect(threadFace(thread({ state: "WORKING", blinks: false }), { ...opts, animate: false }).anim).toBeNull();
	});
	it("IDLE has a rule, idle border, dim lines", () => {
		const f = threadFace(thread({ state: "IDLE", blinks: false }), opts);
		expect(f.band).toMatchObject({ bg: null, fg: "#8B93A3", rule: true });
		expect(f.border).toBe("#3A4150");
		expect(f.lines?.topColor).toBe("#9AA2B1");
	});
	it("fresh IDLE has a filled light band, brighter border and full-strength lines", () => {
		const f = threadFace(thread({ state: "IDLE", blinks: false, fresh: true }), opts);
		expect(f.band).toMatchObject({ word: "IDLE", symbol: "moon", bg: "#C3CAD6", fg: "#0B0D11", rule: false });
		expect(f.border).toBe("#8B93A3");
		expect(f.lines).toMatchObject({ topColor: "#F2F4F8", bottomColor: "#B8C0CE" });
		expect(threadFace(thread({ state: "IDLE", blinks: false, fresh: true }), { ...opts, selected: true }).border).toBe("#E6E9EF");
	});
	it("FAILED unseen vs seen", () => {
		const a = threadFace(thread({ state: "FAILED", blinks: false }), opts);
		expect(a.border).toBe("#7A2E2E");
		expect(a.band).toMatchObject({ bg: "#3A1717", fg: "#FF8A8A" });
		expect(a.band?.opacity).toBeUndefined();
		const s = threadFace(thread({ state: "FAILED", blinks: false, seen: true }), opts);
		expect(s.band?.opacity).toBe(0.55);
		expect(s.border).toBe("#3A4150");
		expect(s.lines?.topColor).toBe("#9AA2B1");
	});
	it("usage-limit FAILED shows the reset clock only while in the future", () => {
		const reset = "2026-12-03T15:30:00Z";
		expect(threadFace(thread({ state: "FAILED", blinks: false, usageLimitResetAt: reset }), opts).footer?.text).toBe(formatClock(reset));
		expect(threadFace(thread({ state: "FAILED", blinks: false, usageLimitResetAt: "2026-12-03T10:00:00Z" }), opts).footer?.text).toBe("6m");
	});
	it("selected border, drawIn for DONE", () => {
		expect(threadFace(thread(), { ...opts, selected: true }).border).toBe("#E6E9EF");
		const d = thread({ state: "DONE", blinks: false });
		expect(threadFace(d, { ...opts, drawIn: true }).anim).toBe("drawIn");
		expect(threadFace(d, opts).anim).toBeNull();
		expect(threadFace(d, opts).band).toMatchObject({ bg: "#5AB8FF", fg: "#04131F" });
	});
	it("badge letter is carried and empty badge omitted", () => {
		expect(threadFace(thread({ badge: "X" }), opts).badge).toBe("X");
		expect(threadFace(thread({ badge: "" }), opts).badge).toBeUndefined();
	});
});

describe("other faces", () => {
	it("projectFace shows count and top state", () => {
		const f = projectFace({ projectId: "p1", title: "atlas", count: 3, top: thread() }, { now, blink: true, animate: true });
		expect(f.lines?.bottom).toBe("3 threads");
		expect(f.band?.word).toBe("APPROVE");
	});
	it("statusFace copy", () => {
		expect(statusFace("OFFLINE")).toMatchObject({ border: "#7A2E2E", lines: { top: "T3 Code", bottom: "closed" }, footer: { text: "open it" } });
		expect(statusFace("UPDATE", "2").footer?.text).toBe("needs 2");
		expect(statusFace("SIGN IN").footer?.text).toBe("settings");
		expect(statusFace("STALE", "45s")).toMatchObject({ border: "#5C4A1E", footer: { text: "45s" } });
		const t3 = statusFace("T3");
		expect(t3.big?.symbol).toBe("plus");
		expect(t3.footer?.text).toBe("none yet");
	});
	it("controlFace borders and colours", () => {
		expect(controlFace("NEXT", "atlas").border).toBe("#7A4A1E");
		expect(controlFace("NEXT", "atlas").big?.color).toBe("#FF9F43");
		expect(controlFace("CLEAR", "nobody").border).toBe("#2A5C44");
		expect(controlFace("BACK", "").border).toBe("#9CC4FF");
		expect(controlFace("ALL", "atlas").border).toBe("#9CC4FF");
		expect(controlFace("PROJECTS", "").border).toBe("#23262D");
		expect(controlFace("STOP", "").big?.symbol).toBe("stop");
		expect(controlFace("MORE", "page 1/2").big?.symbol).toBe("more");
		expect(controlFace("CLEAR", "nobody", { bounce: true }).anim).toBe("bounce");
	});
	it("armedFace is fully orange with ink footer and bar", () => {
		const f = armedFace("atlas", 0.67);
		expect(f).toMatchObject({ fill: "#FF9F43", border: "#FF9F43", bar: 0.67, anim: null });
		expect(f.footer).toEqual({ text: "to atlas", color: "#1C1105" });
	});
	it("flashFace colours", () => {
		expect(flashFace("REFUSED", "changed")).toMatchObject({ border: "#7A2E2E", band: { bg: "#3A1717", fg: "#FF8A8A" } });
		const s = flashFace("SENT", "atlas");
		expect(s).toMatchObject({ border: "#23262D", band: { word: "SENT", bg: null, fg: "#5AB8FF", symbol: "check" }, big: { symbol: "check", color: "#5AB8FF" } });
		expect(flashFace("QUEUED", "x").big?.symbol).toBe("clock");
	});
	it("liveFace, promptFace, targetFace, BLANK", () => {
		expect(liveFace(["3 waiting", "2 done", "3 working"]).counts?.colors).toEqual(["#FFB877", "#8FCBFF", "#9AA2B1"]);
		expect(liveFace(null, "STALE").band?.word).toBe("STALE");
		expect(liveFace(null).counts).toBeUndefined();
		const p = promptFace("Run tests", "atlas");
		expect(p.band).toMatchObject({ word: "PROMPT", symbol: "lines" });
		expect(p.lines).toMatchObject({ top: "Run tests", bottom: "to atlas" });
		const tg = targetFace(thread(), now);
		expect(tg).toMatchObject({ border: "#E6E9EF", band: { word: "TARGET", symbol: "target" } });
		expect(targetFace(null, now).lines).toMatchObject({ top: "nobody", bottom: "pick one" });
		expect(BLANK.band).toBeNull();
	});
});
