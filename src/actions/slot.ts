import { action, type KeyAction } from "@elgato/streamdeck";
import type { KeyTarget } from "../core/deck-controller.js";
import { DeckAction, type JsonObject } from "./deck-action.js";

const COLUMNS = 5;

/** A thread slot: its place on the deck decides which thread it shows. */
@action({ UUID: "com.relaunch.t3-deck.slot" })
export class SlotAction extends DeckAction {
	protected targetOf(action: KeyAction<JsonObject>): KeyTarget {
		const c = action.coordinates;
		// No coordinates (multi-action) → an out-of-range position, which stays blank and inert.
		return { kind: "slot", position: c ? c.row * COLUMNS + c.column : -1 };
	}
}
