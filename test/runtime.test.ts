import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@elgato/streamdeck", () => import("./streamdeck-mock"));

import type realStreamDeck from "@elgato/streamdeck";
import { DeckController, type KeyTarget } from "../src/core/deck-controller.js";
import type { KeyPainter } from "../src/render/painter.js";
import { Runtime } from "../src/runtime.js";
import { deferred, doneRow, FakeBackend, shellOf, workingRow } from "./helpers/deck.js";
import streamDeck, { emitGlobalSettings, emitPiAppear, emitPiDisappear, emitSendToPlugin, resetStreamDeckMock } from "./streamdeck-mock.js";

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
		// A full top two rows of thread keys, as in the bundled profile.
		for (let p = 0; p < 10; p++) m.rt.register(p === 0 ? "a" : `slot${p}`, slot(p), apply());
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

	describe("property inspector", () => {
		const sent = () => streamDeck.ui.sendToPropertyInspector.mock.calls.map((c) => c[0] as Record<string, unknown>);
		const lastSent = () => sent().at(-1)!;

		async function started(stored: Record<string, unknown> = {}) {
			const m = make(stored);
			m.rt.start();
			await settle();
			m.rt.register("a", slot(0), apply());
			return m;
		}

		it("PI appear sends status with connection text", async () => {
			const { backend } = await started();
			backend.info.emit({ serverVersion: "0.1.13", scopes: ["orchestration:read", "orchestration:operate"] });
			backend.status.emit({ kind: "live" });
			expect(sent()).toEqual([]); // no inspector is visible yet
			emitPiAppear();
			expect(lastSent()).toEqual({
				event: "status",
				connection: "T3 Code 0.1.13 on this Mac",
				connectionOk: true,
				signin: "\u201cStream Deck\u201d, can read threads, stop runs and send prompts",
			});
		});

		it("describes every connection state in a short phrase", async () => {
			const { backend } = await started({ pastedToken: "p" });
			emitPiAppear();
			expect(lastSent()).toMatchObject({ connection: "Connecting\u2026", connectionOk: false, signin: "Pasted token" });
			backend.status.emit({ kind: "offline" });
			expect(lastSent()).toMatchObject({ connection: "T3 Code isn't running", connectionOk: false });
			backend.status.emit({ kind: "update", needs: "3" });
			expect(lastSent()).toMatchObject({ connection: "Needs protocol 2" });
			backend.status.emit({ kind: "signin" });
			expect(lastSent()).toMatchObject({ connection: "Signed out", signin: "Signed out" });
		});

		it("signed out when there is no scope and no pasted token", async () => {
			await started();
			emitPiAppear();
			expect(lastSent()).toMatchObject({ signin: "Signed out" });
		});

		it("stale reads 'No news since' the last shell update or live status", async () => {
			const { backend } = await started();
			backend.status.emit({ kind: "live" });
			await vi.advanceTimersByTimeAsync(5000);
			backend.shell.emit(shellOf([doneRow("t1")]));
			await vi.advanceTimersByTimeAsync(130_000);
			emitPiAppear();
			backend.status.emit({ kind: "stale" });
			expect(lastSent()).toMatchObject({ connection: "No news since 2m", connectionOk: false });
		});

		it("reconnect message calls backend.reconnect", async () => {
			const { backend } = await started();
			emitSendToPlugin({ event: "reconnect" });
			expect(backend.reconnect).toHaveBeenCalledTimes(1);
			emitSendToPlugin({ event: "other" });
			emitSendToPlugin("reconnect");
			emitSendToPlugin(null);
			expect(backend.reconnect).toHaveBeenCalledTimes(1);
		});

		it("status text never contains the token", async () => {
			const { backend } = await started({
				issuedToken: "SECRET-ISSUED", pastedToken: "SECRET-PASTED", t3Path: "/secret/path/t3", t3Home: "/secret/home",
			});
			emitPiAppear();
			backend.info.emit({ serverVersion: "0.1.13", environmentId: "env-secret", scopes: ["orchestration:operate"] });
			for (const s of [{ kind: "live" }, { kind: "stale" }, { kind: "offline" }, { kind: "update", needs: "9" }, { kind: "signin" }, { kind: "connecting" }] as const) {
				backend.status.emit(s);
			}
			expect(sent().length).toBeGreaterThan(6);
			const all = JSON.stringify(sent());
			for (const secret of ["SECRET", "ws://", "wss://", "/secret", "env-secret"]) expect(all).not.toContain(secret);
			for (const p of sent()) expect(Object.keys(p).sort()).toEqual(["connection", "connectionOk", "event", "signin"]);
		});

		it("status is re-sent on status and info changes while a PI is visible, not when none is", async () => {
			const { backend } = await started();
			backend.status.emit({ kind: "live" });
			backend.info.emit({ serverVersion: "1" });
			expect(sent()).toEqual([]);

			emitPiAppear("x");
			expect(sent()).toHaveLength(1);
			backend.status.emit({ kind: "offline" });
			expect(sent()).toHaveLength(2);
			backend.info.emit({ serverVersion: "2" });
			expect(sent()).toHaveLength(3);

			emitPiDisappear("x");
			backend.status.emit({ kind: "live" });
			backend.info.emit({ serverVersion: "3" });
			expect(sent()).toHaveLength(3);
		});

		it("a PI write with an old issued token is corrected without reconnecting", async () => {
			const { backend, rt } = await started({ t3Home: "/h" });
			await rt.saveSettings({ issuedToken: "new", issuedSessionId: "s2", issuedExpiresAt: "2027-01-01T00:00:00Z" });
			streamDeck.settings.setGlobalSettings.mockClear();

			emitGlobalSettings({ t3Home: "/h", showIdle: true, issuedToken: "old", issuedSessionId: "s1", issuedExpiresAt: "2026-01-01T00:00:00Z" });
			expect(streamDeck.settings.setGlobalSettings).toHaveBeenCalledTimes(1);
			expect(streamDeck.settings.setGlobalSettings).toHaveBeenCalledWith({
				t3Home: "/h", showIdle: true, issuedToken: "new", issuedSessionId: "s2", issuedExpiresAt: "2027-01-01T00:00:00Z",
			});
			expect(rt.settings()).toMatchObject({ issuedToken: "new", showIdle: true });
			expect(backend.reconnect).not.toHaveBeenCalled();

			// A PI write that dropped the fields entirely gets them back too.
			emitGlobalSettings({ t3Home: "/h", showIdle: true });
			expect(streamDeck.settings.setGlobalSettings).toHaveBeenCalledTimes(2);
			expect(streamDeck.settings.setGlobalSettings).toHaveBeenLastCalledWith(expect.objectContaining({ issuedToken: "new" }));

			// The corrected object arriving back is a no-op: no echo loop.
			emitGlobalSettings(streamDeck.settings.setGlobalSettings.mock.calls[1]![0]);
			expect(streamDeck.settings.setGlobalSettings).toHaveBeenCalledTimes(2);
			expect(backend.reconnect).not.toHaveBeenCalled();
		});

		it("a normal PI change writes nothing back", async () => {
			const { rt } = await started({ issuedToken: "tok" });
			await rt.saveSettings({ issuedSessionId: "s1" });
			streamDeck.settings.setGlobalSettings.mockClear();
			emitGlobalSettings({ issuedToken: "tok", issuedSessionId: "s1", showIdle: true });
			expect(streamDeck.settings.setGlobalSettings).not.toHaveBeenCalled();
		});
	});
	it("saves the home keys to the global settings 2 s after they change, and not again while unchanged", async () => {
		const { backend, rt } = make({ showIdle: true });
		rt.start();
		await settle();
		rt.register("a", slot(0), apply());
		rt.register("b", slot(1), apply());
		backend.shell.emit(shellOf([doneRow("t1"), workingRow("t2")]));
		await vi.advanceTimersByTimeAsync(1900);
		expect(streamDeck.settings.setGlobalSettings).not.toHaveBeenCalled();
		await vi.advanceTimersByTimeAsync(200);
		expect(streamDeck.settings.setGlobalSettings).toHaveBeenCalledTimes(1);
		expect(streamDeck.settings.setGlobalSettings).toHaveBeenLastCalledWith(expect.objectContaining({ showIdle: true, slots: { "0": "t1", "1": "t2" } }));
		backend.shell.emit(shellOf([doneRow("t1"), workingRow("t2")]));
		await vi.advanceTimersByTimeAsync(5000);
		expect(streamDeck.settings.setGlobalSettings).toHaveBeenCalledTimes(1);
	});
});
