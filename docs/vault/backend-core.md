---
vault: backend-core
covers:
  - app/src-tauri/src/lib.rs
  - app/src-tauri/src/agent_runs_store.rs
  - app/src-tauri/src/ipc_meter.rs
  - app/src-tauri/src/ipc_guard.rs
  - app/src-tauri/src/pty_emit.rs
  - app/src-tauri/src/main.rs
  - app/src-tauri/src/sessions_overview.rs
  - app/src-tauri/src/secret_env.rs
  - app/src-tauri/src/config_lock.rs
---

# Backend core — `lib.rs`

**Windows are built programmatically, not in `tauri.conf.json`** — its `windows` array is
empty on purpose. `main` is built in `.setup()` with `.devtools(false)`; `popout_pane`
builds `popout-<sid>` terminal windows and `workspace_browser::browser_popout_open`
builds `browser-popout-<ws>`. All three share the same three non-negotiables: the
builder call must be in an **`async`** command (on Windows `WebviewWindowBuilder`
deadlocks from a synchronous one — the shell appears, the webview stays blank white), the
URL must be a **clean `index.html`** with the id carried by the window LABEL (the built
app's asset protocol serves a blank page for any suffixed path), and lifecycle is wired
through `on_window_event` on `Destroyed`, never `CloseRequested`. Each label prefix needs
its own file in `capabilities/`; the globs are prefix-anchored, so `browser-popout-*` is
not covered by `popout-*`.

`teardown_workspace_runtime` is the single place a workspace's runtime state dies: the
Browser child Webview, its pop-out OS window (`close_popout_window` — otherwise the
window outlives the workspace), its Browser login state (`cleanup_workspace_sessions(app, ws)`: tunnel cookies, macOS per-workspace data store, legacy session dir), the bootstrap verdict, and the
reverse-tunnel state.

**13,966 lines, and about 1,700 of them are `#[cfg(test)]` at the bottom.** It is the
"everything else" module: app state, the workspace data model and its persistence, the
PTY and SSH spawn paths, the multiplexer (zellij / tmux) plumbing, and ~70 Tauri
commands. `main.rs` is 6 lines — the Windows-subsystem flag and `app_lib::run()`. Never
put logic there.

## Shape of the file, in order

| Lines | What |
|---|---|
| 1–40 | `mod` declarations for the 34 sibling modules; `use ymux_tunnel as tunnel` |
| 40–280 | `AppState`, `AgentRunState`, `FeedItem`/`FeedStore`, `NotificationItem`, `LoadState` |
| 305–830 | `WorkspacesFile`, config paths, `machine_id`, `save_to_disk`/`load_from_disk`, migrations |
| 1190–1570 | Pure layout-tree walkers (`close_pane_in`, `set_split_ratio_in`, …) |
| 1570–2220 | Shell detection, UTF-8 arg/env quoting, Smart Connect script builder, `emit_data` |
| 2224–3100 | `spawn_local_pty`, the zellij verb wrappers, tmux attach script, `spawn_wsl_pty` |
| 3100–4600 | SSH: key offer/generate, `connect_and_authenticate`, `spawn_ssh`, `TunnelLease` |
| 4600–5000 | Port watcher, workspace↔ssh-handle lookup |
| 4986–7270 | Workspace/group/layout Tauri commands |
| 7274–9500 | Connect path: `workspace_ensure_connected`, `pane_connect`, session listing/labels/owners |
| 9798–10180 | `pane_kill_session`, `pane_disconnect`, pty write/resize, feed, `doctor`, `popout_pane` |
| 10185–10760 | `run()` — the Tauri builder |
| 10759+ | Unit tests, one `mod` per concern |

## Key types

- **`AppState`** ([AppState@lib.rs:160](../../app/src-tauri/src/lib.rs)) — the single managed Tauri
  state, `Clone` because every field is an `Arc<Mutex<…>>` and the RPC server task needs
  its own handle. It **wraps** `ymux_core::CoreState` at `state.core`: `sessions`,
  `pane_sessions`, `forwards`, `port_watchers`, `detected_ports`, `port_watcher_tasks`,
  `diff_pane_watchers`. Next to those, `port_watcher_hosts` (Phase 86.C, on `AppState`
  itself): one remote `port-watch` per (host, port, user) — the first workspace to connect
  is the *owner*, siblings are *subscribers*, and the owner slot is released when the
  watcher's exec channel ends or the lease drops so the next `try_ensure_port_watcher`
  from any sibling re-spawns. Taken alone, never nested under another lock. Everything else — `workspaces`, `load_state`, `notifications`,
  `pane_status`, `active_panes` (workspace_id → active pane_id, set by the `pane_set_active`
  command via the pure `set_active_pane` helper, which rejects empty ids with `pane_set_active: empty workspace or pane id`; in-memory, last write wins, taken alone), `agent_runs`, `feed`, `notes`, `settings`, `recent_paths`,
  `console_buffer`, `claude_paths`, `bidi_filters`, `workspace_browsers`,
  `browser_create_lock`, `bootstrap_guard`, `tunnel_registry` — is app-shell concern and
  lives on the outer struct. **Reach russh state through `state.core.<field>`.**
  `emit_pane_status_event` also writes `pane_status` (empty text removes the slot; lock dropped before `emit`; the guard is bound to a local first — as an `if let` tail-expression temporary it would outlive `state`, E0597).
  `schedule_status_clear(app, pane_id, expected, secs)` clears only if the slot still holds `expected` (`clear_if_current`), so a late timer cannot wipe a newer status.
- **`Session` / `LocalSession` / `SshSession` / `SshCmd`** — defined in
  `ymux-core`, re-exported here so `crate::Session` still resolves. See `crates.md`.
- **`Connection`, `LayoutNode`, `Workspace`** — `ymux-types`. `LayoutNode::Pane` carries
  its own optional `connection`, so one workspace's leaves can target different hosts. It
  also carries `diff_source` and (Phase 91.F) `diff_cwd` — which worktree a Diff pane is
  looking at, `None` = the workspace's own cwd. `diff_cwd` is view state, so it did **not**
  bump `WORKSPACES_SCHEMA_VERSION` (a bump makes an older build refuse to save).
  `claude_running: Option<bool>` follows the same pattern; `pane_set_claude_running`
  writes it via `persist()` and emits `workspaces:changed`. `smart_bidi: Option<bool>` is
  retired: it stays on the leaf so old files keep their shape, and nothing reads it.
- **`LoadState`** — `Loaded | Failed`. A poison flag: if `load_from_disk` hit a real
  read/parse error, `persist` refuses to write, because saving in-memory state over a
  file we failed to understand destroys the user's workspaces.
- **`FeedStore`** — `items` (the cards, capped at 50) plus `pending` (request id → the
  oneshot sender a blocking hook waits on). `resolve_feed` is the single transition out of
  `FeedItemState::Pending` and `decide_feed` its only caller: the first decision wins, a
  later one for the same request is a no-op. Detail in `backend-rpc.md` § feed.
- **`AppState.secret_env`** — `secret_env::SecretEnvStore` (see `secret_env.rs`). `persist`
  runs `reconcile_secret_env` FIRST (before the `LoadState` gate) so no `secret: true` row
  keeps a value in `workspaces`; the store is saved (per-pid tmp + rename) to `<config>/secret-env.json` when it
  changed, and a store failure returns `Err("secret env not saved: ..")` after
  `save_to_disk`. Startup loads the store beside `load_from_disk` and reconciles after it.
  `SecretEnvStore::load` skips undecryptable blobs (`log_warn` owner+key, never the blob); the next save drops them, so one bad row cannot wipe the valid ones.
  The body is `persist_parts(workspaces, load_state, secret_env)` and
  `reconcile_secret_env(workspaces, secret_env)` — the bare fields, not `&AppState`, so
  `secret_env_persist_tests` build them without `AppState::default()` (which drags tauri
  into the test binary: STATUS_ENTRYPOINT_NOT_FOUND on Windows before any test runs).
  `workspace_secret_env_keys(workspace_id)` returns names only.
  Pinned by `secret_env_persist_tests` (end of lib.rs); the save-failure cases are `cfg(windows)` because `SecretEnvStore::save` is a no-op elsewhere.
  `pane_connect` first clears the pane status (`pane:status ""`), then runs `secret_env::split_env` → plain rows to `schedule_setup_injection`,
  secret rows resolved by `env_owner` and passed to `spawn_local_pty(.., secret_env)` →
  `cmd.env` (never typed). Unresolved names → pane status `secret env not set: K (re-enter
  in workspace settings)`; WSL panes get a status, no delivery. The `Connection::Wsl` arm first runs `local_setup::wsl_pane_problem` (missing wsl.exe / no distro / wanted distro absent) → `log_warn`, status text, `Err` before `spawn_wsl_pty`; a probe error fails open. `build_tmux_attach_script`
  takes `secret_keys` (names only) and appends them to tmux `update-environment` (a local pane adds `YMUX_PIPE_PATH` to that list, and `spawn_local_pty` exports it, only with a config-dir override); the SSH pane passes the names of its `secret_env` rows (WSL passes none).
  `spawn_ssh(.., secret_env)` calls `secret_env::deliver_ssh` right after
  `channel_open_session`, before the best-effort `set_env(false, ..)`; refused names → pane
  status `environment variable refused by sshd: K` + `log_warn`, connect continues.
- **`PaneAgentState` / `AgentRunState` / `PaneAgentSnapshot`** — per-pane Claude state,
  in `AppState.agent_runs` (`golden_transitions_match_the_go_port` reads
  `server/internal/agent/testdata/state.json`, shared with the Go port; `state_since` is
  not in it, because Rust stamps the wall clock here and Go takes it as a parameter).
  `apply_hook(subkind, notification_type)` is the transition
  table and it is the **single owner** of the state machine; the frontend only paints
  what it is handed. `Failed` (`"failed"`) is entered by subkind `stop-failure` (turn died
  on an API error) and exits like any state, e.g. the next `user-prompt-submit` → Running.
  The entry is removed, and an Unknown `pane:agent-run` emitted (seq+1), by
  `clear_pane_agent_run` on `workspace_close_pane` and workspace-delete teardown
  (`teardown_workspace_runtime`); no emit when the pane had no entry.
  `session_id` holds the Claude session the pane runs (set by `user-prompt-submit` and
  `stop`, persisted), and `session_end_is_ours` compares a SessionEnd against it.
  `NEEDS_INPUT_NOTIFICATIONS` and `RESUMED_NOTIFICATIONS` list the
  `notification_type` values that mean "blocked on the user" and "unblocked"
  (`tool_running` is ours, not Claude Code's: the CLI sends it in `auto` mode). A `stop`
  arriving after a notification still wins, an unmapped notification changes nothing,
  and a long turn does not keep resetting its own clock — all of that is pinned by unit
  tests in the same file (and ported, with the same test names, to the daemon's
  `server/internal/agent/state.go` in Phase 99 — change both). Transitions reach the UI as the **`pane:agent-run`** event via
  `emit_agent_run_event`, which carries `(started, avg, state, since, seq)`; `seq` bumps
  only on an applied transition, so a no-op skips the emit. Persisted
  across restarts by `agent_runs_store.rs`: `<config>/agent-runs.json` (v1) is written on
  `RunEvent::Exit` and restored in `setup` right after `load_from_disk()`, each run keeping
  its state timestamp. Restore drops Unknown state, entries without a timestamp, entries
  `>= STALE_AFTER` (6h, same cutoff as `STALE_AFTER_MS` in `paneAgentState.ts`) old, and
  pane ids not in the loaded workspaces; a future stamp counts as age 0. Corrupt file or
  unknown version → `log_warn` + empty. Unit tests live in that file; the first hook after
  restore corrects any stale-but-kept state. Its sibling store is
  **`AppState.briefs`** (`HashMap<pane_id, PaneBriefEntry>` from `brief.rs`, covered in
  `backend-rpc.md`): per-pane agent briefs + last user prompt, same in-memory-only
  rationale, emitted as `pane:brief` via `emit_brief_event` and hydrated by the
  `pane_briefs` command — the `pane_agent_states` pattern verbatim. Phase 105
  added **`AppState.context`** (`context_store::ContextState`, also in
  `backend-rpc.md`): the per-Claude-session first prompt + brief log, the one
  piece of brief state that IS persisted (`<config>/context/sessions/`); setup
  calls `context_store::startup` right after loading notes.
- **`workspace_set_intent`** (BRIEF) — sets/clears `Workspace.intent` (trimmed;
  empty clears), persists atomically, emits `workspaces:changed`, returns the
  updated `Workspace`. The log line carries the intent's LENGTH only — it is user
  content. Adding the field bumped `WORKSPACES_SCHEMA_VERSION` 2→3.
- **`workspace_set_tabs_mode`** — flips `Workspace.tabs_mode` and emits
  `workspaces:changed`. The layout tree is not touched; see `crates.md` for why this is
  a flag and not a `LayoutNode` variant.
- **`workspace_remember_sessions(ws, entries, forget)`** (Phase 91) folds a host's live
  session list into the ROOT workspace's `known_sessions` through the disk-free
  `merge_known_sessions` (`known_sessions_tests`): matched by name, an incoming `Some`
  overwrites and a `None` never erases (a quiet hook must not drop the `--resume`
  handle), unknown names append in first-seen order, `forget` removes, and rows absent
  from the live list are KEPT — that absence is the grey list. It persists only when the
  merge reports a change, and a refresh that only bumps `last_seen` counts as a change
  once per `KNOWN_SESSION_TOUCH_SECS` (300 s), so the sidebar mirror's 30 s poll does
  not churn workspaces.json.
- **`workspace_pin_project_folder`** — persist a folder as a child workspace (CLONE of
  the parent's connection, `single_terminal_layout`). It only persists; validation is
  the caller's `project_folder_probe` (`backend-panes.md` § Git), and since the no-git
  fix the command takes **`is_project_root` as a parameter** — the probe's verdict —
  instead of hardcoding `true`. A directory without a repo therefore pins as a plain
  demoted folder (the same state `workspace_set_project_root(false)` produces, no
  worktree scan) rather than being refused; the sidebar's "Check for a git repository"
  promotes it after a later `git init`. The body is the disk-free
  `pin_project_folder_in` (`pin_folder_tests`). Refusals: empty path, unknown parent,
  a parent already inside a project folder. **The same folder already pinned under the
  same parent is not an error** (2026-12-08): `pinned_folder_under` finds it — a HEADER
  child (`is_folder || is_project_root`, the sidebar's own rule) whose cwd matches by
  `same_folder_path` (trailing separators ignored; a Windows-shaped path also ignores
  case and backslash vs slash; POSIX stays exact) — and the command reveals it and activates
  its first screen (`PinOutcome::AlreadyPinned`). The old check matched ANY child with
  that cwd, so a session row or `shell` screen in the directory refused the pin with
  "already pinned here" while no folder was drawn. Both outcomes run
  `reveal_workspace`: un-collapse the row, every ancestor and the root's group, because a
  pin under a collapsed machine or group landed out of sight.

## Persistence — the part to get right

`%APPDATA%\ymux\workspaces.json`, via `save_to_disk` ([save_to_disk@lib.rs:1082](../../app/src-tauri/src/lib.rs)), which hands the
gate + merge + write to `write_workspaces_text(path, ours, last_known)`
([write_workspaces_text@lib.rs:1051](../../app/src-tauri/src/lib.rs)). The path and the merge base are
parameters so a test can run two "instances" (two bases) over one tempdir.

1. Serialize to pretty JSON.
2. **Three-way merge before writing.** `LAST_KNOWN` (a `static Mutex<Option<String>>`)
   holds the file text as this process last read it, or the `ours` text of its last save.
   It must never hold the merged result: with the merged text as the base, the next save
   finds disk == base, takes the fast path, and drops the other writer's rows with no log
   line. So after one merge, every later save takes the merge path. `LAST_LANDED_HASH` sets
   only the log level: a save that finds our own earlier merge on disk logs at debug, not WARN.
   A merge always writes our schema version, so an older number cannot stay on disk.
   `save_to_disk` re-reads
   the file and hands `(ours, base, theirs)` to `workspaces_merge::reconcile`. Reason:
   a stable build and a dev build share `%APPDATA%` unless someone sets
   `YMUX_CONFIG_DIR` (or the pre-rename `WINMUX_CONFIG_DIR`), and a plain dump is last-write-wins across the whole document —
   the older binary silently drops every field its structs don't know.
3. **The schema gate**, between reading the file and merging onto it.
   `WORKSPACES_SCHEMA_VERSION` (currently 4: v2 nesting, v3 `intent`, v4 Phase 91's
   `known_sessions`) is stamped on every write through
   `serialize_with`, not by assigning the field — the invariant is "what we WRITE is
   current", and serialization is the one place that cannot be bypassed.
   `schema_gate(on_disk, last_written)` is a pure function (extracted for the same
   reason `resolve_effective_session_name` was: the cases that matter need two binaries
   sharing a config dir, which no test can arrange) returning one of three things:
   **Refuse** when the file on disk is NEWER than this build — a hard `Err`, because
   merging would mean understanding keys we have never seen; **WarnDowngrade** when an
   older build got there first — write anyway, since refusing would leave the user
   unable to save for as long as that build is open, and the merge in step 2 is the
   real repair; **Write** otherwise. `schema_version_of` is deliberately tolerant —
   absent, empty, malformed and version-less all read as "carry on" — because a
   refusal hangs off it and a stray byte must never lock a user out of saving.
   **Know the limit:** this cannot stop an already-shipped 0.4.x build, which never
   reads the field and will write v1 back over a v2 file. Step 2 is what covers that
   case; the gate adds the log line that was missing when it cost hours in 2026-08.
4. Write `workspaces.<pid>.tmp`, `write_all`, **`sync_all`**, then `rename`. Rule #7.
5. `write_workspaces_text` stores `ours` as the merge base. `remember_file_text` sets it on load.
6. Log line records `N workspaces: R root / N-R nested / P repo` — the tree *shape*,
   not just a count, because two pinned folders once lost `parent_id` with nothing in
   the log to bracket when.
7. **Config-dir gate.** The top of `run()` calls `config_lock::gate_for_process(dir)`, after
   the panic hook and BEFORE the WebView2 block: with persistence off, that block deletes the
   profile folder, and a second instance must not reach it. The gate takes an OS file lock
   (`File::try_lock`) on `<dir>/ymux.lock` and keeps the handle in a static for the process
   lifetime; the holder's `{pid, started_at, exe file name, version}` goes to a SEPARATE
   `<dir>/ymux.owner.json` (tmp + rename) because Windows locks block other handles from reading
   the locked file. On `HeldBy` the launch calls the `app.focus` RPC on the holder and exits 0.
   The call runs on a worker thread with a 4 s limit, because a Windows pipe `File` has no read
   timeout and a hung holder would block forever; it retries the connect, because the holder
   binds its RPC endpoint only at the end of `setup()`. If `app.focus` fails, the launch tries
   the lock once more (the holder can exit during the wait, which also covers a tray quit and
   relaunch). If the lock is still held, it shows a native dialog with the holder's pid and
   version (`MessageBoxW` / `osascript`, because the Tauri dialog plugin needs an AppHandle that
   does not exist yet) and exits 1. The updater does not reach the gate: the NSIS path runs an
   interactive installer and the old app exits 800 ms after it starts it, and the macOS relaunch
   script waits for the old pid to die before `open`. A free lock with a leftover owner file
   (crash/kill; the OS drops the lock) is a replace, not an error: `Acquired { stale: Some(old) }`
   carries the dead holder's record and logs a WARN with its pid + version. `started_at` is an
   RFC 3339 string. Any lock failure is fail-open (`Unavailable`, WARN). The lock binds only
   builds that take it, so the merge in step 2 is still what protects against an older build.
   A background thread also scans processes for a pre-rename image name (case-insensitive
   `winmux`) and WARNs per hit with pid + image name — the older build that the schema gate
   cannot stop. Logs carry pid/version/exe file name only, no full paths.

`load_from_disk` repairs on the way in and each repair is logged, in this order: WSL→Local
connection rewrite (`migrate_wsl_workspaces`), `migrate_legacy_project_folders`,
`normalize_parents`, **`flag_pinned_folders`** (sets `is_folder` on any row that has
children but neither header flag — heals folders the old derived rule called screens;
idempotent, logged per id), **`migrate_headers_to_screens` (Phase 92)**, the per-workspace
backfills, `backfill_sort_orders`. That whole chain is `migrate_loaded(file, text)`, split
out of `load_from_disk` so tests can run it on a parsed file; it saves only if it changed
something, and a second run over its own output must change nothing — so when neither the
workspace nor any pane had a connection, the workspace takes the `Local` the pane backfill
just gave its panes in the SAME pass (otherwise the next load "migrated" again). Since Phase 92 the legacy "no layout → single pane"
backfill and the startup auto-destroy sweep both **skip headers** (`!is_header(ws)`) — a
header is paneless by design, and either one would have re-grown or deleted it on the next
load. Other files in the same dir, each with the same
tmp+rename discipline: `machine-id` (stable per-install id, deliberately **not** in
settings.json so "Reset all settings" can't change this machine's identity),
tmux labels, session owners.

## Local Insights sampler spawn

`setup()` calls `insights_local::spawn_sampler((*state).clone())` right after the
rpc_server spawn, and `lib.rs` declares `mod insights_store;`. The sampler is a detached
task that idles unless a Local workspace exists; details in `backend-claude.md`.

## Spawning a shell

`pane_connect` ([pane_connect@lib.rs:9577](../../app/src-tauri/src/lib.rs)) is the front door and takes
a wide argument list because every connection mode funnels through it: `persistent`,
`mode` (`default | tmux | plain | cmd | claude`), `cwd_override`, `cmd`, `claude_args`, `smart_bidi`,
`tmux_session_name`, plus the credential arguments.

- Connection resolution prefers **the pane's own** `connection`, falling back to the
  workspace's. That is what stops an SSH workspace from quietly spawning a local shell
  in a pane that was split off a FileManager or Browser pane.
- **Local** → `spawn_local_pty`: ConPTY pair via `portable_pty`, shell from
  `pick_default_shell`, a reader thread that emits `pty:data` and cleans itself out of
  the session maps on child exit. `persist_session: Option<String>` picks the
  multiplexer by `cfg`: **zellij on Windows, tmux on macOS/Unix**. This is the one place
  the platforms genuinely differ, and it is deliberate (CLAUDE.md § Platforms).
- **SSH** → `connect_and_authenticate` then `spawn_ssh`: auth chain is ssh-agent
  (OpenSSH + Pageant, each wrapped in `catch_unwind` to absorb upstream panics) →
  explicit key file (optional passphrase) → default `~/.ssh/id_*` → password. Then
  best-effort bootstrap, `tcpip_forward(0)` for the reverse tunnel, env file via
  `ymux-tunnel`, shell channel with `set_env` for the `YMUX_*` vars, `request_pty`,
  `request_shell`, channel-pump task. The pump splits the channel: a writer task owns
  `SshCmd` (data, resize, kill) and the loop only reads. russh's per-channel receiver is
  bounded to 100 messages and the session task blocks when it is full, so a write parked
  on the server's window inside the read loop would hang every channel on the connection.
  Next to the background `check_remote_hooks` it also
  spawns `web_addon::spawn_auto_update` (Phase 112): a host that has the `ymux-web`
  add-on is brought to this desktop's frontend in the background. `setup()` calls
  `web_addon::init` to read the embedded frontend once. (`invoke_handler` also registers
  `pairing::mobile_pairing_set_shell`, Phase 113, `pr_status::diff_pane_pr_status`, the
  Diff pane PR card, and `provisioning::agents_status` plus
  `provisioning::agents_install_missing`; see `backend-panes.md` and `backend-remote.md`.)
- `emit_data` ([emit_data@lib.rs:2719](../../app/src-tauri/src/lib.rs)) is UTF-8 **boundary-safe** —
  it buffers a partial multibyte sequence rather than emitting a broken string, and it
  decodes BEFORE the OSC parser and the bidi filter (both see whole chars). Do not
  "simplify" it. It does **not** emit itself: decoded text goes to `pty_emit.rs`, one
  flusher thread that sends `pty:data` on the leading edge after a quiet spell (keystroke
  echo is immediate), then at most every 33 ms per session, early at 1 MB pending, and
  never while idle. `emit_exit` goes through the same thread and flushes that session's
  text first, so the last bytes never land after `pty:exit`. Reason (2026-09-24): every
  emit is an `evaluate_script`, which on macOS flips WebKit's throttle state ~4 times;
  per-`read()` emits were 10–14/s on one busy pane, while xterm folds a frame's chunks
  into one write anyway.
- **The attach-only guard** decides whether to type the `cwd`/command into the session or
  nothing. `new-session -A` attaches-or-creates, so injecting into a name that is *already
  live* could land `cd … && claude …` in a running agent — it therefore skips injection
  (`target_was_live`) and emits `pane-connect-notice` so the UI can toast (`had_command` /
  `had_cwd`). It probes liveness with `workspace_sessions_reachable` + `list_workspace_tmux_sessions`;
  a cold SSH host (no live handle) while injection is pending is asked anyway by
  `probe_ssh_session_live`: temp `connect_and_authenticate` with the pane's creds, one
  `list_tmux_sessions_via_handle`, handle dropped, verdict via pure `attach_guard_verdict`
  (exact name match; list error → live, fail-closed, logged by kind). A handshake error is
  returned from `pane_connect` BEFORE the prior-session kill, so App.tsx's passphrase /
  password / unknown-host prompts fire and retry. `pane_connect` has no RPC caller — only
  App.tsx `connectPane` invokes it.
  **Phase 91.G**: an explicit `tmux_session_name` runs the SAME probe — it used to be
  assumed live because the only source was the picker, but Phase 91.C's `+` new-session row
  and `sessionForPane` name a session *before* it exists, and assuming live dropped the
  folder `cd` on the creating connect and any wizard command.

## Multiplexer wrappers

Zellij verbs are built as argument vectors (`zellij_args_list`,
`zellij_args_delete_force`, `zellij_args_write_chars`) and run through
`zellij_try`/`zellij_run`, which classify spawn errors into a `ZellijOutcome` rather
than bubbling an `io::Error`. Never build these by string concatenation (Rule #3), and
check `docs/ZELLIJ.md` for what our pinned 0.44.3 binary actually supports before adding
a verb — zellij.dev documents a different version.

`list_zellij_sessions` joins `~/.ymux/session-meta.json` (fallback `~/.winmux/`) onto the
`parse_zellij_sessions` rows via `apply_session_meta`, by session name — same fields as the tmux
join; bad JSON or an unknown name is a no-op, so the row keeps its raw name. Writer key
contract: the CLI keys rows by `$ZELLIJ_SESSION_NAME`, which equals the name listed here (a
titled pane is `session_name_for_pane`, e.g. `My_Title`, not `ymux-<pane>`); pinned by
`titled_pane_zellij_key_joins_its_meta_row` (in `zellij_tests`, which must import it via `use super::{…}` — main was red on 2026-11 for exactly that).

tmux is the SSH-side equivalent: `TMUX_LIST_FORMAT` + the `<<<YMUX_META>>>` marker frame
the listing output so `parse_tmux_sessions` can read it back unambiguously.
`session-meta` labels cross the wire **hex-encoded** (`hex_utf8`) so Hebrew/RTL labels
never meet shell quoting.

**`build_tmux_attach_script` is the one builder of the tmux attach line** (SSH, macOS
local tmux and the legacy WSL arm all call it; the macOS site ANDs
`local_tmux_conf_ready()` into the flag). With `terminal.use_ymux_tmux_config` on it
types `exec tmux -f $HOME/.ymux/tmux.conf new-session -A -s <name> \; source-file -q
$HOME/.ymux/tmux.conf`; off, plain `new-session -A` and nothing chained. Since Phase
91.B **Rust never touches tmux's `mouse` option** — the Phase 65 EE `\; set -g mouse on`
injection is gone, and `source-file -q` is what makes a running server adopt a changed
conf (`-f` is read only when the server starts). The conf (`resources/ymux-tmux.conf`)
states the same invariant as `ymux-zellij.kdl` — *1 ymux pane == 1 session == 1 window
== 1 pane, zero chrome*: `mouse off`, `status off`, `unbind -a -T prefix` then only `[`,
`d` and `C-b send-prefix`, root `PPage` → `copy-mode -eu` under `!#{alternate_on}`, root
`S-Up`/`S-Down` (Phase 91.D — what the frontend's wheel proxy sends, one per notch since
Phase 98) → `copy-mode -e` + `send-keys -X -N 3 scroll-up`/`-down` on the main screen and
`send-keys -N 3 Up`/`Down` under `#{alternate_on}`, the same 3-line pair in both
copy-mode tables, `assume-paste-time 0` (Phase 98: tmux's paste detection skipped the
bindings of keys arriving <1 ms apart — a wheel burst — dropping them in copy-mode and
typing them into the program outside it), and a `set -gu` before every `set -ga` so
re-sourcing is idempotent. `tmux_attach_script_tests` lints it (allowed key names `[ d
C-b PPage S-Up S-Down` — Phase 65 CRITICAL is why —, the `-gu`/`-ga` pairing, no
`mouse on`, no `-t =`; must contain `assume-paste-time 0` and the `-N 3` scroll) and pins `remote-manifest.json`'s `tmux-conf` sha/size to the
embedded bytes: only ci-windows regenerates that file, so a stale committed entry makes
the mac build re-upload the conf on every connect.

**A session NAME is a security boundary, because one path types it into a shell.**
`build_zellij_attach_command` produces a line that is typed verbatim into the user's
cmd.exe or PowerShell 900ms after spawn, and a session name can come from a user's pane
title. Until 2026-08-23 the sanitizer replaced only `.`, `:` and whitespace — tmux's own
blockers — so `;`, `&`, `|`, `$`, backticks, quotes and `>` rode a title straight into
that line, and a pane titled `work; calc` ran `calc`. Two things now hold:

- `session_name_char_is_safe` is a **whitelist at the source**: ASCII alphanumerics,
  `_`, `-`, and any non-ASCII character that is neither control nor separator. The
  whitelist lives here rather than as quoting at each use site because **there is no
  quoting that is correct in cmd.exe and PowerShell at once** — they disagree about
  `^`, `%`, backticks and single quotes — and that line has to parse in both. The
  non-ASCII clause is what preserves Phase 23.I's promise that a Hebrew or CJK title
  becomes a session of the same name: every metacharacter in all three shells is ASCII.
- `build_zellij_attach_command` returns `Option` and **refuses** a name it cannot type.
  Only a picker-supplied name (a session made outside ymux by hand) can reach that.
  Refusing beats mangling, which would silently attach to a session other than the one
  chosen; the pane is left in a plain working shell, the same failure mode the function
  already accepts when zellij is missing.

The tmux/SSH side was already correct — `build_tmux_attach_script` and
`tmux kill-session` use `shell_quote`, and the zellij verbs above are argv-only. The
Windows zellij line was the single hole. Note the historical trap: the comment at that
call site asserted a sanitizer named `sanitize_session_name` **that has never existed in
this tree**, and the test guarding it only ever fed it `ymux-p_1a2b_0` — a name that
could not fail.

## Which folder a session belongs to

`pane_list_tmux_sessions` **annotates and never filters** — the picker's
*This folder / Whole server* toggle is a client-side view of one response, so a
session outside the scope stays one click away instead of vanishing. The verdicts are
stamped by `annotate_session_scope`, which loads `session-owners.json` and delegates to
`annotate_scope_with` — the disk-free core where every rule actually lives, and the one
the tests drive.

Two independent signals feed it, and it needs both:

- **`#{session_path}`** — the sixth field of `TMUX_LIST_FORMAT`, giving `in_cwd` via
  `path_is_within`, which insists on a separator boundary so `/srv/app2` is not "inside"
  `/srv/app`. Both it and `paths_equal` go through **`norm_path`** (Phase 91.H): `\`→`/`,
  trailing separators trimmed, and a drive-letter path lowercased whole — git spells a
  Windows folder `C:/Users/…` while the picker stored `C:\users\…`, and NTFS treats them
  as one directory. POSIX paths keep their case. `pathKey` in `diffModel.ts` is the
  frontend twin; change one, change both.
- **`session-owners.json`** (`%APPDATA%\ymux`, host → session name → `SessionOwner`),
  giving `owned`. This half exists because `zellij list-sessions` reports **no directory
  at all**, so on Windows ownership is the only workspace signal there is. A claim is
  made by `pane_connect` / `workspace_open_session`, released by a kill that reports
  `killed | already_gone`, renamed by `tmux_rename_session`, and — since Phase 91 —
  **pruned by workspace delete**: `teardown_workspace_runtime` calls
  `release_session_owners_of_workspace`, whose disk-free core `prune_owners_of_workspace`
  (`session_owner_prune_tests`) drops every claim of that workspace id on every host and
  any host left empty. The kill of a session row's session is the frontend's job, before
  the delete (the kill helpers are async and resolve the connection by a workspace id).

`foreign: Option<ForeignScope>` (2026-08-24) is the third verdict and the "Whole server"
view's mess-guard: a row nobody can place is free to attach, a row we *can* place already
belongs to someone. It is `Some` when another workspace claimed the session
(`ForeignKind::Workspace`, labelled with that workspace's name from `workspaces.json`) or
when a known `cwd` sits outside the caller's folder (`ForeignKind::Folder`). Two rules
govern it, both asserted in `tmux_list_parse_tests`:

- **Never `Some` while `owned || in_cwd`.** The workspace view is exactly the complement
  of this field, so the badge cannot appear there and the frontend needs no scope check.
- **An unknown `cwd` with no ownership row is never foreign.** `cwd: None` means we do
  not know, never "somewhere else" — silence beats a fabricated warning.

`project_path` is optional and **`None` means unscoped, which is load-bearing**: session
restore and `pane_probe_tmux_sessions` share these paths and must see everything.

**`pane_cwd` / `claude_cwd` (2026-12-08)** ride the same row and feed **no** verdict
either: `pane_cwd` is `#{pane_current_path}`, the **seventh** `TMUX_LIST_FORMAT` field (tmux
resolves it in `list-sessions` against the current window's active pane; `get(6)`,
empty = `None`, so a six-field answer still parses), and `claude_cwd` is the session-meta
entry's `cwd` (the Claude hook payload, Phase 104 in the CLI), joined in
`parse_tmux_sessions` and `apply_session_meta`. `session_path` is where a session
started — often `~` — so these are what the overview's "This folder" actually needs
(`frontend-panes.md`). The picker's `in_cwd` / `foreign` still read only `cwd`.

`owner_cwd` (Phase 90) is a fourth field stamped in the same pass: the cwd recorded in
`session-owners.json` at claim time, whichever workspace claimed it. It exists only so the
active-sessions overview has something to group a zellij row under (zellij reports no live
cwd). It is a snapshot that can go stale and it feeds **no** verdict — `owned` / `in_cwd` /
`foreign` never read it, and the picker ignores it.

## Active-sessions overview — `sessions_overview.rs` (Phase 90)

674 lines. The sidebar's right-click **Active sessions…** dialog: every multiplexer
session on the workspace's machine, grouped by directory, with a one-line agent summary
and a status (`idle | working | waiting_input | error | unknown`) per row, and three row
actions. **Handles resolve by machine (2026-09-24):** the dialog is header-only, and a
header never holds a pane, so every exact `workspace_id` lookup found nothing and the
dialog said "no sessions" on a live server. `same_machine_workspace_ids` (same SSH
user@host:port) + `ssh_handle_for_machine` (own session first, else a sibling's) now back
`list_workspace_tmux_sessions`, `workspace_sessions_reachable`, `tmux_rename_session`
(handle and the map migration), `addons::pick_handle` (summaries, kill) and
`panes_holding_session`. The **list** is `pane_list_tmux_sessions` with `project_path: None` — no new
list command. The module owns what the picker never needed:

- **`sessions_overview_summarize(workspace_id, names, lang)`** — capture the last 40 lines of
  each named session (240 chars per line) and run **one** `claude -p … --output-format json`
  over all of them, **on the machine that holds the sessions**. The call sets
  `YMUX_HEADLESS=1` so the CLI hooks do nothing: a `[ymux-brief]` block after the array
  would make `extract_json_array` fail and every row read `unknown`. Over SSH the capture loop and
  the model call are a single remote pipeline (`build_ssh_summary_script`: `tmux capture-pane
  -p -t "=$s:" -S -40 | cut … | bash -lc '<claude> -p …'`), so screen bytes never cross to
  the desktop. macOS captures through `local_tmux_output` and Windows through
  `zellij -s <name> action dump-screen` (`zellij_args_dump_screen`, argv), both framed in
  memory and piped into the local `claude` on stdin (`run_local_claude`, the twin of
  `claude_usage::run_local_usage_probe`; `resolve_claude_binary` grew a `claude.cmd`
  fallback for npm installs on Windows). Legacy WSL workspaces get an `Err` and no summaries.
  Sessions are **indexed, not named** in the prompt so the model never echoes a name back,
  and the prompt is one line of ASCII with no `"` or `%` because a `.cmd` on Windows is
  spawned through `cmd.exe /c`. `parse_summary_envelope` is lenient by design: a bad row is
  dropped, a missing row is `unknown`, a body that is not JSON is `unknown` for everyone —
  never an `Err`, because the list is still worth showing. **Rule #1:** a capture is PTY
  content and the answer is derived from it; the log line carries counts, byte totals, the
  envelope's `subtype` / `is_error` and a duration, nothing else.
- **`stamp_pane_ids`** (called at the end of `pane_list_tmux_sessions`) fills
  `TmuxSessionInfo.pane_ids` from `panes_holding_session`, which returns every pane on that
  host holding the name. The frontend turns those ids into a free Queue verdict
  (`frontend-panes.md`). A pane in `AppState.hook_unsure_panes` is left out, so its row goes
  to the LLM instead: `note_hook_attribution` runs on every hook and flags the pane when the
  hook's `pane_id` was stale (so `find_pane_by_tmux_session` matched by NAME on any host) and
  the desktop holds sessions to more than one machine. A hook carries no host identity, so
  that brief may be another machine's. The next direct hook clears the flag;
  `clear_pane_agent_run` drops it with the pane. The name fallback itself is unchanged.
- **`sessions_kill_by_name(workspace_id, name)`** — a session one of our panes holds goes
  through `kill_pane_session_inner` (PTY + maps torn down the tested way); anything else goes
  straight to `kill_target` and releases the ownership claim on `killed | already_gone`.
  `KillTarget` + `kill_target` were lifted out of `kill_pane_session_inner` for exactly this —
  a pure move, so there is still one implementation of "kill".
- **`pane_scrollback(state, pane_id, lines)`** — RPC `pane.scrollback` / `ymux read`.
  `mux_target_for_session` (`lib.rs`, also lifted out of `kill_pane_session_inner`) names
  the backend: SSH and WSL run `tmux_capture_script` (`shell_quote`, `=name:`), macOS uses
  `local_tmux_output` with an argv, and Windows uses `zellij_args_dump_scrollback` (`--full`).
  `tail_capture` strips ANSI, drops the blank padding and keeps the last N lines, because
  `-S -N` also returns the screen and zellij has no line count. **Rule #1:** errors and
  logs carry an exit code at most.
- **Headers vs screens (Phase 92).** `is_header(w)` = `parent_id.is_none() ||
  is_project_root || is_folder`: a root (the machine) or a pinned folder is a HEADER — it holds rows and
  never panes (`layout: None`); every other workspace is a SCREEN, the only kind with a
  layout and the only kind that can be active. `is_folder` is STORED, set by every
  `workspace_pin_project_folder` (git or not) — a non-git folder has a parent and no
  `is_project_root`, so a purely derived rule called it a screen and the backfill grew a
  pane onto it (mirror: `isHeader` in `app/src/wsTree.ts`). What follows from it, all in lib.rs next to
  `root_workspace_of`: `screen_or_self` (a header hands activation to `first_screen_of` —
  its first non-header child in sidebar order — or errs when it has none) is applied by
  `workspace_set_active` AND the RPC `select-workspace` / `action.connect`;
  `create_root_with_screen(file, CreateInput)` builds the root header plus its `shell`
  screen (active) and is shared by `workspace_create` (which now also emits
  `workspaces:changed`) and the RPC `new-workspace`; `provision_existing_install_key` and
  `workspace_pin_project_folder` do the same by hand (folder header + `shell` in that
  directory); **`workspace_new_screen(parent, name?)`** is the header `+` when the sessions
  path does not apply — a plain screen from `screen_under` (connection, cwd,
  setup/teardown/env/auto_port_forward/claude_separate_account cloned off the header,
  because the runtime resolves those BY PANE), name made unique with
  `unique_sibling_name`. `screen_under` then fills the rest with `..Default::default()`,
  so a new screen does **not** inherit `multi_agent`; the flag stays on the machine and
  the wizard walks ancestors to find it. **`workspace_set_multi_agent`** is the dedicated
  writer (same shape as `workspace_set_claude_separate_account`, not a field on
  `workspace_update`). It refuses anything that is not a machine header — `!is_header`
  or `is_folder` or `is_project_root` returns before the mutate, with
  "multi_agent belongs on the machine, not on a folder or a screen".
  **Names (2026-12-10):** `workspace_rename` trims the name and sets `name_is_user`; an
  empty name keeps the old name and clears the flag. `workspace_update` sets the flag only
  when the name it receives differs from the stored one (the edit modal sends it on every
  Save). `false` is elided
  and `WORKSPACES_SCHEMA_VERSION` stays 4: an older build that drops a `true` just
  offers one agent. The connect wizard treats a chain with no machine ancestor as
  `multi_agent` false. `workspace_open_worktree` lost its "repo root → activate the root"
  early return (the folder's shell has that cwd, so the `(parent, cwd)` idempotency finds
  it — that match is `paths_equal`, not `==`, since 91.H: a byte compare of git's `C:/…`
  against the stored `C:\…` created a duplicate row on every click on Windows);
  `workspace_delete` re-points through `active_after_delete` (a sibling screen, then
  any screen under the root, then any screen, then `None` — never a header);
  `workspace_split` / `workspace_reset_layout` refuse a header. `migrate_headers_to_screens`
  runs once at load: a header with a layout gets a `shell` screen inserted right after it
  in the file (pane ids kept, `tabs_mode` travels, `sort_order` one below the lowest
  sibling so it renders first) and an active header hands over. `unique_workspace_id`
  exists because `new_workspace_id` is nanoseconds only and Windows ticks in 100 ns —
  root + screen minted back to back collided. Tests: `header_screen_tests`.
- **`worktree_recipe::worktree_recipe_preview` / `_run`** are registered beside
  `worktrees::workspace_create_project_worktree`; the code and its trust model are in
  backend-panes.
- **Open is `workspace_open_session` in lib.rs (Phase 90.B)** — the third child-creating
  command beside `workspace_pin_project_folder` / `workspace_open_worktree`. Since Phase 91.C
  the construction lives in **`push_session_row`** (a CLONE of the root's connection,
  `single_terminal_layout`, `parent_id` from `pick_session_parent`, no `sort_order`, never
  touches `active_workspace_id`), shared with the mirror below. It walks up to the root first
  (the dialog may have been opened from a project-folder child; sessions belong to the host),
  then is **idempotent on `Workspace.tmux_session` HOST-wide** (`session_row_on_host`,
  `conn_same_host` over every workspace): a row already standing for that name anywhere on
  the host is activated, never duplicated. **`workspace_mirror_sessions(ws, sessions)`**
  (91.C) is the batch form behind Settings → "Show every session as a sidebar row": its
  disk-free core `mirror_sessions_into` (`session_mirror_tests`) creates a row under the root
  for every offered `{name, display?, cwd?}` that no same-host row carries and that is not
  the pane-derived name (`sanitize_tmux_session_name`) of a pane in any same-host workspace —
  that session belongs to a plain pane that already holds it, and a row would attach a second
  client. One persist + one `workspaces:changed`, only when something was created; nothing
  is activated. Placement is
  `pick_session_parent`: the deepest header descendant (`is_project_root || is_folder`; a
  pinned non-git folder counts since 2026-12-10) whose `cwd` contains the session cwd
  (`path_is_within`, boundary-aware, `session_workspace_tests`), else the root — it never pins
  a folder on the user's behalf. **Re-home (2026-12-10):** `rehome_session_row` moves a row
  whose parent is the root itself into the folder `pick_session_parent` picks (clears
  `sort_order`); a row already inside any folder is left alone, so a drag stays put.
  `workspace_mirror_sessions` runs `rehome_session_rows` over every offered session before
  creating (and persists when either changed); `workspace_open_session` re-homes the row it
  re-activates. **Open from a folder (2026-12-10):** when `workspace_id` is itself a folder
  header (`is_folder || is_project_root`, with a parent), `move_root_row_into` puts a
  machine-level row (new or existing) under that folder. Before, such a row stayed on the
  machine and only LOOKED nested (listed after the folder's rows); focus mode, which hides a
  folder with no live rows, exposed it. The frontend then attaches the row's single
  pane; the current screen is never touched. `tmux_rename_session` also moves
  `tmux_session` on every row of the same host (`conn_same_host`) and re-persists.
- **Rename is `tmux_rename_session` in lib.rs**, registered since 23.G and unused until now.
  Phase 90 gave it `validate_tmux_rename_target` (ASCII letters, digits, `_`, `-`, ≤64 —
  stricter than `session_name_char_is_safe`, because the 23.I Hebrew rename crash was never
  root-caused), the local-tmux and WSL arms, `=`-pinned exact targets, and the migration of
  everything keyed by the old name: live `Session.tmux_session` fields, `session-owners.json`
  (`rename_session_owner`), `tmux-labels.json` (`rename_tmux_label`) and, over SSH, the
  session-meta label re-set under the new name. **zellij is refused** — `docs/ZELLIJ.md` §1
  keeps `action rename-session` unsent on purpose. This lifts the 2026-07-16 "NO tmux rename
  anywhere" line for an explicit user action only; `pane_set_title` still never renames.

## Invariants

- **Rule #7** — every config write is tmp + fsync + rename. No exceptions in this file.
- **Rule #6** — every `#[tauri::command]` returns `Result<_, String>`; no `panic!`.
- **Rule #4** — no `unwrap`/`expect` outside tests and the `run()` boot path; no
  exceptions left (the old `state.workspaces.lock().unwrap()` carve-out is gone). State
  mutex locks take one of three forms by enclosing return type: `Result<_, String>` (and
  the `.setup()` closure) → `.lock().map_err(|e| e.to_string())?`; `Option<_>` →
  `.lock().ok()?`; anything else (`()`/value returns, spawned tasks, iterator closures)
  → `lock_or_recover(&mutex)`, defined right after `run()`, which logs a `STATE` warning
  and returns the poisoned guard's inner value.
- **Rule #1** — PTY bytes are never logged. `log_debug` lines carry byte counts and
  pane ids only. It is also why every terminal-bearing window is built `.devtools(false)`
  — see Gotchas.
- `persist` gates on `LoadState::Loaded`. Anything that writes workspaces must go
  through it.
- **Every invoke is guarded, then counted** — `invoke_handler(ipc_guard::guarded(ipc_meter::metered(generate_handler![…])))`.
  `ipc_guard.rs` is outermost: it rejects any command from a `workspace-browser-*` webview before the meter or handler sees it, for local and remote origins (Tauri 2.11.1 separately ACL-checks remote origins; see `backend-panes.md` § workspace_browser). The handler list has no Browser resize entry: `workspace_browser_show` repositions the webview.
  `ipc_meter.rs` also counts the two hot emits (`emit:pty:data`,
  `emit:osc-notification`) and, once a minute and only above 120 calls, writes one
  `[IPC] N calls in 60s (~X/s) — top: cmd=count …` line (WARN at ≥10/s). Names and
  counts only (Rule #1). It exists because WebKit's own log records a custom-scheme load
  per invoke but never which command — the 2026-09-23 macOS GPU-hang report had 250k of
  them and no way to name one. Read that line first when "the app is busy while idle".
- **`ui_log_batch`** is the frontend logger's sink (a queue flushed ≤1/s, ≤100 lines);
  `ui_log` stays for single lines. Both go through `write_ui_log`.

## Gotchas

- One-shot remote commands here go through `ymux_core::ssh_exec`. `list_tmux_sessions_via_handle`
  returns `Err` when the script did not finish (the attach guard reads a short list as
  "session gone"); `pane_kill_session` keeps its 800 ms and reports no status as
  `attempted`, never `killed`; the Claude session listing ignores the exit on purpose.
- **`ClaudeSessionInfo` carries `title`, `git_branch` and `model` (history search, Orca
  idea #9).** The local arm reads them in `peek_claude_jsonl` from the lines its head and
  tail windows read anyway: the latest `summary` / `ai-title` / `custom-title` line, the
  latest `gitBranch`, and `message.model` of the assistant lines up to the one with text
  (`<synthetic>` is dropped). It mirrors `peekClaudeJSONL` in the daemon. The SSH arm does
  not change its shell script: `extract_json_str_field` takes branch and model out of the
  600-byte fragments it already prints, best effort, and it sends no title. The desktop
  does not filter; the picker filters the rows it gets (`frontend-shell.md`).
- **`pane_list_grok_sessions`** returns the same `ClaudeSessionInfo` rows for Grok Build. Local reads `~/.grok/sessions/<group>/<id>/` via `grok_sessions.rs` (`summary.json` for the row, an 8 KiB edge of `updates.jsonl` for the previews). A live SSH workspace runs a fixed `find` script; the limit is clamped to 1..=200 and is the only value interpolated. Rows whose id is not one shell token are dropped. A missing tree is an empty list. The scope filter uses `paths_equal` on the summary's `info.cwd`.
- **`ssh_handle_for_machine` is the one session picker** for a workspace: its own session
  first, else a sibling workspace's on the same user@host:port. It takes the workspaces
  lock, so never call it while holding that guard.
- `install_authorized_key` is the one copy of the `authorized_keys` append, used by
  `ssh_key_generate_and_install` and `provision_existing_install_key`. Its failure must
  stop the caller: both persist key auth on the strength of it. The key goes through
  `shell_quote`.
- `run()` installs a **panic hook before anything else** and forces `RUST_BACKTRACE=1`,
  then calls `ymux_core::flush_log()` from inside the hook — log writes are queued, and
  a panic on its way to an abort loses them otherwise. This exists because a Hebrew-title
  crash (Phase 23.I) was a `STATUS_STACK_BUFFER_OVERRUN` with no Rust trace at all.
- **`.devtools(false)` on the main window and on every popout is mandatory, not
  cosmetic.** Phase 82.E turned on tauri's `devtools` feature so the workspace Browser
  child webview can be inspected (see `build-glue.md` and `backend-panes.md`), and
  `tauri-runtime-wry` reads that setting as `devtools.unwrap_or(true)` — the feature
  flips the default to *inspectable* for **every** webview in the process. These two
  windows render live PTY output, so an inspector on them is a Rule #1 leak. The opt-outs
  in `run()` and in `popout_pane` are the only thing standing between the feature and
  that. Do not "clean them up".
- `WEBVIEW2_USER_DATA_FOLDER` is set near the top of `run()`, after the config-dir gate and
  before any webview exists, to **one app-wide** profile dir. Per-workspace profiles reintroduce
  `0x8007139F` — WebView2 allows one environment per process. Windows-only by
  construction; WKWebView and WebKitGTK ignore the variable.
- `AGENT_RUN_MIN_TURN_MS = 2000` mirrors a gate in
  `ymux-tools/statuslines/hooks/turn-state.js`. Change one, change both.
- `FEED_MAX_ITEMS` here is `#[allow(dead_code)]` documentation — `rpc_server.rs` has
  its own copy.
- **tmux targets: `=name` is a SESSION target, `=name:` is a pane target.** `=` pins an
  exact match (a bare name prefix-matches — `tax` hits `tax-contine`), and it works as-is
  for `rename-session` / `kill-session`. `capture-pane` takes a pane target, and tmux 3.4
  reads a bare `=name` there as a pane name: `can't find pane`. Phase 90 shipped with the
  bare form and every capture came back empty until a live run on 2026-09-02 caught it —
  `sessions_overview.rs` uses `=name:` and its test asserts the colon.

## Read the source when

You need the exact `invoke_handler` list, the body of a specific command, the precise
russh channel-message match in `spawn_ssh`, or the Smart Connect script text. This file
tells you where those live; it does not reproduce them.

Design rationale lives in `docs/ARCHITECTURE.md`; the wire formats in
`docs/PROTOCOLS.md`; zellij's real CLI surface in `docs/ZELLIJ.md`.
