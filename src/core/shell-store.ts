import type { ShellItem, T3Project, T3Thread, WireProject } from "../backend/t3/wire.js";

export interface ShellState {
	threads: ReadonlyMap<string, T3Thread>;
	projects: ReadonlyMap<string, T3Project>;
	lastSequence: number;
	hasSnapshot: boolean;
}

export const emptyShell: ShellState = { threads: new Map(), projects: new Map(), lastSequence: 0, hasSnapshot: false };

function toProject(p: WireProject): T3Project {
	return { id: p.id, title: p.title ?? p.name ?? "" };
}

export function applyItem(s: ShellState, item: ShellItem): ShellState {
	switch (item.kind) {
		case "snapshot": {
			const { snapshot } = item as Extract<ShellItem, { kind: "snapshot" }>;
			const seq = Math.max(s.lastSequence, snapshot.snapshotSequence ?? 0);
			if ("resolvedRepositoryIdentityRoots" in item && item.resolvedRepositoryIdentityRoots !== undefined) {
				const projects = new Map(s.projects);
				for (const p of snapshot.projects ?? []) projects.set(p.id, toProject(p));
				return { ...s, projects, lastSequence: seq };
			}
			return {
				threads: new Map(snapshot.threads.map((t) => [t.id, t])),
				projects: new Map((snapshot.projects ?? []).map((p) => [p.id, toProject(p)])),
				lastSequence: seq,
				hasSnapshot: true,
			};
		}
		case "thread.updated": {
			const it = item as Extract<ShellItem, { kind: "thread.updated" }>;
			const threads = new Map(s.threads);
			if (it.location === "active") threads.set(it.thread.id, it.thread);
			else threads.delete(it.thread.id);
			return { ...s, threads, lastSequence: Math.max(s.lastSequence, it.sequence) };
		}
		case "thread.removed": {
			const it = item as Extract<ShellItem, { kind: "thread.removed" }>;
			const threads = new Map(s.threads);
			threads.delete(it.threadId);
			return { ...s, threads, lastSequence: Math.max(s.lastSequence, it.sequence) };
		}
		case "project.updated": {
			const it = item as Extract<ShellItem, { kind: "project.updated" }>;
			const projects = new Map(s.projects);
			projects.set(it.project.id, toProject(it.project));
			return { ...s, projects, lastSequence: Math.max(s.lastSequence, it.sequence) };
		}
		case "project.removed": {
			const it = item as Extract<ShellItem, { kind: "project.removed" }>;
			const projects = new Map(s.projects);
			projects.delete(it.projectId);
			return { ...s, projects, lastSequence: Math.max(s.lastSequence, it.sequence) };
		}
		default:
			return s;
	}
}
