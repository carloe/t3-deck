#!/usr/bin/env node
// Dev-only: live check of the v1 commands. Appends every frame to test/fixtures/commands.jsonl,
// with a {"dir":"note"} line naming the check, then watches the thread for <seconds>.
// Usage: node scripts/t3-command-check.mjs <check> <threadId> [seconds] [--source web]
//   checks: prompt-start | prompt-queue | stop | invalid | protocol-mismatch
import { randomUUID } from "node:crypto";
import { deckState, issueToken, openShell, recorder, revoke, runtime, session, sleep } from "./lib-t3-dev.mjs";

const args = process.argv.slice(2);
const sourceIdx = args.indexOf("--source");
const creationSource = sourceIdx >= 0 ? args.splice(sourceIdx, 2)[1] : "web";
const [check, threadId, secondsArg] = args;
const seconds = Number(secondsArg ?? 20);
if (!check) throw new Error("usage: t3-command-check.mjs <check> <threadId> [seconds] [--source web]");
const { origin } = runtime();

if (check === "protocol-mismatch") {
	// How a protocol mismatch looks to a Node client: plain GET, then a WebSocket with protocol 1.
	const plain = await fetch(origin + "/ws?orchestrationProtocol=1");
	console.log(`plain GET /ws?orchestrationProtocol=1 → ${plain.status} ${(await plain.text()).slice(0, 300)}`);
	const token = await issueToken("Stream Deck (recording)");
	const { sessionId } = await session(origin, token);
	try {
		const t = await fetch(origin + "/api/auth/websocket-ticket/rpc", { method: "POST", headers: { Authorization: `Bearer ${token}` } });
		const { ticket } = await t.json();
		const ws = new WebSocket(origin.replace(/^http/, "ws") + `/ws?orchestrationProtocol=1&wsTicket=${encodeURIComponent(ticket)}`);
		const result = await new Promise((resolve) => {
			const out = {};
			ws.addEventListener("open", () => (out.open = true));
			ws.addEventListener("error", (ev) => (out.error = { type: ev.type, message: ev.message ?? ev.error?.message ?? null }));
			ws.addEventListener("close", (ev) => resolve({ ...out, close: { code: ev.code, reason: ev.reason } }));
			setTimeout(() => resolve({ ...out, timeout: true }), 5000);
		});
		console.log(`WebSocket protocol 1 → ${JSON.stringify(result)}`);
	} finally {
		await revoke(sessionId);
	}
	process.exit(0);
}

if (!threadId) throw new Error("threadId required");
const file = new URL("../test/fixtures/commands.jsonl", import.meta.url).pathname;
const record = recorder(file);
const token = await issueToken("Stream Deck (recording)");
const { sessionId } = await session(origin, token);
const stamp = () => new Date().toISOString().slice(11, 19);
let last;
try {
	const shell = await openShell({
		origin,
		token,
		record,
		onItem(item) {
			const t = item.kind === "thread.updated" ? item.thread : item.kind === "snapshot" ? item.snapshot.threads.find((x) => x.id === threadId) : null;
			if (!t || t.id !== threadId) return;
			const s = deckState(t) + (t.pendingRuntimeRequest ? `(${t.pendingRuntimeRequest.kind})` : "") + ` run=${t.activeRunId ?? "-"}`;
			if (s !== last) console.log(`[${stamp()}] thread ${s}`);
			last = s;
		},
	});
	await sleep(1500);
	const base = { commandId: randomUUID(), threadId };
	const command =
		check === "stop" ? { type: "thread.stop", ...base, reason: "Stream Deck" }
		: check === "invalid" ? { type: "thread.stop", ...base, threadId: "no-such-thread-" + randomUUID(), reason: "Stream Deck" }
		: { type: "message.dispatch", createdBy: "user", creationSource, ...base, messageId: randomUUID(), text: process.env.PROMPT ?? "Reply with the single word OK.", attachments: [],
			dispatchMode: check === "prompt-queue" ? { type: "queue_after_active" } : { type: "start_immediately" } };
	if (!["stop", "invalid", "prompt-start", "prompt-queue"].includes(check)) throw new Error(`unknown check ${check}`);
	record("note", { check, creationSource });
	console.log(`[${stamp()}] dispatch ${command.type} (${check})`);
	const { exit } = shell.request("orchestration.dispatchCommand", command);
	const reply = await Promise.race([exit, sleep(10000).then(() => "timeout")]);
	console.log(`[${stamp()}] reply: ${JSON.stringify(reply).slice(0, 600)}`);
	await sleep(seconds * 1000);
	shell.close();
} finally {
	await revoke(sessionId);
}
process.exit(0);
