# Deck selection follows T3 Code — design (short)

Agreed with Carlo on 5 Dec 2026. Amends "UI state rules → Selected thread" in `2026-12-03-t3-deck-design.md`.

## Intent
Prompt and Stop act on the deck's selected thread. Today that selection only changes on a deck press (slot or Next), so after Carlo switches threads inside T3 Code the deck still targets the old one, or refuses with "pick one". The selected thread on the deck and the active thread in T3 Code should agree, on macOS and Windows, without OS scripting.

## Goals
- Switching threads in T3 Code moves the deck's selection (selected-slot border, TARGET key, Prompt and Stop target) within about a second of T3 Code having focus.
- A deck press still selects at once and switches T3 to that thread (unchanged).
- On first data after a start, the selection is the thread most recently opened in T3, so "pick one" is rare.

## Non-goals
- Knowing that T3 Code shows no thread (Settings, new-thread draft): the selection stays on the last thread.
- Telling devices apart: an open on the phone also moves the selection (opens carry no device id).
- Any change to T3 Code. Upstream would likely refuse a "shown thread" API (PR #11885 closed on scope).

## Anti-goals
- A prompt or stop goes to a thread other than the one TARGET names. (Selection changes still disarm Stop, as `#select` does today.)
- The deck flips to a thread Carlo isn't looking at because of an echo or a stale open.
- A macOS-only mechanism.

## Approaches
1. **Follow `thread.opens.openedAt` from the shell stream (chosen).** T3 Code records an open each time it shows a thread while focused; the stream delivers it in ~60 ms. Already on the socket the deck uses, so it works on every OS. Needs the open-order fix (`pingdotgg/t3code` 8c1f751027, #47069): before it, returning to a recently viewed thread wasn't recorded (seen live on 0.1.13).
2. Read T3 Code's window title (`project / thread`). Rejected: macOS scripting + Accessibility permission, separate code per OS.
3. Ask T3 Code to publish each client's focused thread. Rejected: unnecessary given 1, and likely refused upstream.

## Design
- **Wire:** add `opens?: { openedAt: number } | null` to `T3Thread`; `DerivedThread` gains `openedAt: number | null`.
- **Rule:** the controller keeps `#selectedAt` (ms). After each recompute, take the newest `openedAt` among threads that are not unlisted lineage (subagent, side chat, workflow step — the same test as `derive.ts`). If it is newer than `#selectedAt`, select that thread through `#select` and set `#selectedAt` to it. A deck press (slot, Next) sets `#selectedAt` to now. So an in-flight open from before a press can't undo it, and T3's own open echoing a press re-selects the same thread.
- **Subagents:** live check on nightly 20261205.5748: opening MS5 also stamped its subagent thread 34 ms later. Excluding unlisted lineage handles it.
- **Server gate:** follow opens only when `serverVersion` has the fix: `0.1.14-nightly` with build ≥ 5580, `0.1.14` stable, or any later version. Otherwise behave as today (deck presses only). The runtime passes `backend.info.serverVersion` to the controller.
- **Late echoes of earlier presses** (added after review): pressing A then B 200 ms later could flip TARGET back to A for a moment if T3 stamped A's open after B's press. Rule: a deck press waits for its own open for up to `ECHO_MS` (2 s). While it waits, an open of a thread that another deck press opened within the 2 s before it counts as that press's late echo: it is used up (it can't apply later either) and doesn't select. Opens of any other thread still win at once, and once the press's own open arrives or the 2 s pass, every open counts again. Cost: an open of A that Carlo really makes in T3 within ~2 s of pressing A then B on the deck is ignored; that's not a real use pattern, and T3's echo normally lands in ~60 ms, which ends the wait.
- **Prompt in flight** (added after review): while a prompt is in flight, or its SENT/QUEUED flash is showing, the selection doesn't follow T3. TARGET keeps naming the thread the prompt went to, so the flash can't read as "sent to" a thread T3 switched to meanwhile. Opens that arrive during the hold apply as soon as it lifts (when the flash expires the deck returns home, and the selection catches up then). Chosen over putting the thread's name on the flash: the 8-character footer is too short for thread titles, and holding keeps TARGET and the flash consistent with what Stop and the next prompt would act on. A REFUSED flash doesn't hold, since nothing was sent. Deck presses (Next) still select during the hold.
- **Selected but not on the board** (filtered, paged, settled, snoozed): no slot border; TARGET still names it. Prompt/Stop guards unchanged.

## Known risks
- An unexplained open was seen during the live test ("Installed App Freeze and Crash", 1.2 s after a switch, not triggered by the test). If T3 records opens Carlo didn't make, the deck would jump. Not filtered for now; revisit if it shows up in use.
- `opens` is an existing field, not a published contract (`@t3tools/contracts` isn't a versioned SDK). If it disappears, the deck falls back to deck-only selection.
- T3 records an open only when its window has focus, so the deck catches up on focus.

## Left to the builder
Where the version gate lives (controller option vs. setter), test fixtures, and whether `#selectedAt` uses server or local time for presses (both are this Mac's clock).
