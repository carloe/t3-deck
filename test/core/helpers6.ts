import type { Bucket, DeckState, DerivedThread } from "../../src/core/types.js";

const NOW = Date.parse("2026-12-03T12:00:00Z");
const ago = (min: number) => new Date(NOW - min * 60_000).toISOString();
const BUCKET: Record<DeckState, Bucket> = { APPROVE: 1, ASK: 1, FAILED: 2, DONE: 3, WORKING: 4, IDLE: 5 };

export function mk(id: string, state: DeckState, waitMin = 1, extra: Partial<DerivedThread> = {}): DerivedThread {
	return {
		id,
		openId: id,
		projectId: "p",
		projectTitle: "p",
		title: id,
		state,
		bucket: BUCKET[state],
		since: ago(waitMin),
		blinks: false,
		seen: false,
		usageLimitResetAt: null,
		badge: "C",
		pinned: false,
		updatedAt: ago(0),
		activeRunId: null,
		openedAt: null,
		listed: true, fresh: false,
		shown: true,
		counted: true,
		...extra,
	};
}
