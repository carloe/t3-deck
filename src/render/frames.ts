import type { KeyFace } from "./face.js";
import type { FontSet } from "./font.js";
import { renderSvg, type Frame } from "./svg.js";

export interface FrameSet {
	frames: string[];
	stepMs: number;
	loop: boolean;
}

const cache = new WeakMap<FontSet, Map<string, FrameSet>>();

function build(face: KeyFace, fonts: FontSet): FrameSet {
	const set = (frames: Frame[], stepMs: number, loop: boolean): FrameSet => ({ frames: frames.map((f) => renderSvg(face, fonts, f)), stepMs, loop });
	switch (face.anim) {
		case "blink":
			return set([{}, { blinkDim: true }], 500, true);
		case "ripple":
			return set([{ ripple: 0 }, { ripple: 1 }, { ripple: 2 }, { ripple: 3 }], 300, true);
		case "drawIn":
			return set([{ drawIn: 0 }, { drawIn: 1 }, { drawIn: 2 }], 150, false);
		case "bounce":
			return set([{ bounce: 0 }, { bounce: 1 }, { bounce: 2 }], 150, false);
		default:
			return set([{}], 0, false);
	}
}

/** All frames for a face, cached by JSON(face) per font set. */
export function framesFor(face: KeyFace, fonts: FontSet): FrameSet {
	let m = cache.get(fonts);
	if (!m) cache.set(fonts, (m = new Map()));
	const key = JSON.stringify(face);
	let hit = m.get(key);
	if (!hit) {
		if (m.size > 200) m.clear();
		m.set(key, (hit = build(face, fonts)));
	}
	return hit;
}
