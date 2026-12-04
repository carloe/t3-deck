import { randomUUID as nodeRandomUUID } from "node:crypto";
import type { Backend, CommandResult, ConnectionStatus, ServerInfo } from "../backend.js";
import { Emitter } from "../../lib/emitter.js";
import { applyItem, emptyShell, type ShellState } from "../../core/shell-store.js";
import type { GlobalSettings } from "../../settings.js";
import { TokenManager, type ExecFn } from "./auth.js";
import { resolveCli, type Platform } from "./cli-launch.js";
import { discover } from "./discovery.js";
import { ShellSocket, type SocketEvent } from "./rpc-socket.js";
import type { ShellItem } from "./wire.js";
import { CREATION_SOURCE } from "./verified.js";

type TimerHandle = unknown;

export interface T3BackendDeps {
	settings(): GlobalSettings;
	saveSettings(patch: Partial<GlobalSettings>): Promise<void>;
	exec: ExecFn;
	fs: { readFile(p: string): Promise<string>; isAlive(pid: number): boolean };
	fetch: typeof fetch;
	WebSocket: typeof WebSocket;
	timers: {
		setTimeout(fn: () => void, ms: number): TimerHandle;
		clearTimeout(h: any): void;
		setInterval(fn: () => void, ms: number): TimerHandle;
		clearInterval(h: any): void;
	};
	now(): number;
	logger: { info(m: string): void; warn(m: string): void; error(m: string): void };
	randomUUID?(): string;
	/** Defaults to "darwin". Windows support is experimental and untested on Windows. */
	platform?: Platform;
	/** Starts a program detached (Windows: brings T3 Code forward). Never through a shell. onError: it did not start. */
	launch?(file: string, args: string[], onError: () => void): void;
	processEnv?: Record<string, string | undefined>;
}

const OFFLINE_RETRY_MS = 5_000;
const SLOW_RETRY_MS = 30_000; // update and signin
const BACKOFF_MS = [1_000, 2_000, 5_000, 10_000, 30_000];
const LIVE_RESET_MS = 60_000;
const OPEN_TIMEOUT_MS = 5_000;
const SAFE_ID = /^[A-Za-z0-9:._-]+$/;
const APP_BUNDLE = "com.t3tools.t3code";

export class T3Backend implements Backend {
	readonly status = new Emitter<ConnectionStatus>({ kind: "connecting" });
	readonly shell = new Emitter<ShellState>(emptyShell);
	readonly info = new Emitter<ServerInfo>({});

	private readonly tokens: TokenManager;
	private readonly uuid: () => string;
	private gen = 0; // bumped to invalidate every in-flight attempt/socket callback
	private started = false;
	private disposed = false;
	private timer: TimerHandle | undefined;
	private sock: ShellSocket | undefined;
	private sockOpen = false;
	private state: ShellState = emptyShell;
	private backoffIdx = 0;
	private forceFresh = false;
	private authRetried = false;
	private liveSince: number | undefined;
	private gotItem = false;

	constructor(private readonly deps: T3BackendDeps) {
		this.uuid = deps.randomUUID ?? nodeRandomUUID;
		this.tokens = new TokenManager({
			exec: deps.exec,
			fetch: deps.fetch,
			getSettings: deps.settings,
			saveSettings: deps.saveSettings,
			logger: deps.logger,
			now: deps.now,
			platform: deps.platform,
			readFile: deps.fs.readFile,
			processEnv: deps.processEnv,
		});
	}

	start(): void {
		if (this.started || this.disposed) return;
		this.started = true;
		void this.attempt();
	}

	reconnect(): void {
		if (this.disposed) return;
		this.started = true;
		this.halt();
		this.backoffIdx = 0;
		this.authRetried = false;
		this.tokens.invalidate();
		if (this.status.value.kind !== "stale") this.setStatus({ kind: "connecting" });
		void this.attempt();
	}

	dispose(): void {
		if (this.disposed) return;
		this.disposed = true;
		this.halt();
	}

	async open(threadId: string): Promise<void> {
		const env = this.info.value.environmentId;
		if (!env) {
			this.deps.logger.warn("open skipped: environment unknown");
			return;
		}
		// Passed unescaped (colons verified working); the guard only keeps the link well-formed.
		if (!SAFE_ID.test(env) || !SAFE_ID.test(threadId)) {
			this.deps.logger.warn("open skipped: unexpected id format");
			return;
		}
		const link = "t3code://threads/" + env + "/" + threadId;
		// Windows (experimental): rundll32's URL handler is a direct program call, no shell, and exits 0 on success.
		if (this.windows) await this.run("rundll32.exe", ["url.dll,FileProtocolHandler", link]);
		else await this.run("open", [link]);
	}

	async openApp(): Promise<void> {
		if (!this.windows) return this.run("open", ["-b", APP_BUNDLE]);
		// Windows (experimental): launching T3 Code again brings its running window forward (Electron single instance).
		const cmd = await resolveCli(this.deps.settings(), "win32", this.deps.fs.readFile, this.deps.processEnv ?? {});
		if ("error" in cmd || cmd.args.length !== 1 || !this.deps.launch) {
			this.deps.logger.warn("could not open T3 Code: no T3 Code launcher found");
			return;
		}
		try {
			this.deps.launch(cmd.file, [], () => this.deps.logger.warn("could not open T3 Code: it did not start"));
		} catch {
			this.deps.logger.warn("could not open T3 Code");
		}
	}

	private get windows(): boolean {
		return this.deps.platform === "win32";
	}

	stop(threadId: string): Promise<CommandResult> {
		return this.send({ type: "thread.stop", commandId: this.uuid(), threadId, reason: "Stream Deck" });
	}

	prompt(threadId: string, text: string, mode: "start" | "queue"): Promise<CommandResult> {
		return this.send({
			type: "message.dispatch",
			createdBy: "user",
			creationSource: CREATION_SOURCE,
			commandId: this.uuid(),
			threadId,
			messageId: this.uuid(),
			text,
			attachments: [],
			dispatchMode: { type: mode === "start" ? "start_immediately" : "queue_after_active" },
		});
	}

	private async run(file: string, args: string[]): Promise<void> {
		try {
			await this.deps.exec(file, args, { timeout: OPEN_TIMEOUT_MS });
		} catch {
			this.deps.logger.warn("could not open T3 Code");
		}
	}

	private async send(command: object): Promise<CommandResult> {
		const sock = this.sock;
		if (this.disposed || !sock || !this.sockOpen) return { ok: false, error: "offline" };
		try {
			return await sock.dispatch(command);
		} catch {
			return { ok: false, error: "failed" };
		}
	}

	/** Cancel everything in flight: timer, socket, pending attempt callbacks. */
	private halt(): void {
		this.gen++;
		this.clearTimer();
		const sock = this.sock;
		this.sock = undefined;
		this.sockOpen = false;
		this.liveSince = undefined;
		sock?.close();
	}

	private clearTimer(): void {
		if (this.timer !== undefined) this.deps.timers.clearTimeout(this.timer);
		this.timer = undefined;
	}

	private retryIn(ms: number): void {
		this.clearTimer();
		const gen = this.gen;
		this.timer = this.deps.timers.setTimeout(() => {
			this.timer = undefined;
			if (gen === this.gen) void this.attempt();
		}, ms);
	}

	private setStatus(s: ConnectionStatus): void {
		if (this.disposed) return;
		const cur = this.status.value;
		if (cur.kind === s.kind && (cur.kind !== "update" || (s.kind === "update" && cur.needs === s.needs))) return;
		this.deps.logger.info(`connection: ${s.kind}`);
		this.status.emit(s);
	}

	private async attempt(): Promise<void> {
		if (this.disposed) return;
		this.clearTimer();
		const gen = ++this.gen;
		const d = await discover(this.deps.settings().t3Home, {
			readFile: this.deps.fs.readFile,
			isAlive: this.deps.fs.isAlive,
			fetch: this.deps.fetch,
		});
		if (gen !== this.gen) return;
		if (d.kind === "offline") {
			this.backoffIdx = 0;
			this.setStatus({ kind: "offline" });
			return this.retryIn(OFFLINE_RETRY_MS);
		}
		if (d.kind === "update") {
			this.setStatus({ kind: "update", needs: d.needs });
			return this.retryIn(SLOW_RETRY_MS);
		}
		const t = await this.tokens.token(d.origin);
		if (gen !== this.gen) return;
		if (!t.ok) {
			this.setStatus({ kind: "signin" });
			return this.retryIn(SLOW_RETRY_MS);
		}
		const cur = this.info.value;
		if (cur.serverVersion !== d.serverVersion || cur.environmentId !== d.environmentId || cur.scopes?.join("\n") !== t.scopes.join("\n")) {
			this.info.emit({ serverVersion: d.serverVersion, environmentId: d.environmentId, scopes: t.scopes });
		}
		const k = this.status.value.kind;
		if (k === "offline" || k === "update" || k === "signin") this.setStatus({ kind: "connecting" });

		const resumed = this.state.hasSnapshot && !this.forceFresh;
		// A fresh subscribe keeps the content on screen but forgets the sequence, so the
		// incoming snapshot sets it from its own snapshotSequence.
		if (!resumed && this.state.lastSequence !== 0) this.state = { ...this.state, lastSequence: 0 };
		const sock = new ShellSocket(this.deps, (e) => this.onSocket(gen, resumed, e));
		this.sock = sock;
		this.sockOpen = false;
		this.gotItem = false;
		void sock.connect(d.origin, t.token, resumed ? this.state.lastSequence : undefined).catch(() => {
			if (gen === this.gen) this.onSocket(gen, resumed, { type: "closed", reason: "error" });
		});
	}

	private onSocket(gen: number, resumed: boolean, e: SocketEvent): void {
		if (gen !== this.gen || this.disposed) return;
		switch (e.type) {
			case "open":
				this.sockOpen = true;
				return;
			case "stale":
				this.setStatus({ kind: "stale" });
				return;
			case "item":
				return this.onItem(e.item);
			case "closed":
				return this.onClosed(resumed, e);
		}
	}

	private onItem(item: ShellItem): void {
		if (item.kind === "snapshot-required") {
			this.forceFresh = true;
			this.deps.logger.info("resume refused: subscribing fresh");
			const sock = this.sock;
			this.gen++;
			this.sock = undefined;
			this.sockOpen = false;
			this.liveSince = undefined;
			sock?.close();
			this.scheduleBackoff();
			return;
		}
		if (!this.gotItem) {
			this.gotItem = true;
			this.liveSince = this.deps.now();
			this.forceFresh = false;
			this.authRetried = false;
			this.setStatus({ kind: "live" });
		}
		const next = applyItem(this.state, item);
		if (next !== this.state) {
			this.state = next;
			this.shell.emit(next);
		}
	}

	private onClosed(resumed: boolean, e: Extract<SocketEvent, { type: "closed" }>): void {
		const liveFor = this.liveSince === undefined ? 0 : this.deps.now() - this.liveSince;
		const hadItem = this.gotItem;
		this.gen++;
		this.sock = undefined;
		this.sockOpen = false;
		this.liveSince = undefined;
		if (e.reason === "update") {
			this.setStatus({ kind: "update", needs: e.needs ?? "?" });
			return this.retryIn(SLOW_RETRY_MS);
		}
		if (e.reason === "unauthorized") {
			this.tokens.invalidate();
			if (!this.authRetried) {
				this.authRetried = true;
				this.setStatus({ kind: "connecting" });
				void this.attempt();
				return;
			}
			this.setStatus({ kind: "connecting" });
			return this.scheduleBackoff();
		}
		if (resumed && !hadItem) this.forceFresh = true;
		if (liveFor >= LIVE_RESET_MS) this.backoffIdx = 0;
		if (this.status.value.kind !== "stale") this.setStatus({ kind: "connecting" });
		this.scheduleBackoff();
	}

	private scheduleBackoff(): void {
		const ms = BACKOFF_MS[Math.min(this.backoffIdx, BACKOFF_MS.length - 1)]!;
		this.backoffIdx++;
		this.retryIn(ms);
	}
}
