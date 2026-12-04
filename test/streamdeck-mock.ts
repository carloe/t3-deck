import { vi } from "vitest";

/**
 * Minimal stand-in for @elgato/streamdeck so action classes can be imported in unit tests.
 * Register it at the top of a test file (before importing the action):
 *
 *   vi.mock("@elgato/streamdeck", () => import("../test/streamdeck-mock"));
 *
 * Keep domain logic in pure modules and test those directly; use this only for the thin adapters.
 */
const logger = { trace: vi.fn(), debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn(), setLevel: vi.fn() };
const scoped = () => ({ ...logger, createScope: scoped });

type GlobalListener = (ev: { settings: Record<string, unknown> }) => void;
const globalListeners = new Set<GlobalListener>();
type UiListener = (ev: Record<string, unknown>) => void;
const sendListeners = new Set<UiListener>();
const appearListeners = new Set<UiListener>();
const disappearListeners = new Set<UiListener>();

const streamDeck = {
	logger: { ...logger, createScope: scoped },
	actions: { registerAction: vi.fn(), forEach: vi.fn() },
	settings: {
		getGlobalSettings: vi.fn(async (): Promise<Record<string, unknown>> => ({})),
		setGlobalSettings: vi.fn(async (_s: Record<string, unknown>) => {}),
		onDidReceiveGlobalSettings: vi.fn((fn: GlobalListener) => {
			globalListeners.add(fn);
			return { dispose: () => void globalListeners.delete(fn) };
		}),
	},
	ui: {
		onSendToPlugin: vi.fn((fn: UiListener) => {
			sendListeners.add(fn);
			return { dispose: () => void sendListeners.delete(fn) };
		}),
		onDidAppear: vi.fn((fn: UiListener) => {
			appearListeners.add(fn);
			return { dispose: () => void appearListeners.delete(fn) };
		}),
		onDidDisappear: vi.fn((fn: UiListener) => {
			disappearListeners.add(fn);
			return { dispose: () => void disappearListeners.delete(fn) };
		}),
		sendToPropertyInspector: vi.fn(async (_payload: unknown) => {}),
	},
	system: { openUrl: vi.fn(), onDidReceiveDeepLink: vi.fn(), onSystemDidWakeUp: vi.fn() },
	devices: { onDeviceDidConnect: vi.fn(), onDeviceDidDisconnect: vi.fn() },
	connect: vi.fn(),
};
export default streamDeck;

/** Simulates a property inspector changing the global settings. */
export function emitGlobalSettings(settings: Record<string, unknown>): void {
	for (const fn of [...globalListeners]) fn({ settings });
}

/** Simulates a property inspector opening or closing for a key. */
export function emitPiAppear(id = "pi-1"): void {
	for (const fn of [...appearListeners]) fn({ action: { id } });
}
export function emitPiDisappear(id = "pi-1"): void {
	for (const fn of [...disappearListeners]) fn({ action: { id } });
}

/** Simulates a message from the property inspector to the plugin. */
export function emitSendToPlugin(payload: unknown): void {
	for (const fn of [...sendListeners]) fn({ payload });
}

/** Drops listeners and recorded calls between tests. */
export function resetStreamDeckMock(): void {
	globalListeners.clear();
	sendListeners.clear();
	appearListeners.clear();
	disappearListeners.clear();
	vi.clearAllMocks();
	streamDeck.settings.getGlobalSettings.mockImplementation(async () => ({}));
}

/** The decorator becomes a pass-through. */
export const action = () => (target: unknown) => target;

export class SingletonAction {
	get actions(): unknown[] {
		return [];
	}
}

/** A fake action instance for event objects: `{ action: fakeKey("ctx-1"), payload: { settings: {...} } }`. */
export function fakeKey(id = "ctx-1", coordinates: { row: number; column: number } | undefined = { row: 0, column: 0 }) {
	return {
		id,
		coordinates,
		isKey: () => true,
		isDial: () => false,
		isNeoInfobar: () => false,
		isInMultiAction: () => coordinates === undefined,
		setTitle: vi.fn(async () => {}),
		setImage: vi.fn(async (_image?: string) => {}),
		setState: vi.fn(async () => {}),
		setSettings: vi.fn(async () => {}),
		getSettings: vi.fn(async () => ({})),
		showOk: vi.fn(async () => {}),
		showAlert: vi.fn(async () => {}),
	};
}

export function fakeDial(id = "ctx-d1") {
	return {
		id,
		isKey: () => false,
		isDial: () => true,
		isNeoInfobar: () => false,
		setTitle: vi.fn(async () => {}),
		setImage: vi.fn(async () => {}),
		setFeedback: vi.fn(async () => {}),
		setFeedbackLayout: vi.fn(async () => {}),
		setTriggerDescription: vi.fn(async () => {}),
		setSettings: vi.fn(async () => {}),
		getSettings: vi.fn(async () => ({})),
		showAlert: vi.fn(async () => {}),
	};
}
