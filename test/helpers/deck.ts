import { vi } from "vitest";
import type { Backend, CommandResult, ConnectionStatus, ServerInfo } from "../../src/backend/backend.js";
import type { T3Thread } from "../../src/backend/t3/wire.js";
import { emptyShell, type ShellState } from "../../src/core/shell-store.js";
import { Emitter } from "../../src/lib/emitter.js";
import { threadRow } from "./fixtures.js";

/** A recorded thread row turned into a finished (DONE) thread: shown by default settings. */
export function doneRow(id: string, projectId = "p1"): T3Thread {
	const at = new Date(Date.now() - 60_000).toISOString();
	const before = new Date(Date.now() - 360_000).toISOString();
	return {
		...structuredClone(threadRow()),
		id,
		projectId,
		title: id,
		providerInstanceId: "claudeAgent",
		status: "idle",
		activeRunId: null,
		pendingRuntimeRequest: null,
		lastError: null,
		usageLimitResetAt: null,
		latestRunStartedAt: before,
		latestRunCompletedAt: at,
		lastVisitedAt: null,
		settledAt: null,
		settledOverride: null,
		snoozedUntil: null,
		pinnedAt: null,
		archivedAt: null,
		deletedAt: null,
		updatedAt: at,
		lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: id },
	};
}

export function shellOf(rows: T3Thread[]): ShellState {
	return {
		threads: new Map(rows.map((r) => [r.id, r])),
		projects: new Map([["p1", { id: "p1", title: "alpha" }], ["p2", { id: "p2", title: "beta" }]]),
		lastSequence: 1,
		hasSnapshot: true,
	};
}

/** Backend double: real emitters, spied commands. */
export class FakeBackend implements Backend {
	readonly status = new Emitter<ConnectionStatus>({ kind: "connecting" });
	readonly shell = new Emitter<ShellState>(emptyShell);
	readonly info = new Emitter<ServerInfo>({});
	start = vi.fn();
	open = vi.fn(async (_threadId: string) => {});
	openApp = vi.fn(async () => {});
	stop = vi.fn(async (_threadId: string): Promise<CommandResult> => ({ ok: true }));
	prompt = vi.fn(async (_threadId: string, _text: string, _mode: "start" | "queue"): Promise<CommandResult> => ({ ok: true }));
	reconnect = vi.fn();
	dispose = vi.fn();
}

/** A promise with its resolver, for holding a command in flight. */
export function deferred<T>(): { promise: Promise<T>; resolve: (v: T) => void } {
	let resolve!: (v: T) => void;
	const promise = new Promise<T>((r) => (resolve = r));
	return { promise, resolve };
}

/** A thread with a run in progress (WORKING): the only kind Stop acts on. */
export function workingRow(id: string, projectId = "p1"): T3Thread {
	return { ...doneRow(id, projectId), status: "running", activeRunId: `run-${id}`, latestRunCompletedAt: null };
}
