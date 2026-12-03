import { describe, expect, it } from "vitest";
import type { ConnectionStatus } from "../../src/backend/backend.js";
import { type ArmedStop, canPrompt, canStop } from "../../src/core/guards.js";
import { mk } from "./helpers6.js";

const armedFor = (t: ReturnType<typeof mk>): ArmedStop => ({ threadId: t.id, state: t.state, activeRunId: t.activeRunId, armedAt: 0 });
const live: ConnectionStatus = { kind: "live" };

describe("canStop", () => {
	it("accepts a WORKING thread with a run", () => {
		const t = mk("t", "WORKING", 1, { activeRunId: "r1" });
		expect(canStop(armedFor(t), t)).toEqual({ ok: true });
	});
	it("canStop accepts an APPROVE thread with activeRunId", () => {
		const t = mk("t", "APPROVE", 1, { activeRunId: "r1" });
		expect(canStop(armedFor(t), t)).toEqual({ ok: true });
	});
	it("canStop refuses gone when the thread was archived while armed", () => {
		const t = mk("t", "WORKING", 1, { activeRunId: "r1" });
		expect(canStop(armedFor(t), undefined)).toEqual({ ok: false, reason: "gone" });
	});
	it("refuses changed when state differs", () => {
		const t = mk("t", "WORKING", 1, { activeRunId: "r1" });
		const now = mk("t", "APPROVE", 1, { activeRunId: "r1" });
		expect(canStop(armedFor(t), now)).toEqual({ ok: false, reason: "changed" });
	});
	it("refuses changed when activeRunId differs", () => {
		const t = mk("t", "WORKING", 1, { activeRunId: "r1" });
		const now = mk("t", "WORKING", 1, { activeRunId: "r2" });
		expect(canStop(armedFor(t), now)).toEqual({ ok: false, reason: "changed" });
	});
	it("refuses no-run when activeRunId is null", () => {
		const t = mk("t", "DONE");
		expect(canStop(armedFor(t), t)).toEqual({ ok: false, reason: "no-run" });
	});
});

describe("canPrompt", () => {
	it("refuses pick-one for undefined", () => {
		expect(canPrompt(undefined, live, false)).toEqual({ ok: false, reason: "pick-one" });
	});
	it("canPrompt refuses when stale", () => {
		expect(canPrompt(mk("t", "DONE"), { kind: "stale" }, false)).toEqual({ ok: false, reason: "offline" });
	});
	it("refuses offline for every non-live status", () => {
		for (const s of [{ kind: "connecting" }, { kind: "offline" }, { kind: "signin" }, { kind: "update", needs: "1" }] as ConnectionStatus[])
			expect(canPrompt(mk("t", "DONE"), s, false)).toEqual({ ok: false, reason: "offline" });
	});
	it("refuses pending for APPROVE and ASK", () => {
		expect(canPrompt(mk("t", "APPROVE"), live, false)).toEqual({ ok: false, reason: "pending" });
		expect(canPrompt(mk("t", "ASK"), live, false)).toEqual({ ok: false, reason: "pending" });
	});
	it("canPrompt queues for WORKING when refuseWorking is false and refuses when true", () => {
		expect(canPrompt(mk("t", "WORKING"), live, false)).toEqual({ ok: true, mode: "queue" });
		expect(canPrompt(mk("t", "WORKING"), live, true)).toEqual({ ok: false, reason: "working" });
	});
	it("starts for DONE, FAILED and IDLE", () => {
		for (const s of ["DONE", "FAILED", "IDLE"] as const) expect(canPrompt(mk("t", s), live, true)).toEqual({ ok: true, mode: "start" });
	});
});
