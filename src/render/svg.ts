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

/**
 * Key geometry. The deck shows every key under a rounded mask (measured in the Stream Deck app on an
 * MK.2: radius ≈ 14 of 144). Whatever reaches an edge follows that curve, so the mask never cuts it:
 * the frame is a rounded ring whose outer edge sits 1.5 in, fills stop at its inner edge, and content
 * keeps to a column 14 in from each side.
 */
export const MASK_R = 14;
const RING_W = 3;
/** Centre line of the ring and its radius: the outer edge is MASK_R, 1.5 in. */
const RING_IN = 1.5 + RING_W / 2;
const RING_R = MASK_R - RING_W / 2;
/** Inner edge of the ring, where fills start. */
const INNER = RING_IN + RING_W / 2;
/** Band bottom. Its visible part runs INNER..BAND_H; symbol and word are centred on that. */
const BAND_H = 38;
/** Content column. */
const SAFE = 14;
const r4 = (v: number): string => String(Math.round(v * 10000) / 10000);
const n = (v: number): string => String(Math.round(v * 100) / 100);
const opacityAttr = (o: number | undefined): string => (o === undefined || o === 1 ? "" : ` opacity="${n(o)}"`);
const rect = (x: number, y: number, w: number, h: number, extra: string): string =>
	`<rect x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}" ${extra}/>`;
/** The band's fill: square bottom, top corners concentric with the ring. It starts under the ring's
 * centre line so the ring covers the seam. */
function bandShape(): string {
	const a = RING_IN, r = RING_R, z = 144 - RING_IN;
	return `M${n(a)} ${BAND_H}V${n(a + r)}A${n(r)} ${n(r)} 0 0 1 ${n(a + r)} ${n(a)}H${n(z - r)}A${n(r)} ${n(r)} 0 0 1 ${n(z)} ${n(a + r)}V${BAND_H}Z`;
}
const stroked =(d: string, color: string): string =>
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
	if (b.bg) s += `<path d="${bandShape()}" fill="${b.bg}"/>`;
	let sym: string;
	if (b.symbol === "dots") sym = dots(b.fg, frame.ripple);
	else {
		const d = b.symbol === "check" && frame.drawIn !== undefined ? DRAW_IN[frame.drawIn] : SYMBOLS[b.symbol];
		sym = stroked(d, b.fg);
	}
	s += `<g transform="translate(12 11) scale(0.8333)">${sym}</g>`;
	s += `<path d="${fonts.textPath(b.word, 800, bandWordSize(b.word), 39, 28, 0.04)}" fill="${b.fg}"/>`;
	s += "</g>";
	if (b.rule) s += rect(INNER, BAND_H, 144 - 2 * INNER, 2, `fill="${C.border}"`);
	return s;
}

function text(fonts: FontSet, t: string, weight: 500 | 700 | 800, size: number, x: number, y: number, color: string): string {
	return t === "" ? "" : `<path d="${fonts.textPath(t, weight, size, x, y)}" fill="${color}"/>`;
}

export function renderSvg(face: KeyFace, fonts: FontSet, frame: Frame = {}): string {
	let s = '<svg xmlns="http://www.w3.org/2000/svg" width="144" height="144" viewBox="0 0 144 144">';
	s += rect(0, 0, 144, 144, `fill="${face.fill ?? C.keyBg}"`);
	s += band(face, fonts, frame);
	const side = 144 - 2 * RING_IN;
	s += rect(RING_IN, RING_IN, side, side, `rx="${n(RING_R)}" fill="none" stroke="${face.border}" stroke-width="${RING_W}"`);
	if (face.lines) {
		const l = face.lines;
		s += text(fonts, l.top, 700, 20, SAFE, 66, l.topColor);
		s += text(fonts, l.bottom, 500, 20, SAFE, 92, l.bottomColor);
	}
	if (face.big) {
		const k = frame.bounce === undefined ? 1 : BOUNCE[frame.bounce];
		const size = 44 * k;
		s += `<g transform="translate(${n(36 - size / 2)} ${n(71 - size / 2)}) scale(${r4(size / 24)})">${stroked(SYMBOLS[face.big.symbol], face.big.color)}</g>`;
	}
	if (face.counts) {
		face.counts.lines.forEach((t, i) => {
			s += text(fonts, t, 700, 21, SAFE, [67, 93, 119][i], face.counts!.colors[i]);
		});
	}
	if (face.footer) s += text(fonts, face.footer.text, 700, 22, SAFE, 128, face.footer.color);
	if (face.badge) {
		// Right edge on the content column, centred on the footer's digits.
		const bx = 144 - SAFE - 24;
		s += rect(bx + 1, 107, 22, 22, `rx="5" fill="none" stroke="${C.badgeBorder}" stroke-width="2"`);
		const x = bx + (24 - fonts.advance(face.badge, 800, 14)) / 2;
		s += text(fonts, face.badge, 800, 14, x, 123, C.workingFg);
	}
	if (face.bar !== undefined) {
		// The time left, on a track inside the content column so the corners never cut it.
		const bw = 144 - 2 * SAFE;
		s += rect(SAFE, 135, bw, 4, `rx="2" fill="${C.attentionInk}" opacity="0.15"`);
		s += rect(SAFE, 135, bw * face.bar, 4, `rx="2" fill="${C.attentionInk}" opacity="0.6"`);
	}
	return s + "</svg>";
}
