# T3 Deck: experimental Windows support (design)

Short design, 4 Dec 2026. Builds on `2026-12-03-t3-deck-design.md`.

## Intent
The repo is public, and Stream Deck and T3 Code both run on Windows. Let Windows users install the plugin from the README, labelled **experimental: untested on Windows**, because neither Carlo nor Claude has a Windows machine running T3 Code. Carlo handed the how to Claude ("you are the expert"). Every call below is Claude's.

## Goals
- The plugin installs and runs on Windows 10+ with the same features: discovery, automatic sign-in, live keys, opening threads, the Live key, Stop and Prompts.
- If any Windows-only step fails, the user gets a clear, recoverable state (SIGN IN with the pasted-token route, or an alert on the key), never a crash.

## Non-goals
Linux (no Stream Deck app exists for it). T3 Code servers in WSL or on remote machines. Windows-specific visuals.

## Anti-goals
- Any change in behaviour on macOS.
- Running anything through a shell (`cmd.exe`, `shell: true`), including on Windows. The plugin's no-shell rule stands.
- Claiming Windows works. The README, manifest version notes and code comments call it experimental and unverified.

## Facts the design rests on
These were read from T3 Code 0.1.13's own app bundle (`DesktopCliShim.ts`, `DesktopStatePaths.ts`), not tested on Windows.
- T3 home is `<home>\.t3` on every platform (overridable with `T3CODE_HOME`). The runtime file is `<home>\.t3\userdata\server-runtime.json`, so discovery needs no change.
- On Windows, T3 Code writes the CLI launcher to `<T3 home>\bin\t3.cmd`. Its second line is `rem Written by T3 Code: runs the desktop app's bundled t3 CLI.` It sets `T3CODE_CLI_PATH`, `T3CODE_HOME` (unless already defined), `ELECTRON_RUN_AS_NODE=1` and `T3CODE_DESKTOP_CLI_LAUNCHER=1`. Then it runs `"<T3 Code.exe>" "<...\app.asar\apps\server\dist\bin.mjs>" %*`. In values, `%` is written as `%%`, and paths cannot contain `"`.
- Node refuses to `execFile` a `.cmd` without a shell (EINVAL since the 2024 fix for CVE-2024-27980).
- `t3code://` is T3 Code's link scheme on all platforms. The thread link format is verified on macOS only.

## Approaches (sign-in on Windows)
1. **Read `t3.cmd` and run its target directly (chosen).** Parse the launcher T3 Code wrote and `execFile` the executable with `[entry, ...args]` and the launcher's environment variables. Sign-in stays automatic. The risk is that a future T3 Code changes the launcher format; the parser then fails closed and the user falls back to approach 2.
2. Pasted token only. Safe and simple, but manual, and it must be repeated every 30 days.
3. Run `t3.cmd` through `cmd.exe`. Rejected: it breaks the no-shell rule.

## Design
- **Platform seam.** The backend dependencies get a `platform: "darwin" | "win32"`, injected so tests can cover both. The production value comes from `process.platform`. Anything that isn't `win32` behaves exactly as today.
- **t3 command default.**
  - The global setting `t3Path` defaults to `""`, meaning automatic: `~/.local/bin/t3` on macOS and `~/.t3/bin/t3.cmd` on Windows (`~/.t3` follows the **T3 home** setting).
  - Saved values are kept, so existing macOS users see no change.
  - The settings panel drops its hard-coded `default` and shows the placeholder "Automatic".
- **Running the CLI** (new pure module `src/backend/t3/cli-launch.ts`):
  - `resolveCli(t3Path, platform, readFile)` returns `{ file, args, env }`.
  - If the path ends in `.cmd` or `.bat`, the launcher is read and parsed by `parseT3CmdLauncher(text)`:
    - It requires the marker line and the `":run"` line.
    - It takes the run line `"<exe>" "<entry>" %*`, and the `T3CODE_HOME` value from its `set` line.
    - It turns `%%` back into `%`.
    - A malformed launcher returns `null`, and sign-in fails with the existing "no access" state and a log line naming the reason, never the contents.
  - Any other path is run as it is today.
  - Environment for the launcher case: the plugin's own environment plus the launcher's variables. `T3CODE_HOME` follows the same rule as the launcher: an existing value wins.
- **`ExecFn` options gain `env`.** `node-deps.exec` passes it through. Still `execFile`, no shell.
- **Opening a thread on Windows:** `rundll32.exe url.dll,FileProtocolHandler t3code://threads/<env>/<thread>`. That is a direct program call with no shell, and it exits 0 on success, unlike `explorer.exe`. The existing SAFE_ID guard on ids is unchanged.
- **Live key on Windows:** launch the T3 Code executable named in `t3.cmd`, with no arguments, detached. Electron's single-instance lock brings the running window to the front, or starts the app. It needs a new dependency, `launch(file, args)`, built on `spawn(..., { detached: true, stdio: "ignore", windowsHide: false }).unref()`. If the launcher can't be parsed, or T3 Code doesn't start, the plugin logs a warning; that's the same as on macOS, where a failed `open` is logged, not alerted.
- **`expandHome`** uses `path.join`, so Windows paths don't mix separators.
- **Manifest:** add `{ "Platform": "windows", "MinimumVersion": "10" }`.
- **README:**
  - A "Windows (experimental)" section: same install commands, where the logs live (`%APPDATA%\Elgato\StreamDeck\logs\`), what to report if it fails, and that `t3code://` links and the launcher parsing are unverified.
  - Requirements and Known limitations updated.

## Testing
- **Unit tests, no Windows needed:**
  - `parseT3CmdLauncher` against a launcher text built exactly the way T3 Code's `renderCliShim` writes it, both the plain and the UTF-8 (`chcp`) variant. Also missing marker, missing run line, `%%` escaping, and a path with spaces.
  - `resolveCli` for `.cmd` on win32, plain paths, and an unreadable file.
  - `T3Backend` with `platform: "win32"`: `openThread` calls `rundll32.exe` with the exact arguments, and `openApp` calls `launch` with the parsed executable.
  - The macOS tests stay unchanged and must pass untouched: the anti-goal check.
- The verification ladder as before. Windows on-device behaviour stays unverified and is reported as such.

## Left to the builder
Names inside the new module, and test layout.

## Open questions (assumed, unverifiable here)
- Does T3 Code on Windows register `t3code://` so that `rundll32` opens it? Assumed yes, because the desktop and mobile pairing links rely on it.
- Does launching `T3 Code.exe` a second time focus the running window? Assumed yes (standard Electron single-instance behaviour).
