import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ShellItem, SnapshotItem, T3Thread } from "../../src/backend/t3/wire.js";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "fixtures");

export function loadFrames(name: string): Array<{ t: number; dir: "in" | "out"; frame: any }> {
	const file = join(dir, name);
	if (!existsSync(file)) throw new Error(`Fixture not found: test/fixtures/${name}`);
	return readFileSync(file, "utf8")
		.split("\n")
		.filter((l) => l.trim() !== "")
		.map((l) => JSON.parse(l));
}

export function shellItems(name: string): ShellItem[] {
	const out: ShellItem[] = [];
	for (const f of loadFrames(name)) {
		if (f.dir === "in" && f.frame?._tag === "Chunk") out.push(...(f.frame.values as ShellItem[]));
	}
	return out;
}

export function threadRow(overrides: Partial<T3Thread> = {}): T3Thread {
	const first = shellItems("initial.jsonl").find((i) => i.kind === "snapshot" && !("resolvedRepositoryIdentityRoots" in i)) as SnapshotItem | undefined;
	if (!first) throw new Error("initial.jsonl has no full snapshot");
	return { ...structuredClone(first.snapshot.threads[0]), ...overrides };
}
