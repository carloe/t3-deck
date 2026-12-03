import { describe, expect, it } from "vitest";
import { assignSlots, type SlotAssignment } from "../../src/core/slots.js";
import type { Bucket, DerivedThread } from "../../src/core/types.js";

function mk(id: string, bucket: Bucket): DerivedThread {
	return {
		id, openId: id, projectId: "p", projectTitle: "p", title: id,
		state: "WORKING", bucket, since: "2026-12-03T12:00:00Z", blinks: false, seen: false,
		usageLimitResetAt: null, badge: "C", pinned: false, updatedAt: "2026-12-03T12:00:00Z",
		activeRunId: null, listed: true, shown: true, counted: true,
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
		expect(l.assignment.get(0)?.bucket).toBe(4);
	});

	it("a thread keeps its slot when its bucket is unchanged although order changed", () => {
		const first = assignSlots(empty, [mk("a", 4), mk("b", 4), mk("c", 4)], 0);
		const second = assignSlots(first.assignment, [mk("c", 4), mk("a", 4), mk("b", 4)], 0);
		expect(ids(second.assignment)).toEqual(["0:a", "1:b", "2:c"]);
	});

	it("a thread whose bucket changed is re-placed by order", () => {
		const first = assignSlots(empty, [mk("a", 4), mk("b", 4), mk("c", 4)], 0);
		const second = assignSlots(first.assignment, [mk("b", 1), mk("a", 4), mk("c", 4)], 0);
		// a and c keep 0 and 2; b changed bucket so takes the free slot 1
		expect(ids(second.assignment)).toEqual(["0:a", "1:b", "2:c"]);
		const third = assignSlots(first.assignment, [mk("a", 1), mk("b", 4), mk("c", 4)], 0);
		// a changed bucket: b keeps 1, c keeps 2, a goes to free slot 0
		expect(ids(third.assignment)).toEqual(["0:a", "1:b", "2:c"]);
		const fourth = assignSlots(first.assignment, [mk("c", 1), mk("a", 4), mk("b", 4)], 0);
		expect(fourth.assignment.get(2)).toEqual({ threadId: "c", bucket: 1 });
		const fifth = assignSlots(first.assignment, [mk("a", 4), mk("c", 1), mk("b", 4)], 0);
		expect(ids(fifth.assignment)).toEqual(["0:a", "1:b", "2:c"]);
		// bucket change moves the thread when its old slot is taken
		const sixth = assignSlots(first.assignment, [mk("a", 1), mk("x", 1), mk("b", 4), mk("c", 4)], 0);
		expect(ids(sixth.assignment)).toEqual(["0:a", "1:b", "2:c", "3:x"]);
		expect(sixth.assignment.get(0)).toEqual({ threadId: "a", bucket: 1 });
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
