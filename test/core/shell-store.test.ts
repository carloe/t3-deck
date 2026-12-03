import { describe, expect, it } from "vitest";
import { applyItem, emptyShell } from "../../src/core/shell-store.js";
import type { ShellItem } from "../../src/backend/t3/wire.js";
import { shellItems, threadRow } from "../helpers/fixtures.js";

const replay = (items: ShellItem[]) => items.reduce(applyItem, emptyShell);

describe("ShellStore", () => {
	const items = shellItems("initial.jsonl");
	const first = items.find((i) => i.kind === "snapshot") as Extract<ShellItem, { kind: "snapshot" }>;

	it("replays initial.jsonl to the recorded thread count", () => {
		// Both snapshots (authoritative + enrichment); later thread.updated items may add threads.
		const s = replay(items.filter((i) => i.kind === "snapshot"));
		expect(s.threads.size).toBe(first.snapshot.threads.length);
		expect(s.hasSnapshot).toBe(true);
	});

	it("a snapshot with resolvedRepositoryIdentityRoots keeps threads and merges projects", () => {
		const s0 = applyItem(emptyShell, first);
		const s1 = applyItem(s0, {
			kind: "snapshot",
			snapshot: { schemaVersion: 2, snapshotSequence: first.snapshot.snapshotSequence, threads: [], archivedThreads: [], projects: [{ id: "new-p", title: "New" } as any] },
			resolvedRepositoryIdentityRoots: ["/x"],
		} as ShellItem);
		expect(s1.threads.size).toBe(s0.threads.size);
		expect(s1.projects.size).toBe(s0.projects.size + 1);
		expect(s1.projects.get("new-p")?.title).toBe("New");
	});

	it("thread.updated location archive removes the thread", () => {
		const s0 = replay(items);
		const t = threadRow({ id: "x1" });
		const s1 = applyItem(s0, { kind: "thread.updated", sequence: 1, location: "active", thread: t } as ShellItem);
		expect(s1.threads.has("x1")).toBe(true);
		const s2 = applyItem(s1, { kind: "thread.updated", sequence: 2, location: "archive", thread: t } as ShellItem);
		expect(s2.threads.has("x1")).toBe(false);
		expect(s1.threads.has("x1")).toBe(true);
	});

	it("thread.removed deletes", () => {
		const s0 = applyItem(emptyShell, first);
		const id = [...s0.threads.keys()][0];
		const s1 = applyItem(s0, { kind: "thread.removed", sequence: 1, location: "active", threadId: id } as ShellItem);
		expect(s1.threads.has(id)).toBe(false);
		expect(s0.threads.has(id)).toBe(true);
	});

	it("thread.updated active upserts the full row", () => {
		const s0 = applyItem(emptyShell, first);
		const id = [...s0.threads.keys()][0];
		const s1 = applyItem(s0, { kind: "thread.updated", sequence: 1, location: "active", thread: threadRow({ id, title: "renamed" }) } as ShellItem);
		expect(s1.threads.get(id)?.title).toBe("renamed");
		expect(s1.threads.size).toBe(s0.threads.size);
	});

	it("project.updated/removed upsert and delete", () => {
		const s0 = applyItem(emptyShell, first);
		const s1 = applyItem(s0, { kind: "project.updated", sequence: 1, project: { id: "p9", title: "Nine" } } as ShellItem);
		expect(s1.projects.get("p9")?.title).toBe("Nine");
		const s2 = applyItem(s1, { kind: "project.removed", sequence: 2, projectId: "p9" } as ShellItem);
		expect(s2.projects.has("p9")).toBe(false);
	});

	it("unknown kinds and synchronized are no-ops", () => {
		const s0 = applyItem(emptyShell, first);
		expect(applyItem(s0, { kind: "synchronized" })).toBe(s0);
		expect(applyItem(s0, { kind: "whatever", sequence: 99999 } as ShellItem)).toBe(s0);
	});

	it("lastSequence is the max of sequence and snapshotSequence seen", () => {
		let s = applyItem(emptyShell, first);
		expect(s.lastSequence).toBe(first.snapshot.snapshotSequence);
		s = applyItem(s, { kind: "project.removed", sequence: first.snapshot.snapshotSequence + 5, projectId: "nope" } as ShellItem);
		expect(s.lastSequence).toBe(first.snapshot.snapshotSequence + 5);
		s = applyItem(s, { kind: "project.removed", sequence: 3, projectId: "nope" } as ShellItem);
		expect(s.lastSequence).toBe(first.snapshot.snapshotSequence + 5);
	});

	it("a loadFrames of a missing fixture throws a clear error", async () => {
		const { loadFrames } = await import("../helpers/fixtures.js");
		expect(() => loadFrames("nope.jsonl")).toThrow(/Fixture not found/);
	});
});
