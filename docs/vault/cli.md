---
vault: cli
covers:
  - app/src-tauri/cli/src/main.rs
  - app/src-tauri/cli/src/agent_role.rs
  - app/src-tauri/cli/src/hooks.rs
  - app/src-tauri/cli/src/port_watch.rs
  - app/src-tauri/cli/src/session_meta.rs
  - app/src-tauri/cli/build.rs
  - app/src-tauri/cli/Cargo.toml
---

# The `ymux` CLI

4,868 lines. One binary that runs in **two very different places**: on the user's Windows
desktop next to the app, and cross-compiled as `ymux-linux-{x64,arm64}` inside a pane on a
remote server, reaching the desktop back through the reverse tunnel.

Most verbs are a JSON-RPC call into `rpc_server.rs`. `schedule` and `session` stay on
the host and do not talk to the desktop. The binary holds no state of its own except the
files noted below.

## Transport selection — the first thing to check when it "can't connect"

| Situation | Endpoint |
|---|---|
| Windows, default | named pipe `\\.\pipe\ymux-<USER>` |
| Any platform, `YMUX_PIPE_PATH` set | that pipe |
| Linux/Unix, or Windows fallback | TCP from `YMUX_SOCKET_ADDR`, e.g. `127.0.0.1:8765` |
| Linux, `YMUX_SOCKET_ADDR` unset | **exit code 2** |

The TCP path is the remote case: `ymux-tunnel` forwards that local port back to the
desktop's RPC endpoint. The address reaches the remote three ways — `set_env` on the shell
channel, `tmux set-environment -g`, and `~/.ymux/run/last.env` — and **none of the three
reaches an already-running process**, which is the whole reason sticky ports exist (see
`backend-sessions.md` § tunnel_registry).

`claude-hook` exits 0 right after it reads stdin when `YMUX_HEADLESS` is set. ymux sets it on its own
one-shot `claude -p` calls, which have no pane of their own. A plain `claude` started by hand on the same
host does not set it, so `last.env` still lends that run a pane.

**Child agents are dropped right after the env gate (`agent_role.rs`).** A `claude -p` that runs
inside a pane, and a split-pane agent-team teammate, inherit `YMUX_PANE_ID` but are not the pane's
session. For `session-start`, `user-prompt-submit`, `stop`, `stop-failure`, `session-end` and
`notification`, `agent_role::detect()` walks the process tree from the hook's parent up. On Linux it
reads `/proc/<pid>/{cmdline,stat}`. On other unixes it runs one `ps -A -o pid=,ppid=,args=`. On
Windows it does not walk at all and answers `Main`.
- The first Claude within 4 levels is the sender. `is_claude` looks only at argv[0..2]: basename
  `claude`/`claude.exe`, `/claude/versions/`, or `@anthropic-ai/claude-code`.
- A sender whose argv has `--agent-id` is a `Teammate`.
- A second Claude further up makes the sender a `Child`.
- Anything else, including a failed read, is `Main`.

A non-`Main` sender is logged as `ignored role=…` and silent-acked, before session-meta and the
feed. So it touches no brief, no light, no recorded session, and gets no `context.inject`.
`pre-tool-use` is not classified: it is the hot path, and a child's tool call still needs a real
decision. A `claude -p` typed into the pane's own shell has no Claude above it, so it still counts
as `Main`. See `docs/AGENT-CHILDREN.md`.

**Reply deadline (`reply_deadline`, main.rs).** `rpc_via` waits for the reply line under a
`tokio::time::timeout`: 300 s (`RPC_REPLY_FLOOR_SECS`), or the wait the request carries
(`wait_timeout_seconds`, or `timeout_ms` rounded up) plus 30 s when that is longer, so the
desktop's own timeout answer always arrives first. On expiry the error is
`no reply from the ymux app within <n>s`. It starts with neither `connect ` nor `rpc error`.
The handshake keeps its own 10 s reads. `wait` polls with short calls, so one poll against a
silent desktop can outlast `--timeout` by up to this deadline.

## Verb families

Clap subcommands, ~60 of them. `docs/CLI.md` is the user-facing reference; this is the map:

- **Workspaces** — `list-workspaces`, `select-workspace`, `new-workspace`,
  `update-workspace`, `delete-workspace`
- **Panes** — `tree`, `split`, `send`, `send-key`, `set-status`, `set-pane-title`,
  `set-pane-annotation`, `pane-disconnect`, `pane-kill-session`,
  `pane-persistence-list`
- **Browser automation** — the largest family: `browser-navigate`, `-go-back`, `-go-home`,
  `-resolve-url`, `-url`, `-history`, `-wait`, `-wait-for`, `-eval`, `-screenshot`,
  `-click`, `-find`, `-snapshot`, `-type`. This is how an agent drives the workspace
  browser.
- **Scheduled prompts** — `schedule add|list|rm|enable|disable|history` (below).
- **Host agent sessions** — `session open` and `session chief` (below). With
  `schedule`, these do not talk to the desktop.
- **Agent** — `claude-hook`, `setup-hooks`, `claude-sessions-list`
- **Driving other agents** — `wait`, `read`, `worktree create` (below)
- **Notes / settings** — `note`, `settings` (`show` / `set` / `preset`)
- **Ops** — `port-watch`, `session-meta`, `doctor`, `check-updates`
- **Dev** — `dev get-state`, `console-tail`, `debug-log-tail`, `report-bug`

**Hook card text (`derive_hook_title` / `derive_hook_summary`, main.rs).** For
`pre-tool-use` / `tool-permission`, a string `tool_name` gives title ``Allow `<tool>` ?``.
For `pre-tool-use` with `tool_name`, the summary is the first of `tool_input.command |
file_path | path | pattern | url`, clipped to 100 bytes on a char boundary, else empty
(never a JSON dump). Without `tool_name` the old chain (command / tool / title /
`agent: <sub>`, JSON-dump summary) is unchanged, as are all other subcommands.

**`pre-tool-use` and `permission_mode` (main.rs).** The CLI reads the mode before it
dials the desktop. `auto` prints nothing and exits 0, so Claude Code's own classifier
decides and the ymux policy does not run. It also spawns a detached copy of the CLI
(`report_tool_running`) that pushes notification type `tool_running`, so the pane light
leaves NeedsInput without Claude Code waiting. `acceptEdits`, `bypassPermissions` and `skip`
print an explicit `allow`. Every other mode goes to the desktop policy engine.

**When the push fails (`feed_push_with_retry`, `static_fallback_decision`, main.rs).** The
pure `desktop_answered(err)` splits an `rpc_call` error in two. A transport failure
(connect, handshake, write, read, or a 0-byte reply) means the desktop is not there: the
push retries once and then the CLI's static policy decides, Block → deny, Auto → allow,
Gate → allow, because nobody can approve a card. An error the desktop itself replied with
(`rpc error: …`, or a non-empty reply that is not JSON) means it WAS reached: no retry,
and a Gate verdict becomes `ask`, which hands the question to Claude Code's own prompt.
A reply deadline that ran out (`no reply from the ymux app within …`, `reply_timed_out`)
is a hung app: no retry either, since a second push would wait the whole deadline again,
and the static policy decides as for an unreachable desktop.
Until 2026-11-10 every error took the first path, so a reachable desktop that answered
with an error turned a gated call into an allow.

## `wait`, `read`, `worktree create`

These verbs let one agent drive others with no sleep loop. `read` and `worktree create`
go through the generic RPC path. `wait` returns its own `ExitCode` from its arm.

**`run_wait`** polls `pane.agent-state` every 2 s (`WAIT_POLL_SECS`), because the
endpoint has no subscribe path. The pure `wait_step` decides each reply. Idle is
`done | needs-input | failed`, and needs-input is included because `idle_prompt` moves
a finished agent from Done to NeedsInput. The JSON carries the actual state. Exit codes:
0 reached, 2 error, 3 timeout, 4 unknown pane (`known: false`, at once), 5 timeout with
`state: unknown`. **A pane with no hooks never reports idle**: it waits, because a hook
can still arrive, and exits 5. Three RPC failures in sequence exit 2, so a tunnel
reconnect does not end a long wait.

**`--after-seq`**: Done is sticky, so `wait` right after `send` can see the previous
turn. `send` and `send-key` return `agent_seq`, read before the write, and the wait then
requires `seq > after_seq`.

**`read`** prints the `pane.scrollback` JSON. `rpc_via`'s "bad response" error carries
the byte count only, because a reply can hold pane text (Rule #1).

**`worktree create`** sends the name to `worktree.create`, which validates it. It passes
`$YMUX_PANE_ID` so the desktop can find the workspace; it never falls back to the active
workspace.

## `schedule` — calls the host daemon, not the desktop

`ymux schedule ...` manages the scheduled prompts of the host's `ymux-server`
(`server-go.md` § scheduled prompts). `schedule_call` maps each verb to one REST call, and
`server_request` sends it to `127.0.0.1:<port>` with the token in `~/.ymux/server/token`
(`read_server_token`, shared with `forward_hook_to_server`). There is no RPC, no tunnel
and no desktop. With no token file the verb exits 2 with "Run this on the remote host".
`--port` (on `Cmd::Schedule`, `global = true`, so before or after the verb; 1–65535,
default `DEFAULT_SERVER_PORT` 7879) is the daemon's own `--port`. The daemon writes its
port nowhere, so the CLI cannot read it. The address is always loopback, so the token
never leaves the host. `forward_hook_to_server` still dials 7879.

The request is raw HTTP/1.0 over a tokio `TcpStream`, with no new dependency. HTTP/1.0
makes Go answer without chunking and close the socket, so a read to EOF is the whole
response. `parse_http_response` is pure and tested: 2xx gives the JSON body, any other
status gives an error with the code and the first body line. The id is checked
(`valid_schedule_id`, `[A-Za-z0-9_-]`) before it goes into a URL path. A relative
`--cwd` resolves against the CLI's current directory, because the CLI and the daemon run
on the same host. The precheck argv follows `--` (`#[arg(last = true)]`) and stays an
argv up to the daemon's `exec` (Rule #3). Rule #8: the token is never printed.

## `session open` and `session chief`

Both run on the host, like `schedule`. Neither talks to the desktop.

`session open` POSTs `/api/v2/term/sessions` through `server_request`. The body
is `cwd`, optional `name`, `policy`, and `cmd`. `policy` is always `gate`.
There is no flag for another policy. `workspace_id` is absent. The body is not
logged. The prompt is not printed and not logged. The bearer token stays out of
errors, same as `schedule`.

`cmd` has two strings. For `claude` it is `["claude", prompt]`. The daemon
rewrites bare `claude` to an absolute path. For `grok` it is
`[absolute path, prompt]`. The path is `~/.grok/bin/grok` when that file
exists. Otherwise it is the absolute path from `command -v grok` (`Command::new`
with an argv, not a shell). If neither exists the error is `grok is not installed`
and the CLI does not POST.

A relative `--cwd` resolves against the process current directory. The result
must be absolute and an existing directory. That check runs before HTTP.
`--name`, when set, must match `[A-Za-z0-9_-]{1,64}` before HTTP. The same
check gates any name that would enter a URL.

On a 2xx response the CLI reads `hooks` (bool) and `name` (string). If `hooks`
is not true, the session has no hook routing. The CLI DELETEs
`/api/v2/term/sessions/{name}` only when `name` matches the token pattern, then
returns an error. An unsafe name is not deleted. Success prints the name only.

`session chief` does not call the daemon. It runs `claude` with
`include_str!("chief_protocol.txt")` as one argument. Stdio is inherited. The
protocol never enters a shell string. The CLI exits with claude's status code.

## `hooks.rs` (730) — `ymux setup-hooks`

Registers agent hooks that point at the local `ymux` binary, so the agent pipes
permission requests and lifecycle events back through the tunnel into the desktop UI.
Claude Code and Grok Build are real adapters. Codex, Cursor, OpenCode, Gemini and
Copilot stay empty stubs.

Grok's adapter (`Grok`) writes `~/.grok/hooks/ymux.json`. It creates `~/.grok/hooks`
only when grok is detected and the run is not a dry run. Detection is
`~/.grok/bin/grok` (the official installer target), a `~/.grok` directory, a binary
under `~/.local/bin`, or `grok` on `PATH`. The installed command is still
`claude-hook`: Grok's stdin is camelCase plus Claude's snake_case aliases.
`session_start_source` maps Grok's SessionStart `new` / `load` to `startup` /
`resume` before `context.inject`; any other source, including Claude's own, passes
through. `forward_hook_to_server` (main.rs) runs only when `should_forward_to_phones`
says so: the built-in policy (`ymux_policy::evaluate`) returns Gate or Block. An Auto
call never waits on the desktop, so a phone push for it was an approval prompt with
nothing behind it, on every Bash / Write / Edit in `default` / `plan` mode. Custom gate
patterns are desktop-only and do not reach phones. It sends `canonical_tool_name`, so the
daemon's Bash-only Block half still sees a shell wipe. The card title keeps the
name Grok sent. Backup and temp files take the real filename (`ymux.json.bak…`),
not a hardcoded `settings.json`.

After that write returns `AgentStatus::Done` (an unchanged hooks file counts) and the run is not a dry run, `ensure_grok_tui_prefs` merges two keys that are missing: `[terminal] alt_screen = "always"` into `~/.grok/pager.toml`, and `[ui] compact_mode = true` into `~/.grok/config.toml`. An existing value stays, including `never` and `false`. A missing file is created with only that section. The merge is a line scan — no `toml` crate. Comment lines and an inline `#` outside quotes do not count as a set key. A key in another table, or inside `[[terminal]]`, does not count; a root dotted `terminal.alt_screen` does. The assignment is inserted immediately after the first `[table]` header, else a new section is appended. CRLF is preserved. The write is atomic (`{filename}.ymux-tmp.{pid}` then rename). A toml error returns `AgentStatus::Error` after the hooks file is already in place; the next connect retries, because bootstrap runs setup-hooks on every connect. The same path runs on the local wizard, including Windows where the multiplexer is zellij. It does not create `~/.grok` when grok is not installed. It does not set `[scrollback.display] rtl_bidi`.

**`Notification` is registered again as of hooks v1.5.0.** v0.4.4 had dropped it as
observability-only; it is back with a different job — the CLI filters on
`notification_type` and pushes the type alone, and the desktop turns that into per-pane
agent state (see `backend-rpc.md`). Bumping `manifest.json`'s
`hooks.claude-code.version` is what tells existing installs to re-sync.

**`StopFailure` is registered as of hooks v1.8.0.** The `stop-failure` branch (right after
`notification`, before the feed-item dispatch) reads `payload["error"]` (absent/empty →
`"unknown"`), logs and pushes the type alone — never `error_details` /
`last_assistant_message` — as a passive `feed.push` subkind `stop-failure` with
`tmux_session`, ignores the RPC result and exits 0. The desktop paints the pane light
`failed`; never a card or toast.

**`SessionStart` is registered again as of hooks v1.7.0 (Phase 105.C)** — also with a
new job, and still never a feed card. The `session-start` branch (after the env gate)
sends RPC `context.inject` `{pane_id, tmux_session, session_id, source}` under a
`tokio::time::timeout` of `context_timeout_ms()` (1000 ms, `YMUX_CONTEXT_TIMEOUT_MS`
clamped 100–3000) and **fails open**: an error, a timeout or an empty answer prints
nothing and exits 0. The call costs 3 tunnel round trips, so the first default of 300 ms
was below the real cost on a 125–175 ms link. A non-empty answer goes through
`session_start_output`, the only stdout write in that branch — one serde-built
`{"hookSpecificOutput":{"hookEventName":"SessionStart","additionalContext":…}}` line, so
the text cannot break the JSON. One Info line records `outcome=injected|empty|timed_out|error`,
the source, the byte count, the budget and the RPC timing, never the text; the error text
stays at Debug because a malformed reply is quoted in it. `manifest.json` is bumped at
release time, not with the spec.

**Hook timing in the log.** `rpc_via` records `connect_ms`, `handshake_ms` and `reply_ms`
in process-global atomics, so the phases that finished are still readable after
`session-start` drops the future at its budget. `rpc_timing_log()` appends them to the ACK
line, the `session-start` line and every passive line (which now logs after the RPC, not
before). A phase that did not finish stays 0. Over a tunnel, `connect` is only the local
dial, so the channel open shows in `handshake`. For a blocking `pre-tool-use`, `reply`
includes the wait for the human. Durations only (Rule #1).

`setup-hooks` also carries a **dead-hook check** (`ymux_entry_is_runnable`): a hook entry
pointing at a binary that no longer exists is repaired rather than skipped forever. That
is not hypothetical — a move left an entry pointing at the old absolute path, the hook
then failed silently, and the desktop simply never heard from that agent again. Phase 86.E widened it
with `ymux_entry_points_at`: an entry of ours whose executable is not the binary being
installed is stale too. That is the winmux→ymux migration case seen live — four entries
on `~/.winmux/bin/winmux` (exists, runs, has no `last.env` fallback) and a 1.5.0 stamp.
Because the bootstrap runs `setup-hooks --source bundled` for claude and for grok on **every connect**, this is
what makes every migrated install converge on the current CLI with no user action. The
same rule rewrites an entry missing the spec's `timeout` (`ymux_entry_has_timeout`).

**No downgrade (2026-12-10).** Without `--force`, a spec whose `ymux_hooks_version` is
older than the installed `ymux_meta.hooks_version` (`version_is_older`, dotted numeric)
writes nothing and returns `Done { unchanged: true }` with the installed version. A dry
run reports every spec event as already present. Why: an older desktop uploads its older
CLI on connect, and that CLI's bundled spec re-stamped a newer install back down after
every "Update hooks". The banner's update passes `--force`, so it still installs.

**Events dropped from the spec are pruned (`prune_dropped_events`).** The install loop visits
spec events only, so `apply_to_settings` first removes our hook commands (`is_ymux_command`,
both spellings) from every other event in `settings.json`. A hook object goes only if its own
command is ours; an entry goes only if that empties its `hooks` array, an event key only if
that empties it, so a user's hook in the same event or entry stays. A spec with no events
prunes nothing. The last spec applied wins: a `--source bundled` run removes an event only a
newer github spec has. `Done.removed` / `DryRun.would_remove` report it; a prune alone takes
the full write path (backup, then write). The legacy `hooks.json` is not pruned.

**One writer for `settings.json`: `write_settings_atomic`** (tmp in `~/.claude`, then rename).
The stamp-only refresh of `ymux_meta.hooks_version` uses it too and now returns `Error` when
the write fails; it used to `fs::write` in place and ignore the result. A rename replaces a
symlinked `settings.json` with a regular file and leaves the link's target untouched, which
is what the unix-only test observes.

The hook spec used to be a hardcoded `&[(event, subcmd, matcher)]` slice. It now ships as
JSON at the repo root — `hooks/claude-code.json`, `hooks/grok.json`, `hooks/codex.json`,
`hooks/gemini.json` — which the CLI fetches from raw.githubusercontent.com at install
time, with `~/.ymux/cache/hooks/` as a fallback and the bundled spec as the final
fallback. So a hook change reaches existing installs without a CLI rebuild.
`hooks/grok.json` is version 1.0.0, independent of the Claude spec. Its PreToolUse
matcher stays the Claude names (`Bash|Write|Edit|MultiEdit|NotebookEdit|Task`) with
`timeout` 600: Grok maps those names onto its own tools, and its default PreToolUse
timeout is 5s, shorter than a Gate wait. `--agent` accepts `claude` (the default),
`grok` / `grok-build`, or `all`. `bundled_spec_for` has a real fallback for grok;
the other agents still get an empty spec.

## `port_watch.rs` — the LISTEN watcher

Runs on the remote. Every **3s** it reads `/proc/net/tcp` + `/proc/net/tcp6`, extracts
LISTEN sockets and diffs against the set the desktop knows. There is no raw-bytes skip any more:
the timer columns of established sockets change between reads, so a byte compare matched
on 0 of 59 measured ticks (2026-11-09), and the read costs more than the parse. A new
port sends `port.opened`, a vanished
one `port.closed`. The set it diffs against is what the desktop has answered for, not the
last read (`advance`): an event counts as delivered on a result or an `rpc error` answer, and
any other failure leaves it out, so the next tick sends it again. Only a dial failure
(`connect …`) counts toward the exit below; a tick that still has an undelivered event
dials again, so three failed ticks (about 9 s) end the watcher. **Both are detection-only on the desktop** — `rpc_server.rs` records
the port in `detected_ports` and emits `port-detected`; the SSH local-forward is opened
only when the user clicks (`forward_port_start`).

**It owns its own death (Phase 86.A).** The process is an SSH exec child with no PTY, so
nothing external ever killed it — on 2026-08-23 Yossi's server had 15 of them with
ppid=1, some 3 days old, each burning ~5% CPU on a 2,589-line `/proc/net/tcp`. Two
exits now: a `std::thread` reading stdin to EOF (sshd closes it when the channel dies),
and `rpc_call_pinned` — the watcher does NOT use `rpc_call`'s `last.env` fallback
(its tunnel is fixed for life; the fallback is for hooks inherited by a long-lived
`claude`), and three consecutive dial failures end it. Start/exit are logged as
metadata only.

**One per host, not per workspace** (`lib.rs` `port_watcher_hosts`, Phase 86.C) — sibling
workspaces on the same (host, port, user) subscribe to the owner's events. Duplicates
and ppid=1 orphans are the two things `insights/hygiene.go` reaps.

## `session_meta.rs` (982) — multi-machine session labels and session history

`~/.ymux/session-meta.json` on the **server** maps a tmux session name to the Claude
session running inside it plus display metadata, so any ymux desktop connecting to that
server — home, office, laptop — labels the same sessions identically.

Written from two directions: the Claude `stop` hook inside the pane writes
`claude_session_id` + `claude_title` extracted from the transcript every turn, and the
desktop writes labels and origin. `origin` carries the desktop's `machine_id`
(`lib.rs::machine_id`) so the picker can say which machine created a session. Labels cross
the SSH exec **hex-encoded** (`--label-hex`, `lib.rs::hex_utf8`) so Hebrew never meets
shell quoting.

**Session history (Phase 104, WEB-DESIGN §4.2).** `prune` (every `stop`, every
`session-end`, every `session-meta set`) no longer deletes a row whose tmux session is
gone: `prune_with` stamps **`ended_at`** once (a later pass keeps the first time), clears
it when the name is live again, and keeps the row's mapping to its transcript so the
daemon can list, open and resume it (`server/internal/term/history.go`). Retention:
an ended row with **no `claude_session_id`** is dropped at once (nothing to open — the
old behaviour), one older than `HISTORY_MAX_DAYS` (90) is dropped, and only the
`HISTORY_MAX_ENDED` (100) newest ended rows are kept; an unparsable `ended_at` counts as
"now", never as ancient. `record_live` (user-prompt-submit / stop) clears `ended_at` and
records the hook payload's **`cwd`**. `SessionMetaEntry.extra` is a `serde(flatten)`
map, so a field a newer writer adds **survives an older reader's re-save** — before
this, an older CLI silently dropped unknown fields. Mixed-version caveat: a box still on a
pre-0.5.x CLI deletes ended rows until the desktop re-bootstraps it. The desktop only
READS this file (writes go through `ymux session-meta set`), so its struct copy in
`lib.rs` needs no change; it simply ignores the new fields.

**Zellij rows are never judged.** An entry may carry optional `mux: "zellij"`
(`SessionMetaEntry.mux`, additive; absent = tmux/legacy). `prune_with` `continue`s past
those rows: `tmux ls` never lists a zellij session, so judging them stamped every live
one `ended_at`. Residue: a deleted zellij session's row is never reaped.

**Writer key order** (`pick_session`, pure): `tmux display-message #S` → `$ZELLIJ_SESSION_NAME`
(equals what `zellij list-sessions -n` prints, the picker's join key) → `ymux-<sanitized
YMUX_PANE_ID>`; empty = absent. `resolve_session_name()` keeps its `Option<String>` shape;
`handle_hook` uses `resolve_session()` and stamps `mux: "zellij"` on `user-prompt-submit` and
`stop` when the zellij env supplied the key.

## Logging

CLI-side logging goes through `hook_log(level, msg)`, which writes into the remote log
files that `log_sync.rs` pulls back to the desktop's `debug.log`. `~/.ymux/log-level` is
read once per process. **Rule #1 applies with no exception here** — this code runs inside
the user's shell session and sees everything; the v0.4.5 hook-log migration is what made
every remote writer metadata-only, and the desktop copies those lines verbatim into an
LLM-readable file.

## Build

`npm run build:linux-cli` (from `app/`) cross-builds and stages `ymux-cli.exe`,
`ymux-linux-x64`, and `remote-manifest.json` into `src-tauri/resources/`. **It must run
before any cargo step on a fresh checkout** — `ymux-cli.exe` is gitignored and Tauri's
build script hard-fails without it. Staging is **by sha256, not mtime**, because
`resources/` is pulled in with `include_bytes!` and Cargo's staleness check is mtime-based:
re-copying a byte-identical file used to force a full rebuild of the 9.4k-line lib. The
musl cross-build links with `rust-lld` (see `src-tauri/.cargo/config.toml`), so no
external linker is needed on a Windows runner. macOS stages a native `ymux-cli` in
`build-macos-intel.yml` instead, because the staging script is PowerShell-only.

`build.rs` (32 lines) bakes the version. On a release build the Linux CLI rebakes itself
from `CARGO_PKG_VERSION` — expected churn, committed as part of the release.

## Invariants

- **Rule #3** — argv arrays. This binary builds remote commands constantly.
- **Rule #1** — hook payloads carry user prompts and tool arguments. Log metadata only.
- **Rule #8** — the tunnel HMAC token passes through here; never log it.
- A new verb is: clap subcommand + a `dispatch` arm in `rpc_server.rs` + a line in
  `docs/CLI.md`. Nothing generates one from another. `schedule` and `session open`
  are the exceptions: they call the host daemon, not `rpc_server.rs`. `session chief`
  starts `claude` and has no RPC arm.
- The app no longer answers on the legacy `winmux-` pipe; the CLI's `default_pipe_name_legacy`
  dial is only a client-side fallback and now finds no listener.
- `main()` no longer promotes `WINMUX_*` env to `YMUX_*` or folds `~/.winmux` into `~/.ymux`
  (`adopt_legacy_env` / `migrate_legacy_home_dir` removed); the `WINMUX_*` read fallbacks stay,
  and the remote `~/.winmux` fold is the bootstrap's `migrate_legacy_remote_dir`.

## Read the source when

You need a verb's exact flags or output shape (or read `docs/CLI.md`, which is the
user-facing contract), the browser-automation selector semantics, or the hook JSON
schema in `hooks/*.json`.
