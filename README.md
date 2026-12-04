# T3 Deck

A [Stream Deck](https://www.elgato.com/ch/en/p/stream-deck) plugin that shows which [T3 Code](https://t3.codes) threads need you and takes you there.

Each thread gets a key, ordered by urgency: approvals and questions first, then failed, finished, working and idle threads. A key shows the project, the thread title, how long it has waited and the agent's badge. Press a key to open that thread in T3 Code. From the deck you can also stop a run and send a saved prompt.

![The T3 Deck home screen on a Stream Deck MK.2](docs/images/deck-home.png)

The plugin is not in the Elgato Marketplace. Install it from this repository as described below.

## Requirements

- macOS 13 or later, or Windows 10 or later. Windows support is **experimental and untested on Windows**; see [Windows (experimental)](#windows-experimental).
- Stream Deck app 7.1 or later. It runs the plugin on its own bundled Node.js 24.
- T3 Code 0.1.13 or later, running on the same computer, with its `t3` command-line tool: at `~/.local/bin/t3` on macOS. On Windows the plugin uses the `t3.cmd` launcher T3 Code writes. The plugin speaks T3's orchestration protocol 2. If T3 Code moves to a version the plugin doesn't understand, the keys show **UPDATE**.
- Node.js 20 or later and git, to build the plugin

## Install

```bash
git clone https://github.com/carloe/t3-deck.git
cd t3-deck
npm ci
npm run build
npx streamdeck link com.relaunch.t3-deck.sdPlugin
```

Then quit and reopen the Stream Deck app. It only picks up a newly linked plugin when it starts. **T3 Deck** then appears as a category in the action list.

If `link` fails with **Plugin already installed: com.relaunch.t3-deck**, Stream Deck already has a copy: an earlier link from another folder, or a double-clicked installer. Remove it, then link again:

```bash
npx streamdeck unlink com.relaunch.t3-deck   # or remove T3 Deck in Stream Deck → Settings → Plugins
npx streamdeck link com.relaunch.t3-deck.sdPlugin
```

`streamdeck link` installs the plugin as a link to this folder, so keep the clone where it is. To install a standalone copy instead, run `npm run pack` and double-click `dist/com.relaunch.t3-deck.streamDeckPlugin`. A copy installed that way doesn't change when you pull updates.

### Update

```bash
git pull
npm ci
npm run build
npx streamdeck restart com.relaunch.t3-deck
```

### Uninstall

Remove the plugin in Stream Deck → Settings → Plugins, or run `npx streamdeck unlink com.relaunch.t3-deck`. Then revoke the "Stream Deck" session in T3 Code's sessions list.

## Windows (experimental)

The plugin declares Windows 10 or later, but nobody has run it on Windows yet. It follows what T3 Code's own code does there, without having been tested:

- The install commands above are the same in PowerShell.
- The plugin finds T3 Code's data in `%USERPROFILE%\.t3`, and signs in through the `t3.cmd` launcher that T3 Code writes to `%USERPROFILE%\.t3\bin`. It reads that file and runs T3 Code's own program directly, never through a shell.
- Opening a thread hands its `t3code://` link to Windows. The **Live** key starts T3 Code's program again, which should bring its window forward. Neither of these has been verified on Windows.
- If sign-in fails, the keys show **SIGN IN**. Run `t3 auth session issue --token-only` and paste the result into **Paste a sign-in token instead**.
- Logs are in `%APPDATA%\Elgato\StreamDeck\logs\`. If something doesn't work, please open an issue with the T3 Deck log lines. They never contain your token; don't paste one.

## Set up the keys

The plugin doesn't come with a profile. Lay out a page on the MK.2 like this:

| | | | | |
|---|---|---|---|---|
| Thread slot | Thread slot | Thread slot | Thread slot | Thread slot |
| Thread slot | Thread slot | Thread slot | Thread slot | Thread slot |
| Next | Projects | Stop | Prompts | Live |

Thread slots take their place from where they sit: the 10 keys of the top two rows are slots 1 to 10. A slot placed in the bottom row stays blank. With more than 10 threads, the 10th key becomes **MORE** and pages through the rest.

| Key | What it does |
|---|---|
| **Thread slot** | Shows a thread by urgency. Press to open it in T3 Code; that thread becomes the *selected* thread (white border). |
| **Next** | Opens the thread that has waited longest. In its settings, choose whether that counts every thread that needs you or only approvals. |
| **Projects** | Switches the slots to one key per project. Press a project to show only its threads; press **ALL** to show everything again. |
| **Stop** | Stops the selected thread's run. Press once to arm it (an orange bar counts down 3 seconds), then press again to confirm. It refuses if the thread changed in between. |
| **Prompts** | Shows your saved prompts on the slot keys. Press one to send it to the selected thread. |
| **Live** | Counts threads waiting on you, finished and working. Press to bring T3 Code to the front. |

<p>
<img src="docs/images/deck-projects.png" width="49%" alt="Projects view: one key per project">
<img src="docs/images/deck-prompts.png" width="49%" alt="Prompts view: saved prompts and the target thread">
</p>

## Sign in

The first time the plugin runs, it signs itself in to T3 Code. It runs `t3 auth session issue` to create a session labelled "Stream Deck", which can read threads, stop runs and send prompts. The session lasts 30 days and renews itself. You can revoke it in T3 Code at any time.

Click any T3 Deck key to see the connection and sign-in status in its settings panel. If sign-in fails, the keys show **SIGN IN**. Check that the **t3 command** setting points at your `t3` binary, or paste a token from `t3 auth session issue --token-only` into **Paste a sign-in token instead**.

The token lives in the plugin's global settings, never in per-key settings, so it isn't included when you export a profile.

## Settings

Every key's settings panel shows the same shared settings:

<img src="docs/images/settings.png" width="380" alt="The settings panel of the Next key">

- **Show:** whether working threads and idle threads get keys. Threads that need you always get one.
- **Motion:** blinking for approvals and questions, and animation for working threads
- **Prompts:** one prompt per line; the first nine appear on the deck
- **t3 command** and **T3 home:** where to find the `t3` tool and T3 Code's data folder. Leave the t3 command empty (**Automatic**) to use `~/.local/bin/t3` on macOS or T3 Code's own launcher on Windows. T3 home defaults to `~/.t3`.

## Known limitations

- Only T3 Code on the same machine. Windows support is experimental and untested (see above).
- Stop and Prompts use command details that have not yet been checked against a live T3 Code (see `src/backend/t3/verified.ts`). Try them on a throwaway thread first.
- A prompt to a thread that is still working is refused rather than queued, so it can never clear a pending approval.

## Troubleshooting

- **OFFLINE:** T3 Code isn't running, or the plugin can't find it. The plugin reads `~/.t3/userdata/server-runtime.json`; change **T3 home** if your data lives elsewhere. Press **Reconnect** in the settings panel to retry immediately.
- **STALE:** nothing arrived from T3 Code for 20 seconds. The plugin drops the connection and reconnects on its own.
- **Logs:** `~/Library/Logs/ElgatoStreamDeck/com.relaunch.t3-deck*.log` on macOS, `%APPDATA%\Elgato\StreamDeck\logs\` on Windows. The plugin never writes tokens or connection URLs to them.

## Development

```bash
npm test               # unit tests (Vitest); they replay recorded T3 messages, no live server needed
npm run typecheck
npm run watch          # rebuild and restart the plugin on every change
npm run render:samples # every key face as SVG/PNG in out/samples/index.html
npm run render:readme  # redraw the deck images in docs/images/ with the plugin's own renderer
npx streamdeck validate com.relaunch.t3-deck.sdPlugin
```

How the code is laid out:

- `src/backend/`: the T3 connection behind a small `Backend` interface. It covers server discovery, sign-in and the WebSocket RPC client.
- `src/core/`: pure logic, where nearly all the tests are. It turns the shell stream into thread states, places threads on keys, and handles presses and their guards.
- `src/render/`: draws each key as an SVG, with text turned into paths from the bundled JetBrains Mono.
- `src/actions/`: thin Stream Deck action classes.
- `com.relaunch.t3-deck.sdPlugin/`: the manifest, icons, fonts and settings panels.

`scripts/record-shell.mjs` and `scripts/t3-command-check.mjs` are dev-only tools. They record live T3 messages into `test/fixtures/`, using a short-lived session that they revoke on exit. Recordings contain your thread titles and paths, so scrub them before committing.

Design documents are in `docs/`: the original brief and protocol notes in `docs/design/`, and the design spec and implementation plan in `docs/superpowers/`.

## Credits

JetBrains Mono, under the SIL Open Font License (`com.relaunch.t3-deck.sdPlugin/fonts/OFL.txt`). sdpi-components by Corsair Memory Inc. and contributors.
