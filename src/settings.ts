import { homedir } from "node:os";
import { z } from "zod";

export interface GlobalSettings {
	issuedToken?: string;
	issuedSessionId?: string;
	issuedExpiresAt?: string;
	pastedToken?: string;
	showWorking: boolean;
	showIdle: boolean;
	blink: boolean;
	animateWorking: boolean;
	prompts: string;
	t3Path: string;
	t3Home: string;
	/** Minutes after a run finishes that its IDLE key stands out; 0 turns that off. */
	freshIdleMinutes: number;
	/** Home page key → thread id, saved by the plugin so keys survive a restart. */
	slots?: Record<string, string>;
}

const opt = () => z.string().optional().catch(undefined);

export const GlobalSettings: z.ZodType<GlobalSettings> = z.object({
	issuedToken: opt(),
	issuedSessionId: opt(),
	issuedExpiresAt: opt(),
	pastedToken: opt(),
	showWorking: z.boolean().catch(true),
	showIdle: z.boolean().catch(false),
	blink: z.boolean().catch(true),
	animateWorking: z.boolean().catch(true),
	prompts: z.string().catch(""),
	t3Path: z.string().catch("~/.local/bin/t3"),
	t3Home: z.string().catch("~/.t3"),
	// The property inspector's select stores strings.
	freshIdleMinutes: z.coerce.number().int().min(0).catch(30),
	slots: z.record(z.string(), z.string()).optional().catch(undefined),
}) as unknown as z.ZodType<GlobalSettings>;

export function parseGlobal(raw: unknown): GlobalSettings {
	const parsed = GlobalSettings.parse(raw && typeof raw === "object" ? raw : {});
	// Drop undefined keys so defaults compare cleanly.
	return Object.fromEntries(Object.entries(parsed).filter(([, v]) => v !== undefined)) as unknown as GlobalSettings;
}

export interface NextSettings {
	needsYou: "approvals" | "all";
}

export const NextSettings: z.ZodType<NextSettings> = z.object({
	needsYou: z.enum(["approvals", "all"]).catch("all"),
}) as unknown as z.ZodType<NextSettings>;

export function parseNext(raw: unknown): NextSettings {
	return NextSettings.parse(raw && typeof raw === "object" ? raw : {});
}

export function promptList(g: GlobalSettings): string[] {
	return g.prompts
		.split("\n")
		.map((l) => l.trim())
		.filter((l) => l !== "")
		.slice(0, 9);
}

export function expandHome(p: string): string {
	if (p === "~") return homedir();
	if (p.startsWith("~/")) return homedir() + p.slice(1);
	return p;
}
