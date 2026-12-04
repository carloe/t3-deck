import { action, type DidReceiveSettingsEvent, type KeyAction } from "@elgato/streamdeck";
import type { KeyTarget } from "../core/deck-controller.js";
import { parseNext } from "../settings.js";
import { DeckAction, type JsonObject } from "./deck-action.js";

/** Opens the thread that has waited longest, within the key's "Needs you" scope. */
@action({ UUID: "com.relaunch.t3-deck.next" })
export class NextAction extends DeckAction {
	protected targetOf(_action: KeyAction<JsonObject>, settings: JsonObject): KeyTarget {
		return { kind: "next", scope: parseNext(settings).needsYou };
	}

	override onDidReceiveSettings(ev: DidReceiveSettingsEvent): void {
		if (!ev.action.isKey()) return;
		this.runtime.updateTarget(ev.action.id, this.targetOf(ev.action, ev.payload.settings));
	}
}
