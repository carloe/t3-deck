import type streamDeck from "@elgato/streamdeck";
import type { Backend, CommandResult, ConnectionStatus, ServerInfo } from "./backend/backend.js";
import { formatAge } from "./core/format.js";
import type { DeckController, Effect, KeyTarget } from "./core/deck-controller.js";
import type { Apply, KeyPainter } from "./render/painter.js";
import { type GlobalSettings, parseGlobal } from "./settings.js";

type JsonObject = Awaited<ReturnType<typeof streamDeck.settings.getGlobalSettings>>;

const TICK_MS = 250;
/** Keys appear and leave in bursts (startup, a profile page switch); act on the set once it settles. */
const SLOT_KEYS_SETTLE_MS = 200;
/** Home keys are saved this long after they last changed, so a burst of changes is one write. */
export const SAVE_SLOTS_MS = 2000;
/** Settings the backend reads when it connects: a change means connecting again. */
const CONNECTION_FIELDS = ["t3Home", "t3Path", "pastedToken"] as const;

/** Fields only the plugin writes; a property inspector's copy of them can be stale. */
const ISSUED_FIELDS = ["issuedToken", "issuedSessionId", "issuedExpiresAt"] as const;

/** What the property inspector shows for the connection and the sign-in. Never carries a secret. */
export type PiStatus = {
	event: "status";
	connection: string;
	connectionOk: boolean;
	signin: string;
};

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
	#slotKeysTimer: ReturnType<typeof setTimeout> | null = null;
	/** The plugin's latest issued* values: what a property inspector write is corrected back to. */
	#issued: Partial<Record<(typeof ISSUED_FIELDS)[number], unknown>> = {};
	/** Keys whose property inspector is open. */
	readonly #inspectors = new Set<string>();
	/** When the last shell update or live status arrived; "No news since" counts from here. */
	#lastNews = Date.now();
	#saveSlots: ReturnType<typeof setTimeout> | null = null;

	constructor(
		private readonly backend: Backend,
		private readonly controller: DeckController,
		private readonly painter: KeyPainter,
		private readonly sd: typeof streamDeck,
	) {}

	start(): void {
		if (this.#started) return;
		this.#started = true;
		this.controller.onChange(() => {
			this.#repaintAll();
			this.#scheduleSlotSave();
		});
		this.backend.status.subscribe((s) => {
			if (s.kind === "live") this.#lastNews = Date.now();
			this.controller.setStatus(s);
			this.#sendStatus();
		});
		this.backend.shell.subscribe((s) => {
			this.#lastNews = Date.now();
			this.controller.setShell(s);
		});
		this.controller.setServerVersion(this.backend.info.value.serverVersion);
		this.backend.info.subscribe((info) => {
			this.controller.setServerVersion(info.serverVersion);
			this.#sendStatus();
		});
		this.sd.ui.onDidAppear((ev) => {
			this.#inspectors.add(ev.action.id);
			this.#sendStatus();
		});
		this.sd.ui.onDidDisappear((ev) => void this.#inspectors.delete(ev.action.id));
		this.sd.ui.onSendToPlugin((ev) => {
			const p = ev.payload;
			if (p && typeof p === "object" && !Array.isArray(p) && p.event === "reconnect") this.backend.reconnect();
		});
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
		for (const f of ISSUED_FIELDS) if (clean[f] !== undefined) this.#issued[f] = clean[f];
		this.#settings = parseGlobal(this.#raw);
		await this.sd.settings.setGlobalSettings(this.#raw);
	}

	register(keyId: string, target: KeyTarget, apply: Apply): void {
		const key: Key = { target, apply, json: null };
		this.#keys.set(keyId, key);
		if (target.kind === "slot") this.#sendSlotKeys();
		this.#paint(keyId, key);
		if (this.#tick === null) this.#tick = setInterval(() => this.controller.tick(), TICK_MS);
		this.#maybeStartBackend();
	}

	unregister(keyId: string): void {
		const was = this.#keys.get(keyId);
		this.#keys.delete(keyId);
		if (was?.target.kind === "slot") this.#sendSlotKeys();
		this.painter.forget(keyId);
		if (this.#keys.size === 0 && this.#tick !== null) {
			clearInterval(this.#tick);
			this.#tick = null;
		}
		// No keys at all: an empty set would be ignored anyway, so leave no timer behind.
		if (this.#keys.size === 0 && this.#slotKeysTimer !== null) {
			clearTimeout(this.#slotKeysTimer);
			this.#slotKeysTimer = null;
		}
	}

	/** The thread key positions present now, so the deck lays threads only on keys that exist. */
	#sendSlotKeys(): void {
		if (this.#slotKeysTimer !== null) clearTimeout(this.#slotKeysTimer);
		this.#slotKeysTimer = setTimeout(() => {
			this.#slotKeysTimer = null;
			const positions = [...this.#keys.values()].flatMap((k) => (k.target.kind === "slot" ? [k.target.position] : []));
			this.controller.setSlotKeys(positions);
		}, SLOT_KEYS_SETTLE_MS);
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
		let corrected = false;
		if (!wasLoaded) {
			for (const f of ISSUED_FIELDS) if (this.#raw[f] !== undefined) this.#issued[f] = this.#raw[f];
		} else {
			// The inspector writes its whole cached copy, which can carry an old token: the plugin's values win.
			for (const f of ISSUED_FIELDS) {
				const mine = this.#issued[f];
				if (mine !== undefined && this.#raw[f] !== mine) {
					this.#raw[f] = mine as JsonObject[string];
					corrected = true;
				}
			}
		}
		this.#settings = parseGlobal(this.#raw);
		this.#loaded = true;
		this.controller.setSettings(this.#settings);
		// Issued token fields change when the backend saves them; they are never a reason to reconnect.
		const reconnect = CONNECTION_FIELDS.some((f) => prev[f] !== this.#settings[f]);
		if (wasLoaded && reconnect && this.#backendStarted) this.backend.reconnect();
		if (corrected) {
			this.sd.settings.setGlobalSettings(this.#raw).catch(() => this.sd.logger.warn("could not restore the sign-in settings"));
		}
		this.#maybeStartBackend();
		this.#sendStatus();
	}

	/** Saves the home keys once they have been still for a moment, so they survive a restart. */
	#scheduleSlotSave(): void {
		if (this.#saveSlots !== null) return;
		const now = this.controller.homeSlots();
		if (now === null || sameSlots(now, this.#settings.slots)) return;
		this.#saveSlots = setTimeout(() => {
			this.#saveSlots = null;
			const slots = this.controller.homeSlots();
			if (slots === null || sameSlots(slots, this.#settings.slots)) return;
			this.saveSettings({ slots }).catch(() => this.sd.logger.warn("could not save the key layout"));
		}, SAVE_SLOTS_MS);
	}

	#statusText(): PiStatus {
		const status: ConnectionStatus = this.backend.status.value;
		const info: ServerInfo = this.backend.info.value;
		let connection: string;
		switch (status.kind) {
			case "live":
				connection = info.serverVersion ? `T3 Code ${info.serverVersion} on this Mac` : "T3 Code on this Mac";
				break;
			case "offline":
				connection = "T3 Code isn't running";
				break;
			case "signin":
				connection = "Signed out";
				break;
			case "update":
				connection = "Needs protocol 2";
				break;
			case "stale":
				connection = `No news since ${formatAge(new Date(this.#lastNews).toISOString(), Date.now())}`;
				break;
			default:
				connection = "Connecting\u2026";
		}
		let signin = "Signed out";
		if (status.kind !== "signin") {
			if (info.scopes?.includes("orchestration:operate")) signin = "\u201cStream Deck\u201d, can read threads, stop runs and send prompts";
			else if (this.#settings.pastedToken) signin = "Pasted token";
		}
		return { event: "status", connection, connectionOk: status.kind === "live", signin };
	}

	/** Pushes the status to the open property inspector; nothing is sent while none is visible. */
	#sendStatus(): void {
		if (this.#inspectors.size === 0) return;
		this.sd.ui.sendToPropertyInspector(this.#statusText()).catch(() => this.sd.logger.warn("could not update the property inspector"));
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

function sameSlots(a: Record<string, string>, b: Record<string, string> | undefined): boolean {
	if (!b) return false;
	const ka = Object.keys(a);
	return ka.length === Object.keys(b).length && ka.every((k) => a[k] === b[k]);
}
