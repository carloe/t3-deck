import type { DerivedThread } from "./types.js";

export interface ProjectKey {
	projectId: string;
	title: string;
	count: number;
	top: DerivedThread;
}

const MAX_PROJECTS = 10;

/** Input is ordered and filtered to shown threads; first-seen project order is "most urgent thread" order. */
export function projectKeys(orderedShown: readonly DerivedThread[]): ProjectKey[] {
	const map = new Map<string, ProjectKey>();
	for (const t of orderedShown) {
		const k = map.get(t.projectId);
		if (k) k.count++;
		else map.set(t.projectId, { projectId: t.projectId, title: t.projectTitle, count: 1, top: t });
	}
	return [...map.values()].slice(0, MAX_PROJECTS);
}
