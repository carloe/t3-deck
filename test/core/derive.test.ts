import { describe, expect, it } from "vitest";
import { deriveAll, deriveThread } from "../../src/core/derive.js";
import type { ShellState } from "../../src/core/shell-store.js";
import { parseGlobal } from "../../src/settings.js";
import type { T3Thread } from "../../src/backend/t3/wire.js";
import { threadRow } from "../helpers/fixtures.js";

const NOW = Date.parse("2026-12-03T12:00:00Z");
const g = parseGlobal({});
const T = (offsetMin: number) => new Date(NOW + offsetMin * 60_000).toISOString();

function row(o: Partial<T3Thread> = {}): T3Thread {
	return threadRow({
		status: "ready",
		activeRunId: null,
		pendingRuntimeRequest: null,
		lastError: null,
		usageLimitResetAt: null,
		latestRunStartedAt: null,
		latestRunCompletedAt: null,
		lastVisitedAt: null,
		settledAt: null,
		settledOverride: null,
		snoozedUntil: null,
		pinnedAt: null,
		archivedAt: null,
		deletedAt: null,
		providerInstanceId: "claudeAgent",
		updatedAt: T(-60),
		lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: "root" },
		...o,
	});
}
const d = (o: Partial<T3Thread> = {}, gs = g) => deriveThread(row(o), "Proj", NOW, gs);
const req = (kind: string, blocking?: boolean) => ({ id: "r", kind, createdAt: T(-5), ...(blocking === undefined ? {} : { blocking }) });

describe("fresh idle", () => {
	it("an IDLE thread whose run finished within freshIdleMinutes is fresh", () => {
		const seen = { latestRunCompletedAt: T(-10), lastVisitedAt: T(-5) };
		expect(d(seen).state).toBe("IDLE");
		expect(d(seen).fresh).toBe(true);
		expect(d({ latestRunCompletedAt: T(-31), lastVisitedAt: T(-5) }).fresh).toBe(false);
		expect(d(seen, parseGlobal({ freshIdleMinutes: 5 })).fresh).toBe(false);
	});
	it("never fresh when off, when the thread never ran, or when not IDLE", () => {
		expect(d({ latestRunCompletedAt: T(-1), lastVisitedAt: T(0) }, parseGlobal({ freshIdleMinutes: 0 })).fresh).toBe(false);
		expect(d({}).fresh).toBe(false);
		expect(d({ latestRunCompletedAt: T(-1) }).state).toBe("DONE");
		expect(d({ latestRunCompletedAt: T(-1) }).fresh).toBe(false);
	});
});

describe("deriveThread", () => {
	it("pending command, blocking absent: APPROVE, bucket 1, blinks", () => {
		const r = d({ pendingRuntimeRequest: req("command") });
		expect([r.state, r.bucket, r.blinks, r.since]).toEqual(["APPROVE", 1, true, T(-5)]);
	});
	it.each(["user_input", "mcp-elicitation", "auth_refresh"])("pending %s is ASK", (kind) => {
		expect(d({ pendingRuntimeRequest: req(kind) }).state).toBe("ASK");
	});
	it("pending permission, blocking false: APPROVE, no blink", () => {
		const r = d({ pendingRuntimeRequest: req("permission", false) });
		expect([r.state, r.blinks]).toEqual(["APPROVE", false]);
	});
	it("activeRunId and lastError: WORKING", () => {
		const r = d({ activeRunId: "run", lastError: "boom", latestRunStartedAt: T(-2) });
		expect([r.state, r.bucket, r.since]).toEqual(["WORKING", 4, T(-2)]);
	});
	it("an awaited background task keeps a finished thread WORKING", () => {
		const bg = (awaited: boolean) => [{ taskId: "t1", kind: "command", description: "wait", awaited }];
		const r = d({ status: "completed", latestRunStartedAt: T(-25), latestRunCompletedAt: T(-24), lastVisitedAt: T(-24), pendingBackgroundTasks: bg(true) });
		expect([r.state, r.bucket, r.since, r.counted]).toEqual(["WORKING", 4, T(-25), true]);
		expect(d({ latestRunCompletedAt: T(-24), lastVisitedAt: T(-24), pendingBackgroundTasks: bg(false) }).state).toBe("IDLE");
		expect(d({ latestRunCompletedAt: T(-24), lastVisitedAt: T(-24), pendingBackgroundTasks: [] }).state).toBe("IDLE");
		expect(d({ latestRunCompletedAt: T(-24), lastVisitedAt: T(-24) }).state).toBe("IDLE");
	});
	it("a pending request beats an awaited background task", () => {
		const r = d({ pendingRuntimeRequest: req("command"), pendingBackgroundTasks: [{ taskId: "t1", kind: "command", description: "wait", awaited: true }] });
		expect(r.state).toBe("APPROVE");
	});
	it("failed, not yet visited: bucket 2, unseen", () => {
		const r = d({ status: "failed", latestRunCompletedAt: T(-10), lastVisitedAt: T(-20) });
		expect([r.state, r.bucket, r.seen]).toEqual(["FAILED", 2, false]);
	});
	it("failed, visited after: bucket 5, seen", () => {
		const r = d({ status: "failed", latestRunCompletedAt: T(-10), lastVisitedAt: T(-5) });
		expect([r.state, r.bucket, r.seen]).toEqual(["FAILED", 5, true]);
	});
	it("usage limit in the future: FAILED, reset kept", () => {
		const r = d({ usageLimitResetAt: T(90) });
		expect([r.state, r.usageLimitResetAt]).toEqual(["FAILED", T(90)]);
	});
	it("completed, never visited: DONE bucket 3", () => {
		const r = d({ latestRunCompletedAt: T(-10), lastVisitedAt: null });
		expect([r.state, r.bucket]).toEqual(["DONE", 3]);
	});
	it("completed and visited later: IDLE", () => {
		expect(d({ latestRunCompletedAt: T(-10), lastVisitedAt: T(-5) }).state).toBe("IDLE");
	});
	it("settled, override null: not listed; pending request still counted", () => {
		const a = d({ settledAt: T(-30) });
		expect([a.listed, a.shown]).toEqual([false, false]);
		const b = d({ settledAt: T(-30), pendingRuntimeRequest: req("command") });
		expect([b.listed, b.counted]).toEqual([false, true]);
	});
	it("settled with override active: listed", () => {
		expect(d({ settledAt: T(-30), settledOverride: "active" }).listed).toBe(true);
	});
	it("snoozed future / past", () => {
		expect(d({ snoozedUntil: T(30) }).listed).toBe(false);
		expect(d({ snoozedUntil: T(-30) }).listed).toBe(true);
	});
	it("WORKING with showWorking false: not shown, listed, counted", () => {
		const r = d({ activeRunId: "run" }, { ...g, showWorking: false });
		expect([r.shown, r.listed, r.counted]).toEqual([false, true, true]);
	});
	it("IDLE hidden by default showIdle false", () => {
		const r = d();
		expect([r.state, r.listed, r.shown]).toEqual(["IDLE", true, false]);
		expect(d({}, { ...g, showIdle: true }).shown).toBe(true);
	});
	it("archived is neither listed nor counted", () => {
		const r = d({ archivedAt: T(-1), pendingRuntimeRequest: req("command") });
		expect([r.listed, r.counted]).toEqual([false, false]);
	});
	it.each([
		["claudeAgent", "C"],
		["codex", "X"],
		["grok", "G"],
	])("provider %s badge %s", (providerInstanceId, badge) => {
		expect(d({ providerInstanceId }).badge).toBe(badge);
	});
	it("subagent thread with a pending approval is not listed but counted, openId = rootThreadId", () => {
		const r = d({
			id: "child",
			pendingRuntimeRequest: req("command"),
			lineage: { parentThreadId: "root", relationshipToParent: "subagent", rootThreadId: "root" },
		});
		expect([r.listed, r.shown, r.counted, r.bucket, r.openId]).toEqual([false, false, true, 1, "root"]);
	});
	it("sideChat thread is not listed", () => {
		const r = d({ lineage: { parentThreadId: "root", relationshipToParent: null, rootThreadId: "root", sideChat: true } });
		expect([r.listed, r.shown]).toEqual([false, false]);
	});
	it("workflowStep thread is not listed", () => {
		expect(d({ lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: "root", workflowStep: true } }).listed).toBe(false);
	});
	it("fork thread is listed, openId = own id", () => {
		const r = d({ id: "fork1", lineage: { parentThreadId: "root", relationshipToParent: "fork", rootThreadId: "root" } });
		expect([r.listed, r.openId]).toEqual([true, "fork1"]);
	});
});

describe("deriveAll", () => {
	it("maps project titles", () => {
		const s: ShellState = {
			threads: new Map([["a", row({ id: "a", projectId: "p1" })]]),
			projects: new Map([["p1", { id: "p1", title: "Purr" }]]),
			lastSequence: 0,
			hasSnapshot: true,
		};
		expect(deriveAll(s, NOW, g).map((x) => x.projectTitle)).toEqual(["Purr"]);
	});
});

describe("openedAt", () => {
	it("carries opens.openedAt", () => {
		expect(d({ opens: { openedAt: 1796457069638 } }).openedAt).toBe(1796457069638);
	});
	it("null when the row has no opens", () => {
		expect(d({ opens: null }).openedAt).toBeNull();
		expect(d({ opens: undefined }).openedAt).toBeNull();
	});
	it("null for a subagent, side chat or workflow step", () => {
		const opens = { openedAt: 5 };
		const lineages: T3Thread["lineage"][] = [
			{ parentThreadId: "root", relationshipToParent: "subagent", rootThreadId: "root" },
			{ parentThreadId: "root", relationshipToParent: null, rootThreadId: "root", sideChat: true },
			{ parentThreadId: null, relationshipToParent: null, rootThreadId: "root", workflowStep: true },
		];
		for (const lineage of lineages) expect(d({ opens, lineage }).openedAt).toBeNull();
	});
});
