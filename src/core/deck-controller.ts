import type { CommandResult, ConnectionStatus } from "../backend/backend.js";
import { type GlobalSettings, parseGlobal, promptList } from "../settings.js";
import type { KeyFace } from "../render/face.js";
import { type DeckView, type Flash, type Scope, inactive, keyOf, viewFace } from "./deck-faces.js";
import { deriveAll } from "./derive.js";
import { cut } from "./format.js";
import { type ArmedStop, type Refusal, canPrompt, canStop } from "./guards.js";
import { type NextCursor, nextQueue, pickNext } from "./next.js";
import { orderThreads } from "./order.js";
import { projectKeys } from "./projects.js";
import { hasOpenOrderFix } from "./server-features.js";
import { emptyShell, type ShellState } from "./shell-store.js";
import { ALL_SLOT_KEYS, assignSlots, type SlotLayout } from "./slots.js";
import type { GoneWord } from "../render/faces.js";
import type { DeckState, DerivedThread } from "./types.js";

export type KeyTarget =
	| { kind: "slot"; position: number }
	| { kind: "next"; scope: "approvals" | "all" }
	| { kind: "projects" }
	| { kind: "stop" }
	| { kind: "prompts" }
	| { kind: "live" };

export type Effect =
	| { type: "open"; threadId: string }
	| { type: "openApp" }
	| { type: "stop"; threadId: string }
	| { type: "prompt"; threadId: string; text: string; mode: "start" | "queue" }
	| { type: "retrySignIn" }
	| { type: "alert" };

export const FLASH_MS = 1500;
/** How long a key says why its thread left (SETTLED, SNOOZED, …) before it goes blank. */
export const GONE_MS = 3000;
export const ARM_MS = 3000;
/** How long a deck press waits for T3 to echo its open before echoes of earlier presses count again. */
export const ECHO_MS = 2000;
export const ONE_SHOT_MS = 450;
const SLOT_KEYS = 10;
const SCOPES: readonly Scope[] = ["approvals", "all"];
const alert = (): Effect[] => [{ type: "alert" }];

const REFUSAL_FOOTER: Record<Exclude<Refusal, "pending">, string> = {
	"pick-one": "pick one",
	gone: "gone",
	changed: "changed",
	"no-run": "no run",
	offline: "offline",
	working: "working",
};

/**
 * The deck's UI state machine. Pure apart from the injected clock: inputs are the shell, the
 * connection status, settings and presses; outputs are one KeyFace per target and press effects.
 */
export class DeckController {
	readonly #now: () => number;
	readonly #refuseWorking: boolean;
	readonly #subs = new Set<() => void>();

	#shell: ShellState = emptyShell;
	#status: ConnectionStatus = { kind: "connecting" };
	#settings: GlobalSettings = parseGlobal({});
	#hadLive = false;
	#frozenAt: number | null = null;

	#all: DerivedThread[] = [];
	#byId = new Map<string, DerivedThread>();
	#shown: DerivedThread[] = [];
	#layout: SlotLayout = { assignment: new Map(), page: 0, pageCount: 1, showMore: false };

	#mode: DeckView["mode"] = "home";
	#filter: string | null = null;
	#page = 0;
	#selected: string | null = null;
	/** When the selection was last made: a deck press (now) or a T3 open (its openedAt). */
	#selectedAt = Number.NEGATIVE_INFINITY;
	/** Threads deck presses opened within ECHO_MS of the last press (id → press time); their opens may be late echoes. */
	#deckOpens = new Map<string, number>();
	/** The last deck press, until T3 echoes its open or ECHO_MS passes. */
	#awaiting: { id: string; until: number } | null = null;
	/** The server records every thread switch, so the selection follows T3 Code too. */
	#followOpens = false;
	/** Thread key positions present in the profile, in fill order. */
	#slotKeys: readonly number[] = ALL_SLOT_KEYS;
	#cursor: NextCursor = { lastId: null, lastIndex: 0, at: 0 };
	#armed: (ArmedStop & { project: string; step: 1 | 0.67 | 0.33 }) | null = null;
	#flashes = new Map<string, Flash>();
	/** Names of the threads on the keys, for a thread that vanishes from the shell entirely. */
	#goneTitles = new Map<string, { project: string; title: string }>();
	/** Home keys kept for snoozed threads: they say SNOOZED until the thread returns or a newcomer needs the key. */
	#held = new Map<number, { threadId: string; project: string; title: string }>();
	/** Saved home keys from the settings, used once to seed the layout from the first snapshot. */
	#restore: Map<number, { threadId: string }> | null | undefined = undefined;
	#inflight = new Map<string, string>();
	#drawIn = new Map<string, number>();
	#bounce = new Map<Scope, number>();
	#prevState = new Map<string, DeckState>();
	#queueFull = new Map<Scope, boolean>();
	#lastSecond: number;

	constructor(opts: { now: () => number; refuseWorking: boolean }) {
		this.#now = opts.now;
		this.#refuseWorking = opts.refuseWorking;
		this.#lastSecond = Math.floor(opts.now() / 1000);
	}

	// ---- inputs --------------------------------------------------------------------------------

	setShell(s: ShellState): void {
		this.#shell = s;
		this.#recompute();
		this.#emit();
	}

	setStatus(s: ConnectionStatus): void {
		if (s.kind === "live") this.#hadLive = true;
		const freeze = s.kind === "stale" || (s.kind === "connecting" && this.#hadLive);
		if (!freeze) this.#frozenAt = null;
		else if (this.#frozenAt === null) this.#frozenAt = this.#now();
		this.#status = s;
		this.#emit();
	}

	setSettings(g: GlobalSettings): void {
		this.#settings = g;
		if (this.#restore === undefined) {
			const saved = Object.entries(g.slots ?? {})
				.map(([k, id]) => [Number(k), { threadId: id }] as const)
				.filter(([k]) => Number.isInteger(k) && k >= 0 && k < SLOT_KEYS);
			this.#restore = new Map(saved);
		}
		this.#recompute();
		this.#emit();
	}

	/**
	 * The thread key positions present in the profile. An empty set (the profile page left, keys
	 * not yet back) keeps the current one, so the layout survives a page switch.
	 */
	setSlotKeys(keys: readonly number[]): void {
		const next = [...new Set(keys)].filter((k) => Number.isInteger(k) && k >= 0 && k < SLOT_KEYS).sort((a, b) => a - b);
		if (next.length === 0 || next.join() === this.#slotKeys.join()) return;
		this.#slotKeys = next;
		this.#recompute();
		this.#emit();
	}

	setServerVersion(v: string | undefined): void {
		const follow = hasOpenOrderFix(v);
		if (follow === this.#followOpens) return;
		this.#followOpens = follow;
		this.#recompute();
		this.#emit();
	}

	onChange(fn: () => void): () => void {
		this.#subs.add(fn);
		return () => {
			this.#subs.delete(fn);
		};
	}

	// ---- outputs -------------------------------------------------------------------------------

	/** The home page's keys (key → thread id) to save, or null while filtered, paged or before data. */
	homeSlots(): Record<string, string> | null {
		if (!this.#shell.hasSnapshot || this.#filter !== null || this.#page !== 0) return null;
		return Object.fromEntries([...this.#layout.assignment].map(([k, v]) => [String(k), v.threadId]));
	}

	face(t: KeyTarget): KeyFace {
		return viewFace(this.#view(), t);
	}

	press(t: KeyTarget): Effect[] {
		const fx = this.#press(t);
		this.#emit();
		return fx;
	}

	commandDone(kind: "stop" | "prompt", target: KeyTarget, result: CommandResult, mode?: "start" | "queue"): Effect[] {
		const key = keyOf(target);
		const project = this.#inflight.get(key) ?? "";
		this.#inflight.delete(key);
		// A prompt result that lands after leaving the prompts page has no key left to flash on.
		const onKey = kind === "stop" || this.#mode === "prompts";
		if (onKey) {
			if (result.ok) this.#flash(key, kind === "prompt" && mode === "queue" ? "QUEUED" : "SENT", cut(project, 8), kind === "prompt");
			else this.#flash(key, "REFUSED", "failed", false);
			this.#emit();
		}
		return result.ok ? [] : alert();
	}

	/** Called every 250 ms: ARMED steps, flash expiry, one-shots, and once a second for age footers. */
	tick(): void {
		const now = this.#now();
		let changed = false;

		if (this.#armed) {
			if (now - this.#armed.armedAt >= ARM_MS) {
				this.#armed = null;
				changed = true;
			} else {
				const step = armStep(this.#armed.armedAt, now);
				if (step !== this.#armed.step) {
					this.#armed.step = step;
					changed = true;
				}
			}
		}
		for (const [key, f] of this.#flashes) {
			if (now < f.until) continue;
			this.#flashes.delete(key);
			if (f.home && this.#mode === "prompts") this.#setMode("home");
			changed = true;
		}
		for (const m of [this.#drawIn, this.#bounce] as Map<unknown, number>[]) {
			for (const [k, until] of m) {
				if (now < until) continue;
				m.delete(k);
				changed = true;
			}
		}

		const second = Math.floor(now / 1000);
		if (second !== this.#lastSecond) {
			this.#lastSecond = second;
			// Snooze ends, usage limits lift and the Next cursor resets with time.
			this.#recompute();
			changed = true;
		}
		if (changed) this.#emit();
	}

	// ---- state ---------------------------------------------------------------------------------

	#recompute(): void {
		const now = this.#now();
		this.#all = deriveAll(this.#shell, now, this.#settings);
		this.#byId = new Map(this.#all.map((t) => [t.id, t]));
		if (this.#selected !== null && !this.#byId.has(this.#selected)) this.#selected = null;
		this.#followT3();

		this.#shown = orderThreads(this.#all.filter((t) => t.shown));
		const before = this.#layout.assignment;
		let prevAssignment = before;
		if (this.#shell.hasSnapshot && this.#restore) {
			// First data after a restart: start from the saved keys. Saved threads that are gone just leave holes.
			if (this.#filter === null && this.#page === 0) prevAssignment = this.#restore;
			this.#restore = null;
		}
		if (this.#filter !== null && !this.#shown.some((t) => t.projectId === this.#filter)) {
			// The filtered project has nothing left to show: drop the filter rather than strand an empty board.
			this.#filter = null;
			this.#page = 0;
			prevAssignment = new Map();
		}
		const home = this.#filter === null ? this.#shown : this.#shown.filter((t) => t.projectId === this.#filter);
		if (this.#mode === "home") this.#holdSnoozed(before, now);
		const held = new Map([...this.#held].map(([k, h]) => [k, h.threadId]));
		this.#layout = assignSlots(prevAssignment, home, this.#page, held, this.#slotKeys);
		this.#page = this.#layout.page;
		this.#releaseHeld(now);
		if (this.#mode === "home") this.#flashGone(before, now);

		const visible = new Set(this.#mode === "home" ? [...this.#layout.assignment.values()].map((e) => e.threadId) : []);
		for (const t of this.#all) {
			const prev = this.#prevState.get(t.id);
			if (prev !== undefined && prev !== "DONE" && t.state === "DONE" && visible.has(t.id)) this.#drawIn.set(t.id, now + ONE_SHOT_MS);
		}
		this.#prevState = new Map(this.#all.map((t) => [t.id, t.state]));

		for (const scope of SCOPES) {
			const full = nextQueue(this.#all, scope).length > 0;
			if (this.#queueFull.get(scope) === true && !full) this.#bounce.set(scope, now + ONE_SHOT_MS);
			this.#queueFull.set(scope, full);
		}
	}

	/**
	 * A key whose thread left the board (settled, snoozed, archived, …) says why for a moment, so
	 * the blank that follows doesn't look like a fault. Threads merely hidden by a setting or paged
	 * out don't count, and a key some other thread now holds shows that thread instead.
	 */
	#flashGone(before: ReadonlyMap<number, { threadId: string }>, now: number): void {
		const shownIds = new Set(this.#shown.map((t) => t.id));
		for (const [p, { threadId }] of before) {
			if (shownIds.has(threadId) || this.#layout.assignment.has(p)) continue;
			const t = this.#byId.get(threadId);
			if (t?.listed) continue;
			const was = this.#goneTitles.get(threadId);
			const word = goneWord(this.#shell.threads.get(threadId), now);
			if (word === "SNOOZED") continue; // held by #holdSnoozed instead
			const gone = { project: t?.projectTitle ?? was?.project ?? "", title: t?.title ?? was?.title ?? "" };
			this.#flashes.set(`slot:${p}`, { kind: word, footer: "", until: now + GONE_MS, home: false, gone });
		}
		for (const p of this.#layout.assignment.keys()) {
			const f = this.#flashes.get(`slot:${p}`);
			if (f?.gone) this.#flashes.delete(`slot:${p}`);
		}
		this.#goneTitles = new Map(
			[...this.#layout.assignment.values()].flatMap(({ threadId }) => {
				const t = this.#byId.get(threadId);
				return t ? [[threadId, { project: t.projectTitle, title: t.title }] as const] : [];
			}),
		);
	}

	/** A key whose thread was just snoozed is kept for it, before newcomers are placed. */
	#holdSnoozed(before: ReadonlyMap<number, { threadId: string }>, now: number): void {
		const shownIds = new Set(this.#shown.map((t) => t.id));
		for (const [p, { threadId }] of before) {
			if (shownIds.has(threadId)) continue;
			const t = this.#byId.get(threadId);
			if (t?.listed || goneWord(this.#shell.threads.get(threadId), now) !== "SNOOZED") continue;
			const was = this.#goneTitles.get(threadId);
			this.#flashes.delete(`slot:${p}`);
			this.#held.set(p, { threadId, project: t?.projectTitle ?? was?.project ?? "", title: t?.title ?? was?.title ?? "" });
		}
	}

	/**
	 * A held key lets go once another thread holds it (its own thread back from snooze, or a
	 * newcomer) or its thread is no longer snoozed; a thread that left for good says why, like
	 * any other key.
	 */
	#releaseHeld(now: number): void {
		const usable = new Set(this.#layout.showMore ? this.#slotKeys.slice(0, -1) : this.#slotKeys);
		for (const [p, h] of this.#held) {
			if (!usable.has(p) || this.#layout.assignment.has(p)) {
				this.#held.delete(p);
				continue;
			}
			const word = goneWord(this.#shell.threads.get(h.threadId), now);
			if (word === "SNOOZED") continue;
			this.#held.delete(p);
			if (this.#mode === "home" && !this.#byId.get(h.threadId)?.listed) {
				this.#flashes.set(`slot:${p}`, { kind: word, footer: "", until: now + GONE_MS, home: false, gone: { project: h.project, title: h.title } });
			}
		}
	}

	#view(): DeckView {
		const now = this.#now();
		const filterTitle = this.#filter === null ? null : (this.#shell.projects.get(this.#filter)?.title ?? "");
		return {
			now,
			faceNow: this.#frozenAt ?? now,
			frozen: this.#frozenAt !== null,
			status: this.#status,
			hadLive: this.#hadLive,
			hasSnapshot: this.#shell.hasSnapshot,
			settings: this.#settings,
			all: this.#all,
			byId: this.#byId,
			shown: this.#shown,
			projects: projectKeys(this.#shown),
			layout: this.#layout,
			mode: this.#mode,
			filterTitle,
			selected: this.#selected === null ? null : (this.#byId.get(this.#selected) ?? null),
			cursor: this.#cursor,
			armed: this.#armed && { project: this.#armed.project, bar: armStep(this.#armed.armedAt, now) },
			flashes: this.#flashes,
			held: this.#held,
			drawIn: this.#drawIn,
			bounce: this.#bounce,
			prompts: promptList(this.#settings),
			slotKeys: this.#slotKeys,
		};
	}

	/** No data to act on: control keys dim and refuse. */
	#inactive(): boolean {
		return inactive({ status: this.#status, hadLive: this.#hadLive });
	}

	#setMode(m: DeckView["mode"]): void {
		if (m === this.#mode) return;
		this.#mode = m;
		if (this.#page !== 0) this.#held.clear();
		this.#page = 0;
		for (const key of this.#flashes.keys()) if (key.startsWith("slot:")) this.#flashes.delete(key);
		this.#recompute();
	}

	/** Filter changes reset the page and return home; the slots refill from key 1 (a new board, nothing to keep still). */
	#setFilter(projectId: string | null): void {
		this.#filter = projectId;
		this.#page = 0;
		this.#layout = { ...this.#layout, assignment: new Map() };
		this.#held.clear();
		if (this.#mode === "home") this.#recompute();
		else this.#setMode("home");
	}

	/**
	 * The thread T3 Code showed last becomes the selection when that open is newer than the last
	 * selection (a deck press or an earlier open), so a stale or resent open never undoes a press.
	 *
	 * While the last deck press awaits its own echo, an open of a thread an earlier deck press
	 * opened is that press's late echo: it's used up without selecting, so pressing A then B
	 * can't briefly flip back to A. Opens of any other thread still win.
	 *
	 * Held while a prompt is in flight or its SENT/QUEUED flash shows, so TARGET keeps naming the
	 * thread the prompt went to; the opens that arrived meanwhile apply once the hold lifts.
	 */
	#followT3(): void {
		if (!this.#followOpens || this.#promptShowing()) return;
		const now = this.#now();
		if (this.#awaiting && now >= this.#awaiting.until) this.#awaiting = null;
		const fresh = this.#all.filter((t) => t.openedAt !== null && t.openedAt > this.#selectedAt).sort((x, y) => (x.openedAt ?? 0) - (y.openedAt ?? 0));
		let pick: DerivedThread | undefined;
		for (const t of fresh) {
			this.#selectedAt = t.openedAt ?? this.#selectedAt;
			const awaiting = this.#awaiting;
			if (awaiting && t.id !== awaiting.id && this.#deckOpens.has(t.id)) continue;
			if (awaiting && t.id === awaiting.id) this.#awaiting = null;
			pick = t;
		}
		if (pick) this.#select(pick.id);
	}

	/** A prompt is out, or its SENT/QUEUED flash is still on its key. */
	#promptShowing(): boolean {
		for (const key of this.#inflight.keys()) if (key.startsWith("slot:")) return true;
		for (const f of this.#flashes.values()) if (f.home) return true;
		return false;
	}

	/**
	 * A deck press outranks every open seen so far, even one stamped ahead of this Mac's clock
	 * (a phone running fast); only a later open moves the selection again.
	 */
	#pressSelect(id: string): void {
		this.#select(id);
		const now = this.#now();
		let newest = now;
		for (const t of this.#all) if (t.openedAt !== null && t.openedAt > newest) newest = t.openedAt;
		this.#selectedAt = newest;
		for (const [d, at] of this.#deckOpens) if (now - at >= ECHO_MS) this.#deckOpens.delete(d);
		this.#deckOpens.set(id, now);
		this.#awaiting = { id, until: now + ECHO_MS };
	}

	#select(id: string): void {
		if (this.#armed && this.#armed.threadId !== id) this.#armed = null;
		this.#selected = id;
	}

	#flash(key: string, kind: Flash["kind"], footer: string, home: boolean): void {
		this.#flashes.set(key, { kind, footer, until: this.#now() + FLASH_MS, home });
	}

	#refuse(key: string, reason: Refusal, t?: DerivedThread): Effect[] {
		const footer = reason === "pending" ? (t?.state === "ASK" ? "ask" : "approve") : REFUSAL_FOOTER[reason];
		this.#flash(key, "REFUSED", footer, false);
		return alert();
	}

	#emit(): void {
		for (const fn of [...this.#subs]) fn();
	}

	// ---- presses -------------------------------------------------------------------------------

	#press(t: KeyTarget): Effect[] {
		switch (t.kind) {
			case "slot":
				return this.#pressSlot(t.position);
			case "live":
				return [{ type: "openApp" }];
		}
		// One command at a time: while a stop or prompt is out, Stop is inert (no arming, no flash).
		if (t.kind === "stop" && this.#inflight.size > 0) return [];
		if (this.#inactive()) return alert();
		switch (t.kind) {
			case "next":
				return this.#pressNext(t.scope);
			case "projects":
				if (this.#mode === "projects") this.#setMode("home");
				else if (this.#filter !== null) this.#setFilter(null);
				else this.#setMode("projects");
				return [];
			case "prompts":
				this.#setMode(this.#mode === "prompts" ? "home" : "prompts");
				return [];
			case "stop":
				return this.#pressStop();
		}
	}

	#pressSlot(p: number): Effect[] {
		const index = this.#slotKeys.indexOf(p);
		if (index < 0) return [];
		switch (this.#status.kind) {
			case "offline":
			case "update":
				return [{ type: "openApp" }];
			case "signin":
				return [{ type: "retrySignIn" }];
		}
		if (this.#inactive() || !this.#shell.hasSnapshot) return [];

		if (this.#mode === "projects") {
			const pk = projectKeys(this.#shown)[index];
			if (!pk) return [];
			this.#setFilter(pk.projectId);
			return [];
		}
		if (this.#mode === "prompts") return this.#pressPrompt(p, index);

		if (this.#layout.assignment.size === 0 && this.#held.size === 0) return p === 0 ? [{ type: "openApp" }] : [];
		if (this.#layout.showMore && index === this.#slotKeys.length - 1) {
			this.#page = (this.#page + 1) % this.#layout.pageCount;
			this.#held.clear();
			this.#recompute();
			return [];
		}
		const entry = this.#layout.assignment.get(p);
		const thread = entry && this.#byId.get(entry.threadId);
		if (!thread) return [];
		this.#pressSelect(thread.id);
		const i = nextQueue(this.#all, "all").findIndex((q) => q.id === thread.id);
		this.#cursor = { lastId: thread.id, lastIndex: Math.max(0, i), at: this.#now() };
		return [{ type: "open", threadId: thread.openId }];
	}

	/** The last thread key is TARGET; prompts fill the keys before it, in order. */
	#pressPrompt(p: number, index: number): Effect[] {
		if (index === this.#slotKeys.length - 1) {
			this.#setMode("home");
			return [];
		}
		const text = promptList(this.#settings)[index];
		// A prompt key (even one showing a flash) does nothing while a stop or prompt is out.
		if (text === undefined || this.#inflight.size > 0) return [];
		const key = `slot:${p}`;
		const sel = this.#selected === null ? undefined : this.#byId.get(this.#selected);
		const g = canPrompt(sel, this.#status, this.#refuseWorking);
		if (!g.ok) return this.#refuse(key, g.reason, sel);
		if (!sel) return [];
		this.#inflight.set(key, sel.projectTitle);
		return [{ type: "prompt", threadId: sel.id, text, mode: g.mode }];
	}

	#pressNext(scope: Scope): Effect[] {
		const r = pickNext(nextQueue(this.#all, scope), this.#cursor, this.#now());
		if (!r.thread) return [];
		this.#cursor = r.cursor;
		this.#pressSelect(r.thread.id);
		this.#setMode("home");
		return [{ type: "open", threadId: r.thread.openId }];
	}

	#pressStop(): Effect[] {
		const now = this.#now();
		const armed = this.#armed;
		if (armed && now - armed.armedAt < ARM_MS) {
			this.#armed = null;
			const current = this.#byId.get(armed.threadId);
			const g = canStop(armed, current);
			if (!g.ok) return this.#refuse("stop", g.reason, current);
			this.#inflight.set("stop", armed.project);
			return [{ type: "stop", threadId: armed.threadId }];
		}
		const sel = this.#selected === null ? undefined : this.#byId.get(this.#selected);
		if (!sel) return this.#refuse("stop", "pick-one");
		this.#armed = { threadId: sel.id, state: sel.state, activeRunId: sel.activeRunId, armedAt: now, project: sel.projectTitle, step: 1 };
		return [];
	}
}

function goneWord(t: { archivedAt: string | null; deletedAt: string | null; settledAt: string | null; snoozedUntil: string | null } | undefined, now: number): GoneWord {
	if (!t) return "REMOVED";
	if (t.deletedAt != null) return "DELETED";
	if (t.archivedAt != null) return "ARCHIVED";
	if (t.snoozedUntil != null && Date.parse(t.snoozedUntil) > now) return "SNOOZED";
	return "SETTLED";
}

/** ARMED bar: 1 for 0–1 s, 0.67 for 1–2 s, 0.33 from 2 s until disarm at 3 s. */
function armStep(armedAt: number, now: number): 1 | 0.67 | 0.33 {
	const e = now - armedAt;
	return e < 1000 ? 1 : e < 2000 ? 0.67 : 0.33;
}
