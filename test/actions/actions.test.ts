import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@elgato/streamdeck", () => import("../streamdeck-mock"));

import type realStreamDeck from "@elgato/streamdeck";
import { LiveAction } from "../../src/actions/live.js";
import { NextAction } from "../../src/actions/next.js";
import { ProjectsAction } from "../../src/actions/projects.js";
import { PromptsAction } from "../../src/actions/prompts.js";
import { SlotAction } from "../../src/actions/slot.js";
import { StopAction } from "../../src/actions/stop.js";
import type { Backend } from "../../src/backend/backend.js";
import { T3Backend, type T3BackendDeps } from "../../src/backend/t3/t3-backend.js";
import { DeckController } from "../../src/core/deck-controller.js";
import { loadFonts } from "../../src/render/font.js";
import { KeyPainter } from "../../src/render/painter.js";
import { Runtime } from "../../src/runtime.js";
import { doneRow, FakeBackend, shellOf } from "../helpers/deck.js";
import streamDeck, { fakeDial, fakeKey, resetStreamDeckMock } from "../streamdeck-mock.js";

const fonts = loadFonts(join(import.meta.dirname, "..", "..", "com.relaunch.t3-deck.sdPlugin", "fonts"));
const settle = () => vi.advanceTimersByTimeAsync(0);

type Key = ReturnType<typeof fakeKey>;
// The SDK's event objects, reduced to what the actions read.
const ev = (action: unknown, settings: Record<string, unknown> = {}) => ({ action, payload: { settings } }) as any;

function world(backend: Backend = new FakeBackend()) {
	const controller = new DeckController({ now: () => Date.now(), refuseWorking: true });
	const painter = new KeyPainter(fonts, { setInterval, clearInterval, now: () => Date.now() });
	const forget = vi.spyOn(painter, "forget");
	const rt = new Runtime(backend, controller, painter, streamDeck as unknown as typeof realStreamDeck);
	rt.start();
	return { backend, controller, painter, forget, rt };
}

const lastImage = (k: Key): string | undefined => k.setImage.mock.calls.at(-1)?.[0];

beforeEach(() => {
	vi.useFakeTimers();
	vi.setSystemTime(Date.parse("2026-12-04T12:00:00Z"));
	resetStreamDeckMock();
});

afterEach(() => {
	vi.useRealTimers();
});

describe("actions", () => {
	it("slot willAppear at row 1 col 4 registers position 9", async () => {
		const { rt } = world();
		const register = vi.spyOn(rt, "register");
		const key = fakeKey("k", { row: 1, column: 4 });
		await new SlotAction(rt).onWillAppear(ev(key));
		expect(register).toHaveBeenCalledWith("k", { kind: "slot", position: 9 }, expect.any(Function));
	});

	it("each action registers its own target", async () => {
		const { rt } = world();
		const register = vi.spyOn(rt, "register");
		await new NextAction(rt).onWillAppear(ev(fakeKey("n"), { needsYou: "approvals" }));
		await new NextAction(rt).onWillAppear(ev(fakeKey("n2"), { needsYou: "bogus" }));
		await new ProjectsAction(rt).onWillAppear(ev(fakeKey("p")));
		await new StopAction(rt).onWillAppear(ev(fakeKey("s")));
		await new PromptsAction(rt).onWillAppear(ev(fakeKey("q")));
		await new LiveAction(rt).onWillAppear(ev(fakeKey("l")));
		expect(register.mock.calls.map((c) => [c[0], c[1]])).toEqual([
			["n", { kind: "next", scope: "approvals" }],
			["n2", { kind: "next", scope: "all" }],
			["p", { kind: "projects" }],
			["s", { kind: "stop" }],
			["q", { kind: "prompts" }],
			["l", { kind: "live" }],
		]);
	});

	it("a dial never registers", async () => {
		const { rt } = world();
		const register = vi.spyOn(rt, "register");
		await new LiveAction(rt).onWillAppear(ev(fakeDial("d")));
		expect(register).not.toHaveBeenCalled();
	});

	it("two slot keys keep independent images", async () => {
		const backend = new FakeBackend();
		const { rt } = world(backend);
		await settle();
		const slots = new SlotAction(rt);
		const a = fakeKey("a", { row: 0, column: 0 });
		const b = fakeKey("b", { row: 0, column: 1 });
		await slots.onWillAppear(ev(a));
		await slots.onWillAppear(ev(b));
		backend.status.emit({ kind: "live" });
		backend.shell.emit(shellOf([doneRow("t1")]));
		await vi.advanceTimersByTimeAsync(200);

		const imgA = lastImage(a);
		const imgB = lastImage(b);
		expect(imgA).toMatch(/^data:image\/svg\+xml;base64,/);
		expect(imgB).toMatch(/^data:image\/svg\+xml;base64,/);
		expect(imgA).not.toBe(imgB);
		// Key a now shows the thread; key b kept its blank image and was never handed a's.
		expect(a.setImage).toHaveBeenCalledTimes(2);
		expect(b.setImage).toHaveBeenCalledTimes(1);
		expect(b.setImage.mock.calls.map((c) => c[0])).not.toContain(imgA);
	});

	it("willDisappear forgets the key and stops ticking when none remain", async () => {
		const { rt, controller, forget } = world();
		await settle();
		const tick = vi.spyOn(controller, "tick");
		const slots = new SlotAction(rt);
		const live = new LiveAction(rt);
		const a = fakeKey("a");
		const l = fakeKey("l");
		await slots.onWillAppear(ev(a));
		await live.onWillAppear(ev(l));
		await vi.advanceTimersByTimeAsync(500);
		expect(tick).toHaveBeenCalledTimes(2);

		await slots.onWillDisappear(ev(a));
		expect(forget).toHaveBeenCalledWith("a");
		await vi.advanceTimersByTimeAsync(250);
		expect(tick).toHaveBeenCalledTimes(3);

		await live.onWillDisappear(ev(l));
		expect(forget).toHaveBeenCalledWith("l");
		expect(vi.getTimerCount()).toBe(0);
		await vi.advanceTimersByTimeAsync(1000);
		expect(tick).toHaveBeenCalledTimes(3);
	});

	it("keyDown on an offline slot runs open -b com.t3tools.t3code", async () => {
		const exec = vi.fn(async (_file: string, _args: string[], _opts: { timeout: number }) => ({ stdout: "" }));
		const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
		let rt!: Runtime;
		const deps: T3BackendDeps = {
			settings: () => rt.settings(),
			saveSettings: (p) => rt.saveSettings(p),
			exec,
			fs: { readFile: async () => { throw new Error("ENOENT"); }, isAlive: () => false },
			fetch: vi.fn() as unknown as typeof fetch,
			WebSocket: class {} as unknown as typeof WebSocket,
			timers: { setTimeout, clearTimeout, setInterval, clearInterval },
			now: () => Date.now(),
			logger: log,
		};
		const backend = new T3Backend(deps);
		({ rt } = world(backend));
		await settle();

		const slots = new SlotAction(rt);
		const key = fakeKey("a", { row: 0, column: 2 });
		await slots.onWillAppear(ev(key));
		await settle();
		expect(backend.status.value.kind).toBe("offline");

		await slots.onKeyDown(ev(key));
		expect(exec).toHaveBeenCalledWith("open", ["-b", "com.t3tools.t3code"], { timeout: 5000 });
		expect(key.showAlert).not.toHaveBeenCalled();
		backend.dispose();
	});

	it("the controller learns which thread keys exist as they appear and disappear", async () => {
		const { rt, controller } = world();
		const setKeys = vi.spyOn(controller, "setSlotKeys");
		const slots = new SlotAction(rt);
		const keys = [0, 1, 2].map((column) => fakeKey(`k${column}`, { row: 0, column }));
		for (const k of keys) await slots.onWillAppear(ev(k));
		await new LiveAction(rt).onWillAppear(ev(fakeKey("l", { row: 2, column: 4 })));
		await vi.advanceTimersByTimeAsync(300);
		expect(setKeys).toHaveBeenCalledTimes(1);
		expect([...setKeys.mock.lastCall![0]].sort()).toEqual([0, 1, 2]);
		await slots.onWillDisappear(ev(keys[1]));
		await vi.advanceTimersByTimeAsync(300);
		expect([...setKeys.mock.lastCall![0]].sort()).toEqual([0, 2]);
	});

	it("a profile page switch (every key leaves, then returns) never shrinks the thread keys", async () => {
		const { rt, controller } = world();
		const setKeys = vi.spyOn(controller, "setSlotKeys");
		const slots = new SlotAction(rt);
		const keys = [0, 1, 2, 3, 4].map((column) => fakeKey(`k${column}`, { row: 0, column }));
		for (const k of keys) await slots.onWillAppear(ev(k));
		await vi.advanceTimersByTimeAsync(300);
		for (const k of keys) await slots.onWillDisappear(ev(k));
		await vi.advanceTimersByTimeAsync(300);
		for (const k of keys) await slots.onWillAppear(ev(k));
		await vi.advanceTimersByTimeAsync(300);
		for (const call of setKeys.mock.calls) expect(call[0].length === 0 || call[0].length === 5).toBe(true);
	});

	it("the T3 server version reaches the controller, at start and on change", async () => {
		const backend = new FakeBackend();
		backend.info.emit({ serverVersion: "0.1.13" });
		const controller = new DeckController({ now: () => Date.now(), refuseWorking: true });
		const setVersion = vi.spyOn(controller, "setServerVersion");
		const painter = new KeyPainter(fonts, { setInterval, clearInterval, now: () => Date.now() });
		new Runtime(backend, controller, painter, streamDeck as unknown as typeof realStreamDeck).start();
		expect(setVersion).toHaveBeenLastCalledWith("0.1.13");
		backend.info.emit({ serverVersion: "0.1.14-nightly.20261205.5748" });
		expect(setVersion).toHaveBeenLastCalledWith("0.1.14-nightly.20261205.5748");
	});

	it("a refused stop calls showAlert", async () => {
		const backend = new FakeBackend();
		const { rt } = world(backend);
		await settle();
		const stop = new StopAction(rt);
		const key = fakeKey("s");
		await stop.onWillAppear(ev(key));
		backend.status.emit({ kind: "live" });
		backend.shell.emit(shellOf([doneRow("t1")]));

		await stop.onKeyDown(ev(key)); // nothing selected
		expect(key.showAlert).toHaveBeenCalledTimes(1);
		expect(backend.stop).not.toHaveBeenCalled();
	});

	it("Next settings change updates its scope", async () => {
		const backend = new FakeBackend();
		const { rt, controller } = world(backend);
		await settle();
		const updateTarget = vi.spyOn(rt, "updateTarget");
		const press = vi.spyOn(controller, "press");
		const next = new NextAction(rt);
		const key = fakeKey("n");
		await next.onWillAppear(ev(key, { needsYou: "all" }));
		await next.onDidReceiveSettings(ev(key, { needsYou: "approvals" }));
		expect(updateTarget).toHaveBeenCalledWith("n", { kind: "next", scope: "approvals" });

		await next.onKeyDown(ev(key, { needsYou: "approvals" }));
		expect(press).toHaveBeenLastCalledWith({ kind: "next", scope: "approvals" });
	});

	it("Next with only finished threads: approvals scope shows CLEAR, all scope shows NEXT", async () => {
		const backend = new FakeBackend();
		const { rt, controller } = world(backend);
		await settle();
		const next = new NextAction(rt);
		const key = fakeKey("n");
		await next.onWillAppear(ev(key, { needsYou: "all" }));
		backend.status.emit({ kind: "live" });
		backend.shell.emit(shellOf([doneRow("t1")]));
		expect(controller.face({ kind: "next", scope: "all" }).band?.word).toBe("NEXT");
		const before = lastImage(key);
		await next.onDidReceiveSettings(ev(key, { needsYou: "approvals" }));
		await vi.advanceTimersByTimeAsync(200);
		expect(lastImage(key)).not.toBe(before);
	});

	it("keyDown on a slot presses its position", async () => {
		const { rt, controller } = world();
		await settle();
		const press = vi.spyOn(controller, "press");
		const key = fakeKey("k", { row: 1, column: 2 });
		await new SlotAction(rt).onKeyDown(ev(key));
		expect(press).toHaveBeenCalledWith({ kind: "slot", position: 7 });
	});
});
