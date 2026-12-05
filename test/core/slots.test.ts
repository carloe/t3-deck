import { describe, expect, it } from "vitest";
import { assignSlots, type SlotAssignment } from "../../src/core/slots.js";
import type { Bucket, DerivedThread } from "../../src/core/types.js";

function mk(id: string, bucket: Bucket): DerivedThread {
	return {
		id, openId: id, projectId: "p", projectTitle: "p", title: id,
		state: "WORKING", bucket, since: "2026-12-03T12:00:00Z", blinks: false, seen: false,
		usageLimitResetAt: null, badge: "C", pinned: false, updatedAt: "2026-12-03T12:00:00Z",
		activeRunId: null, openedAt: null, listed: true, fresh: false, shown: true, counted: true,
	};
}
const list = (n: number, bucket: Bucket = 4, prefix = "t") =>
	Array.from({ length: n }, (_, i) => mk(`${prefix}${i}`, bucket));
const empty: SlotAssignment = new Map();
const ids = (a: SlotAssignment) => [...a.entries()].sort((x, y) => x[0] - y[0]).map(([k, v]) => `${k}:${v.threadId}`);

describe("assignSlots", () => {
	it("fills slots in order from an empty assignment", () => {
		const l = assignSlots(empty, list(3), 0);
		expect(ids(l.assignment)).toEqual(["0:t0", "1:t1", "2:t2"]);
	});

	it("a thread keeps its slot when its bucket is unchanged although order changed", () => {
		const first = assignSlots(empty, [mk("a", 4), mk("b", 4), mk("c", 4)], 0);
		const second = assignSlots(first.assignment, [mk("c", 4), mk("a", 4), mk("b", 4)], 0);
		expect(ids(second.assignment)).toEqual(["0:a", "1:b", "2:c"]);
	});

	it("a thread keeps its slot when its bucket changes", () => {
		const first = assignSlots(empty, [mk("a", 4), mk("b", 4), mk("c", 4)], 0);
		const second = assignSlots(first.assignment, [mk("c", 1), mk("a", 4), mk("b", 4)], 0);
		expect(ids(second.assignment)).toEqual(["0:a", "1:b", "2:c"]);
	});

	it("a vacated slot stays empty until a newcomer fills the lowest hole", () => {
		const first = assignSlots(empty, [mk("a", 4), mk("b", 4), mk("c", 4)], 0);
		const second = assignSlots(first.assignment, [mk("c", 3), mk("a", 4)], 0);
		expect(ids(second.assignment)).toEqual(["0:a", "2:c"]);
		const third = assignSlots(second.assignment, [mk("x", 1), mk("c", 3), mk("a", 4)], 0);
		expect(ids(third.assignment)).toEqual(["0:a", "1:x", "2:c"]);
	});

	it("newcomers take blank keys before a key held for a snoozed thread", () => {
		const prev: SlotAssignment = new Map([[1, { threadId: "a" }]]);
		const l = assignSlots(prev, [mk("a", 4), mk("x", 1), mk("y", 1)], 0, new Map([[0, "zz"]]));
		expect(ids(l.assignment)).toEqual(["1:a", "2:x", "3:y"]);
	});

	it("a key held for a snoozed thread goes to a newcomer when no blank key is left", () => {
		const nine = list(9);
		const prev: SlotAssignment = new Map(nine.map((t, i) => [i + 1, { threadId: t.id }]));
		const l = assignSlots(prev, [...nine, mk("x", 1)], 0, new Map([[0, "zz"]]));
		expect(l.assignment.get(0)?.threadId).toBe("x");
	});

	it("a thread back from snooze reclaims the key held for it", () => {
		const prev: SlotAssignment = new Map([[0, { threadId: "a" }]]);
		const l = assignSlots(prev, [mk("x", 1), mk("a", 4), mk("s", 4)], 0, new Map([[2, "s"]]));
		expect(ids(l.assignment)).toEqual(["0:a", "1:x", "2:s"]);
		// Ahead of a newcomer that sorts first and would otherwise take the lowest hole.
		const m = assignSlots(prev, [mk("x", 1), mk("a", 4), mk("s", 4)], 0, new Map([[1, "s"]]));
		expect(ids(m.assignment)).toEqual(["0:a", "1:s", "2:x"]);
	});

	it("a new needs-you thread evicts the lowest-priority sticky thread when the page is full", () => {
		const ten = list(10);
		const full = assignSlots(empty, ten, 0);
		expect(full.assignment.size).toBe(10);
		const withNew = [mk("new", 1), ...ten];
		const next = assignSlots(full.assignment, withNew, 0);
		expect(next.showMore).toBe(true);
		expect(next.assignment.size).toBe(9);
		expect(next.assignment.has(9)).toBe(false);
		const placed = [...next.assignment.values()].map((v) => v.threadId);
		expect(placed).not.toContain("t8");
		expect(placed).not.toContain("t9");
		expect(placed).toContain("t7");
		// t0 stays in slot 0; new fills the only free slot (8)
		expect(next.assignment.get(0)?.threadId).toBe("t0");
		expect(next.assignment.get(8)?.threadId).toBe("new");
	});

	it("exactly 10 threads fill 10 slots without MORE", () => {
		const l = assignSlots(empty, list(10), 0);
		expect(l.assignment.size).toBe(10);
		expect(l.showMore).toBe(false);
		expect(l.pageCount).toBe(1);
		expect(l.page).toBe(0);
		expect(l.assignment.get(9)?.threadId).toBe("t9");
	});

	it("11 threads give 9 + MORE, pageCount 2", () => {
		const l = assignSlots(empty, list(11), 0);
		expect(l.assignment.size).toBe(9);
		expect(l.showMore).toBe(true);
		expect(l.pageCount).toBe(2);
		expect(l.assignment.has(9)).toBe(false);
	});

	it("page 1 shows threads 10-18", () => {
		const l = assignSlots(empty, list(20), 1);
		expect(l.page).toBe(1);
		expect(l.pageCount).toBe(3);
		expect(ids(l.assignment)).toEqual(Array.from({ length: 9 }, (_, i) => `${i}:t${9 + i}`));
	});

	it("page 2 of 20 holds the last two threads", () => {
		const l = assignSlots(empty, list(20), 2);
		expect(ids(l.assignment)).toEqual(["0:t18", "1:t19"]);
	});

	it("page clamps when the list shrinks (and below zero)", () => {
		expect(assignSlots(empty, list(11), 5).page).toBe(1);
		expect(assignSlots(empty, list(5), 3).page).toBe(0);
		expect(assignSlots(empty, list(5), -2).page).toBe(0);
		expect(assignSlots(empty, list(18), 9).pageCount).toBe(2);
	});

	it("empty list gives empty layout", () => {
		const l = assignSlots(empty, [], 0);
		expect(l.assignment.size).toBe(0);
		expect(l.pageCount).toBe(1);
		expect(l.showMore).toBe(false);
	});
});

describe("assignSlots over the keys that exist", () => {
	const TOP_ROW = [0, 1, 2, 3, 4];

	it("a thread remembered on a missing key moves onto a key that exists", () => {
		const prev: SlotAssignment = new Map([[0, { threadId: "a" }], [7, { threadId: "b" }]]);
		const l = assignSlots(prev, [mk("a", 4), mk("b", 4)], 0, new Map(), TOP_ROW);
		expect(ids(l.assignment)).toEqual(["0:a", "1:b"]);
	});

	it("more threads than keys: MORE takes the last key and pages hold one fewer", () => {
		const l = assignSlots(empty, list(7), 0, new Map(), TOP_ROW);
		expect([l.showMore, l.pageCount]).toEqual([true, 2]);
		expect(ids(l.assignment)).toEqual(["0:t0", "1:t1", "2:t2", "3:t3"]);
		const p2 = assignSlots(empty, list(7), 1, new Map(), TOP_ROW);
		expect(ids(p2.assignment)).toEqual(["0:t4", "1:t5", "2:t6"]);
	});

	it("a single key shows the most urgent thread, no MORE", () => {
		const l = assignSlots(empty, list(3), 0, new Map(), [4]);
		expect([l.showMore, l.pageCount, ids(l.assignment)]).toEqual([false, 1, ["4:t0"]]);
	});

	it("no keys: nothing placed, one page", () => {
		const l = assignSlots(empty, list(3), 0, new Map(), []);
		expect([l.showMore, l.pageCount, ids(l.assignment)]).toEqual([false, 1, []]);
	});

	it("keys that aren't contiguous are filled in their order", () => {
		const l = assignSlots(empty, list(3), 0, new Map(), [2, 5, 9]);
		expect(ids(l.assignment)).toEqual(["2:t0", "5:t1", "9:t2"]);
	});
});
