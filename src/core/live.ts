import type { DerivedThread } from "./types.js";

export interface LiveCounts {
	waiting: number;
	done: number;
	working: number;
}

export function liveCounts(all: readonly DerivedThread[]): LiveCounts {
	const c: LiveCounts = { waiting: 0, done: 0, working: 0 };
	for (const t of all) {
		if (!t.counted) continue;
		if (t.bucket === 1 || t.bucket === 2) c.waiting++;
		else if (t.bucket === 3) c.done++;
		else if (t.bucket === 4) c.working++;
	}
	return c;
}

export function liveLines(c: LiveCounts): [string, string, string] {
	const line = (n: number, long: string, short: string): string => {
		const v = Math.min(n, 99);
		const s = `${v} ${long}`;
		return s.length > 9 ? `${v} ${short}` : s;
	};
	return [line(c.waiting, "waiting", "wait"), line(c.done, "done", "done"), line(c.working, "working", "work")];
}
