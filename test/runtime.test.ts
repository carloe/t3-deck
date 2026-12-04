import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@elgato/streamdeck", () => import("./streamdeck-mock"));

import type realStreamDeck from "@elgato/streamdeck";
import { DeckController, type KeyTarget } from "../src/core/deck-controller.js";
import type { KeyPainter } from "../src/render/painter.js";
import { Runtime } from "../src/runtime.js";
import { deferred, doneRow, FakeBackend, shellOf, workingRow } from "./helpers/deck.js";
import streamDeck, { emitGlobalSettings, resetStreamDeckMock } from "./streamdeck-mock.js";

const slot = (position: number): KeyTarget => ({ kind: "slot", position });
const STOP: KeyTarget = { kind: "stop" };
const PROMPTS: KeyTarget = { kind: "prompts" };
const LIVE: KeyTarget = { kind: "live" };

function spyPainter() {
	return { paint: vi.fn(), forget: vi.fn(), dispose: vi.fn() };
}

function make(stored: Record<string, unknown> = {}) {
	streamDeck.settings.getGlobalSettings.mockImplementation(async () => ({ ...stored }));
	const backend = new FakeBackend();
	const controller = new DeckController({ now: () => Date.now(), refuseWorking: true });
	const painter = spyPainter();
	const rt = new Runtime(backend, controller, painter as unknown as KeyPainter, streamDeck as unknown as typeof realStreamDeck);
	return { backend, controller, painter, rt };
}

const apply = () => vi.fn(async (_url: string) => {});
const settle = () => vi.advanceTimersByTimeAsync(0);
const alertFn = () => vi.fn(async () => {});

beforeEach(() => {
	vi.useFakeTimers();
	vi.setSystemTime(Date.parse("2026-12-04T12:00:00Z"));
	resetStreamDeckMock();
});

afterEach(() => {
	vi.useRealTimers();
});

describe("Runtime", () => {
	it("runtime repaints only keys whose face changed", async () => {
		const { backend, painter, rt } = make();
		rt.start();
		await settle();
		rt.register("a", slot(0), apply());
		rt.register("b", slot(1), apply());
		rt.register("l", LIVE, apply());
		expect(painter.paint).toHaveBeenCalledTimes(3);

		painter.paint.mockClear();
		backend.status.emit({ kind: "live" }); // no snapshot yet: every face stays as it was
		expect(painter.paint).not.toHaveBeenCalled();

		backend.shell.emit(shellOf([doneRow("t1")]));
		const ids = painter.paint.mock.calls.map((c) => c[0]);
		expect(ids.sort()).toEqual(["a", "l"]);
		expect(painter.paint.mock.calls.find((c) => c[0] === "a")![1].band.word).toBe("DONE");
	});

	it("register paints with the key's own apply and updateTarget repaints that key", async () => {
		const { painter, rt } = make();
		rt.start();
		await settle();
		const ap = apply();
		rt.register("n", { kind: "next", scope: "all" }, ap);
		expect(painter.paint).toHaveBeenLastCalledWith("n", expect.anything(), ap);
		painter.paint.mockClear();
		rt.updateTarget("n", { kind: "next", scope: "approvals" });
		// Same face for both scopes while inactive: nothing to repaint.
		expect(painter.paint).not.toHaveBeenCalled();
		rt.updateTarget("missing", { kind: "next", scope: "all" });
		expect(painter.paint).not.toHaveBeenCalled();
	});

	it("the backend starts on the first register, after the stored settings arrived, and only once", async () => {
		const { backend, controller, rt } = make({ showIdle: true });
		const setSettings = vi.spyOn(controller, "setSettings");
		rt.start();
		expect(backend.start).not.toHaveBeenCalled();
		await settle();
		expect(setSettings).toHaveBeenLastCalledWith(expect.objectContaining({ showIdle: true }));
		expect(backend.start).not.toHaveBeenCalled();
		rt.register("a", slot(0), apply());
		rt.register("b", slot(1), apply());
		expect(backend.start).toHaveBeenCalledTimes(1);
		rt.unregister("a");
		rt.unregister("b");
		rt.register("a", slot(0), apply());
		expect(backend.start).toHaveBeenCalledTimes(1);
	});

	it("a key registered before the stored settings arrive waits for them to start the backend", async () => {
		const { backend, rt } = make({ t3Home: "/custom" });
		rt.start();
		rt.register("a", slot(0), apply());
		expect(backend.start).not.toHaveBeenCalled();
		await settle();
		expect(backend.start).toHaveBeenCalledTimes(1);
		expect(rt.settings().t3Home).toBe("/custom");
	});

	it("if the stored settings cannot be read, the backend starts on defaults", async () => {
		const { backend, rt } = make();
		streamDeck.settings.getGlobalSettings.mockImplementation(async () => { throw new Error("no"); });
		rt.start();
		await settle();
		expect(streamDeck.logger.warn).toHaveBeenCalledWith("could not read the global settings; using defaults");
		rt.register("a", slot(0), apply());
		expect(backend.start).toHaveBeenCalledTimes(1);
		expect(rt.settings().t3Home).toBe("~/.t3");
	});

	it("global settings change of t3Home calls backend.reconnect", async () => {
		const { backend, rt } = make({ t3Home: "~/.t3" });
		rt.start();
		await settle();
		rt.register("a", slot(0), apply());
		emitGlobalSettings({ t3Home: "/elsewhere" });
		expect(backend.reconnect).toHaveBeenCalledTimes(1);
		expect(rt.settings().t3Home).toBe("/elsewhere");
	});

	it("t3Path and pastedToken changes reconnect; display settings only reach the controller", async () => {
		const { backend, controller, rt } = make();
		const setSettings = vi.spyOn(controller, "setSettings");
		rt.start();
		await settle();
		rt.register("a", slot(0), apply());
		emitGlobalSettings({ showIdle: true, blink: false });
		expect(backend.reconnect).not.toHaveBeenCalled();
		expect(setSettings).toHaveBeenLastCalledWith(expect.objectContaining({ showIdle: true, blink: false }));
		emitGlobalSettings({ showIdle: true, blink: false, t3Path: "/opt/t3" });
		expect(backend.reconnect).toHaveBeenCalledTimes(1);
		emitGlobalSettings({ showIdle: true, blink: false, t3Path: "/opt/t3", pastedToken: "pasted" });
		expect(backend.reconnect).toHaveBeenCalledTimes(2);
		emitGlobalSettings({ showIdle: true, blink: false, t3Path: "/opt/t3", pastedToken: "pasted" });
		expect(backend.reconnect).toHaveBeenCalledTimes(2);
	});

	it("a settings change before any key is shown does not start the backend", async () => {
		const { backend, rt } = make();
		rt.start();
		await settle();
		emitGlobalSettings({ t3Home: "/elsewhere" });
		expect(backend.reconnect).not.toHaveBeenCalled();
		expect(backend.start).not.toHaveBeenCalled();
	});

	it("saveSettings merges into the stored settings and issued token fields never trigger a reconnect", async () => {
		const { backend, rt } = make({ t3Home: "/h", prompts: "go", extra: 1 });
		rt.start();
		await settle();
		rt.register("a", slot(0), apply());

		await rt.saveSettings({ issuedToken: "tok", issuedSessionId: "s1", issuedExpiresAt: "2027-01-01T00:00:00Z" });
		expect(streamDeck.settings.setGlobalSettings).toHaveBeenLastCalledWith({
			t3Home: "/h", prompts: "go", extra: 1, issuedToken: "tok", issuedSessionId: "s1", issuedExpiresAt: "2027-01-01T00:00:00Z",
		});
		expect(rt.settings()).toMatchObject({ t3Home: "/h", prompts: "go", issuedToken: "tok", issuedSessionId: "s1" });
		expect(backend.reconnect).not.toHaveBeenCalled();

		// The same settings arriving back (or a PI write carrying a newer token) are no reason to reconnect.
		emitGlobalSettings({ t3Home: "/h", prompts: "go", issuedToken: "tok2", issuedSessionId: "s2" });
		expect(backend.reconnect).not.toHaveBeenCalled();
	});

	it("ticks every 250 ms only while a key is registered", async () => {
		const { controller, rt } = make();
		const tick = vi.spyOn(controller, "tick");
		rt.start();
		await settle();
		await vi.advanceTimersByTimeAsync(1000);
		expect(tick).not.toHaveBeenCalled();

		rt.register("a", slot(0), apply());
		rt.register("b", slot(1), apply());
		await vi.advanceTimersByTimeAsync(1000);
		expect(tick).toHaveBeenCalledTimes(4);

		rt.unregister("a");
		await vi.advanceTimersByTimeAsync(500);
		expect(tick).toHaveBeenCalledTimes(6);

		rt.unregister("b");
		expect(vi.getTimerCount()).toBe(0);
		await vi.advanceTimersByTimeAsync(1000);
		expect(tick).toHaveBeenCalledTimes(6);
	});

	it("unregister forgets the key in the painter and stops repainting it", async () => {
		const { backend, painter, rt } = make();
		rt.start();
		await settle();
		rt.register("a", slot(0), apply());
		rt.unregister("a");
		expect(painter.forget).toHaveBeenCalledWith("a");
		painter.paint.mockClear();
		backend.status.emit({ kind: "live" });
		backend.shell.emit(shellOf([doneRow("t1")]));
		expect(painter.paint).not.toHaveBeenCalled();
	});
});

describe("Runtime effects", () => {
	async function liveWith(rows = [doneRow("t1")], stored: Record<string, unknown> = {}) {
		const m = make(stored);
		m.rt.start();
		await settle();
		m.rt.register("a", slot(0), apply());
		m.backend.status.emit({ kind: "live" });
		m.backend.shell.emit(shellOf(rows));
		return m;
	}

	it("open runs backend.open with the thread's id", async () => {
		const { backend, rt } = await liveWith();
		await rt.press(slot(0), alertFn());
		expect(backend.open).toHaveBeenCalledWith("t1");
	});

	it("openApp and retrySignIn reach the backend", async () => {
		const { backend, rt } = make();
		rt.start();
		await settle();
		rt.register("a", slot(0), apply());
		backend.status.emit({ kind: "offline" });
		await rt.press(slot(0), alertFn());
		expect(backend.openApp).toHaveBeenCalledTimes(1);
		backend.status.emit({ kind: "signin" });
		await rt.press(slot(0), alertFn());
		expect(backend.reconnect).toHaveBeenCalledTimes(1);
	});

	it("a refusal calls the key's alert", async () => {
		const { rt } = await liveWith();
		const alert = alertFn();
		await rt.press(STOP, alert); // nothing selected: REFUSED "pick one"
		expect(alert).toHaveBeenCalledTimes(1);
	});

	it("a failed stop command reaches commandDone and alerts", async () => {
		const { backend, controller, rt } = await liveWith([workingRow("t1")]);
		backend.stop.mockResolvedValueOnce({ ok: false, error: "nope" });
		const done = vi.spyOn(controller, "commandDone");
		await rt.press(slot(0), alertFn()); // select t1
		await rt.press(STOP, alertFn()); // arm
		const alert = alertFn();
		await rt.press(STOP, alert); // stop
		expect(backend.stop).toHaveBeenCalledWith("t1");
		expect(done).toHaveBeenCalledWith("stop", STOP, { ok: false, error: "nope" }, undefined);
		expect(alert).toHaveBeenCalledTimes(1);
		expect(controller.face(STOP).band?.word).toBe("REFUSED");
	});

	it("a throwing command counts as failed", async () => {
		const { backend, controller, rt } = await liveWith([workingRow("t1")]);
		backend.stop.mockRejectedValueOnce(new Error("boom"));
		await rt.press(slot(0), alertFn());
		await rt.press(STOP, alertFn());
		const alert = alertFn();
		await rt.press(STOP, alert);
		expect(alert).toHaveBeenCalledTimes(1);
		expect(controller.face(STOP).band?.word).toBe("REFUSED");
	});

	it("while a stop is in flight, further Stop presses reach the controller and send nothing", async () => {
		const { backend, controller, rt } = await liveWith([workingRow("t1")]);
		const pending = deferred<{ ok: true }>();
		backend.stop.mockReturnValueOnce(pending.promise);
		await rt.press(slot(0), alertFn());
		await rt.press(STOP, alertFn()); // arm
		const first = rt.press(STOP, alertFn()); // stop, held in flight
		await settle();
		expect(backend.stop).toHaveBeenCalledTimes(1);

		const press = vi.spyOn(controller, "press");
		await rt.press(STOP, alertFn()); // would re-arm
		await rt.press(STOP, alertFn()); // would send a second stop
		expect(press.mock.results.map((r) => r.value)).toEqual([[], []]);
		expect(backend.stop).toHaveBeenCalledTimes(1);

		pending.resolve({ ok: true });
		await first;
		expect(controller.face(STOP).band?.word).toBe("SENT");
		await rt.press(STOP, alertFn()); // free again: arms
		await rt.press(STOP, alertFn()); // and stops
		expect(backend.stop).toHaveBeenCalledTimes(2);
	});

	it("while a prompt is in flight, prompt keys (even one showing SENT) and Stop send nothing", async () => {
		const { backend, controller, rt } = await liveWith([doneRow("t1")], { prompts: "continue\ncommit" });
		await rt.press(slot(0), alertFn()); // select t1
		await rt.press(PROMPTS, alertFn()); // prompts page
		await rt.press(slot(0), alertFn()); // prompt A: "continue", done
		expect(controller.face(slot(0)).band?.word).toBe("SENT");

		const pending = deferred<{ ok: true }>();
		backend.prompt.mockReturnValueOnce(pending.promise);
		const second = rt.press(slot(1), alertFn()); // prompt B: "commit", held in flight
		await settle();
		expect(backend.prompt).toHaveBeenCalledTimes(2);

		await rt.press(slot(0), alertFn()); // A, showing its SENT flash
		await rt.press(slot(1), alertFn()); // B again
		await rt.press(STOP, alertFn());
		expect(backend.prompt).toHaveBeenCalledTimes(2);
		expect(controller.face(STOP).band?.word).toBe("STOP"); // not armed

		pending.resolve({ ok: true });
		await second;
		expect(controller.face(slot(1)).band?.word).toBe("SENT");
		await rt.press(slot(0), alertFn());
		expect(backend.prompt).toHaveBeenCalledTimes(3);
	});

	it("a retrySignIn whose reconnect throws does not reject the press", async () => {
		const { backend, rt } = make();
		rt.start();
		await settle();
		rt.register("a", slot(0), apply());
		backend.status.emit({ kind: "signin" });
		backend.reconnect.mockImplementationOnce(() => { throw new Error("boom"); });
		await expect(rt.press(slot(0), alertFn())).resolves.toBeUndefined();
		expect(backend.reconnect).toHaveBeenCalledTimes(1);
		expect(streamDeck.logger.warn).toHaveBeenCalledWith("could not reconnect");
	});

	it("a press whose alert rejects does not throw", async () => {
		const { rt } = await liveWith();
		await expect(rt.press(STOP, vi.fn(async () => { throw new Error("gone"); }))).resolves.toBeUndefined();
	});
});
