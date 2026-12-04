import { action } from "@elgato/streamdeck";
import type { KeyTarget } from "../core/deck-controller.js";
import { DeckAction } from "./deck-action.js";

/** Sends a saved prompt to the selected thread. */
@action({ UUID: "com.relaunch.t3-deck.prompts" })
export class PromptsAction extends DeckAction {
	protected targetOf(): KeyTarget {
		return { kind: "prompts" };
	}
}
