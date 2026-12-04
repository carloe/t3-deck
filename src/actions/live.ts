import { action } from "@elgato/streamdeck";
import type { KeyTarget } from "../core/deck-controller.js";
import { DeckAction } from "./deck-action.js";

/** Shows how many threads wait on you, finished and are working. */
@action({ UUID: "com.relaunch.t3-deck.live" })
export class LiveAction extends DeckAction {
	protected targetOf(): KeyTarget {
		return { kind: "live" };
	}
}
