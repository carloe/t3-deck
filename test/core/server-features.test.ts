import { describe, expect, it } from "vitest";
import { hasOpenOrderFix } from "../../src/core/server-features.js";

describe("hasOpenOrderFix", () => {
	it.each([
		["0.1.14-nightly.20261205.5748", true],
		["0.1.14-nightly.20261201.5580", true],
		["0.1.14", true],
		["0.1.15", true],
		["0.2.0", true],
		["1.0.0-nightly.20270101.1", true],
		["0.1.13", false],
		["0.1.14-nightly.20261130.5579", false],
		["0.1.14-beta.1", false],
		["0.1.9", false],
		["", false],
		[undefined, false],
		["garbage", false],
	])("knows which servers record every thread switch: %s → %s", (v, want) => {
		expect(hasOpenOrderFix(v)).toBe(want);
	});
});
