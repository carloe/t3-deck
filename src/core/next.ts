import { orderThreads } from "./order.js";
import type { DerivedThread } from "./types.js";

export const NEXT_RESET_MS = 10_000;

export interface NextCursor {
	lastId: string | null;
	lastIndex: number;
	at: number;
}

/** Counted threads only (ignores the project filter): bucket 1, plus buckets 2 and 3 for scope "all". */
export function nextQueue(all: readonly DerivedThread[], scope: "approvals" | "all"): DerivedThread[] {
	const max = scope === "all" ? 3 : 1;
	return orderThreads(all.filter((t) => t.counted && t.bucket <= max));
}

function indexToOpen(queue: readonly DerivedThread[], cursor: NextCursor, now: number): number {
	if (queue.length === 0) return -1;
	if (cursor.lastId === null || now - cursor.at > NEXT_RESET_MS) return 0;
	const i = queue.findIndex((t) => t.id === cursor.lastId);
	if (i >= 0) return (i + 1) % queue.length;
	return Math.min(Math.max(cursor.lastIndex, 0), queue.length - 1);
}

export function pickNext(
	queue: readonly DerivedThread[],
	cursor: NextCursor,
	now: number,
): { thread: DerivedThread | null; cursor: NextCursor } {
	const i = indexToOpen(queue, cursor, now);
	const thread = i >= 0 ? (queue[i] ?? null) : null;
	if (!thread) return { thread: null, cursor };
	return { thread, cursor: { lastId: thread.id, lastIndex: i, at: now } };
}

export function peekNext(queue: readonly DerivedThread[], cursor: NextCursor, now: number): DerivedThread | null {
	return pickNext(queue, cursor, now).thread;
}
