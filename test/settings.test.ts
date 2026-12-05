import { describe, expect, it } from "vitest";
import { expandHome, parseGlobal, parseNext, promptList } from "../src/settings.js";

describe("settings", () => {
	it("parseGlobal({}) returns defaults", () => {
		expect(parseGlobal({})).toEqual({ showWorking: true, showIdle: false, blink: true, animateWorking: true, prompts: "", t3Path: "~/.local/bin/t3", t3Home: "~/.t3", freshIdleMinutes: 30 });
	});
	it("freshIdleMinutes takes the inspector's string, falls back to 30 on garbage, 0 is off", () => {
		expect(parseGlobal({ freshIdleMinutes: "120" }).freshIdleMinutes).toBe(120);
		expect(parseGlobal({ freshIdleMinutes: 15 }).freshIdleMinutes).toBe(15);
		expect(parseGlobal({ freshIdleMinutes: "0" }).freshIdleMinutes).toBe(0);
		expect(parseGlobal({ freshIdleMinutes: "soon" }).freshIdleMinutes).toBe(30);
		expect(parseGlobal({ freshIdleMinutes: -5 }).freshIdleMinutes).toBe(30);
	});
	it("garbage falls back to defaults per field", () => {
		const g = parseGlobal({ showWorking: "yes", blink: false, prompts: 5, t3Path: null, issuedToken: 3 });
		expect(g.showWorking).toBe(true);
		expect(g.blink).toBe(false);
		expect(g.prompts).toBe("");
		expect(g.t3Path).toBe("~/.local/bin/t3");
		expect(g.issuedToken).toBeUndefined();
		expect(parseGlobal(undefined).showIdle).toBe(false);
	});
	it("keeps valid token fields", () => {
		expect(parseGlobal({ issuedToken: "a", pastedToken: "b", issuedSessionId: "s", issuedExpiresAt: "e" })).toMatchObject({ issuedToken: "a", pastedToken: "b", issuedSessionId: "s", issuedExpiresAt: "e" });
	});
	it("promptList trims, drops blanks, caps at 9", () => {
		expect(promptList(parseGlobal({ prompts: "a\n\n b \nc" }))).toEqual(["a", "b", "c"]);
		const many = Array.from({ length: 12 }, (_, i) => `p${i}`).join("\n");
		expect(promptList(parseGlobal({ prompts: many }))).toHaveLength(9);
	});
	it("parseNext", () => {
		expect(parseNext({})).toEqual({ needsYou: "all" });
		expect(parseNext({ needsYou: "approvals" })).toEqual({ needsYou: "approvals" });
		expect(parseNext({ needsYou: "x" })).toEqual({ needsYou: "all" });
	});
	it("expandHome", () => {
		expect(expandHome("~/x")).toMatch(/^\/.*\/x$/);
		expect(expandHome("/a/b")).toBe("/a/b");
		expect(expandHome("~")).not.toBe("~");
	});
});
