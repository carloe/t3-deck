import { describe, expect, it } from "vitest";
import { loadFonts } from "../../src/render/font";
import { SYMBOLS, type SymbolName } from "../../src/render/symbols";

const fonts = loadFonts("com.relaunch.t3-deck.sdPlugin/fonts");

describe("fonts", () => {
	it('renders "APPROVE" at 800/20 to a non-empty path', () => {
		const d = fonts.textPath("APPROVE", 800, 20, 10, 60);
		expect(d.length).toBeGreaterThan(20);
		expect(d.startsWith("M")).toBe(true);
	});

	it("same input returns the identical cached string", () => {
		const a = fonts.textPath("DONE", 700, 20, 5, 50, 0.04);
		const b = fonts.textPath("DONE", 700, 20, 5, 50, 0.04);
		expect(a).toBe(b);
		expect(fonts.textPath("DONE", 700, 20, 6, 50, 0.04)).not.toBe(a);
	});

	it("advance of 9 monospace chars at 20 equals 9 x the glyph advance", () => {
		const one = fonts.advance("M", 700, 20);
		expect(one).toBeGreaterThan(0);
		expect(fonts.advance("MMMMMMMMM", 700, 20)).toBeCloseTo(9 * one, 6);
		expect(fonts.advance("iiiiiiiii", 700, 20)).toBeCloseTo(9 * one, 6);
	});

	it("emoji, CJK and empty strings do not throw", () => {
		for (const s of ["", "\u{1F600}", "日本語", "a\u{1F600}b"]) {
			expect(() => fonts.textPath(s, 500, 20, 0, 40)).not.toThrow();
			expect(() => fonts.advance(s, 500, 20)).not.toThrow();
		}
	});

	it("a 200-character string does not throw", () => {
		expect(() => fonts.textPath("x".repeat(200), 500, 20, 0, 40)).not.toThrow();
	});
});

describe("symbols", () => {
	it('SYMBOLS contains every SymbolName and each starts with "M"', () => {
		const names: SymbolName[] = ["alert", "ask", "cross", "check", "moon", "plus", "plugOff", "update", "clock", "key",
			"more", "next", "grid", "lines", "stop", "pulse", "target"];
		for (const n of names) expect(SYMBOLS[n].startsWith("M")).toBe(true);
		expect(Object.keys(SYMBOLS).sort()).toEqual([...names].sort());
	});
});
