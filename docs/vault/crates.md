---
vault: crates
covers:
  - app/src-tauri/crates/ymux-addons/src/lib.rs
  - app/src-tauri/crates/ymux-bootstrap/src/lib.rs
  - app/src-tauri/crates/ymux-core/src/lib.rs
  - app/src-tauri/crates/ymux-core/src/http.rs
  - app/src-tauri/crates/ymux-core/src/log_writer.rs
  - app/src-tauri/crates/ymux-core/src/ssh_exec.rs
  - app/src-tauri/crates/ymux-policy/src/lib.rs
  - app/src-tauri/crates/ymux-protocol/src/lib.rs
  - app/src-tauri/crates/ymux-ssh/src/lib.rs
  - app/src-tauri/crates/ymux-tunnel/src/lib.rs
  - app/src-tauri/crates/ymux-types/src/lib.rs
---

# The eight `ymux-*` crates

5,900 lines carved out of `lib.rs` across phases 51.A–51.H and 66–68. **The organising
rule is `AppState` coupling:** anything that takes `&AppState + &AppHandle` and stitches
helpers together is orchestration and stays in `app`; anything that takes plain
arguments and returns a result moved out here. That is why `connect_and_authenticate`
is still in `lib.rs` while the auth primitives it calls are in `ymux-ssh`.

Dependency direction: `app` → everything. `ymux-tunnel` → `ymux-core`. `ymux-core` →
`ymux-types`. The pure-data crates (`types`, `policy`, `protocol`, `addons`) depend on
nothing but serde, so a CLI or MCP subcrate can link them without the Tauri runtime.

## `ymux-core` (2,749 across 4 files) — the cross-cutting one

The only crate `app` cannot function without. Four files:

**`lib.rs`**
- **The user-visible logger** — `log_debug/info/warn/error(tag, msg)`, `log_at`,
  `set_log_level`/`log_level`, `prune_logs(retention_days)`, `clear_debug_log`.
  `DEBUG_LOG_MAX_BYTES = 5 MB`. `dlog`/`dlog_tag` are legacy info-level shims — **do not
  add callers** (Rule #9).
- `config_dir()` — and this is where the `%APPDATA%\winmux` → `ymux` migration runs,
  once, on upgrade.
  Resolution order: `YMUX_CONFIG_DIR` / `WINMUX_CONFIG_DIR` env → under `cfg(test)` or
  the `test-config-dir` feature, `temp_dir()/ymux-test-config-<pid>` → the real dir.
  Every dependent enables the feature in its dev-dependencies, so their tests never
  write the real `debug.log`; release builds never see it.
- `shell_quote(s)` — the only sanctioned way to put a value into a POSIX script
  (Rule #3).
- Pure layout walkers — `collect_panes`, `collect_panes_with_kind`,
  `first_terminal_connection`, `backfill_terminal_connections`.
- **Known-hosts / TOFU** — `KnownHost`, `KnownHostsFile`, `load_known_hosts`,
  `save_known_hosts` (per-pid tmp name + rename, so two processes cannot rename each
  other's partial file), `HostCheckOutcome`.
- `SshClient` — the russh `client::Handler` type used in every `Handle<SshClient>`
  signature, plus the `BridgeSpawner` callback the forwarded-tcpip handoff uses.
  `check_server_key` receives a `PublicKeyOrCertificate`: russh verifies the KEX
  signature first and calls this only on the initial key exchange, never on a rekey. A
  certificate is refused, because ymux advertises no certificate host-key algorithm and
  `known_hosts.json` holds plain keys only. An RSA key under 2048 bits is refused here,
  because ssh-key 0.7 no longer refuses it at decode. A forwarded-tcpip channel must call
  `reply.accept()` before the bridge starts: russh registers the channel only when that
  reply is processed. With no token or spawner the channel is rejected on the wire.
- **Session types** — `Session::{Local,Ssh}`, `LocalSession`, `SshSession`, `SshCmd`,
  and the map aliases `SessionMap`, `PaneSessionMap`, `ForwardMap`.
- `CoreState` — the 7 russh/session/forwards/watcher fields `AppState` wraps.
- **`pipe_name()` / `pipe_names()`** — the RPC endpoint paths,
  shared with `ymux-tunnel` so both ends resolve identically. The Unix side returns a
  *list* because macOS caps `sun_path` at 104 bytes. A config-dir override
  (`YMUX_CONFIG_DIR` / `WINMUX_CONFIG_DIR`) adds `-<8 hex>` (FNV-1a of the dir) to the
  primary name; without one the name does not change. **`pipe_path_for_panes()`** returns
  the value `spawn_local_pty` exports as `YMUX_PIPE_PATH`, only with an override: the CLI
  cannot derive the suffix. On Unix it is the first candidate shorter than `sun_path`.

**`log_writer.rs` (619)** — the queued writer behind the logger, and the reason
`flush_log()` is public: a panic on its way to an abort loses queued lines otherwise.
Rotation is safe across two processes sharing a config dir: `rotate` closes its handle,
takes `File::lock` on `debug.log.lock` around stat + rename only, and renames only if
`debug.log` is still over the cap (fail-open unlocked if the lock can't be taken);
`write_to_current` compares its handle to the path once per batch and reopens on a
mismatch, so a process whose file another rotated aside stops appending to `debug.log.1`.
The comparison is length plus `file_identity` — device + inode on unix, `None` on Windows,
where std's `file_index` is unstable. So on Windows a new `debug.log` that has grown to
exactly the rotated file's length is missed until the two lengths differ.

**`http.rs` (236)** — shared HTTP retry helper, added for the updater path on
restricted networks.

**`ssh_exec.rs` (542)** — the one drain loop for one-shot SSH exec. `exec(&Handle,
cmd, ExecOpts { timeout, stdin, stderr: Merge|Drop|Separate, max_bytes })` returns
`ExecOutcome { exit: Code|Signal|Unknown, stdout, stderr, timed_out }`. It takes a
handle, not a workspace, because provisioning connects before a workspace exists.
The copies it replaces stopped at the first of EOF / ExitStatus with the code
initialised to 0; OpenSSH usually sends EOF first, so a failed command read as success.
Rules that matter:
- The exit is only what the server said. Close or channel-gone with no status is
  `Unknown`, never 0. `require_code()` turns signal / timeout / unknown into `Err` for
  callers that need a number; a caller that tolerates them matches on `exit` and says why.
- `timeout` counts from after the request is sent; `None` waits for as long as the
  connection lives. Opening the channel has its own fixed 15 s bound (`Err`).
- After the exit, the wait for EOF is a grace: 500 ms idle, 5 s hard limit, so a daemon
  that holds stdout cannot burn the timeout, and output sshd flushes after the status
  still arrives. EOF without a status has no grace: a command can close stdout and run on.
- `timed_out` is true only if the exit is still unknown when the deadline hits.
- Going over `max_bytes` (default 32 MiB per stream) is `Err`, never a silent cut.
- Logs exit and byte counts only, never the command or the output (Rules #1, #8).

`Drain` is the pure state machine (no I/O, no clock of its own); the tests drive every
message ordering through it. `open_sftp` is here too: the one SFTP open, with the 60 s
per-request deadline (russh-sftp's default is 10 s per 255 KiB chunk), used by the app
crate and by `ymux-bootstrap`. `set_timeout` is a plain call, not awaited: it is
synchronous from russh-sftp 2.1.2, the floor the manifests set.

## `ymux-types` (1,019) — pure persistence/wire types

`Connection` (`local | ssh`, plus the retired `wsl` variant that still deserializes),
`LayoutNode` (`pane | split`), `PaneKind`, `SplitDirection`, `DiffSource`,
`BrowserState`, `EnvVar` (`secret: bool`, serde-default false — a secret row's value never persists in workspaces.json), `Workspace`, `WorkspaceGroup`, `KnownSession`.

**`LayoutNode::Pane`** carries `diff_source` and (Phase 91.F) **`diff_cwd: Option<String>`**
— which worktree a Diff pane is looking at, `None` = the workspace's own cwd. Both elide
when unset; `diff_cwd` is view state and deliberately did **not** bump the schema version.
`ymux-core`'s `backfill_terminal_connections` and every `LayoutNode::Pane { … }` literal in
the tree carry the field (a struct-literal add is exhaustive, so all of them do).

**`LayoutNode::Pane.smart_bidi: Option<bool>`** is retired: the setting moved to the RTL
profiles and nothing reads this field. It stays so an existing `workspaces.json` keeps its
shape.

**`LayoutNode::Pane.claude_running: Option<bool>`** (after `diff_cwd`, same `serde(default,
skip_serializing_if)` elision, no schema bump) persists "Claude is running in this pane" so a
reattach seeds the bidi TUI signal. Stale-true is accepted: see DECISIONS.md.

**`Workspace.tmux_session: Option<String>`** (Phase 90.B) marks a row the active-sessions
overview opened FOR one multiplexer session. Written only by `workspace_open_session`,
renamed by `tmux_rename_session`, elided when absent so old files round-trip byte-identical
(the round-trip test lists it). It is what makes Open idempotent, what the sidebar draws
the terminal glyph from, and the fallback that lets the row's first pane re-attach after a
restart on a machine whose localStorage never saw it. `parent_id`'s comment now names three
create paths, not two.

**`Workspace.is_folder: bool`** marks a pinned folder, git or not, so it stays a header
(`is_header` in lib.rs). Stored because a non-git folder has a `parent_id` but no
`is_project_root`. Serde-default false and skipped when false; no schema bump — an older
build that drops it is re-healed by `flag_pinned_folders` on the next load.

**`Workspace.name_is_user: bool`** (2026-12-10) records that the user named this workspace
(`workspace_rename`, or a real name change in `workspace_update`). Then `name` beats the
session's and Claude's automatic titles on the card and, on a one-pane screen, in the pane
header. Serde-default false and skipped when false; an older build that drops it only falls
back to the automatic titles.

**`Workspace.tabs_mode: bool`** is worth reading the comment on. It renders the
workspace's panes as a tab strip instead of a split grid — and it is a **flag, not a
`LayoutNode::Tabs` variant**, deliberately. The `layout` tree is untouched by the mode:
tabs are just `collect_panes(layout)` in DFS order, so flipping to tabs and back restores
the exact splits with their ratios and nesting. A third `LayoutNode` variant would make
every `match` non-exhaustive (~44 sites in the app crate alone), would be lossy in both
directions, and an older ymux reading a `Tabs` node out of `workspaces.json` could not
render it at all. It is also one of the keys excluded from the "grandfathered" list in
the migration test — check that list before adding another.

**`Workspace.intent: Option<String>`** (BRIEF) — the user's one-line session goal,
shown/edited on the Briefing card. Elided when unset (byte-identical round-trip for
untouched files; it is in the elision test's key list), but a SET intent is a field a
0.5.0 build would drop on save — which is why its addition bumped
`WORKSPACES_SCHEMA_VERSION` to 3 (see the constant's doc in `app/src/lib.rs`).

**`Workspace.known_sessions: Vec<KnownSession>`** (Phase 91.C) — a ROOT workspace's memory
of the sessions seen on its host, in first-seen order. `KnownSession { name, display?,
claude_session_id?, cwd?, last_seen }`: everything but `name` elided, so a plain shell
session costs two keys. Merged by `workspace_remember_sessions` (backend-core.md); it is
what lets a sidebar row for a session that vanished from the host be shown greyed and
resumed with `claude --resume`. In the elision test's key list, and adding
it bumped `WORKSPACES_SCHEMA_VERSION` to 4 — a 0.5.1 save would drop it. (Round 1's
`sessions_mode` flag was removed the same day, before any release.)

**`Workspace.multi_agent: bool`** is the machine-header toggle for "more than one agent". Serde-default false and `skip_serializing_if = "is_false"`, so a legacy row stays byte-identical (`workspace_minimal_legacy_load` asserts it is false). The elision test's key list names nine skipped keys, `multi_agent` last. Adding it did **not** bump `WORKSPACES_SCHEMA_VERSION` — same rationale as `tabs_mode`: an older build that drops a `true` falls back to one agent. The wizard reads it on the machine, not on the screen (`screen_under` does not copy it).

Deliberately **no business logic** — structs, enums, serde attrs, and the small helpers
serde references by name (`default_true`, `is_true`, `is_terminal_kind`). ts-rs binding
regeneration is isolated here, which is the point: the frontend's `src/bindings/` comes
out of this crate.

## `ymux-ssh` (385) — pure auth primitives only

~270 LOC of actual surface: `AuthMethod` (which method succeeded),
`key_load_needs_passphrase` (an error-message classifier), and `pkwh`/`pkwh_pub` (an
RSA-aware `PrivateKey` wrapper), and `auth_with_agent_identity` (one agent identity: RSA
signs with SHA-512, a certificate identity is skipped; generic over the handler so the
wizard's `TestClient` shares it). Functions that take a `Handle<SshClient>` plus
credentials and return a result — nothing that needs `AppState`.

`try_authenticate` step 3 (default keys `~/.ssh/id_{ed25519,ecdsa,rsa}`) takes its paths
from the pure `default_key_paths(Option<String>)`. With neither `USERPROFILE` nor `HOME`
set it gets `None`, logs "step 3 skipped, no home dir" and falls through to step 4
(password) — it no longer returns `Err` and aborts the ladder.

## `ymux-tunnel` (527) — the reverse tunnel

Bridges a remote-forwarded TCP channel to the local RPC endpoint. The preamble is an
**HMAC-SHA256 challenge/response**, not a plain token, so the shared secret never travels
in cleartext.

**`CHALLENGE_TAG` emits `YMUX-CHALLENGE`** (flipped from the legacy tag after 0.5.0). Both
ends still read *and mirror* either dialect, so `WINMUX-RESPONSE` is accepted; the Go
counterpart is `ChallengeTag` in `server/internal/hooks/hooks.go`. **Flip both
together or not at all.** Every rejection after the response line is read writes a verdict
first: `<peer's tag>-DENIED bad-mac`, and `<peer's tag>-DENIED bad-format` for hex that does
not decode (that arm used to return with no verdict line). A line with neither RESPONSE tag
gets `YMUX-DENIED bad-format`. Rule #8: the token never reaches a log. That includes
`exec_simple`'s error text: it names the exit code and never the command, because the
`last.env` script holds the token and callers log that error.

`render_env_file` (the `~/.ymux/run/last.env` body) writes `YMUX_*` lines only; the `WINMUX_*`
dual-write was dropped, the CLI still reads the legacy names as a fallback. So the file is
3 lines with a pane id, 2 without (`env_file_terminates_every_line_including_the_last`).

## `ymux-policy` (542) — the 3-state permission engine

Phase 18's PreToolUse integration routed **every** matched tool call to a blocking
approval card. In Claude Code's `default` permission mode that stalled the agent on each
Bash/Write/Edit until the user clicked — and if the user was away it timed out and was
conservatively denied, so Claude could make no progress. That foot-gun is why the feature
was shelved, and this crate is what unshelved it.

`evaluate(tool_name, bash_command)` → `Verdict { decision, … }`:

- **`Auto`** — allow immediately, no card. The common case: ordinary edits, normal shell
  commands.
- **`Gate`** — surface the approval card and wait. Elevated-but-legitimate: sudo,
  recursive deletes.
- **`Deny`** — refuse outright.

`split_chained_command` exists because `a && b; c` must be judged per command, not as one
string. `rpc_server::push_policy_audit` records the outcomes. The Block half also exists
in Go (`server/internal/agent/policy.go`, 2026-11-09): **a change to `BLOCK_PATTERNS` must
be made on both sides**, and `server/internal/agent/testdata/policy.json` is the shared test.

`canonical_tool_name` runs at the start of `evaluate_with`. It maps Grok's tool names
onto the Claude names this crate already knows, and a Claude name maps to itself.
`run_terminal_command` and `Shell` become `Bash`, so `rm -rf /` is Block and a plain
`sudo` is Gate. `search_replace`, `hashline_edit`, `StrReplace` and `EditNotebook`
become `Edit`; `write` becomes `Write`; those stay Auto. `spawn_subagent` becomes
`Task`. The CLI phone forward sends that canonical name. Go's `BlockedBy` still
returns a pattern only for `Bash`, so the fixture gained no Grok row and `policy.go`
did not change.

## `ymux-protocol` (327) — mobile/web wire types

Shared between `ymux serve` and its clients (Android first, web later). Pure data.

- **WebSocket.** Control messages are JSON **text** frames (`ServerMsg` / `ClientMsg`);
  high-rate PTY bytes are **binary** frames (see `frame`), to keep base64/JSON overhead
  off the hot path.
- Default port **7878**.
- Each in-flight hook approval carries a `req_id`, so either the desktop or the phone can
  resolve it — whoever answers first wins, and the other side receives
  `ServerMsg::HookResolved`.

## `ymux-addons` (311) — add-on manifest schema + registry

An add-on is anything ymux installs on a remote: the CLI binary, the tmux config, the
Claude hooks, the `ymux-insights` daemon, and (Phase 112) `ymux-web`, the browser
frontend — whose manifest version is the placeholder `WEB_VERSION_PLACEHOLDER`
("embedded"); the app crate fills in the real label at run time (vault backend-remote §
web_addon.rs). Before Phase 68 each had a bespoke installer;
this gives them **one shape** so the desktop manager can install/update/remove/detect
uniformly. Pure data — no IO. The SSH side and the `Builtin` routine dispatch live in
`app/src/addons.rs`.

**`INSIGHTS_VERSION` must equal `core.Version` in the Go server, character for
character.** The desktop compares a remote's `ymux-server --version` against this
constant to decide whether to offer an update, so a mismatch is not cosmetic: the two
had drifted to `2.2.0` here versus `2.2.1` there, which made every 2.2.1 remote look
*newer* than the version the desktop ships and silently stopped the update offer.
Phase 95 set both to `2.3.0`; Phase 96 to `2.4.0`; Phase 100 to `2.4.1`, its live-test fix to `2.4.2`, Phase 101 (B3) to `2.5.0`, Phase 102 (B4) to `2.6.0`, Phase 103 (B5) to `2.7.0`, Phase 104 (B6) to `2.8.0`, Phase 108 (C4) to `2.9.0`, Phase 109 (C5) to `2.10.0`, Phase 110 (C6) to `2.11.0`, Phase 111 to `2.12.0`, Phase 113 (D2) to `2.13.0`, Phase 114 (E) to `2.14.0`, its Android-push diagnostics + browser Hebrew font to `2.14.1`, Phase 115 (F1, the workspace tree in the browser) to `2.15.0`, Phase 116 (F2, the File Manager) to `2.16.0`, Phase 117 (F3, panes + Context Rail) to `2.17.0`, Phase 118 (F4, Diff pane + worktrees) to `2.18.0`, Phase 119 (F5, claude tools + presets) to `2.19.0`, `context.inject` + Block rules on the daemon to `2.20.0`, the session-history search (Orca idea #9) to `2.21.0`, hibernation of idle agents (Orca idea #8) to `2.22.0`, the scheduled prompts (Orca idea #5) to `2.23.0`, the agent-control tools and the remote MCP gateway to `2.24.0`. Bump them together, in the same
commit, or the daemon you just rebaked never reaches a single server.

## `ymux-bootstrap` (628) — remote CLI deploy

Remote commands go through `ymux_core::ssh_exec` (stderr dropped, output never logged; a
signal or a missing status is `Err`). Detect the remote arch, hash any existing binary, upload via SFTP when it does not match
the manifest, maintain the `~/.ymux/bin/ymux` symlink. Best-effort, called after auth
succeeds and before the user's shell channel opens. `ensure_tmux_conf` uploads
`ymux-tmux.conf` to `~/.ymux/tmux.conf` on the same hash gate (remote `sha256sum` vs the
manifest's `tmux-conf` entry) and does nothing else: applying it to a running tmux
server is the attach script's `source-file -q` (backend-core.md § Multiplexer
wrappers), not the bootstrap's job. **It runs on both exits** — after an upload and in the
binary-hash-matches early return (`AlreadyOk`). Until Phase 98 only the upload path
called it, so a host whose CLI was already current never received a new conf.

**No `tauri` dependency, by explicit decision.** The caller resolves resource paths and
passes in the manifest plus a resource-loader closure; `bootstrap()` does all the russh +
SFTP work without ever touching an `AppHandle`.

It also runs the zombie `port-watch` reap from a prior session. Until Phase 86.B the
pattern was `[w]inmux-linux-x64$` — the pre-rename binary name, anchored at end of
line — which never matched the real cmdline `…/ymux port-watch --workspace <id>`, so
the reap had been a no-op since the rename. Now `/([w]inmux|[y]mux) port-watch `.

`ensure_hooks_installed` runs `setup-hooks --agent claude --source bundled` and then
`--agent grok`, each with `|| true` and without `--force`. A machine with no Grok
exits 0 (`NotDetected`) and the connect continues.

## Invariants

- **Rule #4** — no `unwrap`/`expect` outside tests anywhere in these crates. They have no
  `main()` to be the exception.
- **Rule #9** — `ymux-core`'s `log_*` is the user-visible logger. `tracing::*` is
  engineer-only and dev-build-only. Pick by audience.
- A crate that grows a `tauri` dependency has stopped being one of these crates. That is
  the line the split was drawn on.

## Read the source when

You need an exact type's serde field names (the frontend mirrors them via ts-rs), the
policy rule tables, or the handshake byte sequence. Wire formats are documented in
`docs/PROTOCOLS.md`.
