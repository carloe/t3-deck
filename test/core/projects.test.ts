import { describe, expect, it } from "vitest";
import { projectKeys } from "../../src/core/projects.js";
import { mk } from "./helpers6.js";

describe("projectKeys", () => {
	it("orders by most urgent thread, caps at 10, counts threads", () => {
		const ts = [
			mk("a1", "APPROVE", 9, { projectId: "A", projectTitle: "Alpha" }),
			mk("b1", "ASK", 8, { projectId: "B", projectTitle: "Beta" }),
			mk("a2", "DONE", 7, { projectId: "A", projectTitle: "Alpha" }),
			...Array.from({ length: 12 }, (_, i) => mk(`x${i}`, "WORKING", 1, { projectId: `X${i}`, projectTitle: `X${i}` })),
		];
		const keys = projectKeys(ts);
		expect(keys).toHaveLength(10);
		expect(keys.map((k) => k.projectId).slice(0, 3)).toEqual(["A", "B", "X0"]);
		expect(keys[0]).toMatchObject({ title: "Alpha", count: 2 });
		expect(keys[0]?.top.id).toBe("a1");
		expect(keys[1]?.count).toBe(1);
	});
	it("returns nothing for no threads", () => {
		expect(projectKeys([])).toEqual([]);
	});
});
