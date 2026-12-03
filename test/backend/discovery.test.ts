import { describe, expect, it } from "vitest";
import { discover, type DiscoveryDeps } from "../../src/backend/t3/discovery.js";

const runtime = JSON.stringify({ version: 1, pid: 42, host: "127.0.0.1", port: 3773, origin: "http://127.0.0.1:3773", serverVersion: "0.1.13" });
const env = (v: number) => ({ environmentId: "env-1", serverVersion: "0.1.13", orchestrationProtocolVersion: v });

function deps(over: Partial<DiscoveryDeps> = {}): DiscoveryDeps {
	return {
		readFile: async () => runtime,
		isAlive: () => true,
		fetch: (async () => new Response(JSON.stringify(env(2)))) as typeof fetch,
		...over,
	};
}

describe("discover", () => {
	it("missing file → offline", async () => {
		const d = deps({ readFile: async () => { throw new Error("ENOENT"); } });
		expect(await discover("/h", d)).toEqual({ kind: "offline" });
	});
	it("invalid file → offline", async () => {
		expect(await discover("/h", deps({ readFile: async () => "{nope" }))).toEqual({ kind: "offline" });
		expect(await discover("/h", deps({ readFile: async () => "{}" }))).toEqual({ kind: "offline" });
	});
	it("dead pid → offline", async () => {
		expect(await discover("/h", deps({ isAlive: () => false }))).toEqual({ kind: "offline" });
	});
	it("descriptor protocol 3 → update \"3\"", async () => {
		const f = (async () => new Response(JSON.stringify(env(3)))) as typeof fetch;
		expect(await discover("/h", deps({ fetch: f }))).toEqual({ kind: "update", needs: "3" });
	});
	it("found returns origin and environmentId", async () => {
		const urls: string[] = [];
		const f = (async (u: string) => { urls.push(u); return new Response(JSON.stringify(env(2))); }) as unknown as typeof fetch;
		const paths: string[] = [];
		const r = await discover("/h", deps({ fetch: f, readFile: async (p) => { paths.push(p); return runtime; } }));
		expect(r).toEqual({ kind: "found", origin: "http://127.0.0.1:3773", host: "127.0.0.1", port: 3773, environmentId: "env-1", serverVersion: "0.1.13" });
		expect(urls).toEqual(["http://127.0.0.1:3773/.well-known/t3/environment"]);
		expect(paths).toEqual(["/h/userdata/server-runtime.json"]);
	});
	it("fetch rejection → offline", async () => {
		const f = (async () => { throw new Error("ECONNREFUSED"); }) as typeof fetch;
		expect(await discover("/h", deps({ fetch: f }))).toEqual({ kind: "offline" });
	});
	it("non-ok descriptor → offline", async () => {
		expect(await discover("/h", deps({ fetch: (async () => new Response("x", { status: 500 })) as typeof fetch }))).toEqual({ kind: "offline" });
		
	});
});

describe("discover home", () => {
	it("empty t3Home uses ~/.t3", async () => {
		const paths: string[] = [];
		await discover("", deps({ readFile: async (p) => { paths.push(p); return runtime; } }));
		expect(paths[0]).toMatch(/\/\.t3\/userdata\/server-runtime\.json$/);
		expect(paths[0]).not.toContain("~");
	});
});

describe("discover version", () => {
	it("missing or non-numeric protocol version → update \"?\"", async () => {
		for (const body of [{ environmentId: "e" }, { environmentId: "e", orchestrationProtocolVersion: "2" }]) {
			const f = (async () => new Response(JSON.stringify(body))) as typeof fetch;
			expect(await discover("/h", deps({ fetch: f }))).toEqual({ kind: "update", needs: "?" });
		}
	});
});
