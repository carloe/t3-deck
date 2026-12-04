import streamDeck from "@elgato/streamdeck";
import { LiveAction } from "./actions/live.js";
import { NextAction } from "./actions/next.js";
import { ProjectsAction } from "./actions/projects.js";
import { PromptsAction } from "./actions/prompts.js";
import { SlotAction } from "./actions/slot.js";
import { StopAction } from "./actions/stop.js";
import { nodeDeps } from "./backend/t3/node-deps.js";
import { T3Backend } from "./backend/t3/t3-backend.js";
import { REFUSE_WORKING_PROMPTS } from "./backend/t3/verified.js";
import { DeckController } from "./core/deck-controller.js";
import { fontsDir, loadFonts } from "./render/font.js";
import { KeyPainter } from "./render/painter.js";
import { Runtime } from "./runtime.js";

streamDeck.logger.setLevel("info");

const logger = streamDeck.logger;
const painter = new KeyPainter(loadFonts(fontsDir()), { setInterval, clearInterval, now: () => Date.now(), logger });
const controller = new DeckController({ now: () => Date.now(), refuseWorking: REFUSE_WORKING_PROMPTS });
// The backend reads and saves settings through the runtime, which is built right after it;
// it calls neither before start(), and the runtime starts it only once a key appears.
let runtime: Runtime | undefined;
const backend = new T3Backend(
	nodeDeps({
		settings: () => runtime!.settings(),
		saveSettings: (patch) => runtime!.saveSettings(patch),
		logger,
	}),
);
runtime = new Runtime(backend, controller, painter, streamDeck);

for (const a of [SlotAction, NextAction, ProjectsAction, StopAction, PromptsAction, LiveAction]) {
	streamDeck.actions.registerAction(new a(runtime));
}
runtime.start();
streamDeck.connect();
