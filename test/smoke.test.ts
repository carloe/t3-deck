import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("@elgato/streamdeck", () => import("./streamdeck-mock"));
// From src/ the bundle-relative fonts folder doesn't exist; point it at the plugin's fonts.
vi.mock("../src/render/font", async (orig) => ({
	...(await orig<typeof import("../src/render/font")>()),
	fontsDir: () => join(import.meta.dirname, "..", "com.relaunch.t3-deck.sdPlugin", "fonts"),
}));

import streamDeck from "./streamdeck-mock";

describe("plugin entry", () => {
	it("registers the six actions and subscribes to settings before connecting", async () => {
		await import("../src/plugin");
		expect(streamDeck.connect).toHaveBeenCalledTimes(1);
		const names = streamDeck.actions.registerAction.mock.calls.map((c) => (c[0] as object).constructor.name);
		expect(names).toEqual(["SlotAction", "NextAction", "ProjectsAction", "StopAction", "PromptsAction", "LiveAction"]);
		const order = (fn: { mock: { invocationCallOrder: number[] } }) => fn.mock.invocationCallOrder[0]!;
		expect(order(streamDeck.actions.registerAction)).toBeLessThan(order(streamDeck.connect));
		expect(order(streamDeck.settings.onDidReceiveGlobalSettings)).toBeLessThan(order(streamDeck.connect));
		expect(streamDeck.logger.setLevel).toHaveBeenCalledWith("info");
	});
});
