# T3 deck: design brief

A Stream Deck plugin that turns a 15-key Stream Deck MK.2 into a dashboard and control panel for the coding-agent threads running in **T3 Code** (Claude Code, Codex and the other providers T3 Code drives). Designed 3 Dec 2026, first for herdr, then moved to T3 Code the same day after a spike against Carlo's T3 Code 0.1.13 proved the integration (see `t3-protocol.md` and `../../reference/t3-shell-client.mjs`).

The visual boards in `boards/` match this brief (updated for T3 Code the same day; live canvas: https://claude.ai/artifact/J5LnbA2SDfaa7ZKMcWwdhU). `Prototype.dc.html` is clickable, `KeyStates.dc.html` shows every state at 120 and 72 px, `Settings.dc.html` shows the property inspector and tooltips. Open the `.dc.html` source for exact colours, sizes and the symbol paths; they are mockups, not plugin code.

## Why
Carlo runs many agent threads in T3 Code (68 active threads across 9 projects at the time of the spike). The bottleneck is noticing which thread is waiting on him (an approval, a question, a failure, or a finished run he hasn't looked at) and getting to it fast. The deck answers "who needs me, take me there" at a glance, from any app.

## Scope

| Version | What |
|---|---|
| **v1: see and open** | Thread slots, Next, Projects view, Live key; offline, stale, empty and update-needed states; zero-config connection to the local T3 Code server; tapping a key opens the thread in T3 Code |
| **v1.5: guarded actions** | Stop (press twice) and the prompts page. These need the wider `orchestration:operate` permission. **Confirm with Carlo whether they move into v1.** |
| Later | Approve from the deck (only with the action named on the key and a press-twice confirm), new thread from a template, remote T3 environments, Stream Deck + dials, a herdr backend |

Non-goals: one-press approve, reading agent output on 72 px keys, any motion beyond the needs-you blink, the working ripple, the ARMED countdown bar, and the one-off DONE check draw-in and CLEAR bounce.

## Hardware
Stream Deck MK.2: 5 × 3 keys, 72 × 72 px LCD each, no dials. Key art is authored on a **144 × 144** canvas.

## Home screen (bundled profile, never auto-switched to)

```
[slot][slot][slot][slot][slot]
[slot][slot][slot][slot][more]
[NEXT][PROJECTS][STOP][PROMPTS][LIVE]
```

- **Slots 1–9:** threads in attention order (below). A thread keeps its key while it stays on the page, whatever its state does (no reshuffling under the finger); a key whose thread left says why for 3 s (SETTLED, ARCHIVED, …), then stays blank until a new thread needs it. A snoozed thread's key keeps saying SNOOZED until the thread comes back to it; new threads take blank keys first and use it only when no blank key is left. Slot index comes from the key's coordinates on `willAppear`. Key 10 shows overflow ("MORE", page 1/2) and pages.
- **NEXT:** opens the thread that has waited longest (needs-you first, then unseen failed, then done); repeat presses cycle. With nobody waiting it shows **CLEAR** (green check, one small bounce when the queue empties).
- **PROJECTS** (was SPACES): rows 1–2 become one key per T3 project that has a shown thread, ordered by its most urgent thread, showing the project title, its thread count and that thread's state. Tap filters the slots to that project and returns home. The key shows BACK on the project list and ALL (with the project name in the footer) while a filter is on; pressing ALL clears it. A project is not a place in T3 Code, so the tap filters rather than opens.
- **STOP (v1.5, was ESC):** first press arms (the whole key turns orange, no blink, "to <thread>", a bottom bar drains over 3 s), second press within 3 s stops the selected thread's run. Abort with a REFUSED key if the thread's state changed since arming.
- **PROMPTS (v1.5):** rows 1–2 become saved prompts for the selected thread; key 10 shows the target. **Disabled while the thread has a pending request:** for Claude threads, a message sent while an approval is pending declines that approval (T3 Code docs, permission modes). The key shows the thread as APPROVE/ASK and a prompt press is REFUSED.
- **LIVE:** three counts, `3 waiting` (APPROVE + ASK + unseen FAILED), `2 done`, `3 working`, plus connection health. Each line fits 9 characters.

### Which threads get a key (new for T3)
T3 Code keeps many threads open, so the plugin has to choose. **Shown:** not archived, not deleted, not settled (`settledAt` is null, or `settledOverride` is `"active"`), not snoozed (`snoozedUntil` null or past). Settings can also hide working and idle threads. **Order:**
1. Needs you (APPROVE, ASK), oldest `pendingRuntimeRequest.createdAt` first
2. FAILED and not opened since it failed, most recent first
3. DONE (finished and not visited since), oldest finish first
4. WORKING, most recently started first
5. IDLE, and FAILED threads already opened, most recently updated first

Pinned threads (`pinnedAt`) go first within their bucket. Hidden threads still count toward NEXT if they need you; a settled thread that starts needing you comes back (T3 un-settles it).

## Presses
- **Tap slot:** opens the thread in the T3 Code desktop app with `open "t3code://threads/<environmentId>/<threadId>"` (verified: switches the app to that thread). Opening it is what T3 uses to set `lastVisitedAt`, which clears DONE (verified: DONE → IDLE when the thread was visited) and marks a FAILED thread as seen.
- **A failed thread stays failed** in T3 until its next run, so without a rule it would hold the top of the deck forever. Once `lastVisitedAt` is later than the failure, the key keeps its FAILED band but dims (band at 55 % opacity, border `#3A4150`, name dimmed), sorts with idle threads, and leaves NEXT and the LIVE waiting count.
- **Selected thread** (last tapped) gets a white border; it is the target for STOP and prompts.
- Long press is not used in v1.

## Key anatomy (144 canvas units)
- **Rounded mask:** the deck shows every key under rounded corners, radius ≈ 14 of 144 (measured in the Stream Deck app; the boards' 12 %, 17, is the worst case and must also hold). Nothing square may reach an edge: anything that touches one follows the curve, and content keeps to a column 14 in from each side.
- **Band** (top, to 38): drawn symbol (20) + STATE word (JetBrains Mono 800, 20, caps, tracking 0.04em) on the state colour, centred on the part inside the border. A filled band stops at the border's inner edge and its top corners follow it (radius 8 there); an unfilled band has a 2-unit rule at 38 across the inside of the border. Only blocking needs-you bands blink.
- **Name, two lines** (baselines 66 and 92): the **project** (JetBrains Mono 700, 20, `#F2F4F8`) over the **thread title** (JetBrains Mono 500, 20, `#B8C0CE`); dimmed `#A3ABB9` / `#8A93A2` (a step brighter than first drawn, so dimmed titles still read at 10 px). Max 9 characters each, longer cut to 8 + "…". A project usually has several threads and titles are sentences, so neither line works alone. 20 units is 10 px on the key, exactly the legibility floor: check it on the device early, and fall back to one line (project, 24) if it doesn't read.
- **Footer** (bottom 12): time in state (JetBrains Mono 700, 22, tabular digits, `#9AA2B1`) left; provider badge right, its right edge on the content column (22 square, radius 5, 2 px `#3A4150` border, letter 14/800: C Claude, X Codex, otherwise the provider's first letter, from `providerInstanceId`).
- **Border:** a rounded ring, 6 units, outer edge 1.5 in with radius 14 (centre line 4.5 in, radius 11), so it stays one continuous outline under the mask. It was 3, but the deck's glass hides the key's outermost few units, so a 3-unit ring read as cut off; `#23262D` default, `#3A4150` idle, `#E6E9EF` selected.
- Control keys replace the name with a 44-unit drawn symbol.
- **Legibility floor:** nothing under 10 px on the real 72 px key; at most four elements per key.

## States

| State | Band bg / text | Symbol | From T3 (thread shell fields) |
|---|---|---|---|
| APPROVE | `#FF9F43` / `#1C1105` | alert circle | `pendingRuntimeRequest.kind` ∈ `command`, `file-read`, `file-change`, `permission`, `dynamic_tool_call`. Blinks 1 Hz (two cached frames) unless `blocking === false`; setting can turn blink off |
| ASK | `#FF9F43` / `#1C1105` | speech bubble | `kind` ∈ `user_input`, `mcp-elicitation`, `auth_refresh`. Same blink rule |
| FAILED | `#3A1717` / `#FF8A8A`, border `#7A2E2E` | cross | `status === "failed"` or `lastError` set, no active run. Footer: time since failure. Dims once opened (see Presses) |
| DONE | `#5AB8FF` / `#04131F` | check | `latestRunCompletedAt` > `lastVisitedAt` (or never visited), no active run. Check draws in once on finish (2–3 frames) |
| WORKING | `#2F3541` / `#C3CAD6` | three dots, rippling | `activeRunId` set, or `status` ∈ `preparing`, `queued`, `starting`, `running`, `waiting`. Name dimmed `#9AA2B1`. The band's dots ripple (see Rendering) so a working key never reads as idle |
| IDLE | none, 2 px rule under band / `#8B93A3` | moon | everything else. Dimmed |
| IDLE, fresh | `#C3CAD6` / ink `#0B0D11`, border `#8B93A3`, names full strength | moon | IDLE whose last run finished within the "Finished idle" setting (default 30 min, 0 = off): read, and waiting on you. Not counted by NEXT or LIVE; order unchanged (added 5 Dec) |
| T3 (no threads) | none | plus (big) | nothing to show; press opens T3 Code |
| OFFLINE | `#3A1717` / `#FF8A8A`, border `#7A2E2E` | unplugged plug | no server (see Connection); every slot shows it; press opens the T3 Code app |
| UPDATE | `#2E2610` / `#E8C46A`, border `#5C4A1E` | arrow-down circle | server speaks a different orchestration protocol (426 from `/ws`, or descriptor version ≠ supported); footer names the version |
| STALE | `#2E2610` / `#E8C46A` | clock | socket open but no Pong for 20 s; times stop |
| SIGN IN | `#2E2610` / `#E8C46A`, border `#5C4A1E` | key | token rejected (401) and automatic re-issue failed; press opens the settings |
| ARMED | whole key `#FF9F43` (border too), ink `#1C1105` for word, symbol and footer; no band rule, **no blink** | stop octagon, big, in ink | STOP pressed once. It must not look like APPROVE/ASK: those are an agent waiting on Carlo, this is Carlo mid-action. A bar along the bottom (a 4-unit track across the content column, ink at 15 %, filled at 60 %) drains in three steps, one per second, then the key disarms back to STOP |
| MORE, NEXT, CLEAR, REFUSED, LIVE | as on the boards | as on the boards | unchanged |

Compared with the herdr design: BLOCKED split into APPROVE and ASK, FAILED and SIGN IN are new, UNKNOWN is gone (T3 reports state rather than guessing it), SPACES became PROJECTS and ESC became STOP. `usageLimitResetAt` (usage limit hit) can show as FAILED with the reset time in the footer for now.

Key background `#08090B`. Symbol stroke 2.6 on a 24 grid, round caps and joins. SVG paths for every symbol, including the new ASK bubble and SIGN IN key, are in `boards/KeyStates.dc.html` (`const I = {…}`).

## Rendering (must be implementable)
- Each key is one 144 × 144 SVG sent with `setImage`: rects, strokes, paths only. No filters, blur, masks, shadows or CSS.
- **Fonts:** JetBrains Mono (SIL OFL) bundled in the `.sdPlugin`; text converted to paths with `opentype.js` at render time. Stream Deck's SVG renderer can't be relied on to find a non-system font. Never type symbols (✓ ⚠ ⏱) as characters; draw them.
- Blink = two pre-rendered frames swapped every 500 ms.
- **ARMED countdown** = four frames: bar at 100 %, 67 %, 33 %, then disarm. One update per second.
- **Working ripple** = four pre-rendered frames, 300 ms each, looping: in frames 1–3 one dot (left, middle, right in turn) is at full band-text colour and lifted 2 units on the 24-unit symbol grid while the other two sit at 40 % opacity; in frame 4 all three rest. Dots are filled circles, r 1.7, at x 6/12/18. That is 3.3 updates per second per working key. One shared timer drives every working key, so they step in sync rather than shimmering out of phase. Pause it while STALE, and render frames only when a key's name or time changes (cache the four SVG strings per key). Setting "Animate working threads" (on) turns it off; off shows all three dots at full colour. Render only on change, diff the SVG, stay ≤ 10 updates/s per key. T3 resends unchanged thread rows every ~5 s and sends several updates per second during a run; diff the derived key state, not the raw event.

## Connection (zero-config, details in `t3-protocol.md`)
- **Find the server:** read `~/.t3/userdata/server-runtime.json` (`port`, `pid`, `origin`). Missing file or dead pid → OFFLINE. Re-check every 5 s while offline. The server belongs to the T3 Code desktop app (no background service on Carlo's Mac); it starts when the app does.
- **Sign in:** on first connect, or after a 401, run the local CLI `t3 auth session issue --scope orchestration:read --label "Stream Deck" --ttl 30d --token-only` (CLI at `~/.local/bin/t3`, path overridable in settings). Keep the token in the plugin's global settings, never in action settings, never logged. It shows up in T3 Code's sessions list as "Stream Deck", where Carlo can revoke it. v1.5 actions need `orchestration:operate` too; ask for it only when those actions are enabled. Fallback: paste a token in the settings.
- **Live state:** one WebSocket to `/ws` subscribed to `orchestration.subscribeShell`; first snapshot is the full list, then `thread.updated` / `thread.removed` deltas. Reconnect with backoff; resume with `afterSequence`.
- Put this behind a small `Backend` interface (`threads$` stream, `open(thread)`, later `stop`, `prompt`) so other hosts (herdr, a remote T3 environment) can come later.

## Settings (property inspector)
- **This key** (action settings): only **Next** has one, "Needs you": "Approvals and questions only" or "Then failed and finished threads" (default).
- **All T3 keys** (global settings, shared): connection line ("T3 Code 0.1.13 on this Mac") with a Reconnect button; sign-in line ("Stream Deck", can read threads only; renews itself; revoke in T3 Code); show working threads (on) and idle threads (off); blink approvals and questions (on); animate working threads (on); prompts (one per line, v1.5, never sent to a thread with a request waiting); Advanced, collapsed: `t3` command path, T3 home (`~/.t3`), paste a sign-in token instead. Help link "How the deck chooses threads". Changes apply immediately; no Save button.
- Thread slot, Projects, Stop, Prompts and Live have no per-key settings.

## Action tooltips (manifest `Tooltip`)
Thread slot: "Shows a T3 Code thread by urgency; press to open it." · Next: "Opens the thread that has waited longest." · Projects: "Switches the slots to one key per project." · Stop: "Stops the selected thread's run on a second press." · Prompts: "Sends a saved prompt to the selected thread." · Live: "Shows how many threads wait on you, finished and are working."

## Decisions still open
1. Plugin UUID (permanent once shared), e.g. `com.carlo.t3-deck`. The repo folder is still called `herdr-deck`.
2. STOP and prompts in v1, or v1.5 (decides whether the sign-in asks for `orchestration:operate`).
3. Marketplace or personal use (decides how strict the shipping checklist is).

Settled in the design (Carlo can still overrule): two-line name (project over thread title); failed threads dim once opened; LIVE counts waiting, done and working.
