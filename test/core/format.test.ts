import { describe, expect, it } from "vitest";
import { cut, fit, formatAge, formatClock } from "../../src/core/format.js";

describe("format", () => {
	it("fit truncates strings over 9 chars", () => {
		expect(fit("orchestrator")).toBe("orchestr…");
		expect(fit("atlas")).toBe("atlas");
		expect(fit("123456789")).toBe("123456789");
	});
	it("formatAge", () => {
		const now = Date.parse("2026-12-03T12:00:00Z");
		const ago = (s: number) => new Date(now - s * 1000).toISOString();
		expect(formatAge(ago(45), now)).toBe("45s");
		expect(formatAge(ago(6 * 60), now)).toBe("6m");
		expect(formatAge(ago(3 * 3600), now)).toBe("3h");
		expect(formatAge(ago(2 * 86400), now)).toBe("2d");
		expect(formatAge(ago(-30), now)).toBe("0s");
	});
	it("formatClock", () => {
		expect(formatClock("2026-12-03T14:05:00Z", "UTC")).toBe("14:05");
	});
});

describe("cut", () => {
	it("keeps n chars, else n-1 plus an ellipsis", () => {
		expect(cut("atlas", 5)).toBe("atlas");
		expect(cut("orchestrator", 5)).toBe("orch…");
		expect(cut("orchestrator", 6)).toBe("orche…");
		expect(cut("日本語日本語", 4)).toBe("日本語…");
	});
});
