---
vault: server-go
covers:
  - app/src-tauri/server/cmd/ymux-server/*.go
  - app/src-tauri/server/internal/agent/*.go
  - app/src-tauri/server/internal/api/*.go
  - app/src-tauri/server/internal/auth/*.go
  - app/src-tauri/server/internal/chat/*.go
  - app/src-tauri/server/internal/config/*.go
  - app/src-tauri/server/internal/core/*.go
  - app/src-tauri/server/internal/desktop/*.go
  - app/src-tauri/server/internal/files/*.go
  - app/src-tauri/server/internal/hooks/*.go
  - app/src-tauri/server/internal/insights/*.go
  - app/src-tauri/server/internal/logging/*.go
  - app/src-tauri/server/internal/logs/*.go
  - app/src-tauri/server/internal/mcp/*.go
  - app/src-tauri/server/internal/push/*.go
  - app/src-tauri/server/internal/webpush/*.go
  - app/src-tauri/server/internal/term/*.go
  - app/src-tauri/server/internal/workspace/*.go
  - app/src-tauri/server/go.mod
---

# `ymux-server` — the Go control-plane daemon

Runs **on the user's remote Linux box**, not on the desktop. ~12,100 lines across 13
`internal/` packages. Formerly `ymux-insights`; Phase 77 restructured it into subsystems
behind interfaces, and Phase 95 added the first piece of "ymux in the browser"
(`docs/WEB-DESIGN.md`): a real terminal, in `internal/term`.

## Read this first: the two blobs

`app/src-tauri/resources/ymux-server-linux-{x64,arm64}` are **committed binaries**, not
build output. `src/addons.rs` pulls them in with `include_bytes!`, so nothing in the
desktop build reads this Go source. **A Go change that skips the rebake is green in every
job and ships the OLD server to every remote.** `ci-windows.yml` byte-compares both blobs
with its own cross-build of the same commit and fails on any difference. That holds
because the build is reproducible: `go.mod` pins the exact Go (`toolchain go1.26.10`,
asserted by a CI step), and the flags are `-trimpath -buildvcs=false`. The rebake path is
"download the `ymux-server-linux` artifact from the CI run of the final commit, drop both
files into `app/src-tauri/resources/`, commit them". A Go bump is a `toolchain` edit plus
a rebake in one commit.
Manual build commands: `docs/ymux-server/README.md` § Build.

## Architecture: `core` is a leaf

```
main.go  →  wires config, auth, api, chat, hooks, insights, logs, files, push, term, workspace
            (and injects desktop.AskApproval into chat as a closure, so chat
             never imports desktop — same shape as SetPushLister)
core     ←  every subsystem imports it; it imports no sibling
api      →  imports subsystems; subsystems NEVER import api
```

`internal/core` (110 lines) holds the cross-subsystem interfaces and value types —
`AddrSink`, `HookResolver` / `HookTarget` / `RPCError`, `NotificationSender` and friends. It is a **leaf package
by rule**, and that rule is the concrete fix for the Phase-69 WS↔session↔hookRPC import
cycle that forced the old daemon into one flat `package main`. Same for `api`: the
dependency arrow points one way, so there is no cycle to break later.

## The packages

| Package | Lines | What |
|---|---|---|
| `agent` | 678 | Phase 99 (WEB-DESIGN B1): pure Go ports of the desktop's per-pane agent logic — traffic light, `[ymux-brief]` parser, hook copy, send-key table, block rules. Stdlib only (see below) |
| `api` | 838 | HTTP front door: the mux, unauthenticated liveness + version negotiation, and each subsystem mounted behind auth middleware. `huma.go` holds the typed client-SDK surface |
| `auth` | 195 | `Bearer` middleware plus per-device scope grants (`scopes.go`) — a leaf, imports no sibling |
| `chat` | 2,953 | the biggest: Claude session runner, the engine↔substrate bridge, hook RPC, pairing, transcript parser, push, scopes, store |
| `config` | 469 | API token, filesystem paths, the log janitor (size cap + age prune), and the one-time data-dir migration |
| `core` | 110 | the leaf interface package |
| `desktop` | 290 | an OUTBOUND client — dials the ymux desktop through the reverse tunnel (Phase 96). The other one is `webpush` |
| `files` | 1178 | the Files API (`/api/v2/files/*`) |
| `hooks` | 178 | the hook-RPC endpoint: localhost listener + the Phase-66 challenge/response, asking each `core.HookResolver` (chat, term) whose token signed it (Phase 100) |
| `insights` | 2,653 | sampler, store, Docker, the hygiene reaper, and the two Phase-84 rollups |
| `logging` | 599 | the unified `log/slog` handler |
| `logs` | 475 | per-client log storage and the SSE tail |
| `mcp` | 1,721 | 2.24.0: the remote MCP gateway — Streamable HTTP `/mcp`, the OAuth server in front of it, and ssh `-W` peers. Off unless `<data dir>/mcp.json` enables it |
| `push` | 433 | self-hosted push over a long-lived WebSocket |
| `term` | 4,240 | tmux sessions + a binary WebSocket carrying a real PTY (95), the embedded diagnostic page (97), hook routing for browser-created sessions (100), their feed, gate and events socket (101), the small verbs, notes and port detection (102), browser workspaces with the agent layout verbs (103), session history (104), serving the web bundle + the browser settings document (108), the PWA's files + Web Push notifications (114), hibernation of idle agents (2.22.0), the scheduled prompts (2.23.0), and the agent-control tools behind the MCP gateway (2.24.0) |
| `webpush` | 418 | Phase 114 (WEB-DESIGN E): Web Push to a browser's push service — RFC 8291 encryption, RFC 8292 VAPID, the subscriptions file. Stdlib only; the second OUTBOUND client |
| `workspace` | 1,613 | the workspace pub/sub substrate and its WebSocket frame contract |

## `agent/` — the desktop's agent logic, ported (Phase 99)

WEB-DESIGN Phase B moves the brain to the daemon for browser clients, and B1 is the
part with no IO: four files, each a **port of Rust that still runs on the desktop**,
with the Rust tests translated under the same names.

- `state.go` ← `lib.rs` `PaneAgentState` / `AgentRunState::apply_hook`. `Run.ApplyHook(subkind,
  notificationType, now)` is the traffic-light table (incl. `stop-failure` → `failed`, mirroring Rust); `seq` bumps on every *mapped* hook,
  `StateSince` only on a real change, an unmapped notification is a full no-op.
  `Run.Event(paneID)` is the `pane:agent-run` payload with identical JSON keys (nil
  pointers → `null`, like the Rust `Option`). `now` is a parameter so tests pin it.
- `brief.go` ← `brief.rs`: `ParseBrief`, `BriefFromStop`, `PreBriefText`. `ClipChars`
  counts **runes** (Rust counts chars) so a Hebrew value is never cut mid-letter; key and
  marker matching are ASCII-only folds (`asciiLower` / `asciiEqualFold`), not
  `strings.EqualFold`, to match `eq_ignore_ascii_case`. `BriefEntry` is the `pane:brief`
  entry shape.
- `humanize.go` ← `rpc_server.rs` `humanize_notification`: the English/Hebrew copy
  character for character, pinned by golden tests (the Rust side has none — these are the
  cross-check). `session_duration_seconds` must be a whole non-negative number, as
  serde's `as_u64` demands; `json.Number` is accepted.
- `keys.go` ← `translate_key`; an unknown name passes through **lowercased**, as in Rust.
- `policy.go` ← the Block half of `ymux-policy` (`BLOCK_PATTERNS` + `evaluate_with`):
  `BlockedBy(tool, command, custom)` returns the matched pattern. Only `Bash` is evaluated.
  Auto and Gate are not ported, because the session's own policy decides those. The Rust's
  per-segment pass is left out: a segment is a substring of the command, so the whole-command
  scan (normalized, and with spaces removed) has already found anything it could find.

Until the desktop drops its own copy, **a change to either side must be made to both**.
**The check is `testdata/*.json`** (`parser`, `brief_json`, `state`, `humanize`, `keys`,
`policy`, `injection`): `golden_test.go` and `term/inject_test.go` read them, and the Rust
tests read the same files through `include_str!` (`src/brief.rs`, `lib.rs`, `rpc_server.rs`,
`context_store.rs`), so a behavior change on one side fails on that side. A `.json` or
`_test.go` change needs no rebake. `state_since` is not in `state.json`: Rust stamps the
wall clock inside `apply_hook`, Go takes `now` as a parameter, so they cannot be compared.
Known and not pinned: a `session_duration_seconds` of `120.0` (Go accepts, serde's `as_u64`
does not); `feed.push`'s arms inline on `AppHandle` stay uncovered on the Rust side.

## Things worth knowing before you edit

**`workspace/frames.go`** — the WebSocket frame contract is **typed Go values** so
producers cannot drift from the published schema
(`internal/api/frames.schema.json` + `internal/api/asyncapi.json`). Discriminator is `"type"`,
chosen because kotlinx `@JsonClassDiscriminator`, TS tagged unions, and
AsyncAPI/JSON-Schema all default to it. Locked in S4.3 and canonical — no client is
pinned to anything else yet.

**`workspace/manager.go` — subscribers.** `Subscribe` registers the client's channel
**before** it reads the replay, so an event published in between is on the channel (and
maybe in the replay too) — `ws.go` already drops a live frame whose `seq` is ≤ the last
replayed one. `Manager.betweenSubscribeSteps` is a test seam (nil in production) that runs
exactly between those two steps; `TestEventBetweenSubscribeStepsIsNotLost` publishes there.
A `client_id` that is already subscribed is **replaced**: the old channel is
closed (that connection's write loop ends) and the newest connection owns the id. `cancel`
compares channel identity, so the old connection going away cannot remove the new one or
its `subscribers` row. The last subscriber leaving deletes the session's `liveSession`
(register and cancel both take `m.mu` → `ls.mu`, so a joiner never lands on an unlinked
entry). `fanout` still drops a frame for a full 256-buffer (the log is durable; the client
re-syncs by cursor on reconnect) but now logs it — session, client id, seq and a running
count, on the first drop and every 100th.

**Pending hook requests expire (`workspace/store.go`).** `pending_requests.timeout_at` is
a **unix-seconds deadline; 0 means none** (chat's bridge passes 0, the CLI's
`hooks/forward` passes now + its wait). `ListPending` leaves out a row past its deadline
and `ResolvePending` refuses it (`notExpired`), so a late phone answer gets `won:false`,
no `hook_resolved` is broadcast and `hooks-status` stays unresolved. Rows are not deleted.

**`chat/bridge.go`** — the engine↔substrate bridge. The Claude runner was built for the
retired `/api/claude/*` WebSocket; the new workspace API is a **pure pub/sub substrate**.
For a `claude_chat` session the bridge lazily spawns a Claude process on the first
`user_input`, feeds stdin, and republishes its output (assistant text, tool use/result,
hooks, status) into the substrate.

**`chat/chat_hookrpc.go`** — chat's `core.HookResolver`: `MatchHookHMAC` finds the
mobile session whose token signed the nonce, `dispatchHook` answers its `feed.push`
(policy `auto`/`block`/`gate`, the phone approves). Since Phase 100 the handshake itself
lives in `hooks` (below); `hooks.ChallengeTag` emits
`YMUX-CHALLENGE` (WINMUX responses still accepted); the Rust half is `CHALLENGE_TAG` in
`ymux-tunnel`. **Flip both together.**

**Chat session status has one writer (`chat/chat_session.go` `transition(to, from)`).**
`killed` / `stopped` / `error` are terminal (`isTerminal`) and never left: a late stdout
line after `stop`, a `user_input`, or a hook waiter woken by `failPendingHooks` cannot
mark a dead process `active` again. `setStatus(st)` is `transition(st, "")`;
`awaitHookDecision` restores the pre-hook status with `transition(prev, stWaitingHook)`,
so only while the status is still `waiting_hook`. Memory and the `sessions` row are
written together under `s.mu`, and `create` inserts the row with the status the session
has after `spawn` (`active`, not a `starting` nothing updated). `DELETE` writes the row
directly only when no live session exists. `stInterrupted` and `spawn`'s `resumeID` are
declared but unused (no caller) — left as they are.

**`term/` (Phase 95) — the server-side terminal, and it owns no state.** This is the
package that lets a browser have a shell, and the two rules that shape it are worth
reading before you touch any of it:

- **Attach, never spawn a bare shell.** Every terminal handed out is `tmux attach`
  against a named session, so the session outlives every client and a dropped
  connection loses nothing. Same "attach means attach" rule the desktop follows
  (`docs/DECISIONS.md`, 2026-08-23).
- **tmux is the truth.** There is no session table here. A session exists because
  tmux says so, and its identity is its tmux name, not an id the daemon mints. That
  is what lets a desktop and a browser see one reality (`docs/DECISIONS.md` Q1).

The consequence people expect to find and do not: **no fan-out, no ring buffer, no
shared state.** Several clients on one session is tmux's own multi-client case, so each
WebSocket simply owns one `tmux attach` process and tmux does the mirroring. The
`workspace` package's `KindTerminal` constant is reserved and deliberately unimplemented
— PTY bytes must never enter that package's append-only SQLite event log.

When the PTY ends (the session was killed, or tmux detached this client) `attach.go`
sends `{"type":"exit"}` **and then a close frame with 1000**. Without that frame the
browser saw 1006, the same code as a dropped network — found live 2026-10-05.

The four REST ops (list/create/rename/kill) are **huma operations** (`term/huma.go`,
`RegisterHuma`; ids `term-list|create|rename|kill`), so they are in the generated OpenAPI
and `sdk-gen/ci-check.mjs` guards them. Auth is ONE point: `api/huma.go` `bearerMiddleware`
accepts the shared token or a device token (`tokenOK`), then `opScopes` requires
`shell:attach` of a device (the owner token bypasses scopes). Statuses: no/unknown token
401, device without the grant 403, create 201, name clash 409. The token is read from
the `Authorization` header only — no query-string token on these ops (that stays on the
raw attach/events WebSockets, which are out of OpenAPI; WS is described by `asyncapi.json`).
**Body caveat:** huma rejects unknown fields and a missing body by default, but the old raw
handlers ignored both (the browser also sends `pane_id`/`cmd`). So the create/rename bodies
are **pointer** `Body` fields (nil = defaults; huma v2.38 ignores `required:"false"` on a
non-pointer Body and 400s an empty POST) with `additionalProperties:"true"` — do not
tighten them, 422s would break the page and web clients. Pinned by `TestCreateEmptyBodyIsAccepted` (empty create → 201 with defaults) and `TestRenameEmptyBodyIs400` (empty rename reaches the handler and fails name validation, not 422) in `internal/term/service_test.go`. The other term routes (feed, events, history, webapp, ...)
are still raw `gate`-guarded handlers; `service.go`'s `gate` **fails closed** (a Service with
neither shared token nor scope resolver rejects everything), unlike the workspace subsystem's
"no auth configured => open".

**Files and Logs ops are scoped too.** `opScopes` also maps `files-list|read|download` →
`files:read`, `files-upload|delete|mkdir|rename|copy|archive|unzip` → `files:write`, and
`logs-list|read|stream` → `insights:read` (logs reuse it, like `/api/v2/logs/daemon`; no
logs scope exists). A narrowed device gets 403 `missing scope: <s>`; the owner token and
default "all" devices are unaffected. Pinned by `internal/api/files_logs_scope_test.go`
(narrowed device → 403 on all 13 ops with the seeded file untouched; `files:read` device reads
but cannot write; "all" device passes), using `pairDevice`/`termDo` from `term_test.go`.
The Go change needs a blob rebake from CI.

**`auth.ScopeShellAttach` is not in `AllScopes`, and that is the security design, not an
oversight.** `ParseScopes` fails open to `AllScopes` for `""`, `"all"` and anything
malformed, so every scope in that list is reachable by a device nobody ever restricted.
A leaked device token must not become a shell over the internet, so this one grant is
only ever held by a device whose stored scopes name it explicitly — which also means
every phone paired before Phase 95 keeps working and none of them gained a terminal.
`GrantableScopes` (what `ValidScope` reads) is the union; `AllScopes` (what the
fail-open default reads) is not. Keeping those two lists apart is the whole mechanism,
and `NormalizeScopes` will not collapse a list containing an opt-in scope to `"all"`.

`pty_linux.go` opens `/dev/ptmx` directly through `golang.org/x/sys/unix` rather than
pulling in `creack/pty`. Not style: a new dependency means new `go.sum` lines, and this
repo has no Go toolchain on the dev box (Rule #17) — `x/sys` was already in the module
graph via gopsutil. The ioctl numbers are asm-generic, identical on the only two targets
that ship. `pty_other.go` is a stub so the package still builds on a mac or Windows dev
box. Every tmux call is an argv array (Rule #3) and targets use tmux's `=name` exact-match
prefix, so killing `api` can never hit `api-staging`. The tests inject a fake runner —
the CI `go` job's ubuntu image has no tmux, and a test that shelled out to a real
multiplexer would be a flake generator anyway.

**Rule #1 is absolute here**: a PTY carries the user's shell content. Nothing in this
package logs bytes — the attach/detach lines carry the session name, two byte COUNTS and
a duration. `meta.go` reads `~/.ymux/session-meta.json` (the CLI owns writing it; the
daemon never writes, so there is no second writer racing the CLI's atomic tmp+rename) and
joins labels on with the `label > auto_name > claude_title > raw name` precedence.

**`term/hookreg.go` + `hookdispatch.go` (Phase 100, WEB-DESIGN B2) — the one piece of
state, and why it is allowed.** A session created through `POST /api/v2/term/sessions`
gets three SESSION-scoped variables (`tmux new-session -e`, which beat the desktop's
`set-environment -g`): `YMUX_SOCKET_ADDR` (the daemon's hook listener),
`YMUX_TUNNEL_TOKEN` (32 random bytes, the HMAC key) and `YMUX_PANE_ID` (`term_<16 hex>`).
(Chat `spawnEnv` likewise sets only the `YMUX_*` trio; the `WINMUX_*` duplicates are gone.)
So `ymux claude-hook` in that session dials the **daemon**, not the desktop. The
`HookRegistry` remembers token → session (in memory, keyed by name, following
rename/kill and pruned against every `list`) and is term's `core.HookResolver`. It is
the only state in a package whose rule is "tmux is the truth", kept as thin as possible:
a daemon restart starts it empty, which is accepted (DECISIONS 2026-10-04) because under
systemd a restart kills a daemon-started tmux server anyway, and a surviving session
falls back to `last.env` (the desktop) exactly as before.
- **That pruning trusts `Tmux.List()` completely** — an empty list empties the registry.
  `List()` therefore uses a TAB-separated `-F` template. It used `\x1f` until 2.4.2, and
  tmux 3.4 escapes a non-printable byte to the literal text `\037`, so on a real box every
  list was `[]` and each list call (the diagnostic page lists on load) silently cut every
  browser session's hooks (`auth denied: unknown-session`). A test pins "no control byte
  but TAB in `listFormat`"; `ValidName` rejects control characters, so a name cannot hold
  a tab, and `SplitN(…, 5)` keeps a tab inside the path.
- `new-session -e` needs **tmux ≥ 3.2**; `SupportsSessionEnv` asks `tmux -V` and caches
  the answer for the run — **a real answer only**. A `tmux -V` that fails (timeout, fork
  error) reads as unsupported for that one call and is asked again on the next, so a
  transient failure no longer switches hooks off until restart.
  Older, or no listener address → the session is created exactly as before, no hooks.
- `hookdispatch.go` is the daemon's counterpart of the desktop's `feed.push` arms,
  folding each hook into the pane's `agent.Run` + `agent.BriefEntry` (the Phase-99 port):
  `pre-tool-use`/`notification` → `ApplyHook`; `user-prompt-submit` → turn start + clipped
  prompt; `stop` → `RecordTurn` + `BriefFromStop`; `stop-failure` → `StateFailed` (timer cleared, NO `RecordTurn`, state-only: early passive return like `notification`); `session-end` → run reset (seq+1) +
  `session_ended`. A `session-end` naming another Claude session (`agent.SessionEndIsOurs`,
  the same rule as `session_end_is_ours` in `lib.rs`) returns `passive` and changes nothing.
  Notification type `tool_running` never sends a web notification. A hook whose `pane_id` or `tmux_session` is not the matched session's
  is denied. A permission request meets the **Block rules** first, then the session's
  **policy** (Phase 101, below).
  `ping` and `context.inject` (below) answer; any other method is a JSON-RPC error.
- `Snapshot()` is the test-facing form of the state; the events socket's `hello` is the
  served one.
- Rule #8: tokens never logged. Rule #1: hook logs carry pane id, subkind, state and
  seq — never the prompt, the reply or tool input.

**`term/feed.go` + `events.go` (Phase 101, WEB-DESIGN B3) — the feed, the gate, the
live channel.** `feedPush` now does what the desktop's `feed.push` does after folding:
- **Block rules first (2.20.0, DECISIONS 2026-11-09).** A `permission_request` +
  `pre-tool-use` for `Bash` that matches `agent.BlockedBy` (the built-ins + the settings
  document's `hooks.custom_block`) is denied under **every** policy: `{"decision":"deny",
  "policy":"block"}`, no wait, and a passive `policy-block` audit card (`⛔ Blocked: Bash`,
  the desktop's `push_policy_audit`). Fail-safe: the built-ins live in the binary, and
  `hooks.policy_enabled` is deliberately not read, because off would mean allow under
  `none`. The desktop's `custom_block` is a separate document and does not reach here.
- **Policy per session** (`hookEntry.policy`, DECISIONS 2026-10-05): `none` — the default,
  set at create (`{"policy":"gate"}` to change it) or later with
  `POST /api/v2/term/sessions/{name}/policy` — answers a permission request `allow` at
  once and makes **no card**, as the desktop's Auto does. `gate` makes a blocking card and
  waits for a decision: `wait_timeout_seconds` default 120, clamped 1–600; timeout →
  `"timeout"` (the CLI denies); killing or losing the session → `deny` (that session's own
  gates only, see `replace_pane` below). The wait runs
  with **no lock held** — `feedPush` copies what it needs under `r.mu` and releases it.
- **Cards** follow the desktop's rules: `user-prompt-submit` and `notification` never make
  one; the lifecycle subkinds (`stop`, `session-*`, `post-tool-use`, `subagent-stop`,
  `pre-compact`) are humanized, and a stop with a non-degraded brief shows `ask · rec`
  (else `delta`), clipped to 160. Text is rendered in **both languages at creation** and
  each subscriber gets its own (`?lang=he`), because there is no settings store to read
  one language from. `feedStore` keeps the last 50 in memory; the browser keeps history
  (IndexedDB, Phase C). The cap **never evicts a card that is still pending** (it skips
  them, so the list can exceed 50 by the number of open gates) — an evicted one could not
  be denied when its session died.
- **`feedStore.decide` is the single transition out of `pending`** — the twin of the
  desktop's `decide_feed`, keep them the same. (1) The decision must be `allow`, `deny`
  or `timeout`; anything else changes nothing (`decideInvalid`). (2) It applies only
  while the card's `State` is `pending` → `allowed` / `denied` / `timedout`, and hands the
  waiter the decision. (3) A later decision is a no-op (`decideNotPending`): the state is
  not rewritten, the waiter hears nothing more, no `feed:item-resolved` goes out. (4) No
  card with that id → `decideUnknown`. The card's `State` is the only record — the
  decision channel lives on the card (`feedEntry.ch`), there is no separate pending map.
  **Clients may send only `allow` / `deny`** (`clientDecision`), on the events socket and
  REST alike; `timeout` is the daemon's own timer. REST answers 200, **409 already
  decided**, 404 unknown id, 400 bad decision; the socket ignores a bad frame (one Warn).
- **`GET /api/v2/events`** — one WebSocket for the box, same gate as the terminal
  (owner token or explicit `shell:attach`). First frame `hello` = the hydration the
  desktop does with `pane_agent_states` / `pane_briefs` / the feed list, plus each pane's
  session and policy. Then `feed:item-added`, `feed:item-resolved`, `pane:agent-run`,
  `pane:brief` — the desktop's event names and JSON, wrapped `{"type","data"}`. Client →
  server: `{"type":"feed.decide","request_id","decision"}`; the same as REST is
  `POST /api/v2/feed/{request_id}/decide`. The subscriber is registered before the
  snapshot is taken (an event can arrive twice, never zero times — clients dedupe by
  seq / request_id), and one that falls 256 frames behind is **dropped, not waited for**:
  it reconnects and re-hydrates. Lock order is hub → feed, never the reverse.
- **`api` `hooks/forward` drops `term_` panes.** The CLI forwards every gated or blocked pre-tool-use to it (Auto calls stay local since 2026-12-10)
  regardless of where the RPC went; for a browser session that made a second, dead card
  on the phone (FOLLOWUPS P2, closed).
- These routes are raw stdlib handlers, so they are not in the OpenAPI spec (only the four
  session ops above are).

**`term/verbs.go` + `notes.go` + `ports.go` (Phase 102, WEB-DESIGN B4) — the small
verbs.** `DispatchHook` falls through to `verb()` for the desktop's `dispatch()` arms a
CLI inside a browser session can call, each answering the JSON the CLI expects and
announcing the desktop's event on the events socket:
- `set-status` → `pane:status` {pane_id, text}; **only for the caller's own pane** (the
  feed.push defense). The text is in `hello.pane_status`.
- `notify` → `notification:new` with the desktop's `NotificationItem` plus `session`.
  In memory, capped at 200 (the desktop's list is unbounded — a leak on a daemon that
  runs for months). `DELETE /api/v2/notifications` clears → `notifications:cleared`.
- `note-add/list/update/done/delete` → `notes:changed` (no data; clients re-list). The
  desktop's `Note` JSON and `n_<hex>_<hex>` ids, in `<data dir>/notes.json`, tmp + fsync
  + rename (Rule #7); a file that will not parse is **moved aside, never overwritten**.
  `tag` is a `json.RawMessage` on purpose: `null` must mean "clear", and a pointer field
  would collapse it into "absent". REST for the UI: `GET/POST /api/v2/notes`,
  `PATCH/DELETE /api/v2/notes/{id}`.
- **Ports: the daemon detects them itself** (Yossi, 2026-10-05) — nobody starts a
  `ymux port-watch` for a browser. `ports.go` is `cli/src/port_watch.rs` ported with its
  test vectors: `/proc/net/tcp{,6}` once a second, parsed only when the raw bodies
  changed, LISTEN + loopback/bind-any only, ≥1024, not 22, not `YMUX_PORTFORWARD_EXCLUDE`,
  and never the daemon's own API or hook-listener port. Events `port-detected` {addr,
  remote_port, family} / `port-undetected` {remote_port} — the desktop's, minus
  workspace_id; `hello.ports` is the current set. The set is keyed per family + address
  but `port-undetected` names only the number (and clients key on it), so it is sent
  **only when the port's last record goes** — a v4 close with the v6 listener still up
  announces nothing. A `port.opened`/`port.closed` RPC lands in the same set, through the
  scan's own filter (`reportable`: a privileged, excluded or daemon-own port answers
  `{ok, detected:false}` and is not recorded). The scan stays the truth: an RPC entry it
  does not see goes at the next diff, since a watcher that dies never sends
  `port.closed`. Detection only — v1 forwards nothing.
- Wiring: `main.go` calls `SetDataDir` and `StartPortWatch` after `hooks.Start`, so the
  listener's port is known before the first scan.

**`term/webws.go` + `layout.go` + `agentverbs.go` (Phase 103, WEB-DESIGN B5) — the
browser's workspaces and agent automation.**
- **Where they live (DECISIONS 2026-10-05):** `<data dir>/web-workspaces.json`, owned by
  term — not `internal/workspace`'s SQLite. The verbs that change a layout run here, and
  writing into a sibling subsystem's store would break the import rule; and every field
  added to the huma-described `Workspace` there is an SDK regeneration for the phone.
  Shape `{id, name, version, layout, tabs_mode, intent, is_project_root}` — the desktop's
  workspaces.json fields. REST: `GET/POST /api/v2/web/workspaces`,
  `GET/PUT/DELETE /api/v2/web/workspaces/{id}`. **PUT carries `version`**; a stale one gets
  **409 with the current document** (last-writer-wins with a guard, no CRDT — §10).
  Every change → `workspaces:changed` {workspace_id, version}.
- **Layout is the desktop's `LayoutNode` JSON, stored opaque.** `layout.go` handles it as
  generic maps so unknown fields (connection, color, a field added next year) survive a
  daemon-side edit. Only three operations exist: find a leaf, split a leaf (the
  desktop's `split_pane_in`: `{first: leaf, second: new, ratio 0.5}`, `sp_<hex>_<hex>`
  ids), set/clear a leaf's title or annotation. Everything else is the browser's (§4).
- **The tree (Phase 115, F1).** A row's `meta` is an opaque JSON object of the desktop's
  tree fields (parent_id, cwd, is_folder, sort_order, group_id, colour…); POST accepts
  the whole row (name, layout, meta, intent, is_project_root, tabs_mode), PUT replaces
  `meta` when given and keeps it when absent, and both reject a non-object. The browser
  owns the semantics (`frontend-lib.md` § the workspace tree). The file also holds
  `groups` (an opaque array) + `groups_version`: `GET/PUT /api/v2/web/groups`, 409 with
  the current document on a stale version. **`migrateFlat`** runs at load: a pre-F1 row
  (a layout, no meta) gets a header of the same name and becomes its child — same id,
  name and layout, so its tmux sessions and the restore hints still match; saved once.
- **`gitprobe.go`** — `POST /api/v2/web/git/worktrees {path}`: `git -C <path> worktree
  list --porcelain` as an argv (Rule #3), 10 s timeout, `GIT_TERMINAL_PROMPT=0`. 400 for
  an empty or relative path (`~` expands), 404 "directory not found on the host" (the
  probe's only hard error), else 200 `{ok, worktrees, error}` — git's own fatal line when
  not a repo. `parseWorktreePorcelain` is worktrees.rs's parser. Behind `gate`.
- **A pane is a tmux session.** Its leaf's `pane_id` is the session's hook pane id
  (`term_<hex>`); `POST /api/v2/term/sessions` takes `workspace_id` (must exist) and
  answers `pane_id`. `hookEntry.workspaceID` is the membership.
- **Agent verbs** (`agentVerb`, after B4's `verb` in `DispatchHook`): `tree` (defaults to
  the caller's workspace; `null` when none), `ui.tree`, `split`/`action.split`,
  `send`/`send-key`/`action.send_keys`, `set-pane-title`/`set-pane-annotation`,
  `pane.scrollback`. Rules decided for the daemon (Yossi): **send and the title verbs only
  reach the caller itself or panes of its own workspace** (the desktop has no fence);
  **`pane.scrollback` stays the desktop's error stub**, text identical (Rule #1).
  `send` goes through `Tmux.SendBytes` = `send-keys -t =name: -H <hex bytes>` — exact
  bytes, no key parsing, chunked; the trailing `:` makes it a PANE target (a bare
  `=name` is rejected by pane commands — verified on tmux 3.4).
- **`split` creates the session itself** (the desktop leaves that to its frontend; a
  browser may not be connected): same workspace, same policy, the source pane's
  `pane_current_path`, via `spawnSession` — the one place a session is born, shared with
  the create route. A session that could not get hook routing is killed rather than left
  unaddressable, and a layout write that fails kills the new session too. The reply adds
  `pane_id` + `session` to the desktop's `{ok, workspace_id, split_from}`.
- `writeFileAtomic` / `loadJSON` here are shared with `notes.go` (tmp + fsync + rename;
  an unparsable file is moved aside, never overwritten).

**`term/history.go` (Phase 104, WEB-DESIGN §4.2 / B6) — session history.** Reads, never
writes, the CLI's `session-meta.json` (which now keeps ended rows with `ended_at` + `cwd`,
see the CLI vault page) and Claude Code's transcripts:
- `GET /api/v2/term/history` — rows with `ended_at` AND a `claude_session_id`, newest
  first, minus any whose tmux name is live again (the CLI may not have re-pruned yet).
  Optional `q` / `branch` / `model` / `offset` / `limit` search and page it (2.21.0, see
  "History search" below). No client calls this route yet.
- `GET /api/v2/claude/sessions/{id}/transcript?offset=&limit=` — a Claude UUID is found by globbing
  `~/.claude/projects/*/<id>.jsonl`, so the cwd is not needed. The id must be a **UUID
  before it touches a path**. If that file is absent, a Grok id that is one shell token
  (`safeGrokID`, no leading `-` or `_`) is read from `~/.grok/sessions/*/<id>/updates.jsonl`.
  Claude wins when both exist. Grok turns merge consecutive `user_message_chunk` /
  `agent_message_chunk` text; a `tool_call` is one `{role:"tool"}` marker. Thinking and
  tool results are left out. Claude turns stay the user's prompts, Claude's text and
  one tool marker; tool results, thinking, sidechain and `isMeta` lines are left out.
  Page default 200, max 1000. **Rule #1: logs carry the id, byte count and turn count only.**
- `POST /api/v2/term/history/{name}/resume` {workspace_id?, policy?} — `spawnSession`
  with a command: `tmux new-session … -- <bin> --resume <id>` (argv, no shell
  — `Tmux.Create` takes an optional `cmd`, verified on tmux 3.4 that `$(id)` arrives
  literally). The binary is `grok` only when a Grok transcript exists for that id and a
  Claude one does not. A UUID with neither file still resumes Claude. Any other id
  without a Grok file is 404, so a forged id never reaches the argv. The row's own name
  is reused when free, so the CLI's next prune flips it back to live; else a name is
  minted. Hibernation resume stays Claude. `claude` / `grok` are resolved to an absolute
  path by the daemon (its PATH was augmented at start), so the tmux server's PATH does
  not matter.

**Caller-chosen pane ids (Phase 109, 2.10.0).** `POST /api/v2/term/sessions` takes an
optional `pane_id`; `spawnSession` passes it to `mint`, so the session's
`YMUX_PANE_ID` (and every hook it reports) is the browser layout leaf's own id instead of
a minted `term_<hex>`. `ValidPaneID`: 1–64 of `[A-Za-z0-9_-]` (it lands in an env var
and in hook payloads), else 400; an id a live session already carries → 409. Agent
splits and resumes still mint.

**Hook routing survives a restart (Phase 111, 2.12.0, `term/recover.go` + `hooks.Start`).**
The registry is in memory, so a restart (every add-on update) used to leave browser sessions
running with dead hooks — refused as unknown, no light, feed or gate. Two halves fix it:
`hooks.Start(portFile, …)` re-binds the port recorded in `<data dir>/hook-port` (0600) before
falling back to an ephemeral one — `YMUX_SOCKET_ADDR` is frozen in the environment of every
process already running in a session, claude included, so a new port would orphan them all.
Then `Service.RecoverHooks()` (main.go, after `SetDataDir`) reads each tmux session's own
environment (`Tmux.Environment` = `show-environment`): a session whose `YMUX_SOCKET_ADDR`
is this listener, with a 64-hex token and a valid pane id not already registered, is added
back with `YMUX_POLICY` (written at create, and by `SetPolicy` via `set-environment`) and
`YMUX_WORKSPACE_ID` (dropped if that workspace is gone). **Desktop sessions carry the same
variable names pointed at the desktop's tunnel and are never claimed.** No new store and no
token on disk: tmux already holds it for the hook processes; the env is never logged (only
counts). Sessions created before 2.12.0 recover with policy `none`. Tests: `term/recover_test.go`, `hooks/port_test.go`; every test that
starts the listener passes `""` as the port file (ephemeral, nothing recorded).

**Session argv (Phase 110, 2.11.0).** The create body also takes `cmd` — an argv the
session runs instead of a shell (a browser pane opened in "claude" mode). `sessionArgv`
bounds it (≤ 32 args, ≤ 4096 bytes each, no NUL, non-empty argv[0]) and resolves a bare
`claude` to the daemon's absolute path; it lands after `--` in `tmux new-session`, never
in a shell (Rule #3).

**Browser-pairing approve validates scopes (Phase 113, 2.13.0).**
`POST /api/pairing/requests/{id}/approve` used to store the request's `scopes` list
verbatim; it now goes through `auth.NormalizeScopes` like `PUT /api/v2/devices/{id}/scopes`
(unknown names dropped, duplicates collapsed, an ordinary full set folded to "all").

**Insights auth (Phase 110).** The Insights routes (legacy `/current` … and
`/api/v2/insights/*`) were behind `auth.Bearer` — the shared token only — so a device's
`insights:read` grant existed but nothing honored it, and the browser's Monitor got 401.
`Server.insightsAuth` now lets the shared token through as before, and a valid device
token holding `insights:read` for **GET only**; docker actions and hygiene/kill (POSTs)
stay owner-only (WEB-DESIGN §7). Workspace routes still use `auth.Bearer`.

**Gate card text fallback (Phase 110).** `cardText` normally leaves a `pre-tool-use`
card alone — the CLI's title IS the approval prompt. But the CLI derives that title from
`payload.command` / `payload.tool`, while Claude Code sends `tool_name` + `tool_input`,
so it falls back to `agent: pre-tool-use` with the raw hook JSON as the summary (seen
live in the browser). Exactly that fallback is now humanized (`Claude wants to run: Bash`
/ the command); a title the CLI did derive is kept.

The text now comes from `gateText` (`term/feed.go`), for every `pre-tool-use` card. A
fallback title (`agent: ` prefix, or `(no title)` from `addCard`) is humanized when the
payload has a `tool_name`, else it becomes `Claude wants to use a tool` (he `Claude רוצה
להשתמש בכלי`) with the clipped `tool_input.command` as summary. A derived title keeps,
but a summary starting with `{` (the CLI's raw-JSON fallback) is replaced by that command.
A nil payload (bad JSON) follows the same rules.

The CLI's `derive_hook_title`/`derive_hook_summary` now read `tool_name` / `tool_input`
too (title ``Allow `Bash` ?``, summary = command/file_path/path/pattern/url clipped to
100), so the fallback title path only fires for payloads with no `tool_name`.

**`term/webapp.go` (Phase 108, WEB-DESIGN C4) — the daemon serves the web bundle.**
`SetWebRoot(dataDir)` (main.go) points it at `<data dir>/www/current` — a directory or a
symlink to `www/<version>/`, holding the desktop's own vite build. Nothing here uploads or
versions it: the Phase D add-on will write it; until then it is copied by hand from the
ci-windows `ymux-web` artifact.
- `GET /` serves `current/index.html` (`Cache-Control: no-cache`, the app CSP:
  `'self'` scripts, `connect-src 'self' ws: wss:`, `frame-ancestors 'none'`) when it
  exists, **and the diagnostic page otherwise** — a box without a bundle is unchanged.
  `/diag` is always the diagnostic page.
- `GET /assets/{file...}` (immutable, a year — vite hashes those names) and
  `GET /fonts/{file...}` (a day). A name containing `..`, `\` or a leading-dot segment is
  a 404 before any stat.
- Phase 114 (the PWA): `GET /icons/{file...}` (a day), and `GET /sw.js` +
  `GET /manifest.webmanifest` (`handleWebTopFile`, `no-cache` — the browser re-checks the
  worker itself and a cached copy would pin the previous one; the manifest gets
  `application/manifest+json`, which Go's MIME table lacks). The CSP adds
  `worker-src 'self'; manifest-src 'self'`. All 404 without a bundle.
- **No `/{path...}` catch-all, on purpose:** the shared mux carries method-less `/api/...`
  patterns, and a method-qualified catch-all beside them is a registration-time conflict
  panic in Go 1.22 routing.
- Public, like the diagnostic page: static code, no secrets, and the app's login screen is
  how a browser gets a token in the first place.

**`webpush/` + `term/webpush.go` (Phase 114, WEB-DESIGN E, 2.14.0) — notifications for the
browser app, also when it is closed.** Yossi 2026-10-06 chose real Web Push over
"notifications only while open", knowing it means the daemon POSTs to the browser's push
service (FCM for Chrome, autopush, Apple). That service sees the endpoint, size and timing;
the content is encrypted for the subscribing browser only. `internal/push` (the phone's
own WebSocket) is untouched.
- `webpush.go` is the protocol, stdlib only: `LoadOrCreateKeys` (`<data>/vapid.pem`, P-256,
  0600 — a new key orphans every subscription), `encrypt` (RFC 8291 key schedule over
  `crypto/hkdf`, one aes128gcm record, pinned to the RFC's Appendix A vector byte for
  byte), `authorization` (an ES256 JWT for the endpoint's origin, 12 h), `Send` (TTL /
  Urgency / Topic headers, returns the service's status; a non-2xx also returns an error
  carrying the service's own reason — first line, printable ASCII, 160 bytes, any 40+ char
  run masked so nothing token-shaped is logged). `MaxPayload` is 3993 bytes.
- `store.go` is `<data>/webpush.json`: `{device_id, lang, subscription, created_ms}`,
  upsert by endpoint, at most 64 records, tmp + rename, 0600.
- Routes (behind `term.gate`, so `shell:attach`): `GET /api/v2/webpush/key`,
  `POST` / `DELETE /api/v2/webpush/subscriptions` (PushSubscription JSON + `lang`; a
  caller removes only its own record), `POST /api/v2/webpush/test` (one notification to
  the caller's own browsers). 503 when the key could not be loaded. The owner token's
  records belong to `"owner"`.
- What notifies: a **gate** card (blocking; Approve/Deny in the notification — the
  service worker answers via `feed/{id}/decide`), Claude's own **Notification** hook
  (`attention`; `idle_prompt` skipped, the stop already said it) and a **stop** card
  (`done`). Fired from `addCard` / `feedPush` through `HookRegistry.notify`, sent from a
  goroutine — a hook never waits on the network. Gate: TTL 10 min, urgency high, Topic
  = request id; done collapses per pane. Text is rendered per record's language, with
  the session's browser-workspace name appended to the title.
- Before every send the device must still be active with `shell:attach`
  (`chat.ActiveDeviceScopes`); otherwise, or on a 404/410 from the push service, the
  record is dropped. `main.go` wires it with `SetWebPush` **before** `hooks.Start`, so
  `notify` is set before any hook can read it.
- Logs: kind, device, status, the push service's HOST and its `reason` — never the endpoint
  or the card text (Rule #1). The status decides the branch; `err` with code 0 is a
  transport failure.

**`term/settings.go` (Phase 108, WEB-DESIGN C4) — the browser's settings.** Decided
2026-10-05: one document on the daemon, shared by every browser. `GET /api/v2/settings` →
`{version, settings}` (`settings` is `null` before the first save); `PUT` with
`{version, settings}` replaces it when `version` matches, else **409 with the current
document** (the web-workspaces guard). The document is the desktop's `Settings` JSON
stored **opaque** — it must be a JSON object, ≤ 256 KB, and a new setting needs no Go
change. The daemon reads exactly three fields, for its own hooks (`parseHookRules`, once per
write): `brief.inject_context`, `hooks.custom_block` and `daemon.hibernate_idle_minutes`
(2.22.0; anything but a whole number > 0 is 0 = off, clamped to one week). A value of the wrong type costs
only itself (encoding/json skips it and fills the rest; one Warn, field and type only);
only a JSON `false` turns injection off. `<data dir>/web-settings.json`, compact, tmp + fsync + rename.
Each save publishes `settings:changed` `{version, settings}` on the events socket (the
WebBackend unwraps it into the desktop's bare-`Settings` payload). Logs carry the version
and byte count only.

**`term/hibernate.go` (2.22.0, Orca idea #8) — hibernate idle agents.** Frees RAM on a
crowded box. OFF by default; `daemon.hibernate_idle_minutes` in the settings document
turns it on. Only sessions in the registry (browser-created, hooks routed to the daemon)
are candidates: the daemon sees no hooks from a desktop session, so it cannot judge it idle.
- **The tick** (`StartHibernation`, every 10 s; no tmux call when off and nothing is
  hibernated) lists tmux once. `hibernateScan` wakes a hibernated pane whose session has an
  attached client, and picks a pane that passes `idleEnough`: state `done` or `needs-input`,
  no turn in flight, the state AND the last hook (`hookEntry.lastHook`, stamped by every
  `DispatchHook`) older than N minutes, no attached client, no pending gate card (checked by
  owner entry, `pendingFor(e)`, outside `r.mu`).
- **Guards before the stop**, each logged once per reason, then a 5-minute hold: a UUID
  `claude_session_id` (the hooks' `run.SessionID`, else session-meta); the pane's own process
  (`pane_pid`) IS claude (comm or argv[0]) — claude under a shell is skipped, because a
  resume would have to type into that shell; claude has no child process (`/proc/*/stat`
  ppid scan — an MCP server or a background job blocks it).
- **The stop**: `set-option -p remain-on-exit on` on the tmux pane (`%N`, never the session
  name), then up to three Ctrl-C presses (`send-keys -H 03`), SIGTERM after 10 s, SIGKILL
  after 5 more. Each signal goes to the claude pid only, and only while pid + start time
  still name that claude. A hook during the presses aborts and unsets `remain-on-exit`. The
  Info line carries pane, session, `rss_kb` and how it stopped.
- **The resume** (`wake`): `respawn-pane -t %N [-c cwd] -- <claude> --resume <id>` —
  `resumeArgv`, shared with `handleResume`. No `-k`, so tmux refuses a live pane and a
  resume never kills anything. A pane that is gone, moved or alive drops the record and is
  not touched. Triggers: `handleAttach` (before the upgrade), the agent `send` / `send-key`
  verbs (the reply adds `resumed`), and the tick's attached-client check (a desktop or a
  plain `tmux attach`). A per-pane lock serializes stop and resume.
- **State**: `hookEntry.hib`, persisted to `<data dir>/hibernated.json` (atomic) keyed by
  hook pane id; `LoadHibernated` (main.go, after `RecoverHooks`) keeps a record only when the
  `%N` pane still belongs to that session and is dead. Clients see `panes[*].hibernated` +
  `hibernated_since` in the hello, `Snapshot().Hibernated`, and the `pane:hibernated` event
  `{pane_id, session, hibernated, since_ms, rss_kb}`.
- Known edges: a draft typed in claude's input box is lost to the Ctrl-C; the exit fires
  `session-end`, so the light goes dark and the context record gets a `closed` line; bytes
  from a `send` reach the new claude through the tty buffer while it starts. Tests:
  `term/hibernate_test.go` (fake tmux, fake `/proc`).

**`term/page.go` + `page.html` (Phase 97) — the diagnostic page, and it is the only
client this stack has.** A single embedded HTML file that walks the whole Phase 95 + 96
flow: request access → match the 6-digit code → approve in ymux → list tmux sessions →
attach a real terminal on xterm.js. It exists because both phases are unverified live
(Rule #14) and the alternative was answering "does the PTY work" by hand with
`websocat`.

Three decisions in it worth not undoing:

- **Embedded in the binary**, because a debugging tool with its own delivery mechanism
  is one you cannot use when delivery is what broke. This is **not** an answer to Q2
  (how the real web bundle ships) — a few KB of diagnostics and a 3 MB app are different
  questions. (Q2 was decided 2026-10-05 as the `ymux-web` add-on; the serving half is
  `webapp.go` below.)
- **xterm.js from a CDN, not embedded.** The committed server blobs are ~13 MB each and
  every rebake writes both into git history; +600 KB per rebake to save one CDN fetch is
  the wrong trade here. The page says so plainly when the CDN is blocked instead of
  showing an empty box. Since 2.4.2 it is the app's own packages (`@xterm/xterm` 6.0.0 +
  `@xterm/addon-fit` 0.11.0) from **jsdelivr, SRI-pinned**, and `page.go`'s CSP allows
  exactly `cdn.jsdelivr.net`. The original cdnjs URLs (xterm 5.3.0, xterm-addon-fit 0.8.0)
  were 404s — cdnjs has no fit addon at all — so before that the page never rendered a
  terminal. Bumping a package means a new URL **and** a new `integrity` hash.
  Two layout traps, both fixed in 2.4.2 and commented in place: xterm parks its
  char-measure span at `left:-9999em`, which in this `dir="rtl"` document made the page
  scroll 130,000 px sideways (`#termWrap` clips it); and the font is an explicit stack,
  because a bare `monospace` resolved to a proportional face in a stock headless Chrome.
- **`GET /{$}`, not `GET /`.** Exact-match for the root, so an unknown path still 404s.
  A catch-all that silently returns HTML is how a typo in an API path becomes an hour of
  confusion. `page_test.go` asserts it.

`POST /diag/log` is the other half of the point: **half the steps in this flow happen in
a browser**, so without a sink the daemon log shows a pairing request and then, minutes
later, a WebSocket, with nothing between. Browser lines land under `SRV:WEB` while the
daemon's own terminal work stays `SRV:TERM`, so the two sides of the story can be
grepped apart. It cannot require a credential — an unpaired page is exactly when its
lines matter most — so it is bounded instead: 2 KB body, 300-char detail, 120 lines a
minute process-wide (per-process rather than per-IP, because the thing being protected
is one log FILE and rotating source addresses would defeat a per-IP limit). The level is
chosen from a fixed set rather than passed through, and every string is stripped of
control characters: a newline from a browser would otherwise forge a line in the log,
which is how a log stops being evidence.

**The expected first failure is a 403, and the page says so.** A freshly approved
browser holds `"all"`, which does not include `shell:attach`, so listing sessions is
refused until an owner grants it — and there is no UI for that yet. The page detects
exactly that status and prints the `curl` that fixes it. The gate logs every refusal
with a reason (never the token, Rule #8) for the same purpose.

`page.html` is not counted by the vault gate (it hashes `.go`/`.rs`/`.ts`/`.tsx`/`.mjs`),
so the guard that it stays in step with the handlers is
`TestPageReferencesTheRoutesItCalls` — a renamed route would otherwise break the page
silently, since nothing else links the two.

**`desktop/` (Phase 96) — the direction that did not exist.** Until this package,
the daemon never dialled the desktop: every desktop→daemon call is a `curl` the
DESKTOP opens on an SSH exec channel (`pairing.rs::daemon_curl`), and the daemon's
only tunnel-facing code is a LISTENER (`chat/chat_hookrpc.go`) the CLI dials inbound.
Anyone reasoning about this system will assume the server can push; it cannot, and
this package is the narrow exception.

It speaks **exactly what the Linux CLI speaks** — same endpoint, same HMAC
challenge-response, same newline-delimited JSON-RPC — so it inherits an
already-deployed server side instead of adding a protocol. The Rust counterparts are
`cli/src/main.rs::perform_handshake` (the client half it mirrors) and
`crates/ymux-tunnel/src/lib.rs` (the server half it talks to). The desktop now
OPENS with `YMUX`; the client still mirrors whichever tag it is addressed in and
accepts either in the verdict, so a pre-flip desktop works unchanged. The tests run a Go implementation of the server half written
from the wire spec, so a drift in either direction fails in CI rather than on a box
where the only symptom is "the approval card never appears".

`Discover` reads `~/.ymux/run/last.env` — and for this caller the FILE is the primary
source, not the fallback it is for the CLI: the daemon is a service started
independently of any SSH session, so it never inherits `YMUX_SOCKET_ADDR`. It is
re-read on **every** call, never cached, because a reconnect moves the tunnel to a
different port. Rule #8: the token is a password — it is never logged and never put on
the wire, only an HMAC of the server's nonce.

**`chat/chat_browser_pairing.go` (Phase 96) — a browser asks, the desktop approves.**
The mobile flow runs desktop-first (ymux issues a one-shot, the QR carries it, the
phone redeems), which cannot work for a browser on a machine ymux is not running on.
So: the browser POSTs to a public `/api/pairing/request`, the daemon pushes a
**blocking `feed.push`** through `desktop/` — an ordinary ymux Allow/Deny card that
toasts with every panel closed — and on approval the row flips `requested` → `pending`,
after which the **unchanged** `/api/pairing/redeem` finishes the job. A device that
arrived this way is indistinguishable from one a QR produced.

Three things about it are load-bearing:

- **`redeemDevice` matches `status='pending'` only**, so a request nobody approved can
  never be exchanged for a credential. That is the whole security property, and it came
  free from the existing query. `TestRequestedRowCannotBeRedeemed` is its guard.
- **The code is a matching device, not a secret.** Six digits shown on both the browser
  and the card, so a human can tell their own browser from someone else's request
  arriving at the same moment. Authorisation is the owner token, never knowing a code.
- **Approval does not grant a shell.** An approved browser gets the ordinary `"all"`
  grant, which since Phase 95 excludes `auth.ScopeShellAttach`. "Is this browser mine?"
  and "may it run commands on my machine?" are different questions and do not share a
  button; the second is a separate act in the device list.

**`pruneRequests` drops dead one-shots of both kinds**: `requested` rows nobody answered
and `pending` rows (an issued QR, an approved request) nobody redeemed before
`expires_at` — the one-shot's deadline, past which `redeemDevice` refuses the row anyway.
Never `active`: a redeemed device keeps its one-shot's old `expires_at`. It runs on the
two browser-pairing routes and on `GET /api/pairing/devices`, so a QR-only box prunes too.

The request endpoint cannot require a credential, so it is rate-limited per IP with a
global cap on outstanding requests, and it **fails closed with a message** when no
desktop is reachable — a browser left polling a request no human will ever see is
worse than a refusal.

**`hooks/hooks.go`** — the hook-RPC endpoint. Phase 100 moved the protocol here from
chat, because two subsystems now mint hook tokens: it binds an ephemeral localhost port,
reports the address to every resolver that is a `core.AddrSink`, does the challenge
(`ChallengeTag`, mirroring the client's dialect), asks each `core.HookResolver` in turn
whose token produced the HMAC (`chat.SessionManager` for phone sessions, term's
`HookRegistry` for browser-created tmux sessions), and passes the one JSON-RPC request to
the matched `core.HookTarget`. A non-nil `*core.RPCError` goes out as a JSON-RPC `error`
object (code -32000, as the desktop's `rpc_server` does). `main.go` starts it after both
resolvers exist and **no longer only when chat.db opened** — a failed chat store must not
cost browser sessions their hooks. hooks → core, chat → core, term → core: still no
cycle.

**`term/context.go` + `claudesessions.go` (Phase 117, WEB-DESIGN F3) — the browser's
Context Rail and resume picker.** `context.go` ports `context_store.rs` (docs/CONTEXT.md):
one `SessionContext` per Claude session id, fed from `feedPush` AFTER `r.mu` is released
(file I/O) — the first prompt only while empty (≤ 2000 chars), a `turn` line per Stop from
the stop brief (degraded included), a `closed` line per SessionEnd with the payload's
`reason`; goal / done sticky (last non-empty). `ws_id` is the hook entry's browser
workspace, `cwd` the payload's; an empty value never erases a known one. Files
`<data>/context/sessions/<id>.json` (atomic, id `[A-Za-z0-9_-]{1,128}`, a corrupt file is
never overwritten and its session refused, > 30 days pruned at load), log capped at 200,
`version` bumps per write, `context:changed {session_id, ws_id}` on the hub,
`GET /api/v2/context/sessions?ws_id=` newest activity first. `agent/brief.go` gained the
sticky `goal` / `done` keys (`done-when`, `done_when`, `done when` too) — parity with
brief.rs; both are `null` when absent (2.20.0; before, they were left out of the JSON).
**`term/inject.go` (2.20.0) is the injection back into the agent (105.C):** RPC
`context.inject` → `{additional_context}`, a port of `build_injection` /
`injection_for_hook` (`docs/CONTEXT.md`; `testdata/injection.json` pins the text on both
sides). Memory only, inside the CLI's ~300 ms budget. The workspace is the hook entry's
(falling back to the record's `ws_id`), its `Intent` comes from `r.webws`; `pane_id` /
`tmux_session` in the params are not read, because the HMAC already named the session. A
`released` session, `brief.inject_context: false` or any error answers `""` and the hook
fails open. The store is the daemon's own, so a desktop-created session has no record here.
`claudesessions.go` ports `pane_list_claude_sessions`' local path: `GET
/api/v2/claude/sessions?limit=&project_path=` over `~/.claude/projects/*/*.jsonl`, newest
first, each peeked at its first / last 256 KB (cwd, isSidechain, first user line, last
assistant line via `extractTextField`, 80 chars + …); the scope is the transcript's own
`cwd` (trailing `/` ignored), applied before the limit, and a mismatch skips the tail read.
The peek also yields `title` (the latest `summary` / `ai-title` / `custom-title` line),
`git_branch` and `model` (the `message.model` of the assistant lines up to the one with
text; `<synthetic>` dropped), from the lines it reads anyway.
**History search (2.21.0, Orca idea #9, `term/search.go`).** `matchTokens(q, fields…)`
is token-AND, case-insensitive substring — the rule of `matchesQuery` in
`app/src/paletteMatch.ts`, and `testdata/search_match.json` is read by both test
suites. `sessionQuery` adds the `branch` / `model` field filters (substring); each value
is cut at 200 runes. `GET /api/v2/claude/sessions` takes `q`, `branch`, `model` and
`offset`; the page is `offset..offset+limit` of the MATCHING rows. Without a query the
path is the old one, and rows before the offset are skipped without a peek. A search
peeks at most `searchScanMax` (500) files within `searchScanBudget` (3 s), and stops
when the page is full; past a cap the reply is just shorter (`capped` is in the log,
not the reply). `GET /api/v2/term/history` takes the same `q` / `branch` / `model` /
`offset` / `limit`: with none of them the reply is every row, as before, and no
transcript is read. With a query each row's transcript is peeked once (`transcriptPath`
by id; the CLI keeps at most 100 ended rows) and the matched row gets `git_branch`,
`model` and `preview`. **Rule #1: the query is never logged** — counts, `peeked` and
`ms` only. Neither route is a huma operation, so the OpenAPI spec does not change.
`GET /api/v2/grok/sessions` (`term/grok.go`) is the same shape for `~/.grok/sessions/<group>/<id>/`:
`summary.json` is the row (`title`, `info.cwd`, `hidden`, `session_kind`, mtime), an 8 KiB
edge of `updates.jsonl` is the preview, hidden rows are skipped, and `q` uses `matchTokens`.
The scope compare is exact `cwd` (the daemon is Linux). A missing tree is `[]`. Counts only in the log.
**`replace_pane` (Phase 117)** on term-create: a pane id is carried by at most one live
session (`paneInUse` → 409), but "open a new session instead" needs the leaf back.
With the flag, `releasePane` marks the current carrier `released`: it keeps running, its
hooks get a quiet `passive` (no card, light or context — the CLI falls back to Claude's
own), and `byPane` / `Snapshot` / the hello skip it. Two sessions then carry one pane
id, so **a pane id is not a session identity**: a card remembers the `hookEntry` that
made it (`feedEntry.owner`) and `Remove` / `Retain` deny only the gates the dead session
itself left pending (`pendingFor(owner)`) — killing the released one no longer denies the
new owner's. `releasePane` also writes `YMUX_RELEASED=1` into the released session's tmux
environment (best-effort, like `YMUX_POLICY`), and `RecoverHooks` brings such a session
back **released**, so after a restart the pane goes to the new session whatever order
tmux lists them in. A session released before this change has no marker and can still be
adopted first.

**`term/gitdiff.go` (Phase 118, WEB-DESIGN F4) — the Diff pane and worktree creation.**
`POST /api/v2/git/diff {cwd, source}` is ONE snapshot, a port of `diff_pane.rs`
`fetch_bundle_local`: `rev-parse --show-toplevel` → `status --porcelain=v1 -z --branch
--untracked-files=all` (`parseStatusZ` / `parseBranchHeader`) → `diff --no-color
--no-ext-diff [HEAD|<ref>] --` → the first 40 untracked files as `--no-index /dev/null`
diffs (256 KB each) → a 2 MB cap (cut on a rune boundary — the Rust would panic mid-
codepoint) with `… ymux: output truncated`. Every git carries `gitG`'s `-c` block; always
200, a failure is the bundle's `error` ("git: <first line>"). A ref that reads as an option
or holds a control char is refused. The desktop polls per pane in Rust; the browser polls
this endpoint itself, so the daemon keeps no per-pane state. `POST /api/v2/git/worktree-add
{cwd, branch, base, target}` ports `workspace_create_project_worktree`: branch sanitized for
the directory only (`sanitizeBranch`, `defaultWorktreeTarget` = `<parent>/<base>-<safe>`),
base / branch refused when option-shaped, `git worktree add -b <branch> -- <target>
<base>` (the `--` the Rust lacks), then the parsed list. `runGit` is the test seam.

`runClaude` sets `YMUX_HEADLESS=1` on every call, so the CLI hooks do nothing for these one-shot runs.

**`term/claudetools.go` (Phase 119, WEB-DESIGN F5) — the desktop's `claude -p` tools for a
browser.** `GET /api/v2/claude/usage?force=1` ports `claude_usage.rs` (`claude -p /usage
--output-format json`, `parseUsage` pinned to the Rust samples — `session_pct`/`session_reset` are pointers, `null`
when the plan has no 5-hour window; cached 5 min, a failure backs
off 5 min, one probe at a time — the others get the cached value). `POST
/api/v2/claude/summarize {pane_id, session, workspace_id}` ports `claude_summary.rs`: the
session is the pane's newest context record, else session-meta's id for the tmux session,
else the newest transcript; its last N user/assistant turns (`parseTranscript`, N and the
prompt from the settings document, `{N}` substituted) go on stdin; the answer becomes a
note tagged `summary` + `notes:changed`. `POST /api/v2/term/sessions/summarize {names, lang}`
ports `sessions_overview.rs`: `Tmux.Capture` (40 lines) → `clipCapture` (escapes stripped,
240 chars) → `### SESSION i` frames → `parseOverview` (lenient: a bad row is `unknown`).
Beyond the desktop: prompts never come from the request, every model call that reads
transcript / screen text gets `--tools ""` (untrusted input must not act) and
`--no-session-persistence` (a summary is not a session to resume), one call per kind at a
time (`TryLock` → 409), timeouts 20 / 45 / 90 s, names `ValidName`d, logs carry counts only.
`runClaude` is the test seam.

**`term/cron.go` + `schedule.go` + `schedroutes.go` (2.23.0, Orca idea #5) — scheduled
prompts.** The daemon starts `claude <prompt>` in a new tmux session on a cron schedule,
with the desktop off.
- **`cron.go`** is a 5-field parser, stdlib only (Go has no cron package, and a new module
  needs `go.sum` lines no dev box here can make — the `creack/pty` reason). `*`, `N`,
  `A-B`, `*/S`, `A-B/S`, `N/S`, lists, `JAN`/`MON` names, dow 7 = Sunday. When both day
  fields are restricted, either one matches (Vixie). No `@daily`, no seconds field.
  `matches` per minute; `next` skips whole days and gives up after 5 years. Host local time.
- **The store** is `<data dir>/schedules.json` (`writeFileAtomic` / `loadJSON`, so a corrupt
  file is moved aside). It holds each schedule (`id` `s<8 hex>`, name, cron, cwd, prompt,
  precheck argv, precheck timeout, `max_runs_per_day`, enabled) and its state: `run_day` +
  `runs_today` for the cap, `last_session` for the overlap, and the last 50 history rows
  (`start`, `outcome`, `session`, `exit_code`, `reason`). The cap counter is kept apart from
  the history, because skip rows can push a day's runs out of 50 rows. **No output of a run
  or a precheck is stored**: the run writes to its tmux pane, the precheck to /dev/null.
- **A firing** (`scheduler.fire`) goes overlap → cap → cwd → precheck → run, and each step
  writes one row. Outcomes: `ran`, `skipped-overlap` (the `last_session` tmux session still
  exists and its claude has not finished, or a firing of this schedule is still in flight),
  `skipped-cap`, `skipped-precheck`
  (non-zero exit, or `precheck-timeout`), `failed` (`cwd-missing`, `precheck-start-failed`,
  `spawn-failed`, `no-hook-routing`). `reason` is a fixed word, never tool output. The
  precheck is `exec.CommandContext` in cwd, argv only (Rule #3), timeout default 60 s, max
  600, `YMUX_HEADLESS=1`. On Linux `precheckProcGroup` (`precheck_linux.go`) starts it with
  `Setpgid` and its `Cancel` sends SIGKILL to `-pid`, so a timeout kills the whole process
  group, children included; `precheck_other.go` is a no-op. The cap defaults to 4 per local
  day, 1–24. `gateOutcome` is the pure overlap + cap rule; `alive`, `runState`, `precheck`
  and `start` are fields, so the tests never exec.
- **"Finished" (owner decision, option a).** `runState` is `HookRegistry.runState`: the
  session's `hookEntry.run` state, plus whether a turn is in flight (`TurnStartedAt` set).
  `runFinished`: `done` and `failed` are finished; `needs-input` is finished only with no turn
  in flight, because claude sends `idle_prompt` about a minute after `stop`, which turns
  `done` into `needs-input`, while a gate inside a turn keeps the turn open; `running` and
  `unknown` (no hook yet, a released session, or a daemon restart that emptied the
  registry) block. A hibernated session (`hib` or `hibBusy` set) reads `done`: hibernation stops only a finished claude, and its session-end resets the run to unknown. A gone tmux session never blocks. The scheduler never kills a finished
  session: it stays for the user to read. The minute tick (`run`) hands each minute out once (`due`) and fires each schedule
  in its own goroutine. Missed firings are not caught up.
- **The run is policy `gate`, always.** `startScheduledRun` → `spawnSession(name, cwd,
  policyGate, "", "", claude, prompt)`: hooks, the feed, the Queue and the session list as
  for any browser session. Policy `none` would answer every permission request `allow`, so
  it is never used here; an unanswered gate times out and the CLI denies. When the session
  cannot get hook routing (no listener, tmux < 3.2) the run is refused before tmux starts,
  so claude never runs ungated. Session name `sched-<id>-<YYYYMMDD-HHMM>` — no prompt text,
  because `tmux ls` and the logs show it. The prompt is one argv entry; one that starts
  with `-` is refused at add time, so it cannot read as a claude flag.
- **Routes** (raw, behind `gate`, so `shell:attach`; not in OpenAPI): `GET/POST
  /api/v2/schedules`, `GET/DELETE /api/v2/schedules/{id}`, `POST …/{id}/enable|disable`,
  `GET …/{id}/history` (newest first). The list and one-schedule answers add `next_run`,
  `last_run` and today's `runs_today`, and leave the history out. POST rejects unknown
  fields, 64 KB body, 64 schedules at most (409). The CLI's `ymux schedule` verbs are the
  client (`cli.md`). `main.go` calls `StartScheduler` after `RecoverHooks`.
- **Rule #1:** logs carry the schedule id, outcome, exit code, session and reason. Never
  the prompt, never the precheck argv.

**`mcp/` + `term/ctl.go` + `core/ctl.go` (2.24.0) — the remote MCP gateway.** A claude.ai custom
connector (including mobile voice) controls Claude sessions on every host. Decided 2026-12-20
(DECISIONS). Off by default: with no `<data dir>/mcp.json` no route exists
(`api/mcp_test.go`). The file is read at start; unknown keys are an error (a typo in
`allow_shell_escape` must not mean false); a file, not a flag, because the installer rewrites the
systemd unit. Shape: `enabled`, `public_url` (https origin, the ONLY source of issuer and
resource URLs), `self`, `redirect_uris` (default claude.ai's callback), `allowed_roots`,
`allow_shell_escape` (default false), `peer_api`, `epoch`, `peers[]`. `Config.Active()` =
`enabled || peer_api`. `main.go` calls `SetCtl{Route: peer_api}` when active and `mcp.New` when
`enabled` and chat (the device store) is up.
- **Tools.** One implementation per tool, in `term/ctl.go`, as `core.CtlTool` values
  (`Service.CtlTools()`): `list_sessions`, `read_screen`, `read_transcript`, `get_summary`,
  `open_session`, `send_prompt`, `list_gates`, `decide_gate`; the gateway adds `list_hosts` and a
  `host` argument. `core` holds the type so `mcp` never imports `term`. The gateway runs its own
  host's tools in-process; for a peer it POSTs the arguments to `POST /api/v2/ctl/{tool}` (raw,
  behind `gate`, 404 until `SetCtl{Route:true}`) and the peer enforces `tool.Scopes(args)`
  itself (`ctlScopesOK`). A `*core.CtlError` is shown to the model (422 on the wire); any other
  error is "internal error" in the answer and the log. `read_transcript` uses `readTurns`
  (factored out of `handleTranscript`) and never falls back to "newest transcript on the box".
- **Safety rules.** `open_session` goes through `openGated` (shared with the scheduler's
  `startScheduledRun`): hook routing is checked BEFORE claude starts, policy is always gate, the
  session carries a 600 s gate wait (`hookEntry.gateWait`, kept as `YMUX_GATE_WAIT` in the tmux
  env so `RecoverHooks` restores it; the global 120 s default is unchanged). The CLI (2.24.0+)
  reads `YMUX_GATE_WAIT` and asks for the full wait itself; `gateTimeout` raises an older CLI's
  request only to 270 s (`cliSafeRaise`), because that CLI stops reading after 300 s and a later
  decide would answer ok for a hook that already fell back, cwd must be inside `allowed_roots`, name is `mcp-<8 hex>`.
  `send_prompt` types only into a hook-routed, policy-gate session whose state is `done`,
  `needs-input` with no turn open, or `unknown` after a SessionStart hook with no turn yet
  (`hookEntry.started`; claude runs hooks only after the folder-trust dialog), and that has no
  pending gate. Sessions the desktop opened route their hooks to the desktop, not the daemon, so
  here they are read-only (list, screen, transcript). It also refuses a pane whose
  `pane_current_command` is not claude (`claude`/`node`): the registry may be stale after a crash
  without SessionEnd, and the text would land in a shell. One lock (`ctl.sendMu`) holds from the
  check to Enter. Typing: C-u first (drops a human's draft), one bracketed paste, 150 ms
  (`// sabra:`), then Enter alone. ESC and other control bytes are refused, so text cannot close
  its own paste. A hibernated session is woken and the caller is told to send again. A leading `/`
  is always allowed; a leading `!` only with `allow_shell_escape`. Grok is read-only here (no ymux
  gate). Rule #1: logs carry ids and counts, never text.
- **Auth.** Only tokens signed by `mcp` reach `/mcp`; the shared owner token and other devices'
  long-term tokens are refused. Tokens are stateless HMACs (`tokens.go`): key =
  HMAC(owner token, "ymux-mcp-v1|epoch"), type-tagged payload, access 1 h, refresh 30 d sliding
  (no reuse detection — `// sabra:`), auth code 60 s in memory and single use, client ids are the
  signed registration itself (stateless DCR; redirect URIs must equal `redirect_uris`). Every
  `/mcp` request re-reads the device (`Devices.ActiveDeviceScopes`), so revoking it in the device
  list, or narrowing its scopes, applies on the next call. `tools/call` checks `tool.Scopes`:
  `shell:attach` for everything, plus `hook:approve` / `hook:deny` for `decide_gate` by decision.
- **The authorize page** (`oauth.go`) takes a pairing one-shot minted by `ymux-server mcp-code`
  (the 48-hex `/api/pairing/issue` one-shot; NOT the 6-digit browser-pairing code, which is a
  matching aid). `Devices.Redeem` creates the device; its long-term token is dropped, so the
  device has no credential on `/api/v2`; `SetDeviceScopes(NormalizeScopes(shell:attach,
  hook:approve, hook:deny))` overrides whatever the issuer wrote. Defences: double-submit CSRF
  (`__Host-` cookie + HMAC field bound to client/redirect/challenge/state), `Sec-Fetch-Site`, CSP
  `frame-ancestors 'none'` + `form-action`, 5 failed codes / 10 min / IP (only failures count;
  `X-Real-IP` is trusted only from loopback), a global counter that only logs after 20 failures
  (a 192-bit code cannot be guessed, so a global block would only let anyone lock the owner
  out), constant-time compares for every new secret check.
- **Peers.** `peers.go`: `ssh -W 127.0.0.1:<port> -- <target>` is the `DialContext` of an
  `http.Transport` (no shell string, no managed child, keep-alive reuses one ssh;
  `StrictHostKeyChecking=yes`, `BatchMode=yes`). The peer `token_file` (mode 0600) holds a device
  token with the three scopes (`mcp-code --peer`); an owner token also works but is not the
  documented default. A transport failure is remembered 10 s (`// sabra:`). Messages for 401/403,
  404 and timeouts are written for the model. `list_sessions` and `list_gates` without `host` fan
  out and keep partial results.
- **Protocol.** POST `/mcp` answers plain JSON (no SSE; the daemon's WriteTimeout is 20 s, calls
  stop at 15 s); GET/DELETE are 405; no batching; versions `2025-11-25`, `2025-06-18`,
  `2025-03-26` are negotiated (claude.ai's choice is unverified). `guard` rejects a Host that is
  not `public_url`'s and an Origin outside {public origin, callback origins}. 401 carries
  `WWW-Authenticate: Bearer resource_metadata=…`. Port 7879 serves the whole API, so nginx must
  expose only the exact paths in `DEPLOYMENT.md`.
- Tests: `mcp/*_test.go` (fake devices, fake peer over httptest, PKCE RFC 7636 vector, CSRF,
  lockout, owner token refused, `decide_gate` scope matrix), `term/ctl_test.go` (fake tmux),
  `cmd/ymux-server/mcpcode_test.go`, `api/mcp_test.go`. `mcp-code`
  (`cmd/ymux-server/mcpcode.go`) prints the one-shot; `--peer` prints a gateway device token.

**`files/` — the Files API, and since Phase 116 (WEB-DESIGN F2) the browser's File
Manager.** `LocalFiles` confines every path to one root (`resolve`: `..` collapsed against
"/", symlinked ancestors re-checked). List / read / upload / download / delete were Phase
77; F2 added, as huma ops with `ErrExists` → 409: `POST mkdir {path}` (one level, the
desktop's sftp create_dir), `POST rename {from,to}` and `POST copy {from,to}` (never
overwrite; copy recurses into a directory and SKIPS symlinks, refuses a folder into itself),
`DELETE delete?recursive=true` (`DeleteTree`, never the root — plain delete stays
non-recursive for the phone), `POST archive {cwd, names, output, format: zip|targz}` and
`POST unzip {path}` → `<dir>/<stem>/`. Archives run `zip` / `tar` / `unzip` as argv in the
folder (Rule #3), names prefixed `./` so none reads as a flag, 10 min cap; a missing binary
fails as "`zip failed (exit 127): zip: command not found`" (422) — the exact shape the UI
reads to offer tar.gz. Returned paths are root-relative. Tests: `mutate_test.go`.

**`insights/analytics.go`** (424) — `GET /analytics`, the Monitor's Analytics tab. It is a
separate endpoint from `/history` for two reasons, both of them about the transport.
Every desktop fetch is one `curl` over the workspace SSH session with `--max-time 6`
(`insights_fetch` in `addons.rs`), so **the whole screen has to come back in one
response** — N round trips for N series is not on the table. And `/history` is raw rows
with `LIMIT 2000`, which at the 5s sample interval is 2.8 hours; a "last 7 days" question
served from it would silently answer with the OLDEST 2.8 hours of the window. So the
aggregation is SQL, server-side, and the client only draws. Windows are clamped to
`[5 minutes, retentionDays]` — asking for more than the store keeps just renders a
half-empty chart. It is the first reader of `disk_samples` and `docker_samples`, which
the sampler was already writing: `AnalyticsDisk.GrowthBytes` is signed (last `used` minus
first, i.e. "/var grew 3 GB overnight") and `AnalyticsContainer.UptimePct` is the share of
samples in which the container was running, which a point-in-time `/docker` list cannot
tell you.

**`insights/claudeusage.go`** (443) — `GET /claude-usage`: what Claude Code actually spent
on this machine, read from the transcripts it already writes to
`~/.claude/projects/<encoded-cwd>/<session>.jsonl`. Every assistant line carries
`message.model` and a `message.usage` block with real token counts, **including the
5-minute/1-hour cache-write split** — kept separate because the two are priced
differently and collapsing them understates a long session. This is the only record of it
on the box: `claude -p /usage` reports subscription quota *percentages* with no history.

The rule to not break: **this endpoint counts tokens and never prices them.** The price
table lives in the desktop at `app/src/claudePricing.ts`, in one place, so a price change
is a one-file edit instead of a server rebake plus a matching edit in the Rust local
mirror. Token counts are facts; prices are a table that goes stale. Guard rails matter
here because nobody controls the size of `~/.claude/projects` — hundreds of MB is normal
— and this runs inside a 6-second curl, so lines are rejected on a `"usage"` byte scan
before the JSON decoder sees them. There is no file cap and no line-length cap
(lines are read with `bufio.Reader`, so an oversized line costs only itself). Token fields
are a `tokenCount` type that rejects non-integers/negatives as parse errors; an assistant
line without `usage` is skipped; a missing or non-string `timestamp` is a parse
error (pinned by tests on both sides); symlinks are followed; an unreadable root is a 500. The
Rust mirror in `claude_usage_local.rs` follows the same nine-row policy table (D1-D9) in
`backend-claude.md` — change one side, change both. The same scan also folds Grok
`turn_completed` usage from `~/.grok/sessions` (`grokusage.go`): the totals are cumulative,
so each line adds only the increase, and a smaller reading does not rewind the baseline.
`modelUsage`, when present, is the source of the tokens. Tests clear `grokUsageDir` so a
real home directory cannot change Claude-only counts. The committed server blobs are stale
until the post-push rebake.

**`insights/hygiene.go`** — detects the leaks Yossi hit: duplicate `ymux port-watch`
processes (one per workspace at most), **orphaned ones (ppid==1 for >60s — the SSH
channel died and nothing else ever kills an exec child; Phase 86.B)**, and orphaned
long-running `claude` sessions with no terminal. `PortWatchReaper` SIGTERMs duplicates +
orphans every 5 minutes; claude sessions are only ever flagged. `POST /hygiene/kill`
accepts only pids the daemon itself classifies `reapable`. The desktop's Monitor →
Cleanup tab is the UI. Uses gopsutil so `go test` still runs on the dev box.

**`insights/sampler.go` + `docker.go`** — the 5s sample used to take ~3s on a 23-container
host because Docker's `stats?stream=false` sleeps to compute its own CPU%. Phase 86.D:
`one-shot=true` and our own delta (`dockerCPUPrev`, package-level because `/docker`
calls `dockerList()` live too), Docker only every 6th tick and `top` every 2nd, with
the last result carried forward on the other ticks. The "sample slow" WARN stays as the
regression alarm. **The top walk runs only while someone looks** (2026-12-10): only the
Monitor reads `top`, yet the walk of every `/proc` entry ran every 10s around the clock and
was an estimated three quarters of the daemon's CPU on a 600-process host. `Current()` stamps `viewedAt`; the
ticker passes `Viewed()` (a read within `topViewWindow` = 60s) as `includeTop`, and a sample
without it drops `lastTop` so the first viewed tick walks at once. `Top` is never nil — the
Monitor calls `top.slice()` on the JSON. `NewSampler` also turns on gopsutil's
`process.EnableBootTimeCache`: it is off by default, and `CPUPercent` then re-reads
`/proc/stat` once per process.
`topProcesses` reports CPU% as the delta since the previous walk (`procPrev`,
package-level because `/processes` walks too; pure `procCPUPctFromDelta`), not gopsutil's
lifetime average, which ranked long-lived idle processes above busy ones. A pid seen for
the first time falls back to the lifetime value. Name and RSS are read only for the n
returned. `docker_samples` rows are written only on ticks that listed Docker
(`Snapshot.DockerFresh`); the carried-forward ticks used to store 6x duplicate rows
(483MB `metrics.db` on a 34-container host). `analytics.go` reads averages and ratios
inside that table, so they do not change; only its row count `N` drops.

**`push/push.go`** — no Firebase, no FCM, no APNs. A paired device holds a long-lived
WebSocket (`GET /api/v2/push/subscribe`) from an Android foreground service; the server
delivers events over it and **queues per-device while the socket is down**, replaying on
reconnect. Wire contract: `docs/PUSH-PROTOCOL.md`. **Order is part of that contract**:
the client drops any envelope whose `push_seq` is ≤ the highest it processed (§5) and its
ack is cumulative (§3.4), so an envelope written out of order is lost for good. Every
event envelope is therefore written by one function, `flush(c)` — "everything queued
after `c.sent`, in `push_seq` order", under the connection's `flushMu`. The reconnect
replay is a flush (`sent` starts at the cursor), and `Notify` enqueues and then flushes
instead of writing its own event, so a live event cannot overtake a replay in progress
or another `Notify`'s lower seq. The handler writes `hello` **before** it registers the
connection, so no event can precede it.

**`config/migrate.go` — the data-dir migration** (`MigrateDataDir`, called from `main.go`
for each legacy base; load-bearing, see CLAUDE.md). The `token` file is the "already
migrated" test: legacy has one and current does not, or nothing happens. Fast path: one
atomic rename of the whole directory. Slow path (current already has content, e.g. the
installer made it): entries move one by one, **and a failed entry does not stop the
loop** — every entry is attempted and the failures come back joined (`migrated=true`
with an error; `main.go` logs it and boots on). It used to return at the first failure,
which stranded everything sorting after it: with `token` across no later boot returns,
and with `token` not across the daemon mints a fresh one and no later boot returns
either. That is also why `token` is not simply moved last. An entry that cannot move
stays in the legacy dir and is not retried.

**`logging/logging.go`** — one line format across every subsystem: local time with UTC
offset, LEVEL padded to 5, component like `[SRV:CHAT]`, then slog attrs as trailing
`key=val` (quoted when the value holds spaces, quotes, or `=`). The process minimum level
is watched from `~/.ymux/log-level`, which the desktop pushes (see
`backend-sessions.md` § log_sync).

**huma and the OpenAPI spec.** `files/huma.go`, `logs/huma.go`, and `api/huma.go` reflect
request/response structs into the server's OpenAPI, so the spec cannot drift from the
handlers. The wire contract is byte-for-byte identical to the stdlib handlers they
replaced — same query params, status codes, headers (`X-Ymux-Truncated` only —
the pre-rename `X-Winmux-Truncated` twin is gone, `Content-Disposition`), same JSON. `sdk-gen/ci-check.mjs` regenerates the spec straight
out of the server and fails CI if the committed SDKs moved.

## Invariants

- **The MCP surface is off without `mcp.json`, and never accepts the owner token.** `api/mcp_test.go`
  and `mcp/mcp_test.go` (`TestMCPAuthentication`) assert both.
- **`core` imports no sibling. `api` is imported by nobody.** Both directions are the
  cycle fix; breaking either re-creates the flat-package problem. `auth` and `logging`
  are leaves too (neither imports a sibling), which is why `term` may import them
  without putting a cycle back.
- **`auth.ScopeShellAttach` stays out of `AllScopes`.** Adding it there would hand a
  shell to every device that was never explicitly restricted — including ones paired
  years earlier. `term/service_test.go` asserts it.
- **`core.Version` and `ymux-addons`' `INSIGHTS_VERSION` are bumped together.** They had
  already drifted once (2.2.1 vs 2.2.0), and the effect was that the desktop stopped
  offering the update at all. See `crates.md`.
- **Rebake the two Linux blobs in the same commit as any shipping Go change**, from the CI
  run of the final commit. After a merge of `main`, rebake again: a blob from either side
  fails the byte-compare.
- The wire contract lives in `frames.go` + the committed schemas. Change the Go type and
  the schema together, or the SDK drift-guard will say so.
- CGO-free (`modernc.org/sqlite`), which is why the linux/amd64 + linux/arm64 cross-build
  takes ~30s on a Windows runner with no cross toolchain.

## Read the source when

You need an endpoint's exact path and payload, the chat session state machine, or the
sampler's metric names. The API surface is generated into `sdk/typescript` and
`sdk/kotlin`; the frame schema is `internal/api/frames.schema.json`, the push
contract `docs/PUSH-PROTOCOL.md`, and the design rationale `docs/PHASE-77-DESIGN.md`.
