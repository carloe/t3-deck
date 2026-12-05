import type { ShellState } from "./shell-store.js";
import type { GlobalSettings } from "../settings.js";
import type { T3Thread } from "../backend/t3/wire.js";
import type { Bucket, DeckState, DerivedThread } from "./types.js";

const ASK_KINDS = new Set(["user_input", "mcp-elicitation", "auth_refresh"]);
const WORKING_STATUSES = new Set(["preparing", "queued", "starting", "running", "waiting"]);

function ms(iso: string | null | undefined): number {
	return iso ? Date.parse(iso) : Number.NaN;
}

function badgeFor(providerInstanceId: string): string {
	if (providerInstanceId.startsWith("claude")) return "C";
	if (providerInstanceId.startsWith("codex")) return "X";
	return (providerInstanceId[0] ?? "?").toUpperCase();
}

/** T3 Code shows these threads as waiting: the run ended, but the agent wakes when the task does. */
function awaitsBackgroundTask(t: T3Thread): boolean {
	return t.pendingBackgroundTasks?.some((b) => b.awaited) ?? false;
}

export function deriveThread(t: T3Thread, projectTitle: string, now: number, g: GlobalSettings): DerivedThread {
	let state: DeckState;
	let since: string;
	let blinks = false;
	let seen = false;
	const usageLimited = t.usageLimitResetAt != null && ms(t.usageLimitResetAt) > now;

	if (t.pendingRuntimeRequest) {
		const r = t.pendingRuntimeRequest;
		state = ASK_KINDS.has(r.kind) ? "ASK" : "APPROVE";
		since = r.createdAt;
		blinks = r.blocking !== false;
	} else if (t.activeRunId != null || WORKING_STATUSES.has(t.status) || awaitsBackgroundTask(t)) {
		state = "WORKING";
		since = t.latestRunStartedAt ?? t.updatedAt;
	} else if (t.status === "failed" || (t.lastError !== null && t.lastError !== undefined) || usageLimited) {
		state = "FAILED";
		since = t.latestRunCompletedAt ?? t.updatedAt;
		seen = ms(t.lastVisitedAt) > ms(since);
	} else if (t.latestRunCompletedAt && (t.lastVisitedAt == null || ms(t.lastVisitedAt) < ms(t.latestRunCompletedAt))) {
		state = "DONE";
		since = t.latestRunCompletedAt;
	} else {
		state = "IDLE";
		since = t.updatedAt;
	}

	let bucket: Bucket;
	switch (state) {
		case "APPROVE":
		case "ASK":
			bucket = 1;
			break;
		case "FAILED":
			bucket = seen ? 5 : 2;
			break;
		case "DONE":
			bucket = 3;
			break;
		case "WORKING":
			bucket = 4;
			break;
		default:
			bucket = 5;
	}

	const lin = t.lineage;
	const unlistedLineage = lin?.relationshipToParent === "subagent" || lin?.sideChat === true || lin?.workflowStep === true;
	const live = t.archivedAt == null && t.deletedAt == null;
	const listed =
		live &&
		!unlistedLineage &&
		(t.settledAt == null || t.settledOverride === "active") &&
		!(t.snoozedUntil != null && ms(t.snoozedUntil) > now);
	const hidden = state === "WORKING" ? !g.showWorking : state === "IDLE" || (state === "FAILED" && seen) ? !g.showIdle : false;

	return {
		id: t.id,
		openId: unlistedLineage ? lin.rootThreadId : t.id,
		projectId: t.projectId,
		projectTitle,
		title: t.title,
		state,
		bucket,
		since,
		blinks,
		seen,
		usageLimitResetAt: t.usageLimitResetAt,
		badge: badgeFor(t.providerInstanceId),
		pinned: t.pinnedAt != null,
		updatedAt: t.updatedAt,
		activeRunId: t.activeRunId,
		openedAt: unlistedLineage ? null : (t.opens?.openedAt ?? null),
		listed,
		fresh:
			state === "IDLE" &&
			g.freshIdleMinutes > 0 &&
			t.latestRunCompletedAt != null &&
			now - ms(t.latestRunCompletedAt) < g.freshIdleMinutes * 60_000,
		shown: listed && !hidden,
		counted: live && (listed || bucket === 1),
	};
}

export function deriveAll(s: ShellState, now: number, g: GlobalSettings): DerivedThread[] {
	const titles = new Map<string, string>();
	for (const p of s.projects.values()) titles.set(p.id, p.title);
	return [...s.threads.values()].map((t) => deriveThread(t, titles.get(t.projectId) ?? "", now, g));
}
