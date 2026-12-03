import type { KeyFace } from "./face.js";
import type { FontSet } from "./font.js";
import { C } from "./palette.js";
import { SYMBOLS } from "./symbols.js";

export interface Frame {
	blinkDim?: boolean;
	ripple?: 0 | 1 | 2 | 3;
	drawIn?: 0 | 1 | 2;
	bounce?: 0 | 1 | 2;
}

const DRAW_IN = ["M5 12.5L7.25 14.75", "M5 12.5L9.5 17L12.67 13.67", SYMBOLS.check] as const;
const BOUNCE = [1, 1.15, 1] as const;

/** Band words longer than 7 characters drop to 18 so they fit beside the symbol. */
export const bandWordSize = (word: string): number => (Array.from(word).length > 7 ? 18 : 20);
const r4 = (v: number): string => String(Math.round(v * 10000) / 10000);
const n = (v: number): string => String(Math.round(v * 100) / 100);
const opacityAttr = (o: number | undefined): string => (o === undefined || o === 1 ? "" : ` opacity="${n(o)}"`);
const rect = (x: number, y: number, w: number, h: number, extra: string): string =>
	`<rect x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}" ${extra}/>`;
const stroked = (d: string, color: string): string =>
	`<path d="${d}" fill="none" stroke="${color}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>`;

function dots(fg: string, ripple: Frame["ripple"]): string {
	return [6, 12, 18]
		.map((cx, i) => {
			const lifted = ripple !== undefined && ripple === i;
			const o = ripple === undefined || lifted ? 1 : 0.4;
			return `<circle cx="${cx}" cy="${lifted ? 10 : 12}" r="1.7" fill="${fg}"${opacityAttr(o)}/>`;
		})
		.join("");
}

function band(face: KeyFace, fonts: FontSet, frame: Frame): string {
	const b = face.band;
	if (!b) return "";
	let o = b.opacity ?? 1;
	if (frame.blinkDim) o *= 0.3;
	let s = `<g${opacityAttr(o)}>`;
	if (b.bg) s += rect(0, 0, 144, 36, `fill="${b.bg}"`);
	let sym: string;
	if (b.symbol === "dots") sym = dots(b.fg, frame.ripple);
	else {
		const d = b.symbol === "check" && frame.drawIn !== undefined ? DRAW_IN[frame.drawIn] : SYMBOLS[b.symbol];
		sym = stroked(d, b.fg);
	}
	s += `<g transform="translate(12 8) scale(0.8333)">${sym}</g>`;
	s += `<path d="${fonts.textPath(b.word, 800, bandWordSize(b.word), 39, 25, 0.04)}" fill="${b.fg}"/>`;
	s += "</g>";
	if (b.rule) s += rect(0, 36, 144, 2, `fill="${C.border}"`);
	return s;
}

function text(fonts: FontSet, t: string, weight: 500 | 700 | 800, size: number, x: number, y: number, color: string): string {
	return t === "" ? "" : `<path d="${fonts.textPath(t, weight, size, x, y)}" fill="${color}"/>`;
}

export function renderSvg(face: KeyFace, fonts: FontSet, frame: Frame = {}): string {
	let s = '<svg xmlns="http://www.w3.org/2000/svg" width="144" height="144" viewBox="0 0 144 144">';
	s += rect(0, 0, 144, 144, `fill="${face.fill ?? C.keyBg}"`);
	s += band(face, fonts, frame);
	s += rect(1.5, 1.5, 141, 141, `fill="none" stroke="${face.border}" stroke-width="3"`);
	if (face.lines) {
		const l = face.lines;
		s += text(fonts, l.top, 700, 20, 14, 64, l.topColor);
		s += text(fonts, l.bottom, 500, 20, 14, 90, l.bottomColor);
	}
	if (face.big) {
		const k = frame.bounce === undefined ? 1 : BOUNCE[frame.bounce];
		const size = 44 * k;
		s += `<g transform="translate(${n(36 - size / 2)} ${n(68 - size / 2)}) scale(${r4(size / 24)})">${stroked(SYMBOLS[face.big.symbol], face.big.color)}</g>`;
	}
	if (face.counts) {
		face.counts.lines.forEach((t, i) => {
			s += text(fonts, t, 700, 21, 14, [65, 92, 119][i], face.counts!.colors[i]);
		});
	}
	if (face.footer) s += text(fonts, face.footer.text, 700, 22, 14, 128, face.footer.color);
	if (face.badge) {
		s += rect(108, 108, 24, 24, `rx="6" fill="none" stroke="${C.badgeBorder}" stroke-width="2"`);
		const x = 108 + (24 - fonts.advance(face.badge, 800, 14)) / 2;
		s += text(fonts, face.badge, 800, 14, x, 125, C.workingFg);
	}
	if (face.bar !== undefined) s += rect(0, 136, 144 * face.bar, 8, `fill="${C.attentionInk}" opacity="0.35"`);
	return s + "</svg>";
}
