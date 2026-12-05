# T3 deck v1: design

Date: 3 Dec 2026. Source documents: `docs/design/DESIGN-BRIEF.md` (the brief), `docs/design/t3-protocol.md` (protocol notes), `docs/design/boards/*.dc.html` (exact colours, sizes, symbol paths). This spec does not repeat them; where it says "as the brief", the brief is binding. Where this spec and the brief differ, this spec wins (differences are listed under **Deviations from the brief**).

## Intent
A Stream Deck MK.2 plugin that answers "which T3 Code thread needs me, and take me there" at a glance from any app, and lets Carlo stop a run or send a saved prompt without switching to T3 Code. Personal use on Carlo's Mac. Success: the deck reflects T3 within a second, never reshuffles under his finger, and a stray press never does something he didn't mean (stop and prompts are guarded).

## Decisions (settled with Carlo, 3 Dec 2026)
| Decision | Answer |
|---|---|
| Plugin UUID | `com.relaunch.t3-deck` (folder `com.relaunch.t3-deck.sdPlugin`; repo folder stays `herdr-deck`) |
| Stop and Prompts | **In v1.** Sign-in asks for `orchestration:read` **and** `orchestration:operate` |
| Target | Personal use, macOS only. SDK rules and `sd-audit.mjs` still apply; the Marketplace checklist does not |
| Prompt to a WORKING thread (no pending request) | Queue after the active run (`dispatchMode: queue_after_active`); key confirms with a QUEUED flash |
| Stop on APPROVE/ASK threads | Allowed whenever the thread has an active run (`activeRunId` set) and nothing changed since arming |
| Prompt vs pending approval | Verify live (task 1) whether a queued `message.dispatch` declines a pending approval. If it does: prompts to WORKING threads are REFUSED. If not: they queue as agreed. Always refused unless the connection is `live` |
| Live session | Carlo joins plan task 1 at the start: creates a throwaway thread, starts a run, triggers one approval; Claude sends one real prompt and one stop |
| Architecture | Backend → pure core → pure renderer → thin actions (below). Carlo handed the how; this is Claude's call, stated to him |

## Goals (v1)
- Actions: **Thread slot**, **Next**, **Projects**, **Stop**, **Prompts**, **Live** (6 actions, `Keypad` only).
- All key states in the brief's States table, including ARMED, REFUSED, MORE, NEXT, CLEAR, LIVE, T3 (no threads), OFFLINE, UPDATE, STALE, SIGN IN.
- Zero-config connection: discover server, self-issue a token via the `t3` CLI, one WebSocket, reconnect/resume.
- Open a thread with `open t3code://threads/<environmentId>/<threadId>`.
- Stop the selected thread's run (press twice within 3 s) and send saved prompts to it, with the guards in the brief.
- Property inspector per the Settings board.
- A bundled profile with the home layout, never auto-switched to.

## Non-goals
As the brief (one-press approve, reading output on keys, motion beyond the listed animations), plus: Marketplace packaging, remote T3 environments, dials, herdr backend, new thread from template, long press.
Windows was a non-goal for v1; since 5 Dec 2026 it is a goal (port not started). New features must not rely on macOS-only mechanisms.

## Anti-goals (a failure even if it works)
- The token or the `/ws` URL (it carries the ticket) appears in any log, action setting or error message.
- A STOP or prompt press acts on a thread other than the one shown as target, or acts after the thread's state changed since arming.
- A prompt is ever sent to a thread with `pendingRuntimeRequest` set (for Claude threads it would decline the approval).
- A key changes thread while its thread is still on the page.
- A project-only snapshot (one carrying `resolvedRepositoryIdentityRoots`) blanks the deck.
- The plugin writes into its `.sdPlugin` folder at runtime.

## Constraints
- Stack: `@elgato/streamdeck` 3.x, `@elgato/cli` 1.10+, Node 24 plugin runtime (`Nodejs.Version: "24"`), `SDKVersion: 3`, `Software.MinimumVersion: "7.1"`, `OS: mac` 13+ only. TypeScript, Rollup (scaffold default), Vitest.
- Node 24 global `WebSocket` and `fetch`; no `ws` dependency.
- T3 protocol is internal and unversioned beyond `orchestrationProtocolVersion` (supported: **2**). Anything else → UPDATE.
- ≤ 10 `setImage` per key per second; render only when the SVG string changed.
- MK.2: 5 × 3 keys, 72 px; art on a 144 × 144 canvas. Device type 0 (Stream Deck) in the profile.
- T3 Code app bundle id `com.t3tools.t3code` (verified on Carlo's Mac); URL schemes `t3code`, `t3code-dev`.

## Approaches considered
1. **Backend → pure core → pure renderer → thin actions, live socket (chosen).** All logic that decides what a key shows is pure and tested against recorded stream messages; the socket client is the only I/O-heavy part. Matches the brief's `Backend` interface and testing request.
2. **Poll `t3 thread list --json`.** Steadier contract but not live (seconds of lag, process spawn every poll) and doesn't give Stop/prompt. Kept as a possible future fallback backend behind the same interface; not built.
3. **Stream Deck titles + static state images.** Fewer moving parts, but loses the bundled font, the two-line name and the legibility rules the brief is built on. Rejected.

## Architecture

```
T3Backend (I/O) ──raw events──▶ ShellStore (pure reducer) ──threads/projects──▶ Deck model (pure)
   ▲   open/stop/prompt                                                        │ per-key view models
   │                                                                           ▼
 Actions (thin) ◀── KeyFace (state + text) ◀── Renderer (pure: face → SVG, cached) ◀── FrameClock (shared)
```

### Backend interface (`src/backend/backend.ts`)
```ts
interface Backend {
  readonly status$: Observable<ConnectionStatus>;      // connecting | live | stale | offline | update(needs) | signin
  readonly shell$: Observable<ShellState>;             // threads + projects + environmentId, after each applied event
  open(threadId: string): Promise<void>;
  openApp(): Promise<void>;
  stop(threadId: string): Promise<CommandResult>;
  prompt(threadId: string, text: string, mode: "start" | "queue"): Promise<CommandResult>;
  reconnect(): void;
  dispose(): void;
}
```
"Observable" means a tiny subscribe/unsubscribe emitter of our own (no RxJS). `T3Backend` implements it; tests use a `FakeBackend` fed recorded messages.

### T3Backend (`src/backend/t3/`)
Split into small modules so each is testable with fakes:
- **discovery.ts**: read `<t3Home>/userdata/server-runtime.json`; check `pid` alive (`process.kill(pid, 0)`); `GET /.well-known/t3/environment` → `environmentId`, `serverVersion`, `orchestrationProtocolVersion`. Missing file / dead pid / fetch error → `offline`, re-check every 5 s. Protocol ≠ 2 → `update(<version>)`.
- **auth.ts**: token from global settings; if absent, or `GET /api/auth/session` returns 401, or `expiresAt` is within 3 days → run `<t3Path> auth session issue --scope orchestration:read --scope orchestration:operate --label "Stream Deck" --ttl 30d --token-only` with `execFile` (no shell), 15 s timeout; store in global settings; then revoke the previous issued session (`t3 auth session revoke <sessionId>`, id from `/api/auth/session` before replacing), best effort. A pasted token (Advanced) is used as-is and never auto-reissued over. Issue failure → `signin`. Never log the token or stdout.
- **socket.ts**: `POST /api/auth/websocket-ticket/rpc` → ticket; connect `ws://<host>:<port>/ws?orchestrationProtocol=2&wsTicket=…`. Effect RPC framing as the protocol notes: `Request` (`orchestration.subscribeShell`, payload `{}` or `{afterSequence}`), `Ack` every `Chunk`, send `Ping` every 10 s, no `Pong` for 20 s → `stale` then reconnect. `Exit` or close → reconnect. Upgrade answered 426 → `update`. Backoff 1, 2, 5, 10, 30 s (cap). Resume with `afterSequence: <last sequence>`; if the resumed stream errors or yields `snapshot-required`, subscribe fresh. RPC request ids are a per-connection counter.
- **commands.ts**: `orchestration.dispatchCommand` over the same socket, awaiting the matching `Exit` (success `{sequence}` or failure). Shapes from source (`packages/contracts/src/orchestrationV2.ts` @ efbd62a7), **to be verified live first** (plan task 1):
  - stop: `{type:"thread.stop", commandId, threadId, reason:"Stream Deck"}`
  - prompt: `{type:"message.dispatch", createdBy:"user", creationSource:"web", commandId, threadId, messageId, text, attachments:[], dispatchMode:{type:"start_immediately"} | {type:"queue_after_active"}}`
  - `commandId` / `messageId`: `crypto.randomUUID()` unless the live check shows another format. `creationSource:"web"` is Claude's call (no "deck"/"cli" literal exists); the live check confirms the server accepts it.
  - Command timeout 10 s → failure.
  - Task 1 also checks what `thread.stop` does to a pending request on a Claude thread, and whether a queued `message.dispatch` declines a pending approval (sets `refuseWorking`).
- **open**: `execFile("open", ["t3code://threads/<environmentId>/<threadId>"])` (thread ids may contain colons; passed unescaped, verified). `openApp`: `execFile("open", ["-b", "com.t3tools.t3code"])`.
- Logging: `streamDeck.logger` at info; connection transitions and errors only; URLs logged without query string.

### ShellStore (`src/core/shell-store.ts`, pure)
`apply(state, item) → state` for every stream item:
- `snapshot` **without** `resolvedRepositoryIdentityRoots` → replace threads (active only; `archivedThreads` ignored) and projects.
- `snapshot` **with** that field → merge its `projects` only; threads untouched.
- `thread.updated` → upsert full row when `location === "active"`; remove when `"archive"`.
- `thread.removed` → delete. `project.updated` / `project.removed` → upsert/delete project.
- `synchronized`, unknown kinds → no-op (logged at debug).
- Track `lastSequence` = max seen `sequence` / `snapshotSequence`.

### Deck model (`src/core/`, pure, the heart of the tests)
- **derive-state.ts**: thread → `{ state, since, provider, dimmed, ... }`, in this precedence:
  1. `pendingRuntimeRequest`: kind ∈ {`user_input`, `mcp-elicitation`, `auth_refresh`} → **ASK**; other kinds → **APPROVE**. `blinks = blocking !== false`. `since = createdAt`.
  2. WORKING if `activeRunId` set or `status` ∈ {preparing, queued, starting, running, waiting}. `since = latestRunStartedAt`.
  3. FAILED if `status === "failed"` or `lastError` set or `usageLimitResetAt` in the future. `since = latestRunCompletedAt ?? updatedAt`. `seen = lastVisitedAt > since`. Usage-limit: footer shows the reset time (`HH:MM`, local) instead of the age.
  4. DONE if `latestRunCompletedAt` and (`lastVisitedAt` null or < it). `since = latestRunCompletedAt`.
  5. IDLE otherwise. `since = updatedAt`. `fresh` when IDLE and `now − latestRunCompletedAt < freshIdleMinutes` (amended 5 Dec): the key gets a filled light band; nothing else changes.
  (WORKING precedes FAILED because a new run on a previously failed thread is what clears FAILED; `lastError` may linger during it. The spike's `deckState` ordered these differently and only counted `user_input` as ASK; this spec follows the brief.)
- **eligibility** (amended 4 Dec after the live recording): threads T3 never lists (`lineage.relationshipToParent === "subagent"`, `lineage.sideChat`, `lineage.workflowStep`) are never shown; when one needs you it still counts for NEXT and LIVE, and opening it opens `lineage.rootThreadId`. Otherwise shown = not `archivedAt`, not `deletedAt`, (`settledAt` null or `settledOverride === "active"`), (`snoozedUntil` null or past), and not hidden by the show-working / show-idle settings. Snoozed or hidden threads that need you still count for NEXT and LIVE.
- **order.ts**: buckets as the brief (1 needs-you oldest `createdAt` first; 2 unseen FAILED newest first; 3 DONE oldest finish first; 4 WORKING newest start first; 5 IDLE + seen FAILED newest `updatedAt` first). Pinned (`pinnedAt`) first within bucket. Ties broken by thread id for determinism.
- **slots.ts** (stickiness): input = previous assignment `slot → threadId`, the ordered list, page, capacity. If the list has ≤ 10 threads, capacity is 10 and key 10 shows a thread; otherwise 9 threads + MORE on key 10, pages of 9. Algorithm: take the page's thread set (top N of the ordered list for this page). A thread from the previous assignment that is in the set keeps its slot, whatever its bucket does (amended 5 Dec: re-placing on bucket change moved a thread into a hole the moment it turned DONE). Remaining set members fill the free slots in order (lowest slot index first). Empty slots render blank. When a key's thread leaves the board (settled, snoozed, archived, deleted or removed; not when hidden by a setting or paged out) and no other thread takes the key, the key shows a dimmed SETTLED / SNOOZED / ARCHIVED / DELETED / REMOVED face with the thread's project and title for 3 s, then goes blank. A snoozed thread's key is held instead (amended 5 Dec): it shows SNOOZED until the thread comes back, when the thread takes it again; newcomers fill blank keys first and take a held key only when none is left; a held key whose thread is archived, deleted or removed while snoozed says so for 3 s and goes blank. Held keys belong to the board: changing the project filter or page lets them go, and they are not saved in `slots`. The unfiltered first page's keys (key → thread id) are saved in the global settings as `slots`, 2 s after they last changed and only when they differ from what is saved; on start they seed the layout from the first snapshot (saved threads that are gone leave holes, with no gone face). A follow-on thread can't inherit its predecessor's key: T3 doesn't link them (`parentThreadId` is null on a handoff thread, checked 5 Dec).
- **next.ts** (ignores the project filter): queue = needs-you (bucket 1) then, if the Next key's setting is "Then failed and finished threads" (default), unseen FAILED then DONE; order as above **including hidden threads**. Pressing Next opens `queue[i]`; repeat presses within 10 s advance `i` (wrap); after 10 s idle `i` resets to 0. The cursor tracks the last opened thread id, not an index: if that thread left the queue, the next press opens the thread that now sits where it was. Empty queue → CLEAR. NEXT footer shows the project of the thread a press would open.
- **live.ts**: `waiting` = APPROVE + ASK + unseen FAILED; `done`; `working` (over eligible threads plus hidden needs-you). Each line ≤ 9 chars ("99 waiting" won't fit: cap counts at 99 and the word becomes "wait" if > 9 chars; Claude's call).
- **projects.ts**: projects with at least one shown thread, ordered by their most urgent thread (same order function), max 10 on the page (no paging in v1; Claude's call). Key shows project title, "<n> threads", that thread's state band and age.
- **guards.ts**: `canStop(armedSnapshot, current)` → ok | refused(reason): refused if the thread is gone, its derived state or `activeRunId` changed since arming, or it has no active run (`activeRunId` null; APPROVE/ASK threads with a run are accepted). `canPrompt(thread, status, policy)` → refused if the connection isn't `live`, if `pendingRuntimeRequest` is set, or (when the live check showed queued messages decline approvals, `policy.refuseWorking`) if the thread is WORKING; otherwise `mode = queue` if WORKING else `start`. The guard reads the freshest row in the store at press time. `refuseWorking` is a constant set from the task 1 result, not a user setting.
- **deck-controller.ts**: holds UI state (mode: home | projects | prompts; project filter; page; selected thread id; armed stop; transient flashes) and turns ShellState + settings + UI state into one `KeyFace` per position. Pure apart from an injected clock.

### UI state rules
- **Selected thread**: the last thread opened from a slot or via Next, or (on T3 servers with the open-order fix) in T3 Code itself, whichever happened last; see `2026-12-05-deck-follows-t3-selection-design.md`. Cleared if the thread disappears. Selected slot gets the `#E6E9EF` border.
- **Projects**: press → mode `projects` (Projects key shows BACK). Tap a project key → filter on, mode home, Projects key shows ALL with project name in footer. Press ALL → filter off. Press BACK → home, filter unchanged.
- **Prompts**: press → mode `prompts`, the thread keys but the last show the prompts from settings in order (empty lines dropped), the last thread key = TARGET (selected thread). Press a prompt → guard → send → flash SENT (start) or QUEUED (queue) on that key for 1.5 s, then return home. REFUSED flash 1.5 s, stay on prompts. No selected thread → prompts keys show the prompt text but a press shows REFUSED "pick one". Prompts key shows BACK while on the page.
- **Stop**: no selected thread → press shows REFUSED "pick one". Otherwise first press arms (snapshot the thread's derived state + `activeRunId`), 3 one-second steps (bar 100/67/33 %), then disarm. Second press within the window → guard → `thread.stop` → STOP key flashes SENT 1.5 s; failure → REFUSED + `showAlert`. Arming is cleared if the selection changes.
- **Paging**: MORE press → next page (wrap). Page resets to 1 when the list shrinks below it or the filter/mode changes.
- **Thread keys that exist** (5 Dec 2026): home, MORE, Prompts and Projects lay out over the thread (slot) keys present in the profile, in position order, not a fixed ten. MORE and TARGET take the last one. The runtime reports the set once key appear/leave bursts settle (200 ms), and an empty set is ignored, so a profile page switch keeps the layout. Before this, a profile with five thread keys hid any thread remembered on a missing key.
- **Flashes** (SENT, QUEUED, REFUSED) are drawn like the REFUSED board key with the word swapped; SENT/QUEUED use the DONE blue ink on the default key background (Claude's call).

### Connection states on keys
`offline` → every slot shows OFFLINE, Next/Projects/Stop/Prompts show their symbol dimmed, Live shows OFFLINE; any slot press opens the T3 Code app. `update` → slots show UPDATE "needs <n>". `stale` → keys keep their last content, footers freeze, ripple pauses; Live shows STALE. `signin` → slots show SIGN IN; press retries the sign-in and `showAlert` on failure. `connecting` (first start, nothing received yet) → slots blank, Live shows its symbol without counts; while reconnecting after a drop, keys keep their last content with frozen footers, like `stale`. `live` with zero shown threads → slot 1 shows T3 (press opens the app), others blank.

### Renderer (`src/render/`, pure)
- **font.ts**: load JetBrains Mono Medium/Bold/ExtraBold TTF (SIL OFL, bundled in `com.relaunch.t3-deck.sdPlugin/fonts/` with `OFL.txt`) via `opentype.js` once; `textPath(text, weight, size, x, y, tracking)` → SVG path `d`, cached per (text, weight, size, tracking). Tabular digits come free (monospace). Fonts resolve relative to the plugin's code dir (read-only).
- **symbols.ts**: the `I` path table from `boards/KeyStates.dc.html` + `Prototype.dc.html` (alert, ask, cross, check, dots, moon, plus, plugOff, update, clock, key, more, next, grid, lines, stop, pulse, target), stroke 2.6 on 24 grid, round caps/joins.
- **face-to-svg.ts**: `KeyFace` → 144 × 144 SVG string: background `#08090B`, 3-unit border, 36-unit band (symbol 20 + word 20/800, tracking 0.04 em), two name lines (top 47, 20/700 and 20/500, 4 apart, cut to 8 + "…" over 9 chars), footer (22/700 age left, 24-unit provider badge right), big 44-unit symbol for control keys, LIVE's three count lines (21/700, colours from the board), ARMED fill and drain bar. Colours exactly as the brief/boards. Only rect, path, circle; no filters, masks or CSS.
- **Animation frames** (driven by one shared `FrameClock`, see below): blink = band at full vs 30 % opacity (two cached frames); ripple = 4 frames as the brief; DONE draw-in = 3 frames (check path drawn at 33/66/100 % via splitting the polyline, no dasharray) shown once when a thread enters DONE; CLEAR bounce = 3 frames (symbol scale 1 → 1.15 → 1) once when the Next queue empties; ARMED drain = 3 frames.
- Per key, cache the frame SVGs keyed by the face's content hash; recompute only when name/time/state changes.
- **Legibility check**: a script `npm run render:samples` writes every state as SVG + PNG (via `@resvg/resvg-js`, dev-only) at 144 and 72 px into `out/samples/` so Carlo can eyeball before the device check.

### FrameClock (`src/lib/frame-clock.ts`)
One 100 ms base timer, running only while at least one animated key is visible: blink phase flips every 500 ms, ripple every 300 ms, one-shots step every 150 ms, ARMED every 1 s, age footers re-evaluated every 1 s (render only if the string changed). Ripple pauses while `stale`. Settings "Blink approvals and questions" off → static full band; "Animate working threads" off → all three dots full colour.

### Actions (`src/actions/`, thin)
All `SingletonAction`, per-key state in maps keyed by `ev.action.id`, `Keypad` only.
| Action UUID | Name | Notes |
|---|---|---|
| `com.relaunch.t3-deck.slot` | Thread slot | Position = `row * 5 + column` from `willAppear` coordinates; positions 0–9 meaningful, others render blank. Renders whatever the controller says for that position (thread / project / prompt / MORE / TARGET / connection state) |
| `…next` | Next | Action setting `needsYou: "approvals" \| "all"` (default `all`) |
| `…projects` | Projects | |
| `…stop` | Stop | |
| `…prompts` | Prompts | |
| `…live` | Live | Press opens the T3 Code app |
Each action: on `willAppear` register its key with the controller and render; on `willDisappear` unregister (stop its frames); `onKeyDown` → controller method → `showAlert` on any failure. Tooltips exactly as the brief. Action icons: simple drawn symbols from the table, generated as SVG files at build (no PNG pipeline needed; manifest image paths without extension).

### Settings
- **Action settings** (Next only), Zod: `{ needsYou: "approvals" | "all" }`.
- **Global settings**, Zod: `{ token?: string; tokenSource: "issued" | "pasted"; tokenExpiresAt?: string; showWorking: boolean (true); showIdle: boolean (false); blink: boolean (true); animateWorking: boolean (true); prompts: string (""); t3Path: string ("~/.local/bin/t3"); t3Home: string ("~/.t3"); freshIdleMinutes: number (30, 0 = off; the PI select stores a string); slots?: Record<key, threadId> (plugin-written) }`. `~` expanded at use. Changing `t3Home`/`t3Path`/token → reconnect.
- **Property inspector**: one HTML per action family (`ui/next.html`, `ui/common.html` for the rest), local sdpi-components v4, layout per the Settings board. Connection line and sign-in line are pushed from the plugin (`sendToPropertyInspector`); Reconnect button → `sendToPlugin`. Sign-in line text: "“Stream Deck”, can read threads, stop runs and send prompts". "Paste a sign-in token instead" = `<sdpi-password setting="token" global>` inside Advanced; pasting sets `tokenSource: "pasted"`. "How the deck chooses threads": a collapsed `<details>` in the PI with the ordering rules (Claude's call; no external page).

### Bundled profile
Carlo lays out the home screen once on the device (rows 1–2: Thread slot × 9 + Thread slot at position 10; row 3: Next, Projects, Stop, Prompts, Live), exports it as `T3 Deck.streamDeckProfile` into `com.relaunch.t3-deck.sdPlugin/profiles/`, and the manifest lists it with `DeviceType: 0` and `DontAutoSwitchWhenInstalled: true`. The plugin never calls `switchToProfile`. This is a manual plan step after the first on-device build.

### Testing
- **Fixtures recorded live** (plan task 1, a joint session with Carlo, against his T3 Code 0.1.13): a dev script (`scripts/record-shell.mjs`, not shipped) issues a short-lived token, subscribes, and writes the raw frames to `test/fixtures/*.jsonl`: initial full snapshot, the follow-up project-only snapshots, a run going IDLE → WORKING → DONE → IDLE (visit), an approval appearing and resolving, a 426 reply (by connecting with protocol 1), and the `dispatchCommand` replies for one `thread.stop` and one `message.dispatch` on a throwaway thread, plus the two checks under commands.ts. Titles stay as recorded (repo is private; Claude's call — say if you want them scrubbed).
- Hand-edited variants of recorded rows for cases that can't be provoked on demand (FAILED, usage limit, snoozed, settled + `settledOverride`, pinned, archived via `thread.updated` `location:"archive"`, `thread.removed`, ids with colons).
- Unit tests: ShellStore (incl. project-only snapshot doesn't blank), derive-state, eligibility, order, slots stickiness, next cycling, live counts, projects, guards, controller transitions (Projects/Prompts/Stop/paging/flashes), face-to-svg snapshots (string snapshots + structural checks: no `<text>`, no filters), FrameClock with fake timers, socket client against a fake WebSocket replaying fixtures (Ack per Chunk, Ping cadence, stale after 20 s, 426 → update, resume with `afterSequence`), auth with a fake `execFile` (token never in logs: assert logger calls).
- Verification ladder (final plan task): `tsc --noEmit`, `vitest run`, `rollup` build, `streamdeck validate`, `sd-audit.mjs`, then the on-device checklist for Carlo.

## Deviations from the brief
1. **SIGN IN press** can't open the property inspector (the SDK has no such call). Press retries the sign-in; `showAlert` on failure; the footer says "settings" so Carlo knows where to look.
2. **Key 10** shows a 10th thread when there are exactly 10, MORE only when there are more (brief: always MORE/blank).
3. **Sign-in scopes**: always read + operate, since Stop and Prompts are in v1 (brief: operate only when those actions are enabled).
4. **Help link** is an inline collapsible section, not an external page.

## Left to the builder
File layout inside `src/` beyond what's named; Rollup config details; exact SVG snapshot strategy; how the controller exposes per-position faces (push vs pull); the hash function for frame caches; PI styling within sdpi-components; action list icon art (simple, from the symbol table).

## Open questions
None blocking. Settled after the builder check (Claude's calls): keys while connecting/reconnecting; Next ignores the project filter and its cursor follows thread ids; old issued sessions are revoked on re-issue. Recorded assumptions (Claude's calls, Carlo can overrule): `creationSource: "web"`; Next cycle resets after 10 s; flashes last 1.5 s; projects page caps at 10 with no paging; LIVE caps counts at 99; recorded fixture titles not scrubbed.
