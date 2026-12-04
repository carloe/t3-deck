# Experimental Windows Support Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let T3 Deck install and run on Windows 10+, labelled experimental, without changing anything on macOS.

**Architecture:**
- A new pure module, `src/backend/t3/cli-launch.ts`, decides how to run the `t3` CLI on each platform. On Windows it parses T3 Code's `t3.cmd` launcher and runs its target directly.
- `TokenManager` and `T3Backend` get an optional `platform` (default `"darwin"`, so existing callers and tests are unchanged). Windows opens links with `rundll32` and launches the app through a new `launch` dependency.
- The manifest, settings panel and README gain the Windows bits.

**Tech Stack:** TypeScript, Node 24 (`child_process.execFile` / `spawn`), Vitest, `@elgato/streamdeck` 3.

**Spec:** `docs/superpowers/specs/2026-12-04-windows-experimental-design.md` (parent: `docs/superpowers/specs/2026-12-03-t3-deck-design.md`)

## Global Constraints
- Never run anything through a shell: no `cmd.exe`, no `shell: true`. `execFile`/`spawn` with argument arrays only.
- No behaviour change on macOS. Every existing test passes with only these edits:
  - the `t3Path` default assertions in `test/settings.test.ts`, which change from `"~/.local/bin/t3"` to `""`;
  - the `expandHome` test, if needed.
- Never log, persist in action settings, or put in an error message: the token, CLI stdout, the contents of `t3.cmd`, or any `/ws` URL with its query.
- `streamDeck.logger` only; no `console` in `src/`.
- Launcher marker, verbatim: `Written by T3 Code: runs the desktop app's bundled t3 CLI.`
- Windows defaults:
  - The CLI is `<T3 home>\bin\t3.cmd`, where T3 home is the `t3Home` setting, default `~/.t3`.
  - Opening a thread runs `rundll32.exe` with args `["url.dll,FileProtocolHandler", "t3code://threads/<env>/<thread>"]`.
  - Manifest OS entry: `{ "Platform": "windows", "MinimumVersion": "10" }`.
- macOS defaults are unchanged: `~/.local/bin/t3`, `open t3code://…`, `open -b com.t3tools.t3code`.
- Windows support is called **experimental** and **untested on Windows** wherever it's mentioned.

## Review Focus
1. **The T3 Code install path has spaces**, e.g. `C:\Users\Jane Doe\AppData\Local\Programs\T3 Code\T3 Code.exe`. Expect it to parse whole, not split at spaces (Task 1 test).
2. **The username has a non-ASCII character or `%`.** The launcher then has the `chcp` lines and `%%` escapes. Expect it to parse, with `%%` turned back into `%` (Task 1 tests).
3. **`t3.cmd` has CRLF line endings**, for example after an editor or a sync tool touched it. Expect it to parse the same (Task 1 test).
4. **`t3.cmd` is missing**, because T3 Code was never opened. Expect sign-in to fail with a log line naming the reason, never the file contents, and the deck to show SIGN IN (Task 2 test).
5. **The user already has `T3CODE_HOME` in their environment.** Expect their value to win, as it does in T3's own launcher (Task 1 test).

---

### Task 1: `cli-launch.ts`, a pure module that decides how to run the CLI

**Files:**
- Create: `src/backend/t3/cli-launch.ts`
- Test: `test/backend/cli-launch.test.ts`

**Interfaces:**
- Produces:
  - `export type Platform = "darwin" | "win32";`
  - `export interface CmdLauncher { executable: string; entry: string; env: Record<string, string>; envIfUnset: Record<string, string> }`
  - `export function parseT3CmdLauncher(text: string): CmdLauncher | null`
  - `export function defaultT3Path(platform: Platform, t3Home: string): string`. Returns `"~/.local/bin/t3"` on darwin, and `<resolveT3Home(t3Home)>/bin/t3.cmd` (joined with `node:path`) on win32.
  - `export type CliCommand = { file: string; args: string[]; env?: Record<string, string> };`
  - `export async function resolveCli(settings: { t3Path: string; t3Home: string }, platform: Platform, readFile: (p: string) => Promise<string>, processEnv: Record<string, string | undefined>): Promise<CliCommand | { error: string }>`
    - **Path:** `settings.t3Path.trim()` if not empty, otherwise `defaultT3Path(platform, settings.t3Home)`, then passed through `expandHome`.
    - **A path ending in `.cmd` or `.bat`** (case-insensitive) is read and parsed:
      - On success, return `{ file: executable, args: [entry], env }`. `env` merges the launcher's `env` with each `envIfUnset` key that isn't already set (non-empty) in `processEnv`.
      - If the file can't be read, return `{ error: "the t3 launcher could not be read" }`.
      - If it can't be parsed, return `{ error: "the t3 launcher has an unknown format" }`.
    - **Any other path:** `{ file: path, args: [] }`.
- Consumes: `expandHome` from `src/settings.ts`, and `resolveT3Home` from `src/backend/t3/discovery.ts`.

**Parsing rules for `parseT3CmdLauncher`:**
- Split on `/\r?\n/`. A line containing the marker is required.
- `set "NAME=VALUE"` lines go to `env`. `if not defined NAME set "NAME=VALUE"` lines go to `envIfUnset`. Names match `/^[A-Za-z_][A-Za-z0-9_]*$/`.
- After the line `:run`, the first line matching `/^"([^"]+)" "([^"]+)" %\*$/` gives `executable` and `entry`.
- In every value, `%%` becomes `%`.
- Return `null` if the marker, `:run` or the run line is missing.

- [ ] **Step 1: Write the failing tests.** Build launcher text in the test with a helper that mirrors T3 Code 0.1.13's `renderCliShim` Windows branch line for line. That is: `@echo off`; `rem <marker>`; `setlocal EnableExtensions DisableDelayedExpansion`; and, for the UTF-8 variant, the `for /f … chcp` line and `chcp 65001 >nul`. Then `set "T3CODE_CLI_PATH=<shim>"`; `if not defined T3CODE_HOME set "T3CODE_HOME=<home>"`; `set "ELECTRON_RUN_AS_NODE=1"`; `set "T3CODE_DESKTOP_CLI_LAUNCHER=1"`; `if exist "<exe>" goto run`; `echo T3 Code has moved or been removed. Open the app once to update this command. 1>&2`; `exit /b 127`; `:run`; `"<exe>" "<entry>" %*`. Values have `%` written as `%%`. Tests:
  - `parses the plain launcher` checks `executable`, `entry`, `env` (`T3CODE_CLI_PATH`, `ELECTRON_RUN_AS_NODE: "1"`, `T3CODE_DESKTOP_CLI_LAUNCHER: "1"`) and `envIfUnset` (`T3CODE_HOME`).
  - `parses the UTF-8 variant with chcp lines` uses the user `C:\Users\Zoë`.
  - `keeps paths with spaces whole` uses the exe `C:\Users\Jane Doe\AppData\Local\Programs\T3 Code\T3 Code.exe`.
  - `turns %% back into %` uses the user `a%b`.
  - `accepts CRLF line endings`.
  - `returns null without the marker`, `without :run` and `without a run line`.
  - `defaultT3Path`: `"~/.local/bin/t3"` on darwin. On win32 with `t3Home: "~/.t3"`, the result ends with `bin` + sep + `t3.cmd` and starts with `homedir()`.
  - `resolveCli`:
    - a `.cmd` on win32 with `processEnv: {}` gives `{ file: exe, args: [entry], env }` with `T3CODE_HOME` from the launcher;
    - with `processEnv: { T3CODE_HOME: "D:\\t3" }`, `env.T3CODE_HOME` is absent from the returned env;
    - a `.CMD` extension also parses;
    - `/opt/t3` on darwin gives `{ file: "/opt/t3", args: [] }`;
    - empty `t3Path` on darwin resolves to `homedir()`/.local/bin/t3;
    - an unreadable file gives the "could not be read" error;
    - garbage text gives the "unknown format" error;
    - the error strings never contain the launcher text (use a marker-less file holding `SECRET`).
- [ ] **Step 2:** Run `npx vitest run test/backend/cli-launch.test.ts`. Expected: FAIL (module not found).
- [ ] **Step 3:** Implement `src/backend/t3/cli-launch.ts` as specified above. Pure: it touches no `process` or `fs`, apart from importing `homedir` via `expandHome`.
- [ ] **Step 4:** Run `npx vitest run test/backend/cli-launch.test.ts`. Expected: PASS.
- [ ] **Step 5:** Commit `feat(backend): resolve the t3 CLI per platform, parsing T3's Windows launcher`.

### Task 2: wire the platform through settings, sign-in, opening and node deps

**Files:**
- Modify: `src/settings.ts` (`t3Path` default `""`; `expandHome` uses `join(homedir(), p.slice(2))`)
- Modify: `src/backend/t3/auth.ts`:
  - `ExecFn` opts become `{ timeout: number; env?: Record<string, string> }`.
  - `TokenDeps` gains `platform?: Platform` and `readFile?(p: string): Promise<string>`.
  - `issue()` and `revoke()` use `resolveCli`.
- Modify: `src/backend/t3/t3-backend.ts`:
  - `T3BackendDeps` gains `platform?: Platform` and `launch?(file: string, args: string[]): void`.
  - It passes `platform`, `readFile: deps.fs.readFile` and `processEnv` to `TokenManager`.
  - `openThread` and `openApp` branch on platform.
- Modify: `src/backend/t3/node-deps.ts`. `exec` passes `env: opts.env ? { ...process.env, ...opts.env } : undefined`. `nodeDeps` sets `platform` from `process.platform` (`"win32"` → `"win32"`, anything else → `"darwin"`), and `launch` runs `spawn(file, args, { detached: true, stdio: "ignore" }).unref()`, guarded with try/catch → warn.
- Test: `test/backend/auth.test.ts`, `test/backend/t3-backend.test.ts`, `test/backend/node-deps.test.ts`, `test/settings.test.ts` (default only)

**Interfaces:**
- Consumes: Task 1's `Platform`, `resolveCli`, `CliCommand`, `parseT3CmdLauncher`.
- Produces:
  - `TokenDeps.processEnv?: Record<string, string | undefined>` and `T3BackendDeps.processEnv?` (same type). The core never reads `process.env` itself: `nodeDeps` sets `processEnv: process.env`, `T3Backend` passes it on to `TokenManager`, and a missing value means `{}`.

**Behaviour:**
- **Sign-in:**
  - `TokenManager.issue` resolves the CLI with `resolveCli(settings, platform ?? "darwin", readFile ?? reject, processEnv ?? {})`.
  - On `{ error }`, it calls `fail(error)` without throttling past the existing 30 s rule.
  - On success, it runs `exec(cmd.file, [...cmd.args, "auth", "session", "issue", …same args as today…], { timeout, env: cmd.env })`.
  - `revoke` does the same with `["auth", "session", "revoke", id]`.
  - The throttle key `lastIssuePath` is `cmd.file + " " + cmd.args.join(" ")`, or the error string.
- **`openThread` on win32:** `exec("rundll32.exe", ["url.dll,FileProtocolHandler", "t3code://threads/" + env + "/" + threadId], { timeout: OPEN_TIMEOUT_MS })`, with the same SAFE_ID guard and the same warn-on-failure as today.
- **`openApp` on win32:**
  - Resolve the CLI. If it came from a launcher (`args.length === 1`), call `deps.launch(cmd.file, [])`.
  - Otherwise, or if `launch` is missing, log a warning `could not open T3 Code: no T3 Code launcher found`. Never throw (parity with the macOS `run`).
- **darwin:** byte-for-byte the same commands as today.

- [ ] **Step 1: Write the failing tests.**
  - `auth.test.ts`, new `describe("windows")` block using the existing `setup` with extra deps `{ platform: "win32", readFile }`:
    - `signs in through the parsed launcher`: exec is called with the parsed exe, args `[entry, "auth", "session", "issue", "--scope", "orchestration:read", …]` and `opts.env.ELECTRON_RUN_AS_NODE === "1"`.
    - `empty t3Path on win32 reads <t3Home>/bin/t3.cmd`: `readFile` is called with a path ending `t3.cmd`.
    - `missing launcher fails sign-in and logs the reason only`: a warn line contains `could not be read`; no log line or error contains the launcher text.
    - `revoke goes through the launcher too`.
  - `t3-backend.test.ts`, with `platform: "win32"`:
    - `openThread uses rundll32`: one exec call `{ file: "rundll32.exe", args: ["url.dll,FileProtocolHandler", "t3code://threads/<env>/<id>"] }`.
    - `openApp launches the T3 Code executable from the launcher`: `launch` is called with `(exe, [])`.
    - `openApp without a launcher warns and does not throw`.
  - `node-deps.test.ts`:
    - `exec passes env merged over process.env`. Run `process.execPath` with `["-e", "process.stdout.write(process.env.T3DECK_TEST)"]` and `env: { T3DECK_TEST: "x" }`; expect stdout `"x"`.
  - `settings.test.ts`: change the two `t3Path` default expectations to `""`.
- [ ] **Step 2:** Run `npx vitest run test/backend test/settings.test.ts`. Expected: the new tests FAIL; all existing tests still pass, apart from the two edited settings expectations, which fail until implemented.
- [ ] **Step 3:** Implement the changes listed in Files and Behaviour.
- [ ] **Step 4:** Run `npm test && npm run typecheck`. Expected: every test passes, including all existing macOS tests unchanged.
- [ ] **Step 5:** Commit `feat(backend): experimental Windows sign-in, links and app launch`.

### Task 3: manifest, settings panel, README, and the verification ladder

**Files:**
- Modify: `com.relaunch.t3-deck.sdPlugin/manifest.json` (append the Windows OS entry after mac; keep the file without a trailing newline)
- Modify: `com.relaunch.t3-deck.sdPlugin/ui/common.html` and `ui/next.html`:
  - `t3Path` field: drop `default`, set `placeholder="Automatic"`.
  - `t3Home` field: unchanged.
  - Help text under the t3 command: `Leave empty to use T3 Code's own launcher.`
- Modify: `README.md`:
  - Requirements: "macOS 13 or later, or Windows 10 or later (experimental, untested)".
  - A new `## Windows (experimental)` section, placed after Install:
    - The same commands work in PowerShell.
    - The plugin finds T3 Code's `t3.cmd` launcher in `%USERPROFILE%\.t3\bin` by itself.
    - Logs are in `%APPDATA%\Elgato\StreamDeck\logs\`.
    - Two things are unverified: opening threads via `t3code://` links, and the Live key bringing T3 Code forward.
    - If sign-in fails, paste a token.
    - Please open a GitHub issue with the log lines (never a token).
  - Known limitations: replace "macOS only" with the Windows caveat.
  - Mention "Automatic" for the t3 command setting.

- [ ] **Step 1:** Make the edits.
- [ ] **Step 2:** Run the ladder:
  - `npm run typecheck`
  - `npm test`
  - `npm run build`
  - `npx streamdeck validate com.relaunch.t3-deck.sdPlugin`
  - `node <streamdeck-plugin-dev skill>/scripts/sd-audit.mjs .`
  - `grep -rn "console\." src`

  Expected: all pass, validation successful, audit 0 errors, no console.
- [ ] **Step 3:** Commit `feat: declare experimental Windows support (manifest, settings panel, README)`.
