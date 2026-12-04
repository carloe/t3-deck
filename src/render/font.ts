import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import opentype, { type Font, type Path as PathType } from "opentype.js";

// Node's native ESM loader only sees the CJS default export of opentype.js, so destructure from it.
const { Path, parse } = opentype;
type Path = PathType;

export type Weight = 500 | 700 | 800;

export interface FontSet {
	/** Path data already positioned at (x, baselineY). */
	textPath(text: string, weight: Weight, size: number, x: number, baselineY: number, trackingEm?: number): string;
	advance(text: string, weight: Weight, size: number, trackingEm?: number): number;
}

/** One decimal, never NaN or exponent notation; opentype.js's own toPathData rounding returns NaN near integers. */
const num = (v: number): string => {
	const r = Math.round(v * 10) / 10;
	return Object.is(r, -0) ? "0" : String(r);
};

function pathData(path: Path): string {
	let d = "";
	for (const c of path.commands) {
		if (c.type === "M" || c.type === "L") d += `${c.type}${num(c.x)} ${num(c.y)}`;
		else if (c.type === "Q") d += `Q${num(c.x1)} ${num(c.y1)} ${num(c.x)} ${num(c.y)}`;
		else if (c.type === "C") d += `C${num(c.x1)} ${num(c.y1)} ${num(c.x2)} ${num(c.y2)} ${num(c.x)} ${num(c.y)}`;
		else d += "Z";
	}
	return d;
}

const FILES: Record<Weight, string> = {
	500: "JetBrainsMono-Medium.ttf",
	700: "JetBrainsMono-Bold.ttf",
	800: "JetBrainsMono-ExtraBold.ttf",
};

/** Resolves the bundled fonts folder relative to bin/plugin.js. */
export function fontsDir(): string {
	return join(dirname(fileURLToPath(import.meta.url)), "..", "fonts");
}

export function loadFonts(dir: string): FontSet {
	const fonts = new Map<Weight, Font>();
	for (const w of [500, 700, 800] as const) {
		const buf = readFileSync(join(dir, FILES[w]));
		fonts.set(w, parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer));
	}
	// opentype.js's own shaping (font.getPath) throws on this font's GSUB (lookup type 6 format 2), and ligatures/kerning
	// are unwanted in a fixed grid anyway, so glyphs are laid out here: advance + trackingEm * size per code point.
	const layout = (f: Font, text: string, size: number, trackingEm: number, x: number, y: number): { path: Path; width: number } => {
		const path = new Path();
		const scale = size / f.unitsPerEm;
		let cx = x;
		for (const ch of text) {
			const glyph = f.charToGlyph(ch);
			path.extend(glyph.getPath(cx, y, size));
			cx += (glyph.advanceWidth ?? 0) * scale + trackingEm * size;
		}
		return { path, width: cx - x };
	};
	const cache = new Map<string, string>();
	const font = (w: Weight): Font => fonts.get(w) as Font;
	return {
		textPath(text, weight, size, x, baselineY, trackingEm = 0) {
			const key = JSON.stringify([text, weight, size, x, baselineY, trackingEm]);
			let d = cache.get(key);
			if (d === undefined) {
				d = pathData(layout(font(weight), text, size, trackingEm, x, baselineY).path);
				cache.set(key, d);
			}
			return d;
		},
		advance(text, weight, size, trackingEm = 0) {
			return layout(font(weight), text, size, trackingEm, 0, 0).width;
		},
	};
}
