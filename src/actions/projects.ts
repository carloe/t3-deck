import { action } from "@elgato/streamdeck";
import type { KeyTarget } from "../core/deck-controller.js";
import { DeckAction } from "./deck-action.js";

/** Switches the slots to one key per project. */
@action({ UUID: "com.relaunch.t3-deck.projects" })
export class ProjectsAction extends DeckAction {
	protected targetOf(): KeyTarget {
		return { kind: "projects" };
	}
}
