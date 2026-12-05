import type { ConnectionStatus } from "../backend/backend.js";
import type { KeyFace } from "../render/face.js";
import {
	BLANK,
	armedFace,
	controlFace,
	flashFace,
	goneFace,
	type GoneWord,
	liveFace,
	projectFace,
	promptFace,
	statusFace,
	targetFace,
	threadFace,
} from "../render/faces.js";
import type { GlobalSettings } from "../settings.js";
import type { KeyTarget } from "./deck-controller.js";
import { cut } from "./format.js";
import { liveCounts, liveLines } from "./live.js";
import { type NextCursor, nextQueue, peekNext } from "./next.js";
import type { ProjectKey } from "./projects.js";
import type { SlotLayout } from "./slots.js";
import type { DerivedThread } from "./types.js";

export type Scope = "approvals" | "all";

export interface Flash {
	kind: "SENT" | "QUEUED" | "REFUSED" | GoneWord;
	footer: string;
	/** Gone flashes: the thread that left the key, so the blank that follows makes sense. */
	gone?: { project: string; title: string };
	until: number;
	/** Return home when it expires (a successful prompt). */
	home: boolean;
}

/** Snapshot of the controller's state, enough to pick every key's face. */
export interface DeckView {
	/** Real clock: transients (flashes, one-shots, ARMED, Next cursor). */
	now: number;
	/** Clock for age footers: frozen while stale or reconnecting. */
	faceNow: number;
	frozen: boolean;
	status: ConnectionStatus;
	hadLive: boolean;
	hasSnapshot: boolean;
	settings: GlobalSettings;
	all: readonly DerivedThread[];
	byId: ReadonlyMap<string, DerivedThread>;
	/** Shown threads in attention order, unfiltered. */
	shown: readonly DerivedThread[];
	projects: readonly ProjectKey[];
	layout: SlotLayout;
	mode: "home" | "projects" | "prompts";
	filterTitle: string | null;
	selected: DerivedThread | null;
	cursor: NextCursor;
	armed: { project: string; bar: 1 | 0.67 | 0.33 } | null;
	flashes: ReadonlyMap<string, Flash>;
	/** Home keys kept for snoozed threads (key → the thread's names). */
	held: ReadonlyMap<number, { project: string; title: string }>;
	drawIn: ReadonlyMap<string, number>;
	bounce: ReadonlyMap<Scope, number>;
	prompts: readonly string[];
	/** Thread key positions present in the profile, in fill order; the last is MORE and TARGET. */
	slotKeys: readonly number[];
}


export function keyOf(t: KeyTarget): string {
	switch (t.kind) {
		case "slot":
			return `slot:${t.position}`;
		case "next":
			return `next:${t.scope}`;
		default:
			return t.kind;
	}
}

/** No data to act on: control keys dim and refuse. */
export function inactive(v: Pick<DeckView, "status" | "hadLive">): boolean {
	const k = v.status.kind;
	return k === "offline" || k === "update" || k === "signin" || (k === "connecting" && !v.hadLive);
}

const active = (until: number | undefined, now: number): boolean => until !== undefined && now < until;

function flashOf(v: DeckView, t: KeyTarget): KeyFace | null {
	const f = v.flashes.get(keyOf(t));
	if (!f || v.now >= f.until) return null;
	switch (f.kind) {
		case "SENT":
		case "QUEUED":
		case "REFUSED":
			return flashFace(f.kind, f.footer);
		default:
			return goneFace(f.kind, f.gone?.project ?? "", f.gone?.title ?? "");
	}
}

export function viewFace(v: DeckView, t: KeyTarget): KeyFace {
	switch (t.kind) {
		case "slot":
			return slotFace(v, t.position);
		case "next":
			return nextFace(v, t.scope);
		case "projects":
			return projectsKeyFace(v);
		case "stop":
			return stopFace(v);
		case "prompts":
			return promptsKeyFace(v);
		case "live":
			return liveKeyFace(v);
	}
}

function slotFace(v: DeckView, p: number): KeyFace {
	const index = v.slotKeys.indexOf(p);
	if (index < 0) return BLANK;
	const flash = flashOf(v, { kind: "slot", position: p });
	if (flash) return flash;
	switch (v.status.kind) {
		case "offline":
			return statusFace("OFFLINE");
		case "update":
			return statusFace("UPDATE", v.status.needs);
		case "signin":
			return statusFace("SIGN IN");
	}
	if (inactive(v) || !v.hasSnapshot) return BLANK;

	const blink = v.settings.blink;
	const animate = v.settings.animateWorking && !v.frozen;
	if (v.mode === "projects") {
		const pk = v.projects[index];
		return pk ? projectFace(pk, { now: v.faceNow, blink, animate }) : BLANK;
	}
	if (v.mode === "prompts") {
		if (index === v.slotKeys.length - 1) return targetFace(v.selected, v.faceNow);
		const text = v.prompts[index];
		return text === undefined ? BLANK : promptFace(text, v.selected?.projectTitle ?? null);
	}

	if (v.layout.assignment.size === 0 && v.held.size === 0) return p === 0 ? statusFace("T3") : BLANK;
	if (v.layout.showMore && index === v.slotKeys.length - 1) return controlFace("MORE", `page ${v.layout.page + 1}/${v.layout.pageCount}`);
	const entry = v.layout.assignment.get(p);
	const thread = entry && v.byId.get(entry.threadId);
	if (!thread) {
		const h = v.held.get(p);
		return h ? goneFace("SNOOZED", h.project, h.title) : BLANK;
	}
	return threadFace(thread, {
		selected: thread.id === v.selected?.id,
		now: v.faceNow,
		blink,
		animate,
		drawIn: active(v.drawIn.get(thread.id), v.now),
	});
}

function nextFace(v: DeckView, scope: Scope): KeyFace {
	if (inactive(v)) return controlFace("NEXT", "", { dim: true });
	const t = peekNext(nextQueue(v.all, scope), v.cursor, v.now);
	if (t) return controlFace("NEXT", cut(t.projectTitle, 8));
	return controlFace("CLEAR", "nobody", { bounce: active(v.bounce.get(scope), v.now) });
}

function projectsKeyFace(v: DeckView): KeyFace {
	if (inactive(v)) return controlFace("PROJECTS", "", { dim: true });
	if (v.mode === "projects") return controlFace("BACK", "home");
	if (v.filterTitle !== null) return controlFace("ALL", cut(v.filterTitle, 8));
	return controlFace("PROJECTS", String(new Set(v.shown.map((t) => t.projectId)).size));
}

function stopFace(v: DeckView): KeyFace {
	const flash = flashOf(v, { kind: "stop" });
	if (flash) return flash;
	if (inactive(v)) return controlFace("STOP", "", { dim: true });
	if (v.armed) return armedFace(v.armed.project, v.armed.bar);
	return controlFace("STOP", "2 taps");
}

function promptsKeyFace(v: DeckView): KeyFace {
	if (inactive(v)) return controlFace("PROMPTS", "", { dim: true });
	if (v.mode !== "prompts") return controlFace("PROMPTS", "");
	// BACK on the prompts page keeps the prompts symbol (Prototype board), not the projects grid.
	const f = controlFace("BACK", "home");
	return { ...f, band: f.band && { ...f.band, symbol: "lines" }, big: f.big && { ...f.big, symbol: "lines" } };
}

function liveKeyFace(v: DeckView): KeyFace {
	switch (v.status.kind) {
		case "offline":
			return liveFace(null, "OFFLINE");
		case "stale":
			return liveFace(liveLines(liveCounts(v.all)), "STALE");
	}
	if (inactive(v) || !v.hasSnapshot) return liveFace(null);
	return liveFace(liveLines(liveCounts(v.all)));
}
