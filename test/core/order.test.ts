import { describe, expect, it } from "vitest";
import { orderThreads } from "../../src/core/order.js";
import type { Bucket, DeckState, DerivedThread } from "../../src/core/types.js";

const NOW = Date.parse("2026-12-03T12:00:00Z");
const ago = (min: number) => new Date(NOW - min * 60_000).toISOString();

const BUCKET: Record<DeckState, Bucket> = { APPROVE: 1, ASK: 1, FAILED: 2, DONE: 3, WORKING: 4, IDLE: 5 };

function mk(id: string, state: DeckState, w: number, extra: Partial<DerivedThread> = {}): DerivedThread {
	const bucket = BUCKET[state];
	return {
		id,
		openId: id,
		projectId: "p",
		projectTitle: "p",
		title: id,
		state,
		bucket,
		since: bucket === 5 ? ago(0) : ago(w),
		blinks: false,
		seen: false,
		usageLimitResetAt: null,
		badge: "C",
		pinned: false,
		updatedAt: bucket === 5 ? ago(w) : ago(0),
		activeRunId: null,
		openedAt: null,
		listed: true, fresh: false,
		shown: true,
		counted: true,
		...extra,
	};
}

describe("orderThreads", () => {
	it("orders the brief's sample deck", () => {
		const deck = [
			mk("t1", "APPROVE", 6),
			mk("t2", "ASK", 2),
			mk("t3", "FAILED", 4),
			mk("t4", "DONE", 1),
			mk("t5", "DONE", 9),
			mk("t6", "WORKING", 14),
			mk("t7", "WORKING", 3),
			mk("t8", "WORKING", 22),
			mk("t9", "IDLE", 60),
			mk("t10", "IDLE", 120),
			mk("t11", "IDLE", 180),
		];
		const shuffled = [...deck].reverse();
		expect(orderThreads(shuffled).map((t) => t.id)).toEqual([
			"t1", "t2", "t3", "t5", "t4", "t7", "t6", "t8", "t9", "t10", "t11",
		]);
	});

	it("pinned goes first inside its bucket", () => {
		const out = orderThreads([mk("a", "WORKING", 1), mk("b", "WORKING", 50, { pinned: true }), mk("c", "APPROVE", 5)]);
		expect(out.map((t) => t.id)).toEqual(["c", "b", "a"]);
	});

	it("breaks ties by id and does not mutate its input", () => {
		const input = [mk("b", "DONE", 3), mk("a", "DONE", 3)];
		expect(orderThreads(input).map((t) => t.id)).toEqual(["a", "b"]);
		expect(input.map((t) => t.id)).toEqual(["b", "a"]);
	});

	it("compares times numerically, not as strings", () => {
		const a = mk("a", "APPROVE", 0, { since: "2026-12-03T12:00:00+01:00" }); // 11:00Z, older
		const b = mk("b", "APPROVE", 0, { since: "2026-12-03T11:30:00Z" });
		expect(orderThreads([b, a]).map((t) => t.id)).toEqual(["a", "b"]);
	});
});
