export type DeckState = "APPROVE" | "ASK" | "FAILED" | "DONE" | "WORKING" | "IDLE";
export type Bucket = 1 | 2 | 3 | 4 | 5;

export interface DerivedThread {
	id: string;
	/** Id to open in T3: the root thread for lineage T3 never lists, otherwise the thread's own id. */
	openId: string;
	projectId: string;
	projectTitle: string;
	title: string;
	state: DeckState;
	bucket: Bucket;
	since: string;
	blinks: boolean;
	seen: boolean;
	usageLimitResetAt: string | null;
	badge: string;
	pinned: boolean;
	updatedAt: string;
	activeRunId: string | null;
	/** When T3 Code last showed this thread (ms epoch); null if never, or for lineage T3 never lists. */
	openedAt: number | null;
	/** Not archived/deleted/settled (unless override "active")/snoozed, and lineage T3 lists. */
	listed: boolean;
	/** IDLE and its last run finished within the fresh-idle window: your turn, recently. */
	fresh: boolean;
	/** listed && passes showWorking/showIdle. */
	shown: boolean;
	/** !archived && !deleted && (listed || bucket === 1). */
	counted: boolean;
}
