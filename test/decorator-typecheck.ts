import { action, SingletonAction } from "@elgato/streamdeck";

/** Type-level probe: proves the real SDK's TC39 @action decorator typechecks under tsc. Not a test. */
@action({ UUID: "com.relaunch.t3-deck.typecheck" })
export class Probe extends SingletonAction {}
