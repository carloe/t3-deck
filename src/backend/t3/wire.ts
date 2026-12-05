export interface T3PendingRequest {
	id: string;
	kind: string;
	createdAt: string;
	blocking?: boolean;
	userOnly?: boolean;
}

/** A background command or task a run left behind; `awaited` means the agent wakes when it ends. */
export interface T3BackgroundTask {
	taskId: string;
	kind: string;
	description?: string;
	awaited: boolean;
}

export interface T3Lineage {
	parentThreadId: string | null;
	relationshipToParent: "fork" | "subagent" | null;
	rootThreadId: string;
	sideChat?: boolean;
	workflowStep?: boolean;
}

export interface T3Thread {
	id: string;
	projectId: string;
	title: string;
	providerInstanceId: string;
	status: string;
	activeRunId: string | null;
	pendingRuntimeRequest: T3PendingRequest | null;
	/** Absent on servers that predate it. */
	pendingBackgroundTasks?: T3BackgroundTask[];
	lastError: unknown;
	usageLimitResetAt: string | null;
	latestRunStartedAt: string | null;
	latestRunCompletedAt: string | null;
	lastVisitedAt: string | null;
	settledAt: string | null;
	settledOverride: string | null;
	snoozedUntil: string | null;
	pinnedAt: string | null;
	archivedAt: string | null;
	deletedAt: string | null;
	updatedAt: string;
	lineage: T3Lineage;
	/** When a T3 Code client last showed the thread; recorded only while its window has focus. */
	opens?: { openedAt: number } | null;
}

/** Mapped from the wire `title ?? name` at the edge. */
export interface T3Project {
	id: string;
	title: string;
}

export interface WireProject {
	id: string;
	title?: string;
	name?: string;
	[key: string]: unknown;
}

export interface SnapshotItem {
	kind: "snapshot";
	snapshot: {
		schemaVersion: number;
		snapshotSequence: number;
		threads: T3Thread[];
		archivedThreads: T3Thread[];
		projects: WireProject[];
		[key: string]: unknown;
	};
	/** On the item, not on `snapshot`. Present means an enrichment snapshot (projects only). */
	resolvedRepositoryIdentityRoots?: string[];
}
export interface ThreadUpdatedItem {
	kind: "thread.updated";
	sequence: number;
	location: "active" | "archive";
	thread: T3Thread;
}
export interface ThreadRemovedItem {
	kind: "thread.removed";
	sequence: number;
	location: "active" | "archive";
	threadId: string;
}
export interface ProjectUpdatedItem {
	kind: "project.updated";
	sequence: number;
	project: WireProject;
}
export interface ProjectRemovedItem {
	kind: "project.removed";
	sequence: number;
	projectId: string;
}
export interface OtherItem {
	kind: "synchronized" | "snapshot-required" | (string & {});
	sequence?: number;
}

export type ShellItem = SnapshotItem | ThreadUpdatedItem | ThreadRemovedItem | ProjectUpdatedItem | ProjectRemovedItem | OtherItem;

export type RpcFrame =
	| { _tag: "Chunk"; requestId: string; values: unknown[] }
	| { _tag: "Exit"; requestId: string; exit: unknown }
	| { _tag: "Pong" }
	| { _tag: "Ping" }
	| { _tag: string };
