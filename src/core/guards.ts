import type { ConnectionStatus } from "../backend/backend.js";
import type { DeckState, DerivedThread } from "./types.js";

export interface ArmedStop {
	threadId: string;
	state: DeckState;
	activeRunId: string | null;
	armedAt: number;
}

export type Refusal = "pick-one" | "gone" | "changed" | "no-run" | "offline" | "pending" | "working";

export function canStop(armed: ArmedStop, current: DerivedThread | undefined): { ok: true } | { ok: false; reason: Refusal } {
	if (!current) return { ok: false, reason: "gone" };
	if (current.state !== armed.state || current.activeRunId !== armed.activeRunId) return { ok: false, reason: "changed" };
	if (current.activeRunId === null) return { ok: false, reason: "no-run" };
	return { ok: true };
}

export function canPrompt(
	t: DerivedThread | undefined,
	status: ConnectionStatus,
	refuseWorking: boolean,
): { ok: true; mode: "start" | "queue" } | { ok: false; reason: Refusal } {
	if (!t) return { ok: false, reason: "pick-one" };
	if (status.kind !== "live") return { ok: false, reason: "offline" };
	if (t.state === "APPROVE" || t.state === "ASK") return { ok: false, reason: "pending" };
	if (t.state === "WORKING") return refuseWorking ? { ok: false, reason: "working" } : { ok: true, mode: "queue" };
	return { ok: true, mode: "start" };
}
