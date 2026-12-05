import { cut, fit, formatAge, formatClock } from "../core/format.js";
import type { ProjectKey } from "../core/projects.js";
import type { DeckState, DerivedThread } from "../core/types.js";
import type { KeyFace } from "./face.js";
import { C } from "./palette.js";
import type { SymbolName } from "./symbols.js";

type Band = NonNullable<KeyFace["band"]>;

const STATE_BAND: Record<DeckState, Band> = {
	APPROVE: { word: "APPROVE", symbol: "alert", bg: C.attentionBg, fg: C.attentionInk, rule: false },
	ASK: { word: "ASK", symbol: "ask", bg: C.attentionBg, fg: C.attentionInk, rule: false },
	FAILED: { word: "FAILED", symbol: "cross", bg: C.failedBg, fg: C.failedFg, rule: false },
	DONE: { word: "DONE", symbol: "check", bg: C.doneBg, fg: C.doneInk, rule: false },
	WORKING: { word: "WORKING", symbol: "dots", bg: C.workingBg, fg: C.workingFg, rule: false },
	IDLE: { word: "IDLE", symbol: "moon", bg: null, fg: C.idleFg, rule: true },
};

interface FaceOpts {
	selected?: boolean;
	blink: boolean;
	animate: boolean;
	drawIn?: boolean;
}

function stateParts(t: DerivedThread, o: FaceOpts): { band: Band; border: string; dim: boolean; anim: KeyFace["anim"] } {
	const fresh = t.state === "IDLE" && t.fresh;
	const band: Band = fresh ? { ...STATE_BAND.IDLE, bg: C.freshIdleBg, fg: C.freshIdleInk, rule: false } : { ...STATE_BAND[t.state] };
	const seenFailed = t.state === "FAILED" && t.seen;
	let border: string = C.border;
	if (t.state === "FAILED") border = seenFailed ? C.idleBorder : C.failedBorder;
	else if (t.state === "IDLE") border = fresh ? C.freshIdleBorder : C.idleBorder;
	if (seenFailed) band.opacity = 0.55;
	if (o.selected) border = C.selected;
	let anim: KeyFace["anim"] = null;
	if (t.blinks && o.blink) anim = "blink";
	else if (t.state === "WORKING" && o.animate) anim = "ripple";
	else if (o.drawIn && t.state === "DONE") anim = "drawIn";
	return { band, border, dim: t.state === "WORKING" || (t.state === "IDLE" && !fresh) || seenFailed, anim };
}

function lineColors(dim: boolean): { topColor: string; bottomColor: string } {
	return dim ? { topColor: C.dimProjectText, bottomColor: C.dimTitleText } : { topColor: C.projectText, bottomColor: C.titleText };
}

function threadFooter(t: DerivedThread, now: number): string {
	if (t.state === "FAILED" && t.usageLimitResetAt !== null && Date.parse(t.usageLimitResetAt) > now) {
		return formatClock(t.usageLimitResetAt);
	}
	return formatAge(t.since, now);
}

export function threadFace(
	t: DerivedThread,
	o: { selected: boolean; now: number; blink: boolean; animate: boolean; drawIn: boolean },
): KeyFace {
	const p = stateParts(t, o);
	const face: KeyFace = {
		border: p.border,
		band: p.band,
		lines: { top: fit(t.projectTitle), bottom: fit(t.title), ...lineColors(p.dim) },
		footer: { text: threadFooter(t, o.now), color: C.footerText },
		anim: p.anim,
	};
	if (t.badge) face.badge = t.badge;
	return face;
}

function countLine(n: number): string {
	const s = `${n} ${n === 1 ? "thread" : "threads"}`;
	return Array.from(s).length <= 9 ? s : `${n} total`;
}

export function projectFace(p: ProjectKey, o: { now: number; blink: boolean; animate: boolean }): KeyFace {
	const t = p.top;
	const s = stateParts(t, { ...o, selected: false });
	const face: KeyFace = {
		border: s.border,
		band: s.band,
		lines: { top: fit(p.title), bottom: countLine(p.count), ...lineColors(s.dim) },
		footer: { text: threadFooter(t, o.now), color: C.footerText },
		anim: s.anim,
	};
	if (t.badge) face.badge = t.badge;
	return face;
}

const BAND_PLAIN = { bg: null, fg: C.idleFg, rule: true } as const;
const warnBand = (word: string, symbol: SymbolName): Band => ({ word, symbol, bg: C.warnBg, fg: C.warnFg, rule: false });

export function statusFace(kind: "OFFLINE" | "UPDATE" | "STALE" | "SIGN IN" | "T3", detail?: string): KeyFace {
	const lines = (top: string, bottom: string): KeyFace["lines"] => ({ top: fit(top), bottom: fit(bottom), ...lineColors(false) });
	const footer = (text: string): KeyFace["footer"] => ({ text, color: C.footerText });
	switch (kind) {
		case "OFFLINE":
			return {
				border: C.failedBorder,
				band: { word: "OFFLINE", symbol: "plugOff", bg: C.failedBg, fg: C.failedFg, rule: false },
				lines: lines("T3 Code", "closed"),
				footer: footer("open it"),
				anim: null,
			};
		case "UPDATE":
			return {
				border: C.warnBorder,
				band: warnBand("UPDATE", "update"),
				lines: lines("T3 Code", "protocol"),
				footer: footer(detail ? `needs ${detail}` : "update"),
				anim: null,
			};
		case "STALE":
			return {
				border: C.warnBorder,
				band: warnBand("STALE", "clock"),
				lines: lines("no news", ""),
				footer: footer(detail ?? ""),
				anim: null,
			};
		case "SIGN IN":
			return {
				border: C.warnBorder,
				band: warnBand("SIGN IN", "key"),
				lines: lines("T3 Code", "no access"),
				footer: footer("settings"),
				anim: null,
			};
		case "T3":
			return {
				border: C.border,
				band: { word: "T3", symbol: "plus", ...BAND_PLAIN },
				big: { symbol: "plus", color: C.selected },
				footer: footer("none yet"),
				anim: null,
			};
	}
}

export function controlFace(
	kind: "MORE" | "NEXT" | "CLEAR" | "PROJECTS" | "BACK" | "ALL" | "STOP" | "PROMPTS",
	footer: string,
	o: { dim?: boolean; bounce?: boolean } = {},
): KeyFace {
	let symbol: SymbolName;
	let bandFg: string = C.idleFg;
	let bigColor: string = C.projectText;
	let border: string = C.border;
	switch (kind) {
		case "MORE": symbol = "more"; break;
		case "NEXT": symbol = "next"; bandFg = C.nextBand; bigColor = C.nextBig; border = C.nextBorder; break;
		case "CLEAR": symbol = "check"; bandFg = C.clearFg; bigColor = C.clearFg; border = C.clearBorder; break;
		case "PROJECTS": symbol = "grid"; break;
		case "BACK":
		case "ALL": symbol = "grid"; border = C.activeBorder; break;
		case "STOP": symbol = "stop"; break;
		case "PROMPTS": symbol = "lines"; break;
	}
	const band: Band = { word: kind, symbol, bg: null, fg: bandFg, rule: true };
	if (o.dim) {
		band.opacity = 0.55;
		bigColor = C.idleBorder;
	}
	return {
		border,
		band,
		big: { symbol, color: bigColor },
		footer: { text: footer, color: C.footerText },
		anim: o.bounce ? "bounce" : null,
	};
}

export function armedFace(target: string, bar: 1 | 0.67 | 0.33): KeyFace {
	return {
		border: C.attentionBg,
		fill: C.attentionBg,
		band: { word: "ARMED", symbol: "stop", bg: null, fg: C.attentionInk, rule: false },
		big: { symbol: "stop", color: C.attentionInk },
		footer: { text: `to ${cut(target, 5)}`, color: C.attentionInk },
		bar,
		anim: null,
	};
}

export function flashFace(kind: "SENT" | "QUEUED" | "REFUSED", footer: string): KeyFace {
	const f = { text: footer, color: C.footerText };
	if (kind === "REFUSED") {
		return {
			border: C.failedBorder,
			band: { word: "REFUSED", symbol: "cross", bg: C.failedBg, fg: C.failedFg, rule: false },
			big: { symbol: "cross", color: C.failedFg },
			footer: f,
			anim: null,
		};
	}
	const symbol: SymbolName = kind === "SENT" ? "check" : "clock";
	return {
		border: C.border,
		band: { word: kind, symbol, bg: null, fg: C.doneBg, rule: true },
		big: { symbol, color: C.doneBg },
		footer: f,
		anim: null,
	};
}

export type GoneWord = "SETTLED" | "SNOOZED" | "ARCHIVED" | "DELETED" | "REMOVED";

const GONE_SYMBOL: Record<GoneWord, SymbolName> = {
	SETTLED: "check",
	SNOOZED: "clock",
	ARCHIVED: "cross",
	DELETED: "cross",
	REMOVED: "cross",
};

/** A key whose thread just left the board: says why, dimmed, before it goes blank. */
export function goneFace(word: GoneWord, project: string, title: string): KeyFace {
	return {
		border: C.idleBorder,
		band: { word, symbol: GONE_SYMBOL[word], ...BAND_PLAIN, opacity: 0.55 },
		lines: { top: fit(project), bottom: fit(title), ...lineColors(true) },
		footer: { text: "", color: C.footerText },
		anim: null,
	};
}

export function liveFace(lines: [string, string, string] | null, word: "LIVE" | "STALE" | "OFFLINE" = "LIVE"): KeyFace {
	const band: Band =
		word === "LIVE"
			? { word, symbol: "pulse", bg: null, fg: C.liveBand, rule: true }
			: word === "STALE"
				? warnBand(word, "clock")
				: { word, symbol: "plugOff", bg: C.failedBg, fg: C.failedFg, rule: false };
	const face: KeyFace = {
		border: word === "STALE" ? C.warnBorder : word === "OFFLINE" ? C.failedBorder : C.border,
		band,
		anim: null,
	};
	if (lines) face.counts = { lines, colors: [C.liveWaiting, C.liveDone, C.liveWorking] };
	return face;
}

export function promptFace(text: string, targetProject: string | null): KeyFace {
	return {
		border: C.border,
		band: { word: "PROMPT", symbol: "lines", ...BAND_PLAIN },
		lines: {
			top: fit(text),
			bottom: targetProject ? `to ${cut(targetProject, 6)}` : "",
			...lineColors(false),
		},
		anim: null,
	};
}

export function targetFace(t: DerivedThread | null, now: number): KeyFace {
	const band: Band = { word: "TARGET", symbol: "target", ...BAND_PLAIN };
	if (!t) {
		return { border: C.selected, band, lines: { top: "nobody", bottom: "pick one", ...lineColors(true) }, anim: null };
	}
	const face: KeyFace = {
		border: C.selected,
		band,
		lines: { top: fit(t.projectTitle), bottom: fit(t.title), ...lineColors(false) },
		footer: { text: formatAge(t.since, now), color: C.footerText },
		anim: null,
	};
	if (t.badge) face.badge = t.badge;
	return face;
}

export const BLANK: KeyFace = { border: C.keyBg, band: null, anim: null };
