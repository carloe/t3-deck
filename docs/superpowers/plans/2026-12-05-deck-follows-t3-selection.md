# Deck Selection Follows T3 Code — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The deck's selected thread (slot border, TARGET, Prompt and Stop target) follows the thread most recently opened in T3 Code, as well as deck presses, whichever happened last.

**Architecture:** The wire row's `opens.openedAt` is carried into `DerivedThread.openedAt` (null for lineage T3 never lists). `DeckController` keeps `#selectedAt` and, when the server has the open-order fix, selects the newest-opened thread whenever its `openedAt` is newer than `#selectedAt`. Deck presses set `#selectedAt` to now. A pure version check decides whether the server has the fix.

**Tech Stack:** TypeScript, Vitest (`npm test`), `@elgato/streamdeck` 3.x.

**Spec:** `docs/superpowers/specs/2026-12-05-deck-follows-t3-selection-design.md` (amends `2026-12-03-t3-deck-design.md`, "UI state rules → Selected thread").

## Global Constraints

- No macOS-only mechanism (Windows is a goal). Everything comes from the shell stream.
- Follow opens only when `serverVersion` is `0.1.14-nightly.<date>.<build>` with build ≥ 5580, `0.1.14` stable, or any version above 0.1.14. Anything else, including empty or unparseable: deck presses only (today's behaviour).
- A selection change must go through `#select` (it disarms Stop when the thread changes).
- Opens on unlisted lineage (`relationshipToParent === "subagent"`, `sideChat`, `workflowStep`) never select.
- Never log thread titles or the token; no new logging is needed.

## Review Focus

1. **Stale open after a press:** press slot A at time t, then a shell update brings thread B with `openedAt` < t → the selection stays A. (Task 3 test.)
2. **Reconnect snapshot:** the same rows arrive again with unchanged `openedAt` → the selection doesn't move, even if the user pressed a different thread since. (Task 3 test.)
3. **Stop armed while T3 switches:** Stop armed on A, then T3 opens B → Stop disarms and a second Stop press re-arms on B, never stops A. (Task 3 test.)
4. **Subagent stamped after its parent** (seen live: +34 ms) → the parent is selected. (Task 1 test for `openedAt: null`, Task 3 test end to end.)
5. **Selected thread removed:** the selection clears and stays clear ("pick one"). It does not jump to an older-opened thread the user isn't looking at. (Task 3 test.)

---

### Task 1: Carry `openedAt` from the wire into DerivedThread

**Files:**
- Modify: `src/backend/t3/wire.ts` (`T3Thread`)
- Modify: `src/core/types.ts` (`DerivedThread`)
- Modify: `src/core/derive.ts` (the returned object, near `openId`)
- Modify: `test/core/helpers6.ts` (`mk` default `openedAt: null`)
- Modify: `test/core/deck-controller.test.ts` (`row()` sets `opens: null`; the recorded `BASE` row carries a real `opens`)
- Test: `test/core/derive.test.ts`

**Interfaces:**
- Produces: `T3Thread.opens?: { openedAt: number } | null`; `DerivedThread.openedAt: number | null`, documented as "When T3 Code last showed this thread (ms epoch); null if never, or for lineage T3 never lists."

- [ ] **Step 1: Write the failing tests** in `derive.test.ts`, in a new `describe("openedAt")`:
  - `it("carries opens.openedAt")`: `d({ opens: { openedAt: 1796457069638 } }).openedAt` equals `1796457069638`.
  - `it("null when the row has no opens")`: `d({ opens: null }).openedAt` and `d({ opens: undefined }).openedAt` are both `null`.
  - `it("null for a subagent, side chat or workflow step")`: with `opens: { openedAt: 5 }` and the lineages used at derive.test.ts:125 and :130 (plus `workflowStep: true`), `openedAt` is `null`.
- [ ] **Step 2: Run** `npx vitest run test/core/derive.test.ts`. Expected: FAIL (`openedAt` undefined).
- [ ] **Step 3: Implement.** Add the wire field, the derived field (`unlistedLineage ? null : (t.opens?.openedAt ?? null)`), the `mk` default, and `opens: null` in the controller test's `row()`.
- [ ] **Step 4: Run** `npm test` and `npm run typecheck`. Expected: all pass, no type errors.
- [ ] **Step 5: Commit** `feat(core): derive openedAt from the shell stream's opens`.

### Task 2: Server version gate

**Files:**
- Create: `src/core/server-features.ts`
- Test: `test/core/server-features.test.ts`

**Interfaces:**
- Produces: `export function hasOpenOrderFix(serverVersion: string | undefined): boolean`

- [ ] **Step 1: Write the failing test** `it("knows which servers record every thread switch")`, table-driven:
  - true: `"0.1.14-nightly.20261205.5748"`, `"0.1.14-nightly.20261201.5580"`, `"0.1.14"`, `"0.1.15"`, `"0.2.0"`, `"1.0.0-nightly.20270101.1"`
  - false: `"0.1.13"`, `"0.1.14-nightly.20261130.5579"`, `"0.1.14-beta.1"`, `"0.1.9"`, `""`, `undefined`, `"garbage"`
- [ ] **Step 2: Run** `npx vitest run test/core/server-features.test.ts`. Expected: FAIL (module missing).
- [ ] **Step 3: Implement.** Parse `^(\d+)\.(\d+)\.(\d+)(?:-(.+))?$`. Above 0.1.14 → true. Below → false. Exactly 0.1.14: no prerelease → true; prerelease `nightly.<date>.<build>` with build ≥ 5580 → true; else false. Doc comment cites `pingdotgg/t3code` 8c1f751027 (#47069).
- [ ] **Step 4: Run** the test. Expected: PASS.
- [ ] **Step 5: Commit** `feat(core): detect T3 servers that record every thread switch`.

### Task 3: Controller follows T3's newest open; runtime passes the server version

**Files:**
- Modify: `src/core/deck-controller.ts` (fields, `setServerVersion`, `#recompute`, `#select` callers in `#pressSlot`/`#pressNext`)
- Modify: `src/runtime.ts:78` (the `backend.info` subscription)
- Modify: `docs/superpowers/specs/2026-12-03-t3-deck-design.md` only if the wording at "Selected thread" no longer matches
- Test: `test/core/deck-controller.test.ts`, new `describe("selection follows T3")`

**Interfaces:**
- Consumes: `DerivedThread.openedAt` (Task 1), `hasOpenOrderFix` (Task 2)
- Produces: `DeckController.setServerVersion(v: string | undefined): void`. It recomputes and emits only when the gate result changes.

Behaviour (the algorithm the tests pin):
- `#selectedAt = -Infinity` at start. `#followOpens = false` until `setServerVersion` gives a version with the fix.
- At the end of `#recompute`, after the removed-thread clear, if `#followOpens`: take the thread in `#all` with the greatest non-null `openedAt`. If that value > `#selectedAt`, call `#select(id)` and set `#selectedAt = openedAt`.
- `#pressSlot` and `#pressNext` set `#selectedAt = this.#now()` alongside `#select`.
- When the selected thread disappears, `#selected` becomes null but `#selectedAt` is unchanged, so an older open can't take over.

- [ ] **Step 1: Write the failing tests.** Helper: `opened(ms)` returns `{ extra: { opens: { openedAt: T0 + ms } } }`; `const NIGHTLY = "0.1.14-nightly.20261205.5748"`. `make(...)` then `c.setServerVersion(NIGHTLY)`. "X selected" means: `c.press(PROMPTS)` then `c.press(slot(0))` returns `[{ type: "prompt", threadId: "X", … }]` (settings with one prompt), and "refuses pick one" means that press flashes REFUSED with footer `"pick one"`. Reuse the prompts describe's helpers.
  - `it("selects the thread most recently opened in T3 on first data")`: rows a (`opened(-5000)`) and b (`opened(-1000)`) → b selected.
  - `it("follows a switch made in T3")`: then `setShell` with a at `opened(+500)` → a selected.
  - `it("ignores T3 on servers without the fix")`: same as the first test with `setServerVersion("0.1.13")` → Prompt press refuses "pick one".
  - `it("a deck press wins over an older open")` (Review Focus 1): press slot of a at `now = T0`; then `setShell` with b at `opened(-200)` → a stays selected.
  - `it("a later open wins over a deck press")`: press a; `advance(c, 1000)`; b at `opened(+1000)` → b selected.
  - `it("a resent snapshot with the same opens doesn't move the selection")` (Review Focus 2): b selected via open; press a; `setShell` with identical rows → a stays.
  - `it("disarms Stop when T3 switches thread")` (Review Focus 3): a selected and Stop armed; T3 opens b → the next Stop press arms (no `stop` effect); the press after that returns `{ type: "stop", threadId: "b" }`.
  - `it("a subagent opened after its parent leaves the parent selected")` (Review Focus 4): parent p `opened(0)`, subagent s (lineage subagent, root p) `opened(+34)` → p selected.
  - `it("a removed selection stays clear")` (Review Focus 5): a `opened(-5000)`, b `opened(-1000)` → b; remove b → Prompt press refuses "pick one".
- [ ] **Step 2: Run** `npx vitest run test/core/deck-controller.test.ts`. Expected: the new tests FAIL (`setServerVersion` missing).
- [ ] **Step 3: Implement** the behaviour above in the controller. In `runtime.ts`, the `backend.info` subscriber also calls `this.controller.setServerVersion(info.serverVersion)`. Also call it once in `start()` with `this.backend.info.value.serverVersion`.
- [ ] **Step 4: Run** `npm test` and `npm run typecheck`. Expected: all pass; existing selection tests are unchanged because they never call `setServerVersion`.
- [ ] **Step 5: Commit** `feat(deck): selection follows the thread open in T3 Code`.

### Task 4: Check on the device against the nightly

**Files:** none (manual)

- [ ] **Step 1: Build and install** with the project's build script (`npm run build`). Follow the memory note: `streamdeck restart` can lie, so verify the plugin process start time and let Carlo relink if needed.
- [ ] **Step 2: Check with Carlo on T3 `0.1.14-nightly`:** click thread X in T3 → the deck's border/TARGET moves to X within about a second; click back to the previous thread → it follows; press a slot → T3 switches and the deck stays on it; arm Stop, switch in T3 → Stop disarms.
- [ ] **Step 3: Report** the results. Note any unexplained jump (the "Installed App Freeze and Crash" risk in the spec).
