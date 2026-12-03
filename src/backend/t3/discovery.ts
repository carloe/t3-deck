import { expandHome } from "../../settings.js";

export type Discovery =
	| { kind: "offline" }
	| { kind: "update"; needs: string }
	| { kind: "found"; origin: string; host: string; port: number; environmentId: string; serverVersion: string };

export interface DiscoveryDeps {
	readFile(p: string): Promise<string>;
	isAlive(pid: number): boolean;
	fetch: typeof fetch;
}

const OFFLINE: Discovery = { kind: "offline" };

/** Empty setting strings fall back to the default at the point of use. */
export function resolveT3Home(t3Home: string): string {
	return expandHome(t3Home.trim() === "" ? "~/.t3" : t3Home);
}

export async function discover(t3Home: string, deps: DiscoveryDeps): Promise<Discovery> {
	let rt: unknown;
	try {
		rt = JSON.parse(await deps.readFile(`${resolveT3Home(t3Home)}/userdata/server-runtime.json`));
	} catch {
		return OFFLINE;
	}
	if (!rt || typeof rt !== "object") return OFFLINE;
	const r = rt as Record<string, unknown>;
	const { pid, host, port, origin } = r;
	if (typeof pid !== "number" || typeof host !== "string" || typeof port !== "number" || typeof origin !== "string") return OFFLINE;
	if (!deps.isAlive(pid)) return OFFLINE;

	let desc: Record<string, unknown>;
	try {
		const res = await deps.fetch(`${origin}/.well-known/t3/environment`, { signal: AbortSignal.timeout(3000) });
		if (!res.ok) return OFFLINE;
		desc = (await res.json()) as Record<string, unknown>;
	} catch {
		return OFFLINE;
	}
	if (!desc || typeof desc !== "object") return OFFLINE;
	const v = desc.orchestrationProtocolVersion;
	// A reachable server that reports no usable version is too old for this plugin.
	if (typeof v !== "number") return { kind: "update", needs: "?" };
	if (v !== 2) return { kind: "update", needs: String(v) };
	if (typeof desc.environmentId !== "string") return OFFLINE;
	const serverVersion = typeof desc.serverVersion === "string" ? desc.serverVersion : typeof r.serverVersion === "string" ? r.serverVersion : "";
	return { kind: "found", origin, host, port, environmentId: desc.environmentId, serverVersion };
}
