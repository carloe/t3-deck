import { action } from "@elgato/streamdeck";
import type { KeyTarget } from "../core/deck-controller.js";
import { DeckAction } from "./deck-action.js";

/** Stops the selected thread's run on a second press. */
@action({ UUID: "com.relaunch.t3-deck.stop" })
export class StopAction extends DeckAction {
	protected targetOf(): KeyTarget {
		return { kind: "stop" };
	}
}
