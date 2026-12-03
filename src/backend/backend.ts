import type { Emitter } from "../lib/emitter.js";
import type { ShellState } from "../core/shell-store.js";

export type ConnectionStatus =
	| { kind: "connecting" }
	| { kind: "live" }
	| { kind: "stale" }
	| { kind: "offline" }
	| { kind: "update"; needs: string }
	| { kind: "signin" };

export type CommandResult = { ok: true } | { ok: false; error: string };

export interface ServerInfo {
	serverVersion?: string;
	environmentId?: string;
	scopes?: string[];
}

export interface Backend {
	readonly status: Emitter<ConnectionStatus>;
	readonly shell: Emitter<ShellState>;
	readonly info: Emitter<ServerInfo>;
	start(): void;
	open(threadId: string): Promise<void>;
	openApp(): Promise<void>;
	stop(threadId: string): Promise<CommandResult>;
	prompt(threadId: string, text: string, mode: "start" | "queue"): Promise<CommandResult>;
	reconnect(): void;
	dispose(): void;
}
