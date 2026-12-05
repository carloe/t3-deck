# T3 Code integration notes

Verified on 3 Dec 2026 against Carlo's T3 Code (Beta) 0.1.13 desktop app on macOS, orchestration protocol 2, with `reference/t3-shell-client.mjs`. "Source" means the T3 Code repo (`pingdotgg/t3code`, main, commit efbd62a7) and is not yet tested live. This is T3 Code's internal client protocol, not a published API: it can change between releases. The protocol version check below is the guard.

## Finding the server (verified)
- `~/.t3/userdata/server-runtime.json`:
  `{"version":1,"pid":51045,"host":"127.0.0.1","port":3773,"origin":"http://127.0.0.1:3773","startedAt":"…","serverVersion":"0.1.13",…}`
- The desktop app runs the server (`t3 service status`: not installed). Default port 3773, but read it from the file. `T3CODE_HOME` can move `~/.t3` (source); make the T3 home a setting.
- `GET /.well-known/t3/environment` (no auth) returns `environmentId`, `label`, `serverVersion`, `orchestrationProtocolVersion` (2) and a `capabilities` map. Use `environmentId` for links, `orchestrationProtocolVersion` for the version check.

## Signing in (verified)
- `t3 auth session issue --scope orchestration:read --label "Stream Deck" --ttl 30d --token-only` prints a bearer token (312 bytes) and nothing else. The CLI finds the running server itself. Repeat `--scope` to add more (v1.5: `orchestration:operate`).
- `GET /api/auth/session` with `Authorization: Bearer <token>` returns `scopes`, `permissions`, `sessionId`, `expiresAt`. A write with the read-only token was refused with 403.
- CLI-issued sessions never renew themselves (source: `04_environment-auth.md`): re-issue on 401 or when `expiresAt` is near. Revoke with `t3 auth session revoke <id>`; the session list shows the label.
- Never log the token, and never log the `/ws` URL (it carries the ticket).

## Protocol version (verified)
Every orchestration call must state the version:
- HTTP: header `x-t3-orchestration-protocol: 2`. Without it `/api/orchestration/shell` answers 400 with an empty body.
- WebSocket: query `?orchestrationProtocol=2`. Without it the upgrade fails (Node reports close 1006). The server answers 426 `orchestration_protocol_incompatible` with the version it wants (source): show UPDATE.

## Live state over the socket (verified)
1. `POST /api/auth/websocket-ticket/rpc` with the bearer header → `{ ticket, expiresAt }` (the ticket lasts about 5 minutes and is only for connecting).
2. Connect `ws://127.0.0.1:<port>/ws?orchestrationProtocol=2&wsTicket=<ticket>`. Node 22+ has a global `WebSocket`; the plugin runs on Node 24.
3. Messages are Effect RPC JSON, one object per frame:
   - send `{"_tag":"Request","id":"1","tag":"orchestration.subscribeShell","payload":{},"headers":[]}`
   - receive `{"_tag":"Chunk","requestId":"1","values":[…]}` and answer each with `{"_tag":"Ack","requestId":"1"}`
   - send `{"_tag":"Ping"}` every ~10 s; the server answers `{"_tag":"Pong"}` (verified). No Pong for 20 s → STALE, then reconnect.
   - a stream ends with an `Exit` message (source); treat it as a disconnect.
4. Stream items (`values[]`):
   - `{"kind":"snapshot","snapshot":{schemaVersion, snapshotSequence, threads[], archivedThreads[], projects[]}}`. **Only a snapshot without `resolvedRepositoryIdentityRoots` is the full list.** The server follows it with snapshots that carry that field, empty `threads` and only project updates (verified: 68 threads, then 0, then 0; source `ShellStream.ts`). Treating those as full lists blanks the deck.
   - `{"kind":"thread.updated","sequence","location":"active"|"archive","thread":{…}}`: the full thread row, not a patch. Unchanged rows are resent about every 5 s (source).
   - `{"kind":"thread.removed","sequence","location","threadId"}`, `project.updated`, `project.removed`, `synchronized`, and `snapshot-required` (only if you resume with `httpSnapshotFallback`).
5. Reconnect: new ticket, `subscribeShell` with `{"afterSequence": <last sequence>}` to replay missed changes (source). If that fails, subscribe fresh and take the new full snapshot.

`GET /api/orchestration/shell` (bearer + protocol header) returns the same snapshot over HTTP (verified: 68 threads, 9 projects). It's useful for tests and the CLI fallback, but the socket alone is enough.

## Thread fields the deck uses (verified present)
`id`, `projectId`, `title`, `providerInstanceId` (e.g. `claudeAgent`), `status` (`idle` or a run status: `preparing`, `queued`, `starting`, `running`, `waiting`, `completed`, `interrupted`, `failed`, `cancelled`, `rolled_back`), `activeRunId`, `activityRunStatus`, `pendingRuntimeRequest` (`{id, kind, createdAt, blocking?, userOnly?}`), `pendingBackgroundTasks` (`[{taskId, kind, description, awaited, ...}]`; an `awaited` task means the agent wakes when it ends, and T3 Code lists the thread as `waiting` even though `status` is `completed` and `activeRunId` is null), `lastError`, `usageLimitResetAt`, `latestRunStartedAt`, `latestRunCompletedAt`, `lastVisitedAt`, `settledAt`, `settledOverride`, `snoozedUntil`, `pinnedAt`, `archivedAt`, `deletedAt`, `updatedAt`.

`pendingRuntimeRequest.kind` values (source): `command`, `file-read`, `file-change`, `mcp-elicitation`, `permission`, `dynamic_tool_call`, `user_input`, `auth_refresh`.

Observed live: a run went `IDLE → WORKING` (5 updates in 6 s) `→ DONE → IDLE`; the last step came from `lastVisitedAt` changing when the thread was viewed.

Thread ids can contain colons (`import:claudeAgent:<uuid>` for imported threads); they worked unescaped in the link.

## Opening a thread (verified)
`open "t3code://threads/<environmentId>/<threadId>"` switches the T3 Code desktop app to that thread. The `t3code-dev` scheme is for development builds (source).

## v1.5 actions (source only, needs `orchestration:operate`; verify before building)
- Commands go through `orchestration.dispatchCommand` with a typed command: `thread.stop` (stop the run), `thread.visit` (mark visited), `thread.snooze`, `thread.settle`. Read the exact payloads in `packages/contracts/src/orchestrationV2.ts`.
- Sending a prompt: find the turn-start command in the same file. **For Claude threads, a message sent while an approval is pending declines it** (`docs/user/permission-modes.md`).

## CLI fallback (not needed in the spike)
`t3 thread list --json` / `t3 thread show <id> --json` are documented and steadier than the socket protocol, but they poll. Keep them as a fallback only if a T3 release breaks the socket.
