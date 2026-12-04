import { homedir } from "node:os";
import { join, sep } from "node:path";
import { describe, expect, it } from "vitest";
import { defaultT3Path, parseT3CmdLauncher, resolveCli } from "../../src/backend/t3/cli-launch";

const MARKER = "Written by T3 Code: runs the desktop app's bundled t3 CLI.";

/** Mirrors T3 Code 0.1.13's renderCliShim, Windows branch (DesktopCliShim.ts), line for line. */
function launcher(o: { exe: string; entry: string; shim: string; home: string; utf8?: boolean; eol?: string }): string {
	const cmd = (v: string) => v.replaceAll("%", "%%");
	const utf8 = o.utf8 ?? false;
	return [
		"@echo off",
		`rem ${MARKER}`,
		"setlocal EnableExtensions DisableDelayedExpansion",
		...(utf8 ? [`for /f "tokens=2 delims=:." %%c in ('chcp') do set "t3_codepage=%%c"`, "chcp 65001 >nul"] : []),
		`set "T3CODE_CLI_PATH=${cmd(o.shim)}"`,
		`if not defined T3CODE_HOME set "T3CODE_HOME=${cmd(o.home)}"`,
		'set "ELECTRON_RUN_AS_NODE=1"',
		'set "T3CODE_DESKTOP_CLI_LAUNCHER=1"',
		`if exist "${cmd(o.exe)}" goto run`,
		...(utf8 ? ["chcp %t3_codepage% >nul"] : []),
		"echo T3 Code has moved or been removed. Open the app once to update this command. 1>&2",
		"exit /b 127",
		":run",
		`"${cmd(o.exe)}" "${cmd(o.entry)}" %*`,
		'set "t3_exit=%ERRORLEVEL%"',
		...(utf8 ? ["chcp %t3_codepage% >nul"] : []),
		"exit /b %t3_exit%",
		"",
	].join(o.eol ?? "\r\n");
}

const user = (name: string) => ({
	exe: `C:\\Users\\${name}\\AppData\\Local\\Programs\\T3 Code\\T3 Code.exe`,
	entry: `C:\\Users\\${name}\\AppData\\Local\\Programs\\T3 Code\\resources\\app.asar\\apps\\server\\dist\\bin.mjs`,
	shim: `C:\\Users\\${name}\\.t3\\bin\\t3.cmd`,
	home: `C:\\Users\\${name}\\.t3`,
});

describe("parseT3CmdLauncher", () => {
	it("parses the plain launcher", () => {
		const u = user("carlo");
		expect(parseT3CmdLauncher(launcher(u))).toEqual({
			executable: u.exe,
			entry: u.entry,
			env: { T3CODE_CLI_PATH: u.shim, ELECTRON_RUN_AS_NODE: "1", T3CODE_DESKTOP_CLI_LAUNCHER: "1" },
			envIfUnset: { T3CODE_HOME: u.home },
		});
	});

	it("parses the UTF-8 variant with chcp lines", () => {
		const u = user("Zoë");
		const l = parseT3CmdLauncher(launcher({ ...u, utf8: true }));
		expect(l?.executable).toBe(u.exe);
		expect(l?.entry).toBe(u.entry);
		expect(Object.keys(l?.env ?? {}).sort()).toEqual(["ELECTRON_RUN_AS_NODE", "T3CODE_CLI_PATH", "T3CODE_DESKTOP_CLI_LAUNCHER"]);
	});

	it("keeps paths with spaces whole", () => {
		const u = user("Jane Doe");
		expect(parseT3CmdLauncher(launcher(u))?.executable).toBe("C:\\Users\\Jane Doe\\AppData\\Local\\Programs\\T3 Code\\T3 Code.exe");
	});

	it("turns %% back into %", () => {
		const u = user("a%b");
		const l = parseT3CmdLauncher(launcher(u));
		expect(l?.executable).toBe(u.exe);
		expect(l?.entry).toBe(u.entry);
		expect(l?.env.T3CODE_CLI_PATH).toBe(u.shim);
		expect(l?.envIfUnset.T3CODE_HOME).toBe("C:\\Users\\a%b\\.t3");
	});

	it("accepts LF line endings as well as T3's CRLF", () => {
		const u = user("carlo");
		expect(parseT3CmdLauncher(launcher({ ...u, eol: "\n" }))).toEqual(parseT3CmdLauncher(launcher(u)));
	});

	it("ignores the lines after the run line (t3_exit, chcp restore, exit)", () => {
		const l = parseT3CmdLauncher(launcher({ ...user("Zoë"), utf8: true }));
		expect(l?.env).not.toHaveProperty("t3_exit");
		expect(l?.envIfUnset).toEqual({ T3CODE_HOME: "C:\\Users\\Zoë\\.t3" });
	});

	it("returns null without the marker", () => {
		expect(parseT3CmdLauncher(launcher(user("carlo")).replace(MARKER, "something else"))).toBeNull();
	});

	it("returns null without :run", () => {
		expect(parseT3CmdLauncher(launcher(user("carlo")).replace(":run", ":go"))).toBeNull();
	});

	it("returns null without a run line", () => {
		const text = launcher(user("carlo")).split(/\r?\n/).filter((l) => !l.endsWith("%*")).join("\r\n");
		expect(parseT3CmdLauncher(text)).toBeNull();
	});
});

describe("defaultT3Path", () => {
	it("is ~/.local/bin/t3 on macOS", () => {
		expect(defaultT3Path("darwin", "~/.t3")).toBe("~/.local/bin/t3");
	});

	it("is <T3 home>/bin/t3.cmd on Windows", () => {
		const p = defaultT3Path("win32", "~/.t3");
		expect(p.startsWith(homedir())).toBe(true);
		expect(p.endsWith(`bin${sep}t3.cmd`)).toBe(true);
	});
});

describe("resolveCli", () => {
	const u = user("carlo");
	const files = (map: Record<string, string>) => async (p: string) => {
		if (p in map) return map[p];
		throw new Error(`ENOENT ${p}`);
	};

	it("runs a .cmd launcher's target on Windows", async () => {
		const r = await resolveCli({ t3Path: u.shim, t3Home: "" }, "win32", files({ [u.shim]: launcher(u) }), {});
		expect(r).toEqual({
			file: u.exe,
			args: [u.entry],
			env: { T3CODE_CLI_PATH: u.shim, ELECTRON_RUN_AS_NODE: "1", T3CODE_DESKTOP_CLI_LAUNCHER: "1", T3CODE_HOME: u.home },
		});
	});

	it("lets an existing T3CODE_HOME win", async () => {
		const r = await resolveCli({ t3Path: u.shim, t3Home: "" }, "win32", files({ [u.shim]: launcher(u) }), { T3CODE_HOME: "D:\\t3" });
		expect("error" in r).toBe(false);
		if (!("error" in r)) expect(r.env && "T3CODE_HOME" in r.env).toBe(false);
	});

	it("parses a .CMD extension too", async () => {
		const p = "C:\\x\\T3.CMD";
		const r = await resolveCli({ t3Path: p, t3Home: "" }, "win32", files({ [p]: launcher(u) }), {});
		expect(r).toMatchObject({ file: u.exe, args: [u.entry] });
	});

	it("runs any other path as it is", async () => {
		expect(await resolveCli({ t3Path: "/opt/t3", t3Home: "" }, "darwin", files({}), {})).toEqual({ file: "/opt/t3", args: [] });
	});

	it("empty t3Path on macOS resolves to ~/.local/bin/t3", async () => {
		expect(await resolveCli({ t3Path: " ", t3Home: "" }, "darwin", files({}), {})).toEqual({ file: join(homedir(), ".local/bin/t3"), args: [] });
	});

	it("empty t3Path on Windows reads <T3 home>/bin/t3.cmd", async () => {
		const seen: string[] = [];
		await resolveCli({ t3Path: "", t3Home: "~/.t3" }, "win32", async (p) => { seen.push(p); throw new Error("ENOENT"); }, {});
		expect(seen).toHaveLength(1);
		expect(seen[0].endsWith(`bin${sep}t3.cmd`)).toBe(true);
	});

	it("reports an unreadable launcher", async () => {
		expect(await resolveCli({ t3Path: u.shim, t3Home: "" }, "win32", files({}), {})).toEqual({ error: "the t3 launcher could not be read" });
	});

	it("reports an unknown launcher format without its contents", async () => {
		const r = await resolveCli({ t3Path: u.shim, t3Home: "" }, "win32", files({ [u.shim]: "@echo off\nSECRET-CONTENTS\n" }), {});
		expect(r).toEqual({ error: "the t3 launcher has an unknown format" });
		expect(JSON.stringify(r)).not.toContain("SECRET");
	});
});
