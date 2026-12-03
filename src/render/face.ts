import type { SymbolName } from "./symbols.js";

export type Anim = null | "blink" | "ripple" | "drawIn" | "bounce";

/** Generic, render-ready description of one key. Pure data, JSON-serialisable. */
export interface KeyFace {
	border: string;
	/** Whole-key colour (ARMED). */
	fill?: string;
	band: { word: string; symbol: SymbolName | "dots"; bg: string | null; fg: string; rule: boolean; opacity?: number } | null;
	/** Already passed through fit(). */
	lines?: { top: string; bottom: string; topColor: string; bottomColor: string };
	big?: { symbol: SymbolName; color: string };
	counts?: { lines: [string, string, string]; colors: [string, string, string] };
	footer?: { text: string; color: string };
	badge?: string;
	/** Width fraction 0..1. */
	bar?: number;
	anim: Anim;
}
