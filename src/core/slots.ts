import type { Bucket, DerivedThread } from "./types.js";

export type SlotAssignment = ReadonlyMap<number, { threadId: string; bucket: Bucket }>;

export interface SlotLayout {
	assignment: SlotAssignment;
	page: number;
	pageCount: number;
	showMore: boolean;
}

const KEYS = 10;
const PAGED_CAPACITY = 9;

export function assignSlots(prev: SlotAssignment, ordered: readonly DerivedThread[], page: number): SlotLayout {
	const showMore = ordered.length > KEYS;
	const capacity = showMore ? PAGED_CAPACITY : KEYS;
	const pageCount = Math.max(1, Math.ceil(ordered.length / capacity));
	const p = Math.min(Math.max(0, Math.trunc(page) || 0), pageCount - 1);
	const set = ordered.slice(p * capacity, p * capacity + capacity);

	const next = new Map<number, { threadId: string; bucket: Bucket }>();
	const placed = new Set<string>();
	const byId = new Map(set.map((t) => [t.id, t]));

	for (const [slot, prevEntry] of prev) {
		if (slot < 0 || slot >= capacity) continue;
		const t = byId.get(prevEntry.threadId);
		if (!t || t.bucket !== prevEntry.bucket || placed.has(t.id)) continue;
		next.set(slot, { threadId: t.id, bucket: t.bucket });
		placed.add(t.id);
	}

	let slot = 0;
	for (const t of set) {
		if (placed.has(t.id)) continue;
		while (next.has(slot)) slot++;
		next.set(slot, { threadId: t.id, bucket: t.bucket });
		placed.add(t.id);
	}

	return { assignment: next, page: p, pageCount, showMore };
}
