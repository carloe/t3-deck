import { beforeEach, describe, expect, it } from "vitest";
import type { ConnectionStatus } from "../../src/backend/backend.js";
import type { T3Thread } from "../../src/backend/t3/wire.js";
import { DeckController, type KeyTarget } from "../../src/core/deck-controller.js";
import type { ShellState } from "../../src/core/shell-store.js";
import type { KeyFace } from "../../src/render/face.js";
import { BLANK } from "../../src/render/faces.js";
import { type GlobalSettings, parseGlobal } from "../../src/settings.js";
import { threadRow } from "../helpers/fixtures.js";

// ---- fixture-derived rows -------------------------------------------------------------------

const T0 = Date.parse("2026-12-04T12:00:00Z");
const ago = (min: number): string => new Date(T0 - min * 60_000).toISOString();
const BASE = threadRow();

type Kind = "IDLE" | "WORKING" | "DONE" | "APPROVE" | "ASK" | "FAILED";

/** A recorded thread row turned into the given state; unsettled, listed lineage, never visited. */
function row(id: string, kind: Kind, o: { project?: string; min?: number; extra?: Partial<T3Thread> } = {}): T3Thread {
	const min = o.min ?? 1;
	const t: T3Thread = {
		...structuredClone(BASE),
		id,
		projectId: o.project ?? "p1",
		title: id,
		providerInstanceId: "claudeAgent",
		status: "idle",
		activeRunId: null,
		pendingRuntimeRequest: null,
		opens: null,
		lastError: null,
		usageLimitResetAt: null,
		latestRunStartedAt: null,
		latestRunCompletedAt: null,
		lastVisitedAt: null,
		settledAt: null,
		settledOverride: null,
		snoozedUntil: null,
		pinnedAt: null,
		archivedAt: null,
		deletedAt: null,
		updatedAt: ago(min),
		lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: id },
	};
	switch (kind) {
		case "WORKING":
			Object.assign(t, { status: "running", activeRunId: `run-${id}`, latestRunStartedAt: ago(min) });
			break;
		case "DONE":
			Object.assign(t, { latestRunStartedAt: ago(min + 5), latestRunCompletedAt: ago(min) });
			break;
		case "APPROVE":
		case "ASK":
			Object.assign(t, {
				status: "running",
				activeRunId: `run-${id}`,
				latestRunStartedAt: ago(min + 5),
				pendingRuntimeRequest: { id: `req-${id}`, kind: kind === "APPROVE" ? "command" : "user_input", createdAt: ago(min), blocking: true },
			});
			break;
		case "FAILED":
			Object.assign(t, { status: "failed", latestRunCompletedAt: ago(min) });
			break;
	}
	return { ...t, ...o.extra };
}

const PROJECTS: Record<string, string> = { p1: "alpha", p2: "beta", p3: "gamma" };

function shell(rows: T3Thread[]): ShellState {
	return {
		threads: new Map(rows.map((r) => [r.id, r])),
		projects: new Map(Object.entries(PROJECTS).map(([id, title]) => [id, { id, title }])),
		lastSequence: 1,
		hasSnapshot: true,
	};
}

// ---- harness --------------------------------------------------------------------------------

let now = T0;
const slot = (position: number): KeyTarget => ({ kind: "slot", position });
const NEXT_ALL: KeyTarget = { kind: "next", scope: "all" };
const NEXT_APPROVALS: KeyTarget = { kind: "next", scope: "approvals" };
const PROJECTS_KEY: KeyTarget = { kind: "projects" };
const STOP: KeyTarget = { kind: "stop" };
const PROMPTS: KeyTarget = { kind: "prompts" };
const LIVE: KeyTarget = { kind: "live" };
const LIVE_STATUS: ConnectionStatus = { kind: "live" };

function settings(o: Partial<GlobalSettings> = {}): GlobalSettings {
	return { ...parseGlobal({}), showIdle: true, ...o };
}

function make(rows: T3Thread[], o: { settings?: Partial<GlobalSettings>; refuseWorking?: boolean; status?: ConnectionStatus } = {}): DeckController {
	const c = new DeckController({ now: () => now, refuseWorking: o.refuseWorking ?? false });
	c.setSettings(settings(o.settings));
	c.setStatus(o.status ?? LIVE_STATUS);
	c.setShell(shell(rows));
	return c;
}

function advance(c: DeckController, ms: number): void {
	const end = now + ms;
	while (now + 250 <= end) {
		now += 250;
		c.tick();
	}
	now = end;
	c.tick();
}

const word = (f: KeyFace): string | undefined => f.band?.word;
const footer = (f: KeyFace): string | undefined => f.footer?.text;
const slotWords = (c: DeckController, n = 10): Array<string | undefined> => Array.from({ length: n }, (_, i) => word(c.face(slot(i))));
const slotTitles = (c: DeckController, n = 10): Array<string | undefined> => Array.from({ length: n }, (_, i) => c.face(slot(i)).lines?.bottom);

beforeEach(() => {
	now = T0;
});

// ---- home -----------------------------------------------------------------------------------

describe("home", () => {
	it("home shows threads in slots by attention order", () => {
		const c = make([row("idle", "IDLE"), row("work", "WORKING"), row("done", "DONE"), row("fail", "FAILED"), row("appr", "APPROVE")]);
		expect(slotWords(c, 6)).toEqual(["APPROVE", "FAILED", "DONE", "WORKING", "IDLE", undefined]);
		expect(slotTitles(c, 5)).toEqual(["appr", "fail", "done", "work", "idle"]);
		expect(c.face(slot(5))).toEqual(BLANK);
	});

	it("footers show the time in state with formatAge", () => {
		const c = make([row("w", "WORKING", { min: 3 })]);
		expect(footer(c.face(slot(0)))).toBe("3m");
		advance(c, 60_000);
		expect(footer(c.face(slot(0)))).toBe("4m");
	});

	it("positions 10-14 are blank", () => {
		const c = make([row("a", "APPROVE")]);
		for (const p of [10, 11, 12, 13, 14]) expect(c.face(slot(p))).toEqual(BLANK);
	});

	it("10 threads fill all ten slots without MORE", () => {
		const rows = Array.from({ length: 10 }, (_, i) => row(`t${i}`, "IDLE", { min: i + 1 }));
		const c = make(rows);
		expect(slotTitles(c)).toEqual(rows.map((r) => r.id));
	});

	it("10th slot shows MORE with page 1/2 when there are 11", () => {
		const rows = Array.from({ length: 11 }, (_, i) => row(`t${i}`, "IDLE", { min: i + 1 }));
		const c = make(rows);
		const more = c.face(slot(9));
		expect(word(more)).toBe("MORE");
		expect(footer(more)).toBe("page 1/2");
		expect(slotTitles(c, 9)).toEqual(rows.slice(0, 9).map((r) => r.id));
	});

	it("MORE press pages and wraps", () => {
		const rows = Array.from({ length: 11 }, (_, i) => row(`t${i}`, "IDLE", { min: i + 1 }));
		const c = make(rows);
		expect(c.press(slot(9))).toEqual([]);
		expect(footer(c.face(slot(9)))).toBe("page 2/2");
		expect(slotTitles(c, 2)).toEqual(["t9", "t10"]);
		expect(c.face(slot(2))).toEqual(BLANK);
		c.press(slot(9));
		expect(footer(c.face(slot(9)))).toBe("page 1/2");
		expect(c.face(slot(0)).lines?.bottom).toBe("t0");
	});

	it("page resets to 1 when the list shrinks below it", () => {
		const rows = Array.from({ length: 11 }, (_, i) => row(`t${i}`, "IDLE", { min: i + 1 }));
		const c = make(rows);
		c.press(slot(9));
		c.setShell(shell(rows.slice(0, 5)));
		expect(slotTitles(c, 5)).toEqual(["t0", "t1", "t2", "t3", "t4"]);
		c.setShell(shell(rows));
		expect(footer(c.face(slot(9)))).toBe("page 1/2");
	});

	it("keys keep their slot while their bucket is unchanged (sticky on setShell)", () => {
		const c = make([row("a", "WORKING", { min: 5 }), row("b", "WORKING", { min: 3 })]);
		expect(slotTitles(c, 2)).toEqual(["b", "a"]);
		// "a" restarts (now newest start): order flips, but both stay WORKING, so keys don't move.
		c.setShell(shell([row("a", "WORKING", { min: 1 }), row("b", "WORKING", { min: 3 })]));
		expect(slotTitles(c, 2)).toEqual(["b", "a"]);
	});

	it("a thread keeps its key when its state changes, even next to a hole", () => {
		const c = make([row("nzb", "WORKING", { min: 13 }), row("old", "WORKING", { min: 9 }), row("sw", "WORKING", { min: 5 })]);
		expect(slotTitles(c, 3)).toEqual(["sw", "old", "nzb"]);
		// "old" is settled: its key goes blank and stays a hole.
		c.setShell(shell([row("nzb", "WORKING", { min: 13 }), row("old", "WORKING", { min: 9, extra: { settledAt: ago(0), settledOverride: "settled" } }), row("sw", "WORKING", { min: 5 })]));
		advance(c, 5000);
		expect(slotTitles(c, 3)).toEqual(["sw", undefined, "nzb"]);
		// "nzb" finishes: it turns DONE where it is, instead of jumping into the hole.
		c.setShell(shell([row("nzb", "DONE", { min: 0 }), row("sw", "WORKING", { min: 5 })]));
		expect(slotTitles(c, 3)).toEqual(["sw", undefined, "nzb"]);
		expect(word(c.face(slot(2)))).toBe("DONE");
		// A new thread fills the hole.
		c.setShell(shell([row("nzb", "DONE", { min: 0 }), row("sw", "WORKING", { min: 5 }), row("new", "IDLE")]));
		expect(slotTitles(c, 3)).toEqual(["sw", "new", "nzb"]);
	});

	it("a settled thread's key says SETTLED for 3 s, then goes blank", () => {
		const c = make([row("a", "IDLE"), row("b", "IDLE", { min: 2 })]);
		expect(slotTitles(c, 2)).toEqual(["a", "b"]);
		c.setShell(shell([row("a", "IDLE", { extra: { settledAt: ago(0), settledOverride: "settled" } }), row("b", "IDLE", { min: 2 })]));
		expect(word(c.face(slot(0)))).toBe("SETTLED");
		expect(c.face(slot(0)).lines?.bottom).toBe("a");
		expect(c.press(slot(0))).toEqual([]);
		advance(c, 2900);
		expect(word(c.face(slot(0)))).toBe("SETTLED");
		advance(c, 200);
		expect(c.face(slot(0))).toEqual(BLANK);
		expect(slotTitles(c, 2)).toEqual([undefined, "b"]);
	});

	it("snoozed, archived and removed threads say why their key emptied", () => {
		const c = make([row("s", "IDLE"), row("a", "IDLE", { min: 2 }), row("r", "IDLE", { min: 3 })]);
		c.setShell(shell([row("s", "IDLE", { extra: { snoozedUntil: new Date(T0 + 3_600_000).toISOString() } }), row("a", "IDLE", { min: 2, extra: { archivedAt: ago(0) } })]));
		expect(slotWords(c, 3)).toEqual(["SNOOZED", "ARCHIVED", "REMOVED"]);
	});

	describe("a snoozed thread's key", () => {
		const until = (min: number) => ({ snoozedUntil: new Date(T0 + min * 60_000).toISOString() });

		it("keeps saying SNOOZED with the thread's name, not only for 3 s", () => {
			const c = make([row("s", "IDLE"), row("b", "IDLE", { min: 2 })]);
			c.setShell(shell([row("s", "IDLE", { extra: until(60) }), row("b", "IDLE", { min: 2 })]));
			advance(c, 10 * 60_000);
			expect(word(c.face(slot(0)))).toBe("SNOOZED");
			expect(c.face(slot(0)).lines?.bottom).toBe("s");
			expect(c.homeSlots()).toEqual({ "1": "b" });
		});

		it("is left alone while a blank key is free for a newcomer", () => {
			const c = make([row("s", "IDLE"), row("b", "IDLE", { min: 2 })]);
			c.setShell(shell([row("s", "IDLE", { extra: until(60) }), row("b", "IDLE", { min: 2 })]));
			c.setShell(shell([row("s", "IDLE", { extra: until(60) }), row("b", "IDLE", { min: 2 }), row("n", "APPROVE")]));
			expect(slotTitles(c, 3)).toEqual(["s", "b", "n"]);
			expect(word(c.face(slot(0)))).toBe("SNOOZED");
		});

		it("gets its thread back when the snooze ends", () => {
			const c = make([row("s", "IDLE"), row("b", "IDLE", { min: 2 })]);
			c.setShell(shell([row("s", "IDLE", { extra: until(5) }), row("b", "IDLE", { min: 2 }), row("n", "APPROVE")]));
			expect(slotTitles(c, 3)).toEqual(["s", "b", "n"]);
			advance(c, 5 * 60_000 + 1000);
			expect(slotWords(c, 3)).toEqual(["IDLE", "IDLE", "APPROVE"]);
			expect(slotTitles(c, 3)).toEqual(["s", "b", "n"]);
		});

		it("is let go when a project filter starts a new board", () => {
			const c = make([row("s", "IDLE"), row("b", "IDLE", { min: 2 })]);
			c.setShell(shell([row("s", "IDLE", { extra: until(60) }), row("b", "IDLE", { min: 2 })]));
			c.press(PROJECTS_KEY);
			c.press(slot(0));
			expect(slotTitles(c, 2)).toEqual(["b", undefined]);
		});

		it("survives a trip to the prompts page", () => {
			const c = make([row("s", "IDLE"), row("b", "IDLE", { min: 2 })]);
			c.setShell(shell([row("s", "IDLE", { extra: until(60) }), row("b", "IDLE", { min: 2 })]));
			c.press(PROMPTS);
			c.press(slot(9));
			expect(word(c.face(slot(0)))).toBe("SNOOZED");
		});

		it("says ARCHIVED for 3 s, then goes blank, if the snoozed thread is archived", () => {
			const c = make([row("s", "IDLE"), row("b", "IDLE", { min: 2 })]);
			c.setShell(shell([row("s", "IDLE", { extra: until(60) }), row("b", "IDLE", { min: 2 })]));
			advance(c, 60_000);
			c.setShell(shell([row("s", "IDLE", { extra: { ...until(60), archivedAt: ago(0) } }), row("b", "IDLE", { min: 2 })]));
			expect(word(c.face(slot(0)))).toBe("ARCHIVED");
			advance(c, 3100);
			expect(c.face(slot(0))).toEqual(BLANK);
		});
	});

	it("no gone flash when a thread is only hidden by a setting, paged out, or its key is refilled at once", () => {
		const c = make([row("w", "WORKING"), row("i", "IDLE", { min: 2 })]);
		c.setSettings(settings({ showWorking: false }));
		expect(c.face(slot(0))).toEqual(BLANK);
		// Refilled in the same update: the newcomer shows, not the flash.
		const d = make([row("a", "IDLE")]);
		d.setShell(shell([row("a", "IDLE", { extra: { settledAt: ago(0), settledOverride: "settled" } }), row("n", "IDLE")]));
		expect(slotTitles(d, 1)).toEqual(["n"]);
		expect(word(d.face(slot(0)))).toBe("IDLE");
	});

	it("a gone flash gives way when a new thread takes the key", () => {
		const c = make([row("a", "IDLE")]);
		c.setShell(shell([]));
		expect(word(c.face(slot(0)))).toBe("REMOVED");
		c.setShell(shell([row("n", "IDLE")]));
		expect(slotTitles(c, 1)).toEqual(["n"]);
	});

	it("restores the saved home keys after a restart; newcomers fill the holes", () => {
		const c = make([row("sw", "WORKING"), row("nzb", "WORKING", { min: 9 }), row("new", "IDLE")], { settings: { slots: { "0": "nzb", "2": "sw" } } });
		expect(slotTitles(c, 3)).toEqual(["nzb", "new", "sw"]);
	});

	it("saved keys whose thread is gone come back blank, without a gone face", () => {
		const c = make([row("sw", "WORKING")], { settings: { slots: { "0": "gone", "2": "sw" } } });
		expect(c.face(slot(0))).toEqual(BLANK);
		expect(slotTitles(c, 3)).toEqual([undefined, undefined, "sw"]);
	});

	it("saved keys only seed the first snapshot; later settings don't move keys", () => {
		const c = make([row("a", "IDLE"), row("b", "IDLE", { min: 2 })]);
		c.setSettings(settings({ slots: { "0": "b", "1": "a" } }));
		expect(slotTitles(c, 2)).toEqual(["a", "b"]);
	});

	it("homeSlots reports the home page's keys, and null while filtered, paged or before data", () => {
		const c = new DeckController({ now: () => now, refuseWorking: false });
		c.setSettings(settings());
		c.setStatus(LIVE_STATUS);
		expect(c.homeSlots()).toBeNull();
		c.setShell(shell([row("a", "IDLE"), row("b", "IDLE", { min: 2, project: "p2" })]));
		expect(c.homeSlots()).toEqual({ "0": "a", "1": "b" });
		c.press(PROJECTS_KEY);
		expect(c.homeSlots()).toEqual({ "0": "a", "1": "b" });
		c.press(slot(0));
		expect(c.homeSlots()).toBeNull();
	});

	it("a just-finished IDLE thread stands out, then fades after the configured minutes", () => {
		const r = row("i", "IDLE", { extra: { latestRunCompletedAt: ago(1), lastVisitedAt: ago(0) } });
		const c = make([r], { settings: { freshIdleMinutes: 15 } });
		expect(c.face(slot(0)).band?.bg).toBe("#C3CAD6");
		advance(c, 13 * 60_000);
		expect(c.face(slot(0)).band?.bg).toBe("#C3CAD6");
		advance(c, 2 * 60_000);
		expect(c.face(slot(0)).band?.bg).toBeNull();
	});

	it("a blank slot press does nothing", () => {
		const c = make([row("a", "IDLE")]);
		expect(c.press(slot(4))).toEqual([]);
	});

	it("slot press opens the thread, selects it and moves the Next cursor to it", () => {
		const c = make([row("a1", "APPROVE", { min: 9 }), row("a2", "APPROVE", { min: 5 }), row("a3", "APPROVE", { min: 1 })]);
		expect(footer(c.face(NEXT_ALL))).toBe("alpha");
		expect(c.press(slot(1))).toEqual([{ type: "open", threadId: "a2" }]);
		expect(c.face(slot(1)).border).toBe("#E6E9EF");
		expect(c.face(slot(0)).border).not.toBe("#E6E9EF");
		// Next continues after a2.
		expect(c.press(NEXT_ALL)).toEqual([{ type: "open", threadId: "a3" }]);
	});

	it("selection is cleared when the selected thread disappears", () => {
		const c = make([row("a", "IDLE"), row("b", "IDLE", { min: 2 })]);
		c.press(slot(0));
		c.setShell(shell([row("b", "IDLE", { min: 2 })]));
		c.press(PROMPTS);
		expect(c.face(slot(9)).lines?.top).toBe("nobody");
	});

	it("DONE check draws in for 450 ms when a visible thread first enters DONE", () => {
		const c = make([row("x", "WORKING")]);
		expect(c.face(slot(0)).anim).toBe("ripple");
		c.setShell(shell([row("x", "DONE")]));
		expect(c.face(slot(0)).anim).toBe("drawIn");
		advance(c, 250);
		expect(c.face(slot(0)).anim).toBe("drawIn");
		advance(c, 250);
		expect(c.face(slot(0)).anim).toBeNull();
	});

	it("threads already DONE at the first snapshot don't draw in", () => {
		const c = make([row("x", "DONE")]);
		expect(c.face(slot(0)).anim).toBeNull();
	});

	it("blink setting off removes blink anim", () => {
		const on = make([row("a", "APPROVE")]);
		expect(on.face(slot(0)).anim).toBe("blink");
		const off = make([row("a", "APPROVE")], { settings: { blink: false } });
		expect(off.face(slot(0)).anim).toBeNull();
	});

	it("animate-working setting off removes the ripple", () => {
		const c = make([row("w", "WORKING")], { settings: { animateWorking: false } });
		expect(c.face(slot(0)).anim).toBeNull();
	});

	it("hidden (settled) threads stay off the slots", () => {
		const c = make([row("s", "IDLE", { extra: { settledAt: ago(1), settledOverride: "settled" } }), row("v", "IDLE")]);
		expect(slotTitles(c, 2)).toEqual(["v", undefined]);
	});

	it("replaying approval.jsonl makes the thread's slot blink and NEXT point at it (fixture rows until the recording exists)", () => {
		// approval.jsonl is recorded in the live session with Carlo; until then the shell is built from the
		// recorded initial.jsonl row turned into an unsettled APPROVE thread (command request, listed lineage).
		const base = threadRow();
		const approval = threadRow({
			id: "import:claudeAgent:approval",
			title: "Run the build",
			projectId: base.projectId,
			status: "running",
			activeRunId: "run-1",
			settledAt: null,
			settledOverride: null,
			snoozedUntil: null,
			archivedAt: null,
			deletedAt: null,
			pendingRuntimeRequest: { id: "req-1", kind: "command", createdAt: ago(2), blocking: true },
			lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: "import:claudeAgent:approval" },
		});
		const settledIdle = threadRow({ id: "import:claudeAgent:old", settledAt: ago(60), settledOverride: "settled" });
		const c = new DeckController({ now: () => now, refuseWorking: false });
		c.setSettings(parseGlobal({}));
		c.setStatus(LIVE_STATUS);
		c.setShell({
			threads: new Map([approval, settledIdle].map((t) => [t.id, t])),
			projects: new Map([[base.projectId, { id: base.projectId, title: "herdr-deck" }]]),
			lastSequence: 9355,
			hasSnapshot: true,
		});
		const f = c.face(slot(0));
		expect(word(f)).toBe("APPROVE");
		expect(f.anim).toBe("blink");
		expect(c.face(slot(1))).toEqual(BLANK);
		expect(word(c.face(NEXT_ALL))).toBe("NEXT");
		expect(footer(c.face(NEXT_ALL))).toBe("herdr-d…");
		expect(c.press(NEXT_APPROVALS)).toEqual([{ type: "open", threadId: "import:claudeAgent:approval" }]);
	});
});

// ---- projects -------------------------------------------------------------------------------

describe("projects", () => {
	const rows = () => [
		row("a1", "IDLE", { project: "p1", min: 1 }),
		row("a2", "IDLE", { project: "p1", min: 2 }),
		row("b1", "APPROVE", { project: "p2", min: 30 }),
		row("b2", "WORKING", { project: "p2", min: 4 }),
	];

	it("Projects key footer shows the project count on home", () => {
		const c = make(rows());
		expect(word(c.face(PROJECTS_KEY))).toBe("PROJECTS");
		expect(footer(c.face(PROJECTS_KEY))).toBe("2");
	});

	it("projects are ordered by their most urgent thread", () => {
		const c = make(rows());
		c.press(PROJECTS_KEY);
		expect(c.face(slot(0)).lines?.top).toBe("beta");
		expect(word(c.face(slot(0)))).toBe("APPROVE");
		expect(c.face(slot(0)).lines?.bottom).toBe("2 threads");
		expect(c.face(slot(1)).lines?.top).toBe("alpha");
		expect(c.face(slot(2))).toEqual(BLANK);
	});

	it("Projects → list → tap filters → ALL clears", () => {
		const c = make(rows());
		expect(c.press(PROJECTS_KEY)).toEqual([]);
		expect(word(c.face(PROJECTS_KEY))).toBe("BACK");
		expect(footer(c.face(PROJECTS_KEY))).toBe("home");
		expect(c.press(slot(1))).toEqual([]); // alpha
		expect(word(c.face(PROJECTS_KEY))).toBe("ALL");
		expect(footer(c.face(PROJECTS_KEY))).toBe("alpha");
		expect(slotTitles(c, 3)).toEqual(["a1", "a2", undefined]);
		c.press(PROJECTS_KEY);
		expect(word(c.face(PROJECTS_KEY))).toBe("PROJECTS");
		expect(slotTitles(c, 5)).toEqual(["b1", "b2", "a1", "a2", undefined]);
	});

	it("ALL footer is the filter name cut to 8", () => {
		const c = make([row("x", "IDLE", { project: "p9" })]);
		c.setShell({ ...shell([row("x", "IDLE", { project: "p9" })]), projects: new Map([["p9", { id: "p9", title: "a-very-long-name" }]]) });
		c.press(PROJECTS_KEY);
		c.press(slot(0));
		expect(footer(c.face(PROJECTS_KEY))).toBe("a-very-…");
	});

	it("BACK returns home keeping the filter", () => {
		const c = make(rows());
		c.press(PROJECTS_KEY);
		c.press(PROJECTS_KEY); // BACK, no filter set
		expect(word(c.face(PROJECTS_KEY))).toBe("PROJECTS");
		expect(slotTitles(c, 4)).toEqual(["b1", "b2", "a1", "a2"]);
		// With a filter on, leaving another page via its BACK keeps it.
		c.press(PROJECTS_KEY);
		c.press(slot(1)); // alpha
		c.press(PROMPTS);
		expect(word(c.face(PROMPTS))).toBe("BACK");
		c.press(PROMPTS);
		expect(word(c.face(PROJECTS_KEY))).toBe("ALL");
		expect(slotTitles(c, 3)).toEqual(["a1", "a2", undefined]);
	});

	it("a blank project key press does nothing", () => {
		const c = make(rows());
		c.press(PROJECTS_KEY);
		expect(c.press(slot(5))).toEqual([]);
		expect(word(c.face(PROJECTS_KEY))).toBe("BACK");
	});

	it("the project filter applies to slots only, not NEXT or LIVE", () => {
		const c = make(rows());
		c.press(PROJECTS_KEY);
		c.press(slot(1)); // alpha: no one waiting there
		expect(word(c.face(NEXT_ALL))).toBe("NEXT");
		expect(footer(c.face(NEXT_ALL))).toBe("beta");
		expect(c.face(LIVE).counts?.lines).toEqual(["1 waiting", "0 done", "1 working"]);
		expect(c.press(NEXT_ALL)).toEqual([{ type: "open", threadId: "b1" }]);
	});

	it("the filter drops when its project has no shown threads left", () => {
		const c = make(rows());
		c.press(PROJECTS_KEY);
		c.press(slot(1)); // alpha
		c.setShell(shell(rows().filter((r) => r.projectId !== "p1")));
		expect(word(c.face(PROJECTS_KEY))).toBe("PROJECTS");
		expect(slotTitles(c, 2)).toEqual(["b1", "b2"]);
	});
});

// ---- prompts --------------------------------------------------------------------------------

describe("prompts", () => {
	const PROMPT_TEXT = ["continue", "", "run the tests", "commit", "explain", "summarise", "fix lint", "  ", "push", "rebase", "review", "eleven"].join("\n");
	const opts = { settings: { prompts: PROMPT_TEXT } };

	it("Prompts key footer is empty on home and home on the page", () => {
		const c = make([row("i", "IDLE")], opts);
		expect(word(c.face(PROMPTS))).toBe("PROMPTS");
		expect(footer(c.face(PROMPTS))).toBe("");
		c.press(PROMPTS);
		expect(word(c.face(PROMPTS))).toBe("BACK");
		expect(footer(c.face(PROMPTS))).toBe("home");
		c.press(PROMPTS);
		expect(word(c.face(PROMPTS))).toBe("PROMPTS");
	});

	it("Prompts page: 9 prompts + TARGET", () => {
		const c = make([row("i", "IDLE", { project: "p2" })], opts);
		c.press(slot(0));
		c.press(PROMPTS);
		const texts = Array.from({ length: 9 }, (_, i) => c.face(slot(i)).lines?.top);
		expect(texts).toEqual(["continue", "run the …", "commit", "explain", "summarise", "fix lint", "push", "rebase", "review"]);
		expect(word(c.face(slot(0)))).toBe("PROMPT");
		expect(c.face(slot(0)).lines?.bottom).toBe("to beta");
		const target = c.face(slot(9));
		expect(word(target)).toBe("TARGET");
		expect(target.lines?.top).toBe("beta");
		expect(target.lines?.bottom).toBe("i");
	});

	it("fewer prompts leave the rest of the page blank", () => {
		const c = make([row("i", "IDLE")], { settings: { prompts: "one\ntwo" } });
		c.press(PROMPTS);
		expect(word(c.face(slot(1)))).toBe("PROMPT");
		expect(c.face(slot(2))).toEqual(BLANK);
		expect(c.press(slot(2))).toEqual([]);
	});

	it("without a selection prompts show their text and TARGET says nobody / pick one", () => {
		const c = make([row("i", "IDLE")], opts);
		c.press(PROMPTS);
		expect(c.face(slot(0)).lines?.top).toBe("continue");
		expect(c.face(slot(0)).lines?.bottom).toBe("");
		expect(c.face(slot(9)).lines).toMatchObject({ top: "nobody", bottom: "pick one" });
	});

	it("TARGET press returns home", () => {
		const c = make([row("i", "IDLE")], opts);
		c.press(PROMPTS);
		expect(c.press(slot(9))).toEqual([]);
		expect(word(c.face(PROMPTS))).toBe("PROMPTS");
	});

	it("prompt press on an idle selected thread → prompt effect mode start, then SENT flash for 1.5 s, then home", () => {
		const c = make([row("i", "IDLE")], opts);
		c.press(slot(0));
		c.press(PROMPTS);
		const fx = c.press(slot(2));
		expect(fx).toEqual([{ type: "prompt", threadId: "i", text: "commit", mode: "start" }]);
		expect(c.commandDone("prompt", slot(2), { ok: true }, "start")).toEqual([]);
		expect(word(c.face(slot(2)))).toBe("SENT");
		advance(c, 1250);
		expect(word(c.face(slot(2)))).toBe("SENT");
		expect(word(c.face(PROMPTS))).toBe("BACK");
		advance(c, 250);
		expect(word(c.face(PROMPTS))).toBe("PROMPTS");
		expect(word(c.face(slot(2)))).not.toBe("SENT");
		expect(word(c.face(slot(0)))).toBe("IDLE");
	});

	it("prompt press on WORKING → mode queue → QUEUED", () => {
		const c = make([row("w", "WORKING")], opts);
		c.press(slot(0));
		c.press(PROMPTS);
		expect(c.press(slot(0))).toEqual([{ type: "prompt", threadId: "w", text: "continue", mode: "queue" }]);
		c.commandDone("prompt", slot(0), { ok: true }, "queue");
		expect(word(c.face(slot(0)))).toBe("QUEUED");
		advance(c, 1500);
		expect(word(c.face(PROMPTS))).toBe("PROMPTS");
	});

	it("prompt press on WORKING with refuseWorking → REFUSED \"working\"", () => {
		const c = make([row("w", "WORKING")], { ...opts, refuseWorking: true });
		c.press(slot(0));
		c.press(PROMPTS);
		expect(c.press(slot(0))).toEqual([{ type: "alert" }]);
		expect(word(c.face(slot(0)))).toBe("REFUSED");
		expect(footer(c.face(slot(0)))).toBe("working");
	});

	it("prompt press on APPROVE → REFUSED \"approve\" + alert, stays on page", () => {
		const c = make([row("a", "APPROVE")], opts);
		c.press(slot(0));
		c.press(PROMPTS);
		expect(c.press(slot(0))).toEqual([{ type: "alert" }]);
		expect(word(c.face(slot(0)))).toBe("REFUSED");
		expect(footer(c.face(slot(0)))).toBe("approve");
		advance(c, 1500);
		expect(word(c.face(PROMPTS))).toBe("BACK");
		expect(word(c.face(slot(0)))).toBe("PROMPT");
	});

	it("prompt press on ASK → REFUSED \"ask\"", () => {
		const c = make([row("q", "ASK")], opts);
		c.press(slot(0));
		c.press(PROMPTS);
		expect(c.press(slot(0))).toEqual([{ type: "alert" }]);
		expect(footer(c.face(slot(0)))).toBe("ask");
	});

	it("prompt press with no selection → REFUSED \"pick one\"", () => {
		const c = make([row("i", "IDLE")], opts);
		c.press(PROMPTS);
		expect(c.press(slot(0))).toEqual([{ type: "alert" }]);
		expect(word(c.face(slot(0)))).toBe("REFUSED");
		expect(footer(c.face(slot(0)))).toBe("pick one");
	});

	it("prompt press while stale → REFUSED \"offline\"", () => {
		const c = make([row("i", "IDLE")], opts);
		c.press(slot(0));
		c.press(PROMPTS);
		c.setStatus({ kind: "stale" });
		expect(c.press(slot(0))).toEqual([{ type: "alert" }]);
		expect(footer(c.face(slot(0)))).toBe("offline");
	});

	it("prompt guard reads the freshest row at press time", () => {
		const c = make([row("i", "IDLE")], opts);
		c.press(slot(0));
		c.press(PROMPTS);
		c.setShell(shell([row("i", "APPROVE")]));
		expect(c.press(slot(0))).toEqual([{ type: "alert" }]);
		expect(footer(c.face(slot(0)))).toBe("approve");
	});

	it("a prompt result arriving after leaving the page doesn't flash a slot or change the page", () => {
		const c = make([row("i", "IDLE")], opts);
		c.press(slot(0));
		c.press(PROMPTS);
		c.press(slot(0));
		c.press(PROMPTS); // BACK
		c.press(PROJECTS_KEY); // project list
		expect(c.commandDone("prompt", slot(0), { ok: true }, "start")).toEqual([]);
		expect(c.face(slot(0)).lines?.top).toBe("alpha");
		advance(c, 1500);
		expect(word(c.face(PROJECTS_KEY))).toBe("BACK");
		expect(c.commandDone("prompt", slot(0), { ok: false, error: "x" }, "start")).toEqual([{ type: "alert" }]);
		expect(c.face(slot(0)).lines?.top).toBe("alpha");
	});

	it("a failed prompt command → REFUSED + alert, stays on the page", () => {
		const c = make([row("i", "IDLE")], opts);
		c.press(slot(0));
		c.press(PROMPTS);
		c.press(slot(0));
		expect(c.commandDone("prompt", slot(0), { ok: false, error: "timeout" }, "start")).toEqual([{ type: "alert" }]);
		expect(word(c.face(slot(0)))).toBe("REFUSED");
		advance(c, 1500);
		expect(word(c.face(PROMPTS))).toBe("BACK");
	});
});

// ---- stop -----------------------------------------------------------------------------------

// ---- commands in flight ---------------------------------------------------------------------

describe("commands in flight", () => {
	const opts = { settings: { prompts: "continue\ncommit\npush" } };
	const all = (c: DeckController): string =>
		JSON.stringify([...Array.from({ length: 10 }, (_, i) => c.face(slot(i))), c.face(STOP), c.face(PROMPTS), c.face(NEXT_ALL)]);

	it("while a prompt is in flight, prompt keys (even one showing SENT) and Stop return [] and change nothing", () => {
		const c = make([row("i", "IDLE")], opts);
		c.press(slot(0));
		c.press(PROMPTS);
		expect(c.press(slot(0))).toEqual([{ type: "prompt", threadId: "i", text: "continue", mode: "start" }]);
		c.commandDone("prompt", slot(0), { ok: true }, "start");
		expect(word(c.face(slot(0)))).toBe("SENT");
		expect(c.press(slot(1))).toEqual([{ type: "prompt", threadId: "i", text: "commit", mode: "start" }]); // B, in flight

		const before = all(c);
		expect(c.press(slot(0))).toEqual([]); // A, showing its flash
		expect(c.press(slot(1))).toEqual([]); // B again
		expect(c.press(slot(2))).toEqual([]);
		expect(c.press(STOP)).toEqual([]); // would arm
		expect(all(c)).toBe(before);

		c.commandDone("prompt", slot(1), { ok: true }, "start");
		expect(c.press(slot(2))).toEqual([{ type: "prompt", threadId: "i", text: "push", mode: "start" }]);
	});

	it("while a stop is in flight, Stop and prompt keys return [] and change nothing", () => {
		const c = make([row("w", "WORKING")], opts);
		c.press(slot(0));
		c.press(STOP);
		expect(c.press(STOP)).toEqual([{ type: "stop", threadId: "w" }]);
		c.press(PROMPTS);

		const before = all(c);
		expect(c.press(STOP)).toEqual([]);
		expect(c.press(STOP)).toEqual([]);
		expect(c.press(slot(0))).toEqual([]);
		expect(all(c)).toBe(before);

		c.commandDone("stop", STOP, { ok: true });
		expect(c.press(slot(0))).toEqual([{ type: "prompt", threadId: "w", text: "continue", mode: "queue" }]);
		c.commandDone("prompt", slot(0), { ok: true }, "queue");
		expect(c.press(STOP)).toEqual([]); // arms again
		expect(c.press(STOP)).toEqual([{ type: "stop", threadId: "w" }]);
	});

	it("other keys keep working while a command is in flight", () => {
		const c = make([row("w", "WORKING")], opts);
		c.press(slot(0));
		c.press(PROMPTS);
		c.press(slot(0));
		expect(c.press(slot(9))).toEqual([]); // TARGET → home
		expect(word(c.face(PROMPTS))).toBe("PROMPTS");
		expect(c.press(slot(0))).toEqual([{ type: "open", threadId: "w" }]);
	});
});

describe("stop", () => {
	it("STOP footer is 2 taps", () => {
		const c = make([row("w", "WORKING")]);
		expect(word(c.face(STOP))).toBe("STOP");
		expect(footer(c.face(STOP))).toBe("2 taps");
	});

	it("STOP with no selection → REFUSED \"pick one\"", () => {
		const c = make([row("w", "WORKING")]);
		expect(c.press(STOP)).toEqual([{ type: "alert" }]);
		expect(word(c.face(STOP))).toBe("REFUSED");
		expect(footer(c.face(STOP))).toBe("pick one");
		advance(c, 1500);
		expect(word(c.face(STOP))).toBe("STOP");
	});

	it("STOP arms, bar 1 → 0.67 → 0.33 one second apart, disarms at 3 s", () => {
		const c = make([row("w", "WORKING", { project: "p2" })]);
		c.press(slot(0));
		expect(c.press(STOP)).toEqual([]);
		let f = c.face(STOP);
		expect(word(f)).toBe("ARMED");
		expect(f.bar).toBe(1);
		expect(footer(f)).toBe("to beta");
		advance(c, 999);
		expect(c.face(STOP).bar).toBe(1);
		advance(c, 1);
		expect(c.face(STOP).bar).toBe(0.67);
		advance(c, 1000);
		expect(c.face(STOP).bar).toBe(0.33);
		advance(c, 999);
		expect(c.face(STOP).bar).toBe(0.33);
		advance(c, 1);
		f = c.face(STOP);
		expect(word(f)).toBe("STOP");
		expect(f.bar).toBeUndefined();
	});

	it("ARMED footer is cut to 8 characters", () => {
		const c = make([row("w", "WORKING", { project: "p9" })]);
		c.setShell({ ...shell([row("w", "WORKING", { project: "p9" })]), projects: new Map([["p9", { id: "p9", title: "herdr-deck" }]]) });
		c.press(slot(0));
		c.press(STOP);
		expect(footer(c.face(STOP))).toBe("to herd…");
	});

	it("second press within 3 s → stop effect", () => {
		const c = make([row("w", "WORKING")]);
		c.press(slot(0));
		c.press(STOP);
		advance(c, 2750);
		expect(c.press(STOP)).toEqual([{ type: "stop", threadId: "w" }]);
		expect(word(c.face(STOP))).not.toBe("ARMED");
		expect(c.commandDone("stop", STOP, { ok: true })).toEqual([]);
		expect(word(c.face(STOP))).toBe("SENT");
		advance(c, 1500);
		expect(word(c.face(STOP))).toBe("STOP");
	});

	it("a press after the window re-arms instead of stopping", () => {
		const c = make([row("w", "WORKING")]);
		c.press(slot(0));
		c.press(STOP);
		advance(c, 3000);
		expect(c.press(STOP)).toEqual([]);
		expect(word(c.face(STOP))).toBe("ARMED");
	});

	it("stop on an APPROVE thread with an active run is allowed", () => {
		const c = make([row("a", "APPROVE")]);
		c.press(slot(0));
		c.press(STOP);
		expect(c.press(STOP)).toEqual([{ type: "stop", threadId: "a" }]);
	});

	it("second press after the thread's state changed → REFUSED \"changed\", no stop effect", () => {
		const c = make([row("w", "WORKING")]);
		c.press(slot(0));
		c.press(STOP);
		c.setShell(shell([row("w", "APPROVE")]));
		expect(c.press(STOP)).toEqual([{ type: "alert" }]);
		expect(word(c.face(STOP))).toBe("REFUSED");
		expect(footer(c.face(STOP))).toBe("changed");
	});

	it("second press after the thread is gone → REFUSED \"gone\"", () => {
		const c = make([row("w", "WORKING"), row("x", "IDLE")]);
		c.press(slot(0));
		c.press(STOP);
		c.setShell(shell([row("x", "IDLE")]));
		expect(c.press(STOP)).toEqual([{ type: "alert" }]);
		expect(footer(c.face(STOP))).toBe("gone");
	});

	it("second press on a thread without a run → REFUSED \"no run\"", () => {
		const c = make([row("i", "IDLE")]);
		c.press(slot(0));
		c.press(STOP);
		expect(c.press(STOP)).toEqual([{ type: "alert" }]);
		expect(footer(c.face(STOP))).toBe("no run");
	});

	it("selection change disarms", () => {
		const c = make([row("w", "WORKING"), row("v", "WORKING", { min: 5 })]);
		c.press(slot(0));
		c.press(STOP);
		expect(word(c.face(STOP))).toBe("ARMED");
		c.press(slot(1));
		expect(word(c.face(STOP))).toBe("STOP");
		expect(c.press(STOP)).toEqual([]);
		expect(word(c.face(STOP))).toBe("ARMED");
	});

	it("reselecting the same thread keeps it armed", () => {
		const c = make([row("w", "WORKING")]);
		c.press(slot(0));
		c.press(STOP);
		c.press(slot(0));
		expect(word(c.face(STOP))).toBe("ARMED");
	});

	it("a failed stop command → REFUSED + alert", () => {
		const c = make([row("w", "WORKING")]);
		c.press(slot(0));
		c.press(STOP);
		c.press(STOP);
		expect(c.commandDone("stop", STOP, { ok: false, error: "nope" })).toEqual([{ type: "alert" }]);
		expect(word(c.face(STOP))).toBe("REFUSED");
	});
});

// ---- next -----------------------------------------------------------------------------------

describe("next", () => {
	it("NEXT footer names the project a press would open", () => {
		const c = make([row("d", "DONE", { project: "p3" }), row("w", "WORKING")]);
		expect(word(c.face(NEXT_ALL))).toBe("NEXT");
		expect(footer(c.face(NEXT_ALL))).toBe("gamma");
	});

	it("Next press opens, selects, and repeat presses cycle", () => {
		const c = make([row("a", "APPROVE", { min: 9 }), row("f", "FAILED"), row("d", "DONE")]);
		expect(c.press(NEXT_ALL)).toEqual([{ type: "open", threadId: "a" }]);
		expect(c.face(slot(0)).border).toBe("#E6E9EF");
		advance(c, 1000);
		expect(c.press(NEXT_ALL)).toEqual([{ type: "open", threadId: "f" }]);
		advance(c, 1000);
		expect(c.press(NEXT_ALL)).toEqual([{ type: "open", threadId: "d" }]);
		advance(c, 1000);
		expect(c.press(NEXT_ALL)).toEqual([{ type: "open", threadId: "a" }]);
	});

	it("Next press returns home", () => {
		const c = make([row("a", "APPROVE")]);
		c.press(PROJECTS_KEY);
		c.press(NEXT_ALL);
		expect(word(c.face(PROJECTS_KEY))).toBe("PROJECTS");
	});

	it("Next opens a subagent's root thread but selects the subagent", () => {
		const sub = row("thread:subagent:1", "APPROVE", {
			extra: { lineage: { parentThreadId: "root", relationshipToParent: "subagent", rootThreadId: "root" } },
		});
		const c = make([row("root", "WORKING"), sub]);
		expect(slotTitles(c, 2)).toEqual(["root", undefined]);
		expect(c.press(NEXT_ALL)).toEqual([{ type: "open", threadId: "root" }]);
		c.press(STOP);
		expect(c.press(STOP)).toEqual([{ type: "stop", threadId: "thread:subagent:1" }]);
	});

	it("NEXT shows CLEAR with \"nobody\" and bounces once when the queue empties", () => {
		const c = make([row("a", "APPROVE")]);
		expect(word(c.face(NEXT_ALL))).toBe("NEXT");
		c.setShell(shell([row("a", "IDLE")]));
		let f = c.face(NEXT_ALL);
		expect(word(f)).toBe("CLEAR");
		expect(footer(f)).toBe("nobody");
		expect(f.anim).toBe("bounce");
		advance(c, 250);
		expect(c.face(NEXT_ALL).anim).toBe("bounce");
		advance(c, 250);
		expect(c.face(NEXT_ALL).anim).toBeNull();
		c.setShell(shell([row("a", "IDLE", { min: 2 })]));
		f = c.face(NEXT_ALL);
		expect(word(f)).toBe("CLEAR");
		expect(f.anim).toBeNull();
	});

	it("CLEAR doesn't bounce when the deck starts empty", () => {
		const c = make([row("i", "IDLE")]);
		expect(c.face(NEXT_ALL).anim).toBeNull();
		expect(c.press(NEXT_ALL)).toEqual([]);
	});

	it("NEXT with scope approvals ignores DONE", () => {
		const c = make([row("d", "DONE")]);
		expect(word(c.face(NEXT_APPROVALS))).toBe("CLEAR");
		expect(c.press(NEXT_APPROVALS)).toEqual([]);
		expect(word(c.face(NEXT_ALL))).toBe("NEXT");
	});

	it("bounce is per scope", () => {
		const c = make([row("d", "DONE"), row("a", "APPROVE")]);
		c.setShell(shell([row("d", "DONE"), row("a", "IDLE")]));
		expect(c.face(NEXT_APPROVALS).anim).toBe("bounce");
		expect(word(c.face(NEXT_ALL))).toBe("NEXT");
		expect(c.face(NEXT_ALL).anim).toBeNull();
	});
});

// ---- live -----------------------------------------------------------------------------------

describe("live", () => {
	it("Live shows counts over counted threads", () => {
		const c = make([row("a", "APPROVE"), row("f", "FAILED"), row("d", "DONE"), row("w", "WORKING"), row("i", "IDLE")]);
		const f = c.face(LIVE);
		expect(word(f)).toBe("LIVE");
		expect(f.counts?.lines).toEqual(["2 waiting", "1 done", "1 working"]);
	});

	it("a Live press opens the app", () => {
		const c = make([row("a", "APPROVE")]);
		expect(c.press(LIVE)).toEqual([{ type: "openApp" }]);
	});
});

// ---- connection states ----------------------------------------------------------------------

describe("connection states", () => {
	it("offline: every slot OFFLINE, press → openApp", () => {
		const c = make([row("a", "APPROVE")], { status: { kind: "offline" } });
		expect(slotWords(c)).toEqual(Array(10).fill("OFFLINE"));
		expect(c.press(slot(0))).toEqual([{ type: "openApp" }]);
		expect(c.press(slot(7))).toEqual([{ type: "openApp" }]);
		expect(word(c.face(LIVE))).toBe("OFFLINE");
		expect(c.press(LIVE)).toEqual([{ type: "openApp" }]);
	});

	it("offline: Next, Projects, Stop and Prompts are dimmed and a press alerts", () => {
		const c = make([row("a", "APPROVE")], { status: { kind: "offline" } });
		for (const t of [NEXT_ALL, PROJECTS_KEY, STOP, PROMPTS]) {
			expect(c.face(t).band?.opacity).toBe(0.55);
			expect(c.press(t)).toEqual([{ type: "alert" }]);
		}
		expect(word(c.face(NEXT_ALL))).toBe("NEXT");
		expect(word(c.face(PROJECTS_KEY))).toBe("PROJECTS");
	});

	it("going offline on another page shows OFFLINE on the slots", () => {
		const c = make([row("a", "APPROVE")]);
		c.press(PROMPTS);
		c.setStatus({ kind: "offline" });
		expect(word(c.face(slot(0)))).toBe("OFFLINE");
	});

	it("update: slots UPDATE \"needs 2\"", () => {
		const c = make([row("a", "APPROVE")], { status: { kind: "update", needs: "2" } });
		const f = c.face(slot(3));
		expect(word(f)).toBe("UPDATE");
		expect(footer(f)).toBe("needs 2");
		expect(c.press(slot(3))).toEqual([{ type: "openApp" }]);
	});

	it("signin: press → retrySignIn", () => {
		const c = make([row("a", "APPROVE")], { status: { kind: "signin" } });
		expect(word(c.face(slot(0)))).toBe("SIGN IN");
		expect(footer(c.face(slot(0)))).toBe("settings");
		expect(c.press(slot(0))).toEqual([{ type: "retrySignIn" }]);
	});

	it("live with zero shown threads: slot 0 T3, others blank", () => {
		const c = make([row("s", "IDLE", { extra: { settledAt: ago(1), settledOverride: "settled" } })]);
		expect(word(c.face(slot(0)))).toBe("T3");
		for (let p = 1; p < 10; p++) expect(c.face(slot(p))).toEqual(BLANK);
		expect(c.press(slot(0))).toEqual([{ type: "openApp" }]);
		expect(c.press(slot(1))).toEqual([]);
	});

	it("connecting on first start: slots blank", () => {
		const c = new DeckController({ now: () => now, refuseWorking: false });
		expect(c.face(slot(0))).toEqual(BLANK);
		c.setSettings(settings());
		c.setStatus({ kind: "connecting" });
		for (let p = 0; p < 10; p++) expect(c.face(slot(p))).toEqual(BLANK);
		expect(c.press(slot(0))).toEqual([]);
		const live = c.face(LIVE);
		expect(word(live)).toBe("LIVE");
		expect(live.counts).toBeUndefined();
	});

	it("live before the first snapshot: slots blank", () => {
		const c = new DeckController({ now: () => now, refuseWorking: false });
		c.setStatus(LIVE_STATUS);
		expect(c.face(slot(0))).toEqual(BLANK);
	});

	it("stale: footers frozen, ripple off, Live STALE", () => {
		const c = make([row("w", "WORKING", { min: 3 })]);
		expect(c.face(slot(0)).anim).toBe("ripple");
		c.setStatus({ kind: "stale" });
		advance(c, 120_000);
		const f = c.face(slot(0));
		expect(footer(f)).toBe("3m");
		expect(f.anim).toBeNull();
		expect(word(f)).toBe("WORKING");
		const live = c.face(LIVE);
		expect(word(live)).toBe("STALE");
		expect(live.counts?.lines).toEqual(["0 waiting", "0 done", "1 working"]);
		c.setStatus(LIVE_STATUS);
		expect(footer(c.face(slot(0)))).toBe("5m");
		expect(c.face(slot(0)).anim).toBe("ripple");
	});

	it("reconnecting after a drop keeps the last content with frozen footers", () => {
		const c = make([row("w", "WORKING", { min: 3 })]);
		c.setStatus({ kind: "connecting" });
		advance(c, 120_000);
		const f = c.face(slot(0));
		expect(word(f)).toBe("WORKING");
		expect(footer(f)).toBe("3m");
		expect(c.face(LIVE).counts?.lines).toEqual(["0 waiting", "0 done", "1 working"]);
		expect(c.press(slot(0))).toEqual([{ type: "open", threadId: "w" }]);
	});
});

// ---- change notifications -------------------------------------------------------------------

describe("onChange", () => {
	it("fires on input changes and presses, and stops after unsubscribe", () => {
		const c = make([row("a", "APPROVE")]);
		let n = 0;
		const off = c.onChange(() => n++);
		c.setShell(shell([row("a", "IDLE")]));
		c.press(PROJECTS_KEY);
		expect(n).toBe(2);
		off();
		c.press(PROJECTS_KEY);
		expect(n).toBe(2);
	});

	it("tick fires when a footer second may have changed or a transient ends, not otherwise", () => {
		const c = make([row("w", "WORKING")]);
		let n = 0;
		c.onChange(() => n++);
		now += 100;
		c.tick();
		const afterFirst = n;
		now += 100;
		c.tick();
		expect(n).toBe(afterFirst);
		now += 1000;
		c.tick();
		expect(n).toBe(afterFirst + 1);
	});
});

// ---- selection follows T3 -------------------------------------------------------------------

describe("selection follows T3", () => {
	const NIGHTLY = "0.1.14-nightly.20261205.5748";
	const at = (id: string, kind: Kind, ms: number | null, extra: Partial<T3Thread> = {}): T3Thread =>
		row(id, kind, { extra: { opens: ms === null ? null : { openedAt: T0 + ms }, ...extra } });
	/** The TARGET key's thread title, or "pick one" without a selection. Leaves the deck on home. */
	function target(c: DeckController): string | undefined {
		c.press(PROMPTS);
		const t = c.face(slot(9)).lines?.bottom;
		c.press(PROMPTS);
		return t;
	}
	function follow(rows: T3Thread[], version = NIGHTLY): DeckController {
		const c = make(rows);
		c.setServerVersion(version);
		return c;
	}

	it("selects the thread most recently opened in T3 on first data", () => {
		const c = follow([at("a", "IDLE", -5000), at("b", "IDLE", -1000)]);
		expect(target(c)).toBe("b");
	});

	it("follows a switch made in T3", () => {
		const c = follow([at("a", "IDLE", -5000), at("b", "IDLE", -1000)]);
		c.setShell(shell([at("a", "IDLE", 500), at("b", "IDLE", -1000)]));
		expect(target(c)).toBe("a");
	});

	it("ignores T3 on servers without the fix", () => {
		const c = follow([at("a", "IDLE", -5000), at("b", "IDLE", -1000)], "0.1.13");
		expect(target(c)).toBe("pick one");
	});

	it("a deck press wins over an older open", () => {
		const c = follow([at("a", "IDLE", -5000), at("b", "IDLE", -1000)]);
		const pa = [0, 1].find((p) => c.face(slot(p)).lines?.bottom === "a")!;
		c.press(slot(pa));
		c.setShell(shell([at("a", "IDLE", -5000), at("b", "IDLE", -200)]));
		expect(target(c)).toBe("a");
	});

	it("a later open wins over a deck press", () => {
		const c = follow([at("a", "IDLE", -5000), at("b", "IDLE", -1000)]);
		const pa = [0, 1].find((p) => c.face(slot(p)).lines?.bottom === "a")!;
		c.press(slot(pa));
		advance(c, 1000);
		c.setShell(shell([at("a", "IDLE", -5000), at("b", "IDLE", 1000)]));
		expect(target(c)).toBe("b");
	});

	it("a resent snapshot with the same opens doesn't move the selection", () => {
		const rows = [at("a", "IDLE", -5000), at("b", "IDLE", -1000)];
		const c = follow(rows);
		const pa = [0, 1].find((p) => c.face(slot(p)).lines?.bottom === "a")!;
		c.press(slot(pa));
		c.setShell(shell(rows.map((r) => structuredClone(r))));
		expect(target(c)).toBe("a");
	});

	it("disarms Stop when T3 switches thread", () => {
		const c = follow([at("a", "WORKING", -1000), at("b", "WORKING", -5000)]);
		expect(c.press(STOP)).toEqual([]);
		expect(word(c.face(STOP))).toBe("ARMED");
		c.setShell(shell([at("a", "WORKING", -1000), at("b", "WORKING", 500)]));
		expect(word(c.face(STOP))).toBe("STOP");
		expect(c.press(STOP)).toEqual([]);
		expect(c.press(STOP)).toEqual([{ type: "stop", threadId: "b" }]);
	});

	it("a subagent opened after its parent leaves the parent selected", () => {
		const sub = { lineage: { parentThreadId: "p", relationshipToParent: "subagent" as const, rootThreadId: "p" } };
		const c = follow([at("p", "IDLE", 0), at("s", "IDLE", 34, sub)]);
		expect(target(c)).toBe("p");
	});

	it("a deck press holds against an open stamped ahead of this Mac's clock", () => {
		const c = follow([at("a", "IDLE", -5000), at("b", "IDLE", 5000)]);
		expect(target(c)).toBe("b");
		const pa = [0, 1].find((p) => c.face(slot(p)).lines?.bottom === "a")!;
		c.press(slot(pa));
		advance(c, 1000);
		expect(target(c)).toBe("a");
	});

	const slotOf = (c: DeckController, id: string): number => Array.from({ length: 10 }, (_, p) => p).find((p) => c.face(slot(p)).lines?.bottom === id)!;

	describe("rapid deck presses", () => {
		/** Press a, then b 200 ms later; T3 hasn't echoed either yet. */
		function pressAThenB(): DeckController {
			const c = follow([at("a", "IDLE", -5000), at("b", "IDLE", -1000), at("c", "IDLE", -9000)]);
			c.press(slot(slotOf(c, "a")));
			advance(c, 200);
			c.press(slot(slotOf(c, "b")));
			return c;
		}

		it("the echo of an earlier press, stamped after the later press, doesn't flip back", () => {
			const c = pressAThenB();
			advance(c, 100);
			c.setShell(shell([at("a", "IDLE", 300), at("b", "IDLE", -1000), at("c", "IDLE", -9000)]));
			expect(target(c)).toBe("b");
			c.setShell(shell([at("a", "IDLE", 300), at("b", "IDLE", 350), at("c", "IDLE", -9000)]));
			expect(target(c)).toBe("b");
		});

		it("both echoes in one snapshot leave the later press selected", () => {
			const c = pressAThenB();
			c.setShell(shell([at("a", "IDLE", 300), at("b", "IDLE", 350), at("c", "IDLE", -9000)]));
			expect(target(c)).toBe("b");
		});

		it("an ignored echo stays ignored when the later press's own open never comes", () => {
			const c = pressAThenB();
			c.setShell(shell([at("a", "IDLE", 300), at("b", "IDLE", -1000), at("c", "IDLE", -9000)]));
			advance(c, 10_000);
			expect(target(c)).toBe("b");
		});

		it("an open of the earlier thread made in T3 after the later press's echo wins", () => {
			const c = pressAThenB();
			c.setShell(shell([at("a", "IDLE", 300), at("b", "IDLE", 350), at("c", "IDLE", -9000)]));
			advance(c, 1000);
			c.setShell(shell([at("a", "IDLE", 1400), at("b", "IDLE", 350), at("c", "IDLE", -9000)]));
			expect(target(c)).toBe("a");
		});

		it("an open of another thread made in T3 wins while the echo is awaited", () => {
			const c = pressAThenB();
			c.setShell(shell([at("a", "IDLE", -5000), at("b", "IDLE", -1000), at("c", "IDLE", 400)]));
			expect(target(c)).toBe("c");
		});

		it("after the wait times out, an open of the earlier thread wins", () => {
			const c = pressAThenB();
			advance(c, 3000);
			c.setShell(shell([at("a", "IDLE", 3300), at("b", "IDLE", -1000), at("c", "IDLE", -9000)]));
			expect(target(c)).toBe("a");
		});
	});

	describe("prompt in flight", () => {
		const TARGET_KEY = slot(9);
		it("TARGET holds while a prompt is in flight and its flash shows, then catches up", () => {
			const c = make([at("a", "IDLE", -1000), at("b", "IDLE", -5000)], { settings: { prompts: "go on" } });
			c.setServerVersion(NIGHTLY);
			c.press(PROMPTS);
			expect(c.press(slot(0))).toEqual([{ type: "prompt", threadId: "a", text: "go on", mode: "start" }]);
			c.setShell(shell([at("a", "IDLE", -1000), at("b", "IDLE", 500)]));
			expect(c.face(TARGET_KEY).lines?.bottom).toBe("a");
			c.commandDone("prompt", slot(0), { ok: true }, "start");
			expect(word(c.face(slot(0)))).toBe("SENT");
			expect(c.face(TARGET_KEY).lines?.bottom).toBe("a");
			advance(c, 1500);
			expect(target(c)).toBe("b");
		});

		it("a refused prompt doesn't hold the selection", () => {
			const c = make([at("a", "IDLE", -1000), at("b", "IDLE", -5000)], { settings: { prompts: "go on" } });
			c.setServerVersion(NIGHTLY);
			c.press(PROMPTS);
			c.press(slot(0));
			c.commandDone("prompt", slot(0), { ok: false, error: "x" }, "start");
			c.setShell(shell([at("a", "IDLE", -1000), at("b", "IDLE", 500)]));
			expect(c.face(TARGET_KEY).lines?.bottom).toBe("b");
		});
	});

	it("following stops on an unfixed server and resumes when it's fixed again", () => {
		const c = follow([at("a", "IDLE", -5000), at("b", "IDLE", -1000)]);
		expect(target(c)).toBe("b");
		c.setServerVersion("0.1.13");
		c.setShell(shell([at("a", "IDLE", 500), at("b", "IDLE", -1000)]));
		expect(target(c)).toBe("b");
		c.setServerVersion(NIGHTLY);
		expect(target(c)).toBe("a");
	});

	it("a Next press wins over an older open", () => {
		const c = follow([at("a", "DONE", -5000), at("b", "IDLE", -1000)]);
		expect(target(c)).toBe("b");
		expect(c.press(NEXT_ALL)).toEqual([{ type: "open", threadId: "a" }]);
		c.setShell(shell([at("a", "DONE", -5000), at("b", "IDLE", -200)]));
		expect(target(c)).toBe("a");
	});

	it("ticks after a deck press never re-select the last open", () => {
		const c = follow([at("a", "IDLE", -5000), at("b", "IDLE", -1000)]);
		c.press(slot(slotOf(c, "a")));
		advance(c, 10_000);
		expect(target(c)).toBe("a");
	});

	it("a removed selection stays clear", () => {
		const c = follow([at("a", "IDLE", -5000), at("b", "IDLE", -1000)]);
		expect(target(c)).toBe("b");
		c.setShell(shell([at("a", "IDLE", -5000)]));
		expect(target(c)).toBe("pick one");
	});
});

// ---- thread keys that exist -----------------------------------------------------------------

describe("thread keys that exist", () => {
	const TOP_ROW = [0, 1, 2, 3, 4];
	function makeOn(keys: number[], rows: T3Thread[], s: Partial<GlobalSettings> = {}): DeckController {
		const c = new DeckController({ now: () => now, refuseWorking: false });
		c.setSlotKeys(keys);
		c.setSettings(settings(s));
		c.setStatus(LIVE_STATUS);
		c.setShell(shell(rows));
		return c;
	}

	it("a thread saved on a missing key comes back on a key that exists", () => {
		const c = makeOn(TOP_ROW, [row("a", "WORKING"), row("b", "WORKING")], { slots: { "0": "a", "7": "b" } });
		expect(slotTitles(c, 5)).toEqual(["a", "b", undefined, undefined, undefined]);
	});

	it("keys that appear later pull a thread off a missing key", () => {
		const c = make([row("a", "WORKING"), row("b", "WORKING")], { settings: { slots: { "0": "a", "7": "b" } } });
		expect(c.face(slot(7)).lines?.bottom).toBe("b");
		c.setSlotKeys(TOP_ROW);
		expect(slotTitles(c, 5)).toEqual(["a", "b", undefined, undefined, undefined]);
	});

	it("more threads than keys: MORE sits on the last key that exists and pages", () => {
		const rows = Array.from({ length: 7 }, (_, i) => row(`t${i}`, "WORKING", { min: i + 1 }));
		const c = makeOn(TOP_ROW, rows);
		expect(word(c.face(slot(4)))).toBe("MORE");
		expect(footer(c.face(slot(4)))).toBe("page 1/2");
		expect(c.face(slot(9))).toEqual(BLANK);
		c.press(slot(4));
		expect(footer(c.face(slot(4)))).toBe("page 2/2");
	});

	it("prompts: TARGET on the last key that exists, prompts on the others", () => {
		const c = makeOn(TOP_ROW, [row("i", "IDLE")], { prompts: "one\ntwo\nthree\nfour\nfive\nsix" });
		c.press(slot(0));
		c.press(PROMPTS);
		expect(Array.from({ length: 4 }, (_, i) => c.face(slot(i)).lines?.top)).toEqual(["one", "two", "three", "four"]);
		expect(word(c.face(slot(4)))).toBe("TARGET");
		expect(c.press(slot(3))).toEqual([{ type: "prompt", threadId: "i", text: "four", mode: "start" }]);
	});

	it("projects page lays projects over the keys that exist", () => {
		const c = makeOn([5, 6, 7], [row("a", "WORKING", { project: "p1" }), row("b", "WORKING", { project: "p2", min: 2 })]);
		c.press(PROJECTS_KEY);
		expect([c.face(slot(5)).lines?.top, c.face(slot(6)).lines?.top]).toEqual(["alpha", "beta"]);
		c.press(slot(6));
		expect(word(c.face(PROJECTS_KEY))).toBe("ALL");
	});

	it("an empty set of keys (the profile page left) keeps the layout", () => {
		const c = makeOn(TOP_ROW, [row("a", "WORKING"), row("b", "WORKING")]);
		c.setSlotKeys([]);
		expect(slotTitles(c, 2)).toEqual(["a", "b"]);
	});
});
