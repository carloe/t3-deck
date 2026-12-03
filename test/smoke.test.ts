import { describe, expect, it, vi } from "vitest";

vi.mock("@elgato/streamdeck", () => import("./streamdeck-mock"));

import streamDeck from "./streamdeck-mock";

describe("plugin entry", () => {
	it("imports the plugin entry with a mocked SDK", async () => {
		await import("../src/plugin");
		expect(streamDeck.connect).toHaveBeenCalledTimes(1);
	});
});
