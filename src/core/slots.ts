import type { DerivedThread } from "./types.js";

export type SlotAssignment = ReadonlyMap<number, { threadId: string }>;

export interface SlotLayout {
	assignment: SlotAssignment;
	page: number;
	pageCount: number;
	showMore: boolean;
}

/** Every thread key position on a 5 × 3 deck (the top two rows). */
export const ALL_SLOT_KEYS: readonly number[] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];

/**
 * Keys stay put: a thread on this page keeps the key it had, whatever its state does, so a key
 * never changes meaning under your finger. Threads new to the page take the lowest free keys; a
 * key whose thread left stays blank until a newcomer needs it.
 *
 * `held` (key → thread id) marks keys kept for snoozed threads: the thread takes its key back
 * when it returns, and newcomers use such a key only once no blank key is left.
 *
 * `keys` are the thread key positions that exist in the profile, in fill order. With more threads
 * than keys, the last key becomes MORE and each page holds one fewer.
 */
export function assignSlots(
	prev: SlotAssignment,
	ordered: readonly DerivedThread[],
	page: number,
	held: ReadonlyMap<number, string> = new Map(),
	keys: readonly number[] = ALL_SLOT_KEYS,
): SlotLayout {
	// MORE needs a key of its own beside at least one thread key.
	const showMore = keys.length > 1 && ordered.length > keys.length;
	const usable = showMore ? keys.slice(0, -1) : keys;
	const capacity = usable.length;
	const exists = new Set(usable);
	const pageCount = showMore ? Math.ceil(ordered.length / capacity) : 1;
	const p = Math.min(Math.max(0, Math.trunc(page) || 0), pageCount - 1);
	const set = ordered.slice(p * capacity, p * capacity + capacity);

	const next = new Map<number, { threadId: string }>();
	const placed = new Set<string>();
	const byId = new Map(set.map((t) => [t.id, t]));

	for (const [slot, prevEntry] of prev) {
		if (!exists.has(slot)) continue;
		const t = byId.get(prevEntry.threadId);
		if (!t || placed.has(t.id)) continue;
		next.set(slot, { threadId: t.id });
		placed.add(t.id);
	}

	for (const [slot, threadId] of held) {
		if (!exists.has(slot) || next.has(slot)) continue;
		const t = byId.get(threadId);
		if (!t || placed.has(t.id)) continue;
		next.set(slot, { threadId: t.id });
		placed.add(t.id);
	}

	const free = usable.filter((i) => !next.has(i));
	const blankFirst = [...free.filter((i) => !held.has(i)), ...free.filter((i) => held.has(i))];
	for (const t of set) {
		if (placed.has(t.id)) continue;
		const slot = blankFirst.shift();
		if (slot === undefined) break;
		next.set(slot, { threadId: t.id });
		placed.add(t.id);
	}

	return { assignment: next, page: p, pageCount, showMore };
}
