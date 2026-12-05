import { describe, expect, it } from "vitest";
import { liveCounts, liveLines } from "../../src/core/live.js";
import { mk } from "./helpers6.js";

describe("live", () => {
	it("counts waiting (b1+b2), done, working over counted threads", () => {
		const all = [mk("a", "APPROVE"), mk("k", "ASK"), mk("f", "FAILED"), mk("d", "DONE"), mk("w", "WORKING"), mk("i", "IDLE")];
		expect(liveCounts(all)).toEqual({ waiting: 3, done: 1, working: 1 });
	});
	it("hidden needs-you thread counts for next and live", () => {
		const h = mk("h", "APPROVE", 1, { listed: false, fresh: false, shown: false, counted: true });
		const u = mk("u", "WORKING", 1, { counted: false });
		expect(liveCounts([h, u])).toEqual({ waiting: 1, done: 0, working: 0 });
	});
	it("formats lines", () => {
		expect(liveLines({ waiting: 2, done: 3, working: 4 })).toEqual(["2 waiting", "3 done", "4 working"]);
	});
	it("liveLines({waiting:12,done:3,working:100}) → [\"12 wait\",\"3 done\",\"99 work\"]", () => {
		expect(liveLines({ waiting: 12, done: 3, working: 100 })).toEqual(["12 wait", "3 done", "99 work"]);
	});
	it("caps at 99", () => {
		expect(liveLines({ waiting: 0, done: 150, working: 0 })[1]).toBe("99 done");
	});
});
