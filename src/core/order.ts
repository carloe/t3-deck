import type { DerivedThread } from "./types.js";

const ms = (iso: string): number => {
	const n = Date.parse(iso);
	return Number.isNaN(n) ? 0 : n;
};

/** Bucket asc; pinned first; b1/b3 by since asc, b2/b4 by since desc, b5 by updatedAt desc; then id. */
export function compareAttention(a: DerivedThread, b: DerivedThread): number {
	if (a.bucket !== b.bucket) return a.bucket - b.bucket;
	if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
	let d = 0;
	switch (a.bucket) {
		case 1:
		case 3:
			d = ms(a.since) - ms(b.since);
			break;
		case 2:
		case 4:
			d = ms(b.since) - ms(a.since);
			break;
		case 5:
			d = ms(b.updatedAt) - ms(a.updatedAt);
			break;
	}
	if (d !== 0) return d;
	return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

export function orderThreads(ts: readonly DerivedThread[]): DerivedThread[] {
	return [...ts].sort(compareAttention);
}
