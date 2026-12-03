// Dev-only helpers for the recording and command-check scripts. Not shipped in the plugin.
// Never prints the token, CLI stdout or the /ws URL.
import { execFile } from "node:child_process";
import { readFileSync, appendFileSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
export const T3 = process.env.T3_PATH ?? join(homedir(), ".local/bin/t3");
export const T3_HOME = process.env.T3_HOME ?? join(homedir(), ".t3");

export function runtime() {
	const r = JSON.parse(readFileSync(join(T3_HOME, "userdata/server-runtime.json"), "utf8"));
	return { origin: r.origin, serverVersion: r.serverVersion };
}

export async function issueToken(label) {
	const { stdout } = await run(
		T3,
		["auth", "session", "issue", "--scope", "orchestration:read", "--scope", "orchestration:operate", "--label", label, "--ttl", "1h", "--token-only"],
		{ timeout: 15000 },
	);
	const token = stdout.trim();
	if (!token) throw new Error("t3 printed no token");
	return token;
}

export async function session(origin, token) {
	const res = await fetch(origin + "/api/auth/session", { headers: { Authorization: `Bearer ${token}` } });
	if (!res.ok) throw new Error(`session check: HTTP ${res.status}`);
	return res.json();
}

export async function revoke(sessionId) {
	try {
		await run(T3, ["auth", "session", "revoke", sessionId], { timeout: 15000 });
		console.log(`revoked recording session ${sessionId}`);
	} catch (e) {
		console.log(`revoke failed for ${sessionId}: ${e.code ?? e.message}`);
	}
}

export function recorder(file) {
	mkdirSync(dirname(file), { recursive: true });
	const start = Date.now();
	return (dir, frame) => appendFileSync(file, JSON.stringify({ t: Date.now() - start, dir, frame }) + "\n");
}

/** Opens the shell socket, Acks chunks, pings every 10 s, records every frame. */
export async function openShell({ origin, token, protocol = 2, record, onItem, onFrame, afterSequence }) {
	const t = await fetch(origin + "/api/auth/websocket-ticket/rpc", { method: "POST", headers: { Authorization: `Bearer ${token}` } });
	if (!t.ok) throw new Error(`ticket: HTTP ${t.status}`);
	const { ticket } = await t.json();
	const url = origin.replace(/^http/, "ws") + `/ws?orchestrationProtocol=${protocol}&wsTicket=${encodeURIComponent(ticket)}`;
	const ws = new WebSocket(url);
	let nextId = 1;
	const pending = new Map();
	const send = (frame) => {
		record?.("out", frame);
		ws.send(JSON.stringify(frame));
	};
	const ready = new Promise((resolve, reject) => {
		ws.addEventListener("open", () => resolve(), { once: true });
		ws.addEventListener("error", (ev) => reject(new Error(`socket error: ${ev.message ?? ev.type}`)), { once: true });
	});
	ws.addEventListener("message", (ev) => {
		const frame = JSON.parse(String(ev.data));
		record?.("in", frame);
		onFrame?.(frame);
		if (frame._tag === "Chunk") {
			send({ _tag: "Ack", requestId: frame.requestId });
			for (const item of frame.values) onItem?.(item);
		} else if (frame._tag === "Exit" && pending.has(frame.requestId)) {
			pending.get(frame.requestId)(frame);
			pending.delete(frame.requestId);
		}
	});
	const closed = new Promise((resolve) => ws.addEventListener("close", (ev) => resolve({ code: ev.code, reason: ev.reason })));
	await ready;
	const ping = setInterval(() => send({ _tag: "Ping" }), 10000);
	closed.then(() => clearInterval(ping));
	const request = (tag, payload) => {
		const id = String(nextId++);
		send({ _tag: "Request", id, tag, payload, headers: [] });
		return { id, exit: new Promise((resolve) => pending.set(id, resolve)) };
	};
	request("orchestration.subscribeShell", afterSequence === undefined ? {} : { afterSequence });
	return { ws, request, closed, close: () => ws.close() };
}

export function deckState(t) {
	const req = t.pendingRuntimeRequest;
	if (req) return ["user_input", "mcp-elicitation", "auth_refresh"].includes(req.kind) ? "ASK" : "APPROVE";
	if (t.activeRunId || ["preparing", "queued", "starting", "running", "waiting"].includes(t.status)) return "WORKING";
	if (t.status === "failed" || t.lastError) return "FAILED";
	const done = t.latestRunCompletedAt && (!t.lastVisitedAt || t.lastVisitedAt < t.latestRunCompletedAt);
	return done ? "DONE" : "IDLE";
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
