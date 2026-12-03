#!/usr/bin/env node
// Dev-only: records raw T3 Code shell-stream frames to test/fixtures/<name>.jsonl.
// Usage: node scripts/record-shell.mjs <name> <seconds> [--list]
//   --list  print every shown thread (id, project, state, title) from the first full snapshot
// Issues its own 1 h "Stream Deck (recording)" session and revokes it on exit.
import { deckState, issueToken, openShell, recorder, revoke, runtime, session, sleep } from "./lib-t3-dev.mjs";

const [name, secondsArg, ...flags] = process.argv.slice(2);
if (!name || !secondsArg) throw new Error("usage: record-shell.mjs <name> <seconds> [--list]");
const seconds = Number(secondsArg);
const file = new URL(`../test/fixtures/${name}.jsonl`, import.meta.url).pathname;

const { origin, serverVersion } = runtime();
console.log(`T3 Code ${serverVersion}; recording ${seconds}s to test/fixtures/${name}.jsonl`);
const token = await issueToken("Stream Deck (recording)");
const { sessionId, scopes } = await session(origin, token);
console.log(`recording session ${sessionId}, scopes ${JSON.stringify(scopes)}`);

const projects = new Map();
const states = new Map();
let fullSnapshots = 0;
const stamp = () => new Date().toISOString().slice(11, 19);
try {
	const shell = await openShell({
		origin,
		token,
		record: recorder(file),
		onItem(item) {
			if (item.kind === "snapshot") {
				const s = item.snapshot;
				for (const p of s.projects ?? []) projects.set(p.id, p.title ?? p.name);
				const full = !("resolvedRepositoryIdentityRoots" in item); // the marker sits on the stream item, not on item.snapshot
				console.log(`[${stamp()}] snapshot seq=${s.snapshotSequence} full=${full} threads=${s.threads.length} projects=${(s.projects ?? []).length}`);
				if (!full) return;
				fullSnapshots++;
				for (const t of s.threads) states.set(t.id, deckState(t));
				if (flags.includes("--list") && fullSnapshots === 1) {
					for (const t of s.threads)
						console.log(`  ${deckState(t).padEnd(7)} ${String(projects.get(t.projectId) ?? t.projectId).padEnd(16)} ${t.id}  ${String(t.title).slice(0, 40)}`);
				}
			} else if (item.kind === "thread.updated") {
				const next = deckState(item.thread);
				const prev = states.get(item.thread.id);
				states.set(item.thread.id, next);
				if (prev !== next)
					console.log(`[${stamp()}] ${item.thread.id} "${String(item.thread.title).slice(0, 30)}" ${prev ?? "-"} → ${next}${item.thread.pendingRuntimeRequest ? ` (${item.thread.pendingRuntimeRequest.kind})` : ""}`);
			} else {
				console.log(`[${stamp()}] ${item.kind}`);
			}
		},
		onFrame(frame) {
			if (!["Chunk", "Pong"].includes(frame._tag)) console.log(`[${stamp()}] frame ${frame._tag}: ${JSON.stringify(frame).slice(0, 300)}`);
		},
	});
	await Promise.race([sleep(seconds * 1000), shell.closed.then((c) => console.log(`socket closed ${JSON.stringify(c)}`))]);
	shell.close();
} finally {
	await revoke(sessionId);
}
process.exit(0);
