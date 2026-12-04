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

	it("path data never contains NaN, whatever the text position (opentype.js rounding bug)", () => {
		// opentype.js rounds via string exponents and returns NaN when a coordinate sits within ~1e-7 of an integer.
		expect(fonts.textPath("urgent first. Press", 500, 18, 46, 94)).not.toMatch(/NaN/);
		const ascii = Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i)).join("");
		for (const w of [500, 700, 800] as const) {
			for (const size of [16, 18, 20]) {
				for (const x of [0, 6, 13.3, 46, 200.2, 350.7]) expect(fonts.textPath(ascii, w, size, x, 94, 0.04)).not.toMatch(/NaN|e[-+]/);
			}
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
