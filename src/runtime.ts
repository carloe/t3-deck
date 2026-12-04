import type streamDeck from "@elgato/streamdeck";
import type { Backend, CommandResult } from "./backend/backend.js";
import type { DeckController, Effect, KeyTarget } from "./core/deck-controller.js";
import type { Apply, KeyPainter } from "./render/painter.js";
import { type GlobalSettings, parseGlobal } from "./settings.js";

type JsonObject = Awaited<ReturnType<typeof streamDeck.settings.getGlobalSettings>>;

const TICK_MS = 250;
/** Settings the backend reads when it connects: a change means connecting again. */
const CONNECTION_FIELDS = ["t3Home", "t3Path", "pastedToken"] as const;

interface Key {
	target: KeyTarget;
	apply: Apply;
	/** JSON of the face last handed to the painter. */
	json: string | null;
}

/**
 * Connects the Stream Deck keys to the deck controller and the backend: forwards status, shell and
 * settings into the controller, repaints keys whose face changed, runs press effects and drives the
 * controller's 250 ms tick while any key is on the deck.
 */
export class Runtime {
	readonly #keys = new Map<string, Key>();
	#raw: JsonObject = {};
	#settings: GlobalSettings = parseGlobal({});
	#loaded = false;
	#backendStarted = false;
	#started = false;
	#tick: ReturnType<typeof setInterval> | null = null;

	constructor(
		private readonly backend: Backend,
		private readonly controller: DeckController,
		private readonly painter: KeyPainter,
		private readonly sd: typeof streamDeck,
	) {}

	start(): void {
		if (this.#started) return;
		this.#started = true;
		this.controller.onChange(() => this.#repaintAll());
		this.backend.status.subscribe((s) => this.controller.setStatus(s));
		this.backend.shell.subscribe((s) => this.controller.setShell(s));
		this.sd.settings.onDidReceiveGlobalSettings((ev) => this.#applyGlobal(ev.settings));
		this.sd.settings.getGlobalSettings().then(
			(s) => {
				// A property inspector change that arrived first is newer than this reply.
				if (!this.#loaded) this.#applyGlobal(s);
			},
			// SDK 3.0.7's getGlobalSettings only ever resolves, so this path is effectively unreachable;
			// if it does fail, run on defaults rather than leave every key at "connecting".
			() => {
				this.sd.logger.warn("could not read the global settings; using defaults");
				if (!this.#loaded) this.#applyGlobal({});
			},
		);
	}

	/** Current global settings, as the backend reads them. */
	settings(): GlobalSettings {
		return this.#settings;
	}

	/** Merges a patch (issued token fields) into the global settings and stores them. */
	async saveSettings(patch: Partial<GlobalSettings>): Promise<void> {
		const clean = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)) as JsonObject;
		this.#raw = { ...this.#raw, ...clean };
		this.#settings = parseGlobal(this.#raw);
		await this.sd.settings.setGlobalSettings(this.#raw);
	}

	register(keyId: string, target: KeyTarget, apply: Apply): void {
		const key: Key = { target, apply, json: null };
		this.#keys.set(keyId, key);
		this.#paint(keyId, key);
		if (this.#tick === null) this.#tick = setInterval(() => this.controller.tick(), TICK_MS);
		this.#maybeStartBackend();
	}

	unregister(keyId: string): void {
		this.#keys.delete(keyId);
		this.painter.forget(keyId);
		if (this.#keys.size === 0 && this.#tick !== null) {
			clearInterval(this.#tick);
			this.#tick = null;
		}
	}

	updateTarget(keyId: string, target: KeyTarget): void {
		const key = this.#keys.get(keyId);
		if (!key) return;
		key.target = target;
		this.#paint(keyId, key);
	}

	async press(target: KeyTarget, alert: () => Promise<void>): Promise<void> {
		// The controller refuses a second Stop or prompt press while a command is in flight.
		await this.#run(this.controller.press(target), target, alert);
	}

	// ---- internals -----------------------------------------------------------------------------

	async #run(effects: Effect[], target: KeyTarget, alert: () => Promise<void>): Promise<void> {
		for (const e of effects) {
			switch (e.type) {
				case "open":
					await this.#safely(() => this.backend.open(e.threadId), "could not open the thread");
					break;
				case "openApp":
					await this.#safely(() => this.backend.openApp(), "could not open T3 Code");
					break;
				case "retrySignIn":
					await this.#safely(async () => this.backend.reconnect(), "could not reconnect");
					break;
				case "alert":
					await this.#safely(alert, "could not show the alert");
					break;
				case "stop":
				case "prompt": {
					const mode = e.type === "prompt" ? e.mode : undefined;
					let result: CommandResult;
					try {
						result = e.type === "stop" ? await this.backend.stop(e.threadId) : await this.backend.prompt(e.threadId, e.text, e.mode);
					} catch {
						// commandDone must still run, or the controller would hold the command in flight forever.
						result = { ok: false, error: "failed" };
					}
					if (!result.ok) this.sd.logger.warn(`${e.type} command failed`);
					await this.#run(this.controller.commandDone(e.type, target, result, mode), target, alert);
					break;
				}
			}
		}
	}

	async #safely(fn: () => Promise<void>, failure: string): Promise<void> {
		try {
			await fn();
		} catch {
			this.sd.logger.warn(failure);
		}
	}

	#applyGlobal(raw: unknown): void {
		const prev = this.#settings;
		const wasLoaded = this.#loaded;
		this.#raw = raw && typeof raw === "object" ? { ...(raw as JsonObject) } : {};
		this.#settings = parseGlobal(this.#raw);
		this.#loaded = true;
		this.controller.setSettings(this.#settings);
		// Issued token fields change when the backend saves them; they are never a reason to reconnect.
		const reconnect = CONNECTION_FIELDS.some((f) => prev[f] !== this.#settings[f]);
		if (wasLoaded && reconnect && this.#backendStarted) this.backend.reconnect();
		this.#maybeStartBackend();
	}

	/** The backend starts with the first key, but only once the stored settings are known. */
	#maybeStartBackend(): void {
		if (this.#backendStarted || !this.#loaded || this.#keys.size === 0) return;
		this.#backendStarted = true;
		this.backend.start();
	}

	#paint(keyId: string, key: Key): void {
		const face = this.controller.face(key.target);
		const json = JSON.stringify(face);
		if (json === key.json) return;
		key.json = json;
		this.painter.paint(keyId, face, key.apply);
	}

	#repaintAll(): void {
		for (const [id, key] of this.#keys) this.#paint(id, key);
	}
}
