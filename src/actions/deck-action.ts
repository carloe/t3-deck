import streamDeck, { type KeyAction, type KeyDownEvent, SingletonAction, type WillAppearEvent, type WillDisappearEvent } from "@elgato/streamdeck";
import type { KeyTarget } from "../core/deck-controller.js";
import type { Runtime } from "../runtime.js";

/** Action settings as the SDK delivers them: untrusted JSON, parsed by the action that has any. */
export type Settings = Awaited<ReturnType<typeof streamDeck.settings.getGlobalSettings>>;

/**
 * Shared key behaviour: every T3 Deck action is a key whose face comes from the deck controller.
 * No per-key state lives here (one instance serves every key); the runtime keys it by action id.
 */
export abstract class DeckAction extends SingletonAction {
	constructor(protected readonly runtime: Runtime) {
		super();
	}

	/** Which part of the deck this key shows, from its position or its settings. */
	protected abstract targetOf(action: KeyAction<Settings>, settings: Settings): KeyTarget;

	override onWillAppear(ev: WillAppearEvent): void {
		if (!ev.action.isKey()) return;
		const action = ev.action;
		this.runtime.register(action.id, this.targetOf(action, ev.payload.settings), (url) => action.setImage(url));
	}

	override onWillDisappear(ev: WillDisappearEvent): void {
		this.runtime.unregister(ev.action.id);
	}

	override async onKeyDown(ev: KeyDownEvent): Promise<void> {
		const action = ev.action;
		await this.runtime.press(this.targetOf(action, ev.payload.settings), () => action.showAlert());
	}
}
