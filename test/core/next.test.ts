import { describe, expect, it } from "vitest";
import { NEXT_RESET_MS, type NextCursor, nextQueue, peekNext, pickNext } from "../../src/core/next.js";
import { mk } from "./helpers6.js";

const empty: NextCursor = { lastId: null, lastIndex: 0, at: 0 };

describe("nextQueue", () => {
	it("approvals scope skips failed and done", () => {
		const all = [mk("a", "APPROVE", 5), mk("f", "FAILED"), mk("d", "DONE"), mk("w", "WORKING")];
		expect(nextQueue(all, "approvals").map((t) => t.id)).toEqual(["a"]);
	});
	it("all scope adds failed then done, in attention order, never working/idle", () => {
		const all = [mk("w", "WORKING"), mk("d", "DONE"), mk("f", "FAILED"), mk("a", "ASK", 9), mk("i", "IDLE")];
		expect(nextQueue(all, "all").map((t) => t.id)).toEqual(["a", "f", "d"]);
	});
	it("hidden needs-you thread counts for next and live", () => {
		const hidden = mk("h", "APPROVE", 3, { listed: false, fresh: false, shown: false, counted: true });
		expect(nextQueue([hidden], "approvals").map((t) => t.id)).toEqual(["h"]);
	});
	it("skips uncounted threads", () => {
		expect(nextQueue([mk("x", "APPROVE", 3, { counted: false })], "all")).toEqual([]);
	});
});

describe("pickNext", () => {
	const q = [mk("a", "APPROVE", 9), mk("b", "APPROVE", 5), mk("c", "ASK", 1)];
	it("opens queue[0] on an empty cursor", () => {
		const r = pickNext(q, empty, 1000);
		expect(r.thread?.id).toBe("a");
		expect(r.cursor).toEqual({ lastId: "a", lastIndex: 0, at: 1000 });
	});
	it("next cycles on repeat presses within 10 s and restarts after", () => {
		let r = pickNext(q, empty, 1000);
		r = pickNext(q, r.cursor, 2000);
		expect(r.thread?.id).toBe("b");
		r = pickNext(q, r.cursor, 3000);
		expect(r.thread?.id).toBe("c");
		r = pickNext(q, r.cursor, 4000);
		expect(r.thread?.id).toBe("a");
		r = pickNext(q, { lastId: "b", lastIndex: 1, at: 0 }, NEXT_RESET_MS + 1);
		expect(r.thread?.id).toBe("a");
	});
	it("next opens the thread now at the old index when the last one left the queue", () => {
		const r = pickNext(q, { lastId: "gone", lastIndex: 1, at: 1000 }, 2000);
		expect(r.thread?.id).toBe("b");
		const r2 = pickNext(q, { lastId: "gone", lastIndex: 7, at: 1000 }, 2000);
		expect(r2.thread?.id).toBe("c");
	});
	it("returns null for an empty queue", () => {
		const r = pickNext([], empty, 5);
		expect(r.thread).toBeNull();
		expect(peekNext([], empty, 5)).toBeNull();
	});
	it("peekNext matches pickNext without moving the cursor", () => {
		const c = { lastId: "a", lastIndex: 0, at: 1000 };
		expect(peekNext(q, c, 2000)?.id).toBe("b");
		expect(peekNext(q, c, 20000)?.id).toBe("a");
	});
});
