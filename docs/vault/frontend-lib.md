---
vault: frontend-lib
covers:
  - app/src/terminalInstance.ts
  - app/src/termMenuCopy.ts
  - app/src/unicodeIsolates.ts
  - app/src/selectAllShortcut.ts
  - app/src/types.ts
  - app/src/settings.ts
  - app/src/claudePricing.ts
  - app/src/insightsFmt.ts
  - app/src/insightsReport.ts
  - app/src/insightsCommands.ts
  - app/src/clipboardText.ts
  - app/src/textDirection.ts
  - app/src/bidi.ts
  - app/src/copyBidi.ts
  - app/src/mouseRtl.ts
  - app/src/popoutProfile.ts
  - app/src/wheelSteps.ts
  - app/src/sessionRestore.ts
  - app/src/claudeRunning.ts
  - app/src/logger.ts
  - app/src/shortcuts.ts
  - app/src/stt.ts
  - app/src/platform.ts
  - app/src/download.ts
  - app/src/fontProbe.ts
  - app/src/fontFamily.ts
  - app/src/naturalGrid.ts
  - app/src/i18n/index.ts
  - app/src/backend/types.ts
  - app/src/backend/tauri.ts
  - app/src/backend/index.ts
  - app/src/backend/web.ts
  - app/src/backend/web/*.ts
  - app/src/layoutOps.ts
  - app/src/WebLogin.tsx
  - app/src/WebPushPrompt.tsx
unowned:
  - app/src/bindings/*.ts   # ts-rs generated
  - app/src/*.test.ts   # tests are the spec, deliberately uncovered
  - app/src/vite-env.d.ts   # vite type shim
---

# Frontend library modules

The non-component half of `app/src/`. Two things dominate: the terminal wrapper, and
**RTL** — four separate modules exist because Hebrew broke in four different places.

## The backend seam — `src/backend/` (Phase 106, WEB-DESIGN §5)

Every host call goes through the `backend` singleton from `src/backend/index.ts`:
`backend.call<T>(cmd, args)` (was `invoke`), `await backend.on<T>(event, cb)` (was
`listen`), `backend.emit(event, payload)` (cross-window, popouts only). `TauriBackend`
is a pass-through to Tauri IPC, so the desktop behaves exactly as before. The point is
the second implementation: a browser build (Phase C5) swaps in a `WebBackend` that
answers the same command names from the daemon's HTTP/WS API.

- **`backend.host`** (Phase 107) — the window / OS affordances the components used to
  take from `@tauri-apps/api/window|webview|app` and the dialog / opener plugins:
  `windowLabel()` (index.tsx's popout router; "" when unknown), `setTitle`, `setZoom`,
  `closeWindow`, `appVersion`, `openUrl`, `revealInDir`, `pickPaths` (native open dialog),
  `savePath`, `onDragDrop` (OS file drops, Tauri's payload and positions unchanged).
- **`backend.can(cap)`** (Phase 107) — the host's capability set (`ALL_CAPABILITIES` in
  `types.ts`: localPanes, ssh, browserPane, popout, fileManagerLocal, diffPane, worktrees,
  tickets, skills, addons, mobilePairingAdmin, updater, fonts, stt, portForward, prStatus).
  `TauriBackend` has them all, so the desktop renders exactly what it did. A browser
  host lacks the local-machine ones and the UI hides their entry points rather than
  failing on them (WEB-DESIGN §4.1). Gated today: the wizard's Server / Local cards,
  the Welcome cards, palette `ssh.provision` / `pane.openDiff` (`PALETTE_CAPS` in
  App.tsx) and the `open_diff` key, the header Browser button, ⋯ "+ diff" and Tickets,
  pane pop-out, the File Manager local column + toggle (`localVisible()`), the sidebar
  Add-ons item and Ports button, Settings → updates + VersionManager, AddonsTab,
  YmuxToolsTab, the font installer, the local STT option, Monitor's Mobile tab, the Diff pane's PR card (`prStatus`).
- **The rule is enforced:** `src/backendSeam.test.ts` fails when any file outside
  `src/backend/` imports anything from `@tauri-apps/*`.

### The browser arm — `backend/web.ts` + `backend/web/` (Phase 109, WEB-DESIGN C5)

`index.ts` picks `WebBackend` when `__TAURI_INTERNALS__` is absent (a tab served by the
daemon, vault server-go § webapp.go). `index.tsx` awaits `initBackend()` before the first
render: `ready` → `<App>`, `login` / `no-shell` → `<WebLogin>` (the Phase 96 pairing flow:
request → code → approve on the desktop → redeem; `no-shell` = signed in without
`shell:attach`). The same vite bundle serves both hosts.

- **Commands** — `WebBackend.handlers`, one entry per desktop command name, answered from
  the daemon. A name with no handler rejects (warned once): reaching one means a missing
  `can()` gate. Rejections are strings, like Tauri's.
- **Events** — `web/events.ts`: `EventBus` behind `backend.on`, fed by the daemon events
  socket (`{type,data}` frames already carry the desktop's names) and by the backend.
  `settings:changed` `{version, settings}` is unwrapped to the bare `Settings`;
  `workspaces:changed` triggers a re-read and is re-emitted with the desktop's `()`
  payload. The first `hello` answers `pane_agent_states` / `pane_briefs` (filtered by `web/hello.ts` `touchedEntries` to hook-written `seq > 0` entries, since the daemon ships zero-value seq 0 entries for every live session) / `feed_list` /
  `notifications_list`; a reconnect's hello re-reads workspaces and emits
  `backend:resync` (nothing listens yet). `pane_hibernated` (browser only) answers
  pane id → true from the hello's `panes[*].hibernated`; live changes arrive as
  `pane:hibernated` (daemon 2.22.0).
- **PTY** — `web/pty.ts` speaks the desktop's own contract (WEB-DESIGN §8.2 dropped C2):
  `pane_connect` opens `/api/v2/term/sessions/{name}/attach` and returns a sid;
  `pty_write` / `pty_resize` are frames on it; binary frames go through a streaming
  `TextDecoder` (the job `pty_decode.rs` does on the desktop) into `pty:data`; the
  server's `{"type":"exit"}` or a close becomes `pty:exit`. `pane_disconnect` closes
  without a `pty:exit`, as on the desktop.
- **Panes and sessions** — a leaf's `pane_id` IS its tmux session's hook pane id (daemon
  2.10.0 takes `pane_id` on create). `pane_connect` reuses the session the hello or a
  create named for that leaf, else a live session with the leaf's derived name
  (`<ws-slug>-<pane suffix>`), else creates that name with the leaf's id. So reload →
  restore (on by default in browser settings) → the same session. `init()` also seeds
  `sessionRestore`'s per-pane hints from the daemon (hello map, else the derived name),
  so a second browser — or one whose storage was cleared — re-attaches too.
- **Workspaces** — the daemon's `/api/v2/web/workspaces` documents mapped to `Workspace`
  with a synthesized ssh-shaped connection (the panes ARE remote tmux: RTL profile and
  `paneCaps` answer "remote"). Layout gestures run in `layoutOps.ts` (pure ports of
  lib.rs `split_pane_in` / `close_pane_in` / `set_split_ratio_in` /
  `swap_two_panes_in_layout` / `reset_all_split_ratios`, pinned by `layoutOps.test.ts`)
  and PUT with the version; a 409 re-applies the op once on the returned document. The
  active workspace is per browser (localStorage) and is always a screen (`screenOrSelf`).
- **The workspace tree** (Phase 115, F1) — the desktop's header / pinned folder / screen
  tree, same rules. The tree fields (`parent_id, cwd, is_folder, is_collapsed, sort_order,
  group_id, color, emoji, tmux_session, multi_agent, name_is_user` — `META_KEYS`) travel in
  the row's opaque `meta`. `workspace_rename` sets `name_is_user` (clears it on an empty
  name); `workspace_update` sets it only when the name really changes;
  `body()` splits a `Partial<Workspace>` into the daemon's columns and that object,
  `patch()` writes one row, `createRow()` POSTs a whole row (always with a `meta`, so the
  daemon's pre-F1 migration never touches it). `web/tree.ts` holds lib.rs's rules as pure
  functions, pinned by `webTree.test.ts`: `uniqueSiblingName`, `folderLabel` + `checkPin`
  (the desktop's error strings), `reorder` / `reorderGroups` (scope + dense renumbering),
  `subtreeIds` + `activeAfterDelete` (a delete takes the subtree and lands on a sibling
  screen), `pickSessionParent`, `checkIdentity`. Implemented on top: `workspace_create`
  (root + `shell` screen), `workspace_new_screen`, `workspace_pin_project_folder` (folder
  picked in `DirPicker` over the Files API — the SSH path, since the connection is
  ssh-shaped), `workspace_set_project_root`, `workspace_open_session` (the header `+`
  when sessions are rows), collapse, intent, identity, reorder, the five group commands,
  and `project_folder_probe` / `git_probe_worktrees` over `POST /api/v2/web/git/worktrees`.
  Groups are one versioned document (`/api/v2/web/groups`, 409 → latest wins).
  `pane_list_tmux_sessions` stamps the picker's scope like lib.rs `annotate_scope_with`
  (no owners file): `owned` = a pane of this workspace holds the session (or the row is
  that session), `in_cwd` = its path is under `projectPath`.
- **File Manager, the rest of it** (Phase 116, F2) — mkdir / rename / copy / recursive
  delete / zip / tar.gz / unzip (+ the overwrite pre-check, `exists` over a parent listing)
  map onto the daemon's new Files ops; `file_open_remote` becomes a browser download.
  **Files from the user's computer** (`web/localfiles.ts`): a page never sees a path, so
  `host.pickPaths` (a hidden `<input type=file>`; directories → null) and `host.onDragDrop`
  (window drag events with Files, positions × devicePixelRatio like Tauri on Windows) hand
  out path-shaped tokens `webfile:<n>/<name>` that keep the File; the UI's basename logic
  still works, and `file_upload` / `pane_upload_dropped` (→ `~/ymux-drops/<name>`, typed
  into the pane) swap the token back. `fm_transfer_cancel` is a no-op — an upload here is
  one request, not a tracked transfer. The notifications banner (`.web-push-prompt`) sits at
  z-index 30, under panels and their confirm toasts, which it used to cover.
- **Panes, F3** (Phase 117) — `pane_set_identity` /
  `pane_set_claude_running` patch the layout leaf (the daemon keeps leaf fields opaque);
  `pane_set_active` is a no-op (the desktop's only reader is the SSH ticket lookup);
  `sessions_kill_by_name` kills through a holding pane or the DELETE route;
  `pane_probe_tmux_sessions` is the plain list (one box). `pane_list_claude_sessions`,
  `pane_list_grok_sessions` and `session_context_list` read the daemon
  (`/api/v2/claude/sessions`, `/api/v2/grok/sessions`, `/api/v2/context/sessions`);
  a non-empty `query` arg becomes `q=`, so the daemon filters before the limit
  (history search). The Grok list uses the same row shape. **Smart bidi** runs in `web/bidiFilter.ts`, a port of
  `bidi_filter.rs` (its tests carried over in `bidiFilter.test.ts`): `PtySessions` holds
  one filter per attach and applies it after the streaming TextDecoder — the desktop's
  decode → filter order; `connect` sets it from `a.smartBidi`, the value `connectPane`
  resolved from the RTL profile (a saved leaf `smart_bidi` is ignored). A popout's own
  attach starts with it off.
  Every session create sends `replace_pane: true` (the leaf shows what it was last
  connected to), and `api()` shows a problem+json error's `detail`, never the raw document.
- **The Diff pane, F4** (Phase 118) — `caps` gains `diffPane` and `worktrees`. The desktop's
  per-pane Rust poller becomes a browser poll (`diffStart` / `diffStop`, every 2 s) of
  `POST /api/v2/git/diff` with the leaf's context (`diff_cwd ?? row cwd`, `diff_source ??
  working`), emitting `diff-pane-updated` on the local bus by the desktop's rules — on a
  hash change, an error once, the next success after an error always. `set_source` /
  `set_cwd` patch the leaf and restart the poll; `refresh` emits once; `workspace_close_pane`
  stops it; a pane gone from every layout stops itself. `diff_pane_worktrees` reuses the F1
  git endpoint; `workspace_create_project_worktree` → `/api/v2/git/worktree-add`;
  `worktree_recipe_preview` → `null` (the browser runs no recipes, so the prompt never opens);
  `workspace_open_worktree` is the lib.rs tree op (a child of the project folder at that
  path, or the existing one activated). The legacy local-only worktree block in
  `CreateWorkspaceModal` is hidden without `localPanes`.
- **Tools, F5** (Phase 119) — `settings_get_presets` / `settings_apply_preset` use
  `web/presets.gen.ts`, GENERATED from `settings.rs` `list_presets()` (13 themes, palette
  overrides resolved) and pinned to it by `webPresets.test.ts`; apply = the settings
  document with that theme, saved. `claude_usage_fetch`, `claude_summarize` (sends the
  pane's tmux session) and `sessions_overview_summarize` call the daemon's
  `claudetools.go`; `read_log_tail` shows the DAEMON's log (`/api/v2/logs/daemon`, needs
  insights:read), `clear_debug_log_cmd` is a no-op. Answered, not rejected:
  `clipboard_read_text` "" (the server's clipboard is never read),
  `workspace_secret_env_keys` [], `workspace_set_auto_port_forward` (returns the row),
  `workspace_set_claude_separate_account`, `workspace_set_multi_agent` (patches `{ multi_agent }` on the row's opaque `meta` — the key is in `META_KEYS` — and returns the row), `ssh_cancel_reconnect`. Tickets and skills stay
  out (`can()` off): ticket capture needs the in-app browser, skills install from the
  desktop's registry.
- **Pop-out windows** — `popout_pane` opens `/?popout=<sid>` with `window.open` (a popup
  blocker's null becomes a readable error), then DETACHES this window's own tmux client
  (`pty.close`, no exit — two clients of different sizes get tmux's dot fill) after storing `ymux.web.popout.<sid>` = the
  pane's tmux session; a 1 s poll on `win.closed` re-attaches under the same sid and emits `popout:closed`, so App.tsx's
  desktop hide / re-attach flow runs unchanged. In the new window `host.windowLabel()` is
  `popout-<sid>` (index.tsx renders `PopoutTerminal`) and `init()` attaches its own tmux
  client under the opener's sid (`PtySessions.open(name, cols, rows, sid)`), the only id
  PopoutTerminal knows. `caps` holds `"popout"`, so PaneView shows the button.
- **Settings** — `GET/PUT /api/v2/settings` over `web/defaults.ts` (Rust's defaults for
  the required groups, merged one level deep; restore-on-start ON, update checks OFF).
  A stored non-object where the default is a group is **ignored**, not merged — found
  live: `{"theme":"dark"}` replaced the theme object and `applyTheme` crashed
  (`webDefaults.test.ts`). `log_dir_path` answers `""` (the console is the log).
  A 409 on save re-saves on the newer version: the whole document wins, as on the desktop.
- **Monitor** (Phase 110) — `insights_fetch` / `insights_docker_action` /
  `insights_hygiene_kill` fetch the daemon's insights paths same-origin (the desktop curls
  the same paths over SSH) and hand the body back as text; a 401/403 says the device may
  not read insights (needs `insights:read`; daemon 2.11.0 honors it for GETs). The
  add-on install hint is hidden without the `addons` capability.
- **File Manager, remote side** (Phase 110, `web/files.ts`) — the daemon's Files API,
  sandboxed to its root ($HOME by default) with root-relative paths. `FilesBridge` learns
  the root's absolute path from `list("/").cwd`, translates absolute ↔ relative, and
  refuses paths outside it in words. Wired: home, list, read (NUL in the first 8 KB =
  binary), write and create (upload), delete, and download — which in a browser goes to
  the browser's own download (`download.ts` calls `web_download`; there is no Save
  dialog or local path). Rename / mkdir / copy / zip have no daemon op yet and reject.
- **The terminal font** (`web/fonts.ts`) — the font stacks (`quoteFamily` in
  `fontFamily.ts`, the default in `terminalInstance.ts`) name Windows fonts, and the generic
  `monospace` is not reliably monospaced off Windows: on a box without mono fonts it is a
  proportional face, xterm's DOM renderer pads every glyph with `letter-spacing`, and the
  terminal reads "C l a u d e" (seen live in a headless Chrome, 2026-10-07); Hebrew came
  from yet another face. `init()` declares `"YMUX Mono"` (unmodified Liberation Mono,
  OFL, `app/public/fonts/liberation-mono-{400,700}.ttf`, Latin + Hebrew at one 0.6em
  advance) and awaits its load before the first pane, since xterm measures its cell once.
  Both stacks put it right after the named Windows fonts, BEFORE `ui-monospace` /
  `monospace`; the desktop never declares it, so there it resolves to nothing.
- **PWA + notifications** (Phase 114, WEB-DESIGN E) — `web/pwa.ts`. `init()` ends with
  `startPwa` (never awaited): registers `/sw.js` (`app/public/sw.js`, served as-is — not a
  vite module), posts the device token + language to the worker (it cannot read
  localStorage; `forgetToken` posts an empty one), and when permission is already
  granted re-sends the subscription (re-subscribing if the daemon's VAPID key changed),
  so a daemon that lost its record heals on the next load. `enablePush` is the only call
  that asks for permission — from a click, in `WebPushPrompt.tsx` (a fixed banner
  index.tsx mounts beside `<App>` in a browser only; "Not now" is remembered per
  browser; a click the browser refuses — or a browser-level setting refuses without
  asking, as Zen does — turns the banner into "allow it in the site settings" + Try
  again, instead of vanishing) — then subscribes and asks the daemon for a test notification. A
  `feed:item-resolved` closes that gate's notification. The worker has **no fetch
  handler and no cache** (a cached shell outlives a bundle update); it shows the push,
  takes it straight down when an app window is focused, answers Approve/Deny with
  `POST /api/v2/feed/{id}/decide` (on failure it focuses the app), and re-subscribes on
  `pushsubscriptionchange`. `app/public/manifest.webmanifest` + `icons/` make it
  installable ("Add to Home Screen").
- **"claude" mode** (Phase 110) — `pane_connect` with `mode: "claude"` creates the
  session with `cmd: ["claude", ...splitArgs(claudeArgs)]` (`web/argv.ts`: whitespace
  and quotes only, nothing evaluated; `argv.test.ts`). `mode: "cmd"` with `cmd` exactly
  `ymux session chief` posts `["ymux", "session", "chief"]`. That path does not split
  the string and does not read `claudeArgs`. Any other custom `cmd` string still opens
  a shell.
- **New workspace** — App's `openNewWorkspace()`: the desktop opens the wizard; the
  browser (no wizard targets) creates `workspace N` directly.
- `web/` cannot import `logger.ts` (cycle through `backend`), so it uses `console.*` — the
  browser console is the sink there. No PTY bytes, no token.
- `types.ts` imports nothing from the app — `logger.ts` calls through the backend, so a
  logger import there would be a cycle.
- `on` stays async on purpose: App.tsx awaits each registration so the "listeners
  before session restore" ordering holds.
- The singleton is picked synchronously at module load, so any module may call it from
  its first line.

## `terminalInstance.ts` (1,983) — the xterm.js wrapper

**Unicode width:** right after `new Terminal({...})` the constructor calls `term.unicode.register(isolateAwareV6)` then sets `activeVersion = ISOLATE_AWARE_UNICODE_VERSION` (register first; activating an unregistered version throws). Effect: the FSI/PDI the smart-bidi filter inserts take no cell, so cursor-addressed TUIs stop shifting. Residual: at column 0 the join is skipped (`shouldJoin && x`), so the isolate is written as its own width-0 cell and the cursor still advances. The DOM renderer skips width-0 cells (`if (width === 0) continue`), so that cell has no span, and the rest of the row paints one cell left of its buffer columns. The filter resets its RTL context on LF, CR and CSI `H` / `f` / `G`, which removes the common way an FSI reaches column 0.

**Logging:** every diagnostic goes through the module-level `termLog = createLogger("TERM")` (Rule #9), never raw `console.*`; messages carry labels and error objects only, never PTY or clipboard content (Rule #1).

**The mouse contract (Phase 91.B + 91.D):** tmux's mouse is off since the conf lock, so
xterm.js owns every button — native selection, ymux's own right-click menu. The wheel is
the one thing proxied, and only on a **multiplexer pane**: `setTmuxScroll(on)` is set by
App from `pane_persistence_list` (the backend's answer, never a title guess — Phase
65.O's proxy fired in a plain shell and walked bash history), and the constructor's
`attachCustomWheelEventHandler` turns a wheel event into Shift+Up/Down via
`term.input` (through `onData` → `pty_write`) **only when** armed, no Shift/Ctrl held,
the ALT buffer is active (tmux attached) and `term.modes.mouseTrackingMode === "none"`;
every other case returns `true` and xterm keeps its own behaviour. Why it exists: with
mouse off, xterm.js 6.0 converts a wheel event on the alt buffer into one `\e[A`/`\e[B`,
which at a shell prompt inside tmux is HISTORY. xterm consults the hook before that
conversion and never when the app requested wheel reports (zellij, vim `mouse=a`), so
those step aside by themselves. **One key per notch (Phase 98)**: `wheelSteps.ts` (pure,
unit-tested) turns `deltaY`/`deltaMode` into whole steps — a mouse notch (~100px, or 3
lines) is one step, anything from half a notch counts, a touchpad's small deltas
accumulate in the instance's `wheelCarry`, a reversal drops the carry, ≤10 per event.
91.D sent a fixed 3 keys per event; tmux's paste detection then skipped the bindings of
all but the first (dropped in copy-mode, typed into the program as `^[[1;2B` once `-e`
had left it). The conf side (`ymux-tmux.conf`) binds `S-Up`/`S-Down` to a 3-line
`send-keys -X -N 3 scroll-up/-down` on the main screen and in copy-mode (the pre-91
per-notch rate, as one operation), passes them through as 3× plain Up/Down under
`#{alternate_on}`, and sets `assume-paste-time 0` so a burst of keys still runs its
bindings. `installRtlMouseCapture` gates on row `dir`, not on tracking, so it
always feeds native selection inside tmux. `resetMouseModes()` (connect + pty:exit) is
leak cleanup for the display and is unrelated to tmux's option; `pty:exit` also disarms
the proxy.

**`selectAllShortcut.ts`** (pure, zero-import, unit-tested): `inTerminal(e)` (target inside `.terminal-container`, also used by `toggle_sidebar_soft`) and `makeSelectAllBinding({ activePaneId, termFor })` (`App.tsx` wires only its `when`; `run` stays inline), whose `when` is `inTerminal && active pane` and whose `run` does `preventDefault` then `termFor(pid)?.selectAll()`.

**Right-click Copy under an app-owned mouse:** the `contextmenu` listener is registered in the capture phase so xterm never forwards the click to zellij, and `showTerminalContextMenu` builds Copy from `menuCopyText` (`termMenuCopy.ts`, pure, unit-tested): xterm selection, else the raw last OSC 52 write (private `lastOsc52`, set in the write-only provider, read via `getLastOsc52()`) when `mouseTrackingMode !== "none"`, else empty (plain shell, Copy stays disabled). Opening the menu logs `[ctx-menu] open pane=<id> copy=<xterm|osc52|none>` (source label only, never the text) so a live run shows which copy source fed the menu.

`class TerminalInstance` owns one xterm `Terminal`, its `FitAddon`, the optional
`WebglAddon`, and the DOM container. Module-scope globals cache font family/size, theme,
and the Ctrl+C-copies-selection flag so new panes construct with the current values;
`setTerminalTheme` / `setTerminalFont` / `setRtlProfiles` push changes to live panes.

Things it does that are easy to get wrong:

- **`applyRowDirections` / `ensureDirObserver`** — a `MutationObserver` coalesces a burst
  of cell mutations into **one** `applyDir()` per animation frame, and a `WeakMap` cache
  skips any row whose text is unchanged. Without both, per-line direction is a
  per-mutation DOM write. If `.xterm-rows` is missing it retries on a 250 ms timer, at
  most 40 times — never an unbounded rAF chain (same for `scheduleInitialFontMeasure`
  waiting for the container to be attached).
- **Diagnostic log lines on per-frame paths are rate-gated.** `rtl-dirs` speaks when the
  direction vector changes, at most once per 2 s per pane. There is no title log line:
  the OSC-title Claude detector was removed 2026-10-06 (it never fired in practice).
- **`fitAndResize`** is rAF-throttled — the `ResizeObserver` fires per pixel during a
  divider drag, and every call sends a SIGWINCH down the SSH channel. tmux cannot keep up
  and the renderer thrashes.
- **WebGL glyph atlas is flushed on resize.** Without that the GPU canvas keeps painting
  the previous viewport's grid metrics — visible as lines that do not reflow.
- **Link handling** — OSC 8 hyperlinks and a plain-text `[file]` link provider (Claude
  Code prints produced files as plain text, not OSC 8). Each has a one-shot diagnostic
  flag, metadata only per Rule #1, so "the regex never matched" is distinguishable from
  "the click path is broken". `workspaceId` is set on connect so a `file://` click can
  SFTP-download from the right remote.
- **`writeData` buffers and flushes**, and the custom right-click menu lives here too.

### RTL profiles — read this before touching direction

`RtlProfileSettings` mirrors `RtlProfile` in `settings.rs`: `rtlMode`
(`auto_per_line | force_rtl | bidi_reorder | off`), `autoDirection`,
`mirrorArrowsRtl`, `tuiOwnsBidi`, `directionPolicy`, and `smartBidi` (the backend filter;
`connectPane` passes it to `pane_connect`, so it does not change a live pane).

Two of those modes paint rows with a `dir` attribute and therefore need the DOM
renderer; the other two run WebGL. `usesRowDir(mode)` is the single predicate
for that question, and it is a **type guard** narrowing `RtlMode` to `RowDirMode`.
It exists because the same question was asked in six places — the renderer choice
in the constructor, `applyRenderer`, `staleRenderer`, the mouse capture, the dir
observer and the row pass — and `applyRenderer`'s own comment records the cost of
letting them disagree: the pane lands in a combination that is none of the modes
and does **no bidi at all**. Yossi reported Hebrew broken "in all 3 options"; two
of the three were that hole, so only one mode was ever really under test.

**`force_rtl` (2026-08-23, narrowed 2026-09-15 / Phase 94)** is the mode with no
auto_per_line heuristics: no dominance vote, no block grouping, no
`stripPaneFrame`, and `autoDirection` / `directionPolicy` / the `suppress` signal
are all inert — `textDirection.test.ts` pins that across every combination of the
three knobs. It was added for remote panes on Yossi's ask — "RTL מלא, ולא שורה
שורה". What it PAINTS changed in Phase 94, after Claude Code's split-screen diff
view came out scrambled on every Windows install running it. The mechanism is
xterm's DOM renderer: every style run is an inline-block `<span>`, an atomic
inline is a neutral to UAX #9, and a row of neutrals inside an RTL paragraph is
laid out **right-to-left** — so a multi-run Latin row (a diff's gutter, line
number, two columns) came out with its fragments mirrored, while a single-run
shell row merely sat at the right edge, which is why it went unnoticed for three
weeks. The rule now, per row: Hebrew/Arabic present → `rtl` exactly as before; no
RTL text and **Claude Code holds the pane** (the hook-driven `claudeActive` flag
set by `setTuiSignal(on: boolean)` from the `YMUX_PANE_ID` Claude hooks, so it works over
SSH, zellij and tmux — NOT the profile's `tui_owns_bidi` switch) → plain `ltr`, so a
two-column TUI keeps both halves where it drew them; no RTL text in a shell →
**`ltr-end`**, a third `RowDir` value meaning `dir="ltr"` plus
`text-align: right` and `data-ymux-align="end"`: reading order kept, the run
packed against the right edge ("לטינית נשארת בימין, בלי היפוך"). The DOM renderer
trims trailing no-background cells, which is what gives `text-align` room on a
shell row and makes it a no-op on a full-width TUI row. `mouseRtl.findRow` reads
the data attribute and reports the gap after the last span as `shift`, and
`transformMouseX` subtracts it, so clicks on a packed row still land on the right
column. The `rtl-dirs` log line gained `end=N`. Opt-in, neither profile default
moved, one click back.

The same Phase 94 closed the matching hole in `auto_per_line`: step 4 of
`detectRowDirections` used to let a block with **zero** RTL text inherit the
direction of the row above it, so Claude's bordered diff under a Hebrew prompt
became an RTL block and mirrored the same way. A pure-ASCII block is now LTR no
matter what surrounds it. Since 2026-12-07 a table/box block (border rows plus the barred content
rows around them) is LTR **even with Hebrew in it**: an rtl row is a bidi paragraph,
not a grid, so border rows mirrored and the column bars drifted per row. The browser
still reverses each Hebrew run inside its cell. Fences keep the old rule (any Hebrew →
the block's vote). `force_rtl` has no blocks and is unchanged (`docs/DECISIONS.md`).

**`ltr-grid` (2026-12-08)** — `dir="ltr"` alone left Yossi's 7-column table with drifting
bars and reversed word order ("פעילות אחרונה" → "אחרונה פעילות"). The DOM renderer cuts a
row into **inline-block** spans wherever the glyph advance changes, so with Hebrew from a
fallback font every Hebrew word is its own atomic span, and the browser never reorders
atomic spans; with a font that has Hebrew at cell width the row is one span, and the bars
between two Hebrew cells resolve to R and swap whole cells. So `rowDirections` marks a
table row holding a Hebrew/Arabic cell `ltr-grid` (`detectRowLayout` reports table
membership), and `applyRowDirections` sets `data-ymux-grid` and calls
`isolateGridCells`: spans are cut at the cell edges (`gridCells` + `splitSpansAtCells`,
both pure, in `textDirection.ts`), each Hebrew cell's pieces go into a
`<bdi dir=… data-ymux-cell>` and become `display: inline`, so the browser orders the words
inside the cell while the row outside is only bars, spaces and isolates. Letter-spacing
stays per span, so widths and bars do not move. An **rtl** cell takes its padding into the
isolate (one margin space kept at each bar), which puts the Hebrew on the cell's right
(Yossi's ask); a Latin-first cell ("ymux (אני זה)") is an ltr isolate trimmed to its text.
xterm replaces a row's children on re-render, which drops the isolates: the fast path
(text unchanged) re-runs the idempotent `isolateGridCells` on every `data-ymux-grid` row;
a row that stops being `ltr-grid` is unwrapped. Never under the `bidi-override` path
(`lastDirOverride`): those bytes are visual already. Known limit: a click/selection on
Hebrew inside a grid cell maps to the buffer column under the pointer before reordering,
the same way it always did inside one span.

**Natural-width fonts (2026-12-08)** — a proportional terminal font (Calibri, Rubik,
Assistant, Alef, Noto Sans/Serif Hebrew…) cannot sit on a character grid: xterm pads
every glyph with letter-spacing up to the widest, and the text reads "B a c k g r o u n d".
`setTerminalFont` measures the configured family on a canvas (`fontIsProportional`:
ten "i" vs ten "W", `naturalGrid.isProportionalWidths`, >5% apart; judged again after
`document.fonts.load`) and sets `g_natural`. Then xterm gets the monospace stack
(`xtermFamily()` = `DEFAULT_FONT_FAMILY`, also what `remeasureFont` restores), so it
measures and lays out its grid in a mono font; the container gets `.ymux-natural` plus
`--ymux-term-natural` / `--ymux-term-mono` (`syncNaturalClass`), and App.css paints the
rows in the chosen font with `letter-spacing: 0 !important`. Prose keeps the font's own
widths and is NOT on the grid (selection highlight and a TUI's column addressing drift
on those rows — the pre-#139 look, on purpose). **Table rows are pinned back**: the row
pass (`applyRowDirections`, which in natural mode runs whatever the RTL mode, and natural
mode forces the DOM renderer — `applyNaturalMode` drops WebGL, the constructor skips it,
`applyRenderer` / `ensureDirObserver` count it) calls `pinNatural` per row.
`naturalGrid.pinKind` says `border` (box/ASCII rule rows, frame titles → painted in the
mono stack, xterm's compensation kept) or `cells` (≥2 bars). A cells row is rebuilt by
`pinNaturalRow` from the BUFFER line's columns (`rowColumns`, so a ✅ is two columns):
each bar a one-cell inline-block in the mono stack, each cell an inline-block exactly
`cols × cw` wide (`cw` = `.xterm-screen` width / cols) holding only the trimmed cell text,
`dir` from its first strong char (Hebrew right, Latin left), half a cell of padding,
`overflow: hidden` + ellipsis. Pinning drops the padding from the DOM, so
`g_pinnedText` keeps the text the row was built from for the cache. Pinned rows skip
`isolateGridCells` (the box's `dir` does that job); under `bidi-override` only border
rows are pinned. A monospace font never enters this path.

Two traps around `force_rtl`, both of which produce reversed letters if missed:

- **`normaliseIncomingToLogical` stays pinned to `auto_per_line`.** It asks a
  different question from `usesRowDir`: not "does this mode paint a `dir`" but
  "is the incoming BUFFER visual order". Visual order is a local/ConPTY condition;
  `force_rtl` targets remote panes, whose stream is logical already, and
  normalising a logical stream reverses it.
- **`unicode-bidi: bidi-override` is gated on the mode, not on `suppress` alone.**
  The override paints bytes verbatim, which is right only while the buffer is
  still visual. Pairing it with `dir="rtl"` on a logical buffer reverses every
  Hebrew word, so `applyRowDirections` reads `suppress && mode === "auto_per_line"`.

`directionPolicy` is the field to understand:

- **`any_rtl`** — any Hebrew/Arabic on the row takes it RTL. What every version before
  2026-08-19 shipped, and what remote panes are **known** to render correctly.
- **`tui_dominance`** — the `RTL_DOMINANCE` vote (in `textDirection.ts`): Hebrew wins
  unless massively outnumbered by Latin, which stops a TUI status bar from mirroring its
  own layout.

**It is keyed on the pane class, never on what is running inside the pane.** The vote
first shipped gated on `tuiOwnsBidi`, and because the OSC-title detector (since removed;
detection is now the Claude hook signal) fired on remote panes and broke them. Yossi's
instruction afterwards was a total separation between local and remote, so a change aimed
at local panes cannot reach remote ones. A per-profile field is that separation, and
`remote_direction_policy_is_the_pre_2026_08_19_rule` in `settings.rs` plus the parity
tests in `textDirection.test.ts` enforce it. The same reasoning is why the four knobs
stopped being scalar globals.

## The four RTL modules

**`textDirection.ts` (427)** — per-line direction. xterm's DOM renderer with `dir="auto"`
uses "first strong directional character wins", which mis-renders a mixed line that
happens to *start* with Latin: `2. /opt/wa/.shared.env - הערה` laid out LTR because the
first strong char is Latin, though the line is mostly Hebrew. Yossi's rule instead: a
line containing **any** Hebrew/Arabic is RTL. `RTL_DOMINANCE` is the `tui_dominance`
refinement on top.

`rowDirections(mode, texts, {auto, suppress, dominance, tui})` is the whole-pane
decision, and the one place `force_rtl` and `auto_per_line` diverge; it returns
`RowDir[]` (`ltr` | `rtl` | `ltr-end` | `ltr-grid`, see the profiles section). It was lifted
out of `TerminalInstance.applyRowDirections` so it could be tested at all — the
method is bound to the DOM and never ran under `node --test`, and in these
modules the tests *are* the specification.

**`bidi.ts` (71)** — the `bidi_reorder` path (bidi-js, no type defs). Exports the escape
matcher so the visual→logical pass protects escapes **exactly** the way this file does —
one definition of "what an escape looks like".

**Known limit (DEFERRED):** `bidi_reorder` has the terminal-wg "cursed cursor" — caret stays pinned right and a partial repaint can leave a line half-reordered, because the transform runs per rAF chunk while the TUI addresses untransformed columns. Fix needs whole-line reassembly + cursor tracking; see `docs/DECISIONS.md` and `docs/RTL-TEST.md` § `bidi_reorder` — known limits.

**`copyBidi.ts` (195)** — visual→logical for text on its way to the **clipboard**, and
`stripIsolates` (U+2066-2069), which `copyToClipboard` applies first on every copy route, so
copying `main.rs` does not add a trailing PDI.
Measured on Yossi's machine, 2026-08-20: plain PowerShell renders reversed on screen but
pastes correctly, while Claude Code renders correctly and pastes reversed — exactly
inverted, because the two panes hold opposite orders in the buffer.
`sourceWritesVisual(claudeActive, profile, windows)` is the source half of
`terminalInstance.bufferIsVisualOrder`: only Claude on a **local Windows** pane writes
visual order. Until 2026-12-06 it was `claudeActive` alone, and the hook signal fires on
SSH panes too, so a remote Linux Claude (logical) was flipped on copy — Hebrew pasted
reversed on servers with hooks installed and correct on servers without them.

**`mouseRtl.ts`** — coordinate transform for RTL rows. xterm's `SelectionService`
maps `clientX` → buffer column assuming LTR. With `dir="rtl"` on a row the browser paints
it mirrored, so a click on what the user sees as cell 5 lands on cell `cols - 5 - 1`.
Selection and click positioning both land on the wrong side without this. Phase 94 added
the second transform: an `ltr-end` row is in reading order but moved right by the gap
after its last span (`RowRect.shift`, measured in `findRow` from `data-ymux-align`), and
`transformMouseX` subtracts it. The capture handler in `terminalInstance` therefore gates
on "did the transform move the point", not on the row being rtl.

## Typed mirrors

**`types.ts` (621)** — the data-model types are **generated from the Rust structs by
ts-rs** and re-exported here so `from "./types"` keeps working. Regenerate after a Rust
struct change with `cd app/src-tauri && cargo test`. **Do not hand-edit
`src/bindings/*.ts`.** Note ts-rs renders `Option<T>` as `T | null` — a required,
nullable key, not `T?` — so helpers such as `effectiveIdentity` widen their params to
`T | null | undefined`. The hand-written helpers here (`paneCaps`, `profileFor`,
`describeConnection`, `isLocalConn`, `isRemoteEffective`, `collectPanes`, `findPane`)
are what components use to reason about a pane.

**Not everything here is generated.** `BoundSession` (Phase 91.C — what a pane's
[Connect] attaches to, or resumes) and `WorkspaceCardInfo` / `CardStatusKind` (Phase 91.E,
+ `branch` in 91.F —
what a sidebar card prints, built by App's `workspaceCardInfo` memo, see frontend-shell) are
hand-written in `types.ts`, as are
`TmuxSessionInfo` and `ForeignScope`, which are
**hand-written mirrors** of structs that live in `lib.rs` rather than `ymux-types`, so
ts-rs never sees them and nothing regenerates them for you. A field added on the Rust
side is silently missing here until someone types it — update both in the same commit.
Phase 90 added two more of these: `TmuxSessionInfo.owner_cwd` (the claim-time cwd from
`session-owners.json`: a grouping key, and the overview's "This folder" fallback for a row with no live `cwd`) and `SessionSummary`, the row shape of
`sessions_overview_summarize` (`status` is a closed union ending in `unknown`, which is
what the backend emits for anything the model did not say cleanly). `TmuxSessionInfo.pane_ids`
is optional here: the Rust side omits an empty list, and the web backend never sends it. 2026-12-08
added `pane_cwd` (tmux active-pane cwd) and `claude_cwd` (session-meta `cwd`), both
optional, read only by `sessionScope.ts` (frontend-panes § Folder scope).

**`settings.ts` (801)** — the typed settings mirror plus load/save and the CSS-variable
apply. `src-tauri/src/settings.rs` owns the canonical schema; this follows it
(`BriefSettings` gained `inject_context`, default true, in Phase 105.C, and
`inject_protocol`, default true, later, and `values_lang: BriefValuesLang`
(`"auto" | "he" | "en"`, list in `BRIEF_VALUES_LANGS`, default `"auto"`) on
2026-12-08). `coding_agents?` (`CodingAgentsSettings` from `codingAgents.ts`) must round-trip on every save: Claude defaults on, Grok off, `default` `"claude"`. A Settings modal that omits it wipes the group, the same way a pre-`terminal.rtl` client erased that block. `daemon?: DaemonSettings`
(`hibernate_idle_minutes`) has no Rust twin: only the daemon reads it, from the browser's
settings document. Also
carries the font-catalog bindings: `fontCatalog` (each item now reporting whether it is
`installed`, read from the font directory on every call rather than from any record of
past installs), `fontInstall`, and `fontUninstall`.

## Small modules

- **`unicodeIsolates.ts` (~200, pure, zero imports)** — xterm 6.0.0 `UnicodeV6` vendored
  (tables, wcwidth, charProperties) as `isolateAwareV6`, version key
  `ISOLATE_AWARE_UNICODE_VERSION = "6-isolates"`. Two departures from V6. **Emoji (2026-12-08):**
  `BMP_EMOJI_WIDE` / `HIGH_EMOJI_WIDE` (East Asian Width `W` emoji: ✅ U+2705, ❌, ⭐, 🚀…)
  are 2 cells, as glibc, tmux and Claude Code's string-width count them; under V6 ✅ was 1,
  so every bar after it on a Claude table row sat a column left and tmux redraws left stray
  marks past the last column. Text-presentation symbols (☀ ⚠ ✔) stay 1 and a VS16 still adds
  nothing. **Isolates:** U+2066-2069 (LRI/RLI/FSI/PDI, which
  the smart-bidi filter inserts) differ: width 0 and `charProperties` always joins the
  preceding cell, keeping its width, so an isolate after an SGR (join state reset) costs no
  cell. Residual: at column 0 xterm still writes it into its own width-0 cell, which the DOM renderer does not paint. Registered and activated in the
  `TerminalInstance` constructor. `unicodeIsolates.test.ts` pins this and diffs the tables
  against `node_modules/@xterm/xterm/.../UnicodeV6.ts` when present.
- **`logger.ts` (~115)** — `createLogger(tag)`. Lines reach both devtools and the single
  local `debug.log`, tagged `[UI:TAG]`. **Batched**: `enqueueLog` queues, and one
  `ui_log_batch` invoke ships the queue at most once a second, capped at 100 lines (the
  overflow is counted into a `[UI:LOG] dropped N` line); `pagehide` flushes. One invoke
  per line was how a chatty call site became a steady IPC stream. `index.tsx`'s
  console.warn/error forwarder uses the same `enqueueLog`. Level filtering is
  **double-gated**: skip below the threshold here (cheap), and the backend filters
  again — the backend is authoritative, so a popout window (which loads settings and runs `applyTheme`) still
  behaves. **Import this before the console monkeypatch.** Rule #9.
- **`popoutProfile.ts` (12)** — pure `popoutProfileKey(sid)` (`ymux.popout.profile.<sid>`) and
  `parsePopoutProfile(raw)` (only exact `"remote"` is remote, else local): the localStorage
  hand-off of the origin pane's RTL profile to its popout window.
- **`i18n/index.ts` (91)** — dictionaries statically imported (~30 KB total, no async
  loader). Active language and direction are two signals, so `t(key)` and the document
  `dir` react together. A missing key returns the key itself. `tEn(key)` returns the
  English text whatever the active language; the command palette searches it.
- **`platform.ts` (50)** — host OS resolved **once** from Rust (`host_platform`,
  `std::env::consts::OS`). Exists because two Windows-only assumptions were baked in as
  literals and both broke on mac: local paths joined with a hardcoded `\`, and drag-drop
  positions divided by `devicePixelRatio` (WebView2 reports physical pixels, wry's macOS
  backend reports logical points).
- **`claudeRunning.ts` (26)** — pure decisions for the persisted `claude_running` flag:
  `tuiSignalOnConnect(mode, restoring, persisted)` (claude→true; non-restoring→false; restoring
  with persisted true→true; else null = untouched) and `claudeRunningWrite(persisted, on)`
  (null when no transition). App.tsx owns the invokes.
- **`sessionRestore.ts` (102)** — remembers which tmux session each SSH pane was attached
  to, so the next start re-attaches instead of showing [Connect]. **localStorage on
  purpose**: per-machine, high-churn session state, the same class as window rects and
  sidebar width. Losing it costs one click, never data, and it keeps Rule #7's
  atomic-write surface small.
- **`shortcuts.ts` (422)** — the accelerator registry, not just a parser. `formatAccel`
  is the display form of a parsed binding (`canonicalAccel` and the palette hints use
  it). It owns
  `ShortcutsSettings`, `DEFAULT_SHORTCUTS`, `SHORTCUT_ACTION_IDS` and
  `SHORTCUT_GROUPS` (the Settings tab's row order; BRIEF added `toggle_queue`
  Ctrl+Shift+Q and `show_briefing` Ctrl+Alt+Q in the general group, Phase 105 added
  `toggle_context_rail` Ctrl+Shift+K there too, Phase 91.F added
  `open_diff` Ctrl+Shift+G in the panes group, the jump palette added `jump_palette`
  Ctrl+Shift+O in the general group, the sidebar search added `focus_sidebar_search`
  Ctrl+Shift+F there too), `DEPRECATED_SHORTCUT_IDS` (`find`:
  kept in the schema and defaults so old `settings.json` loads, but filtered out of
  `SHORTCUT_ACTION_IDS`, `ShortcutActionId` and the groups, so it has no row, table
  entry or conflict check), parses
  `settings.shortcuts.<name>` into a table on settings load, and exposes
  `matches(event, accelerator)`. Same vocabulary in the hand-editable JSON and the
  click-to-record picker. **Phase 87: the defaults live HERE, not in `settings.ts`,
  on purpose** — this module has zero imports, so `shortcuts.test.ts` can run under
  bare `node --test`; `settings.ts` pulls in the Tauri bridge and the terminal and
  would drag them into the test. `settings.ts` re-exports them for old call sites.
  Every event-reading function takes a structural `KeyLike`, not `KeyboardEvent`, for
  the same reason. `matches()` compares the logical `event.key` OR the physical
  `event.code` (`physicalKey`), which is what makes letter and punctuation bindings
  fire on a Hebrew layout — and why the dispatcher needs no `event.code` special
  cases. `conflictingAccels()` reports accelerators claimed by more than one action:
  dispatch is first-match-wins, so a duplicate leaves the loser silently dead. It
  takes an `extra` map because the STT push-to-talk hotkey lives under
  `settings.stt`, not `settings.shortcuts`, and a clash across those two schemas is
  exactly the bug that made Focus/Zoom move off `Ctrl+Shift+M`.
- **`shortcuts.test.ts`** — and it actually runs now: `npm test` (a plain
  `node --test` over `src/*.test.ts`) is a ci-windows step as of Phase 87. The nine
  test files that predate it had never been executed by anything.
- **`stt.ts` (262)** — one recorder interface over two backends: `webspeech` uses
  `window.SpeechRecognition` directly (WebView2 ships it, but Chrome streams to Google's
  servers behind the scenes — which is exactly why the Local option exists), and `local`
  records with MediaRecorder and POSTs through `stt_transcribe_local`. `local` opens the
  mic with `deviceId: { ideal }` from `settings.stt.input_device_id` — `ideal`, so an
  unplugged headset falls back to the default instead of failing every press — and sends
  `whisperLanguage(language)`: the picker stores BCP-47 (`he-IL`) for Web Speech, but
  whisper.cpp only knows ISO 639-1 and logs `unknown language 'he-IL'`, so the region is
  stripped and `auto` becomes empty. In practice Web Speech inside WebView2 records and
  then returns an empty transcript with no error (`stt result ... chars=0`); Local is the
  backend that actually works on Windows.
- **`download.ts` (55)**, **`fontProbe.ts` (~160)** — OSC 8 / file-link downloads, and
  probing whether a font family is actually installed; `fontTraits` (2026-12-08) measures
  the terminal picker's mono / Hebrew badges (see `naturalGrid.ts`).
- **`naturalGrid.ts` (~170, pure, zero imports)** — the arithmetic of natural-width
  mode (see "Natural-width fonts" above): `isProportionalWidths`, `rowColumns` (buffer
  cells → painted text + the grid column of each UTF-16 unit), `pinKind`, `pinSlots`
  (bars, padded cells with their trimmed text range, the tail), and
  `fontTraitsFromWidths` — the picker badges: mono = "i"×10 and "W"×10 within 5%;
  Hebrew = a Hebrew sample measures the same behind monospace / serif / sans-serif (no
  fallback reached) AND unlike at least one generic alone (it is not that generic's own
  face). `fontProbe.fontTraits` takes the widths on its canvas and caches per name.
  `naturalGrid.test.ts`.
- **`fontFamily.ts` (~100, pure, zero imports)** — `terminalFontGroups` (the terminal
  picker's rows, see frontend-flows.md) and `quoteFamily(setting)` → a CSS
  font-family list with the mono or UI fallback, and `cssFamilyName` (generic keywords
  bare, every other name a quoted, escaped CSS string). Moved out of `settings.ts` on
  2026-12-08 so it could be tested, after it broke Yossi's tables: the setting is ONE
  family name, and Windows names hold commas and digits (`Courier 10,12,15 (120)`, a
  bitmap face). Left unquoted, `Courier 10` made the whole list invalid CSS, and an invalid
  font-family splits xterm's DOM renderer: the rows' stylesheet rule drops it (rows inherit
  the proportional UI font) while the WidthCache's `style.fontFamily =` ignores it and keeps
  measuring in the previous font (remeasureFont's Consolas unsticker). Measured in one font,
  painted in another, the letter-spacing compensation is wrong, spaces come out narrow and
  every table bar lands at its own x. Only a value that starts with a quote is taken as a
  hand-written list. `fontFamily.test.ts` checks every shape against a small CSS
  font-family validator. `terminalInstance.validFontFamily` is the second guard:
  `setTerminalFont` runs the value through `CSS.supports("font-family", …)` and falls back
  to `DEFAULT_FONT_FAMILY` (with a `TERM` warn naming the family) when the parser rejects it.
- **`clipboardText.ts` (32)** — `copyText`. `navigator.clipboard.writeText` is the path
  that works: Tauri 2 exposes the browser API and WebView2 grants clipboard **write** (it
  denies **read**, which is why reading goes through the Rust `readClipboardText`
  command). Older WebView2 builds don't grant even write, hence the off-screen
  `<textarea>` + `execCommand` fallback. `FileManagerPane.copyPathOf` still carries its
  own copy of the pair; folding it in is logged in BACKLOG, not done in passing.

## Monitor support modules

Four pure modules behind the Monitor's Analytics and Claude tabs
(`frontend-panes.md`). They are **DOM-free and i18n-free on purpose** — callers pass
already-translated strings in — which is what makes `insightsReport.test.ts` and
`claudePricing.test.ts` runnable as plain node tests.

- **`claudePricing.ts` (245)** — **the one place ymux knows what Claude costs.** Both
  backends count tokens and refuse to price them, because token counts are facts and
  prices are a table that goes stale; keeping the table here makes a price change a
  one-file edit instead of a server rebake plus a matching edit in the Rust mirror.
  `PRICING_AS_OF` records when it was last checked (2026-10-06). Opus 5.5 and Sonnet 5.5 have their own rows because the `claude-opus-5` / `claude-sonnet-5` prefixes misprice them. The cache-read multiple is per model: `ModelPrice.cacheReadMult` (0.025x Fable 5.1 / Mythos 5.1, 0.05x Opus 5.5), absent = flat `CACHE_READ_MULT` 0.1x. Sonnet 5 is a flat $2/$10. Rates are **Anthropic first-party API
  list prices** (Bedrock and Vertex are partner-priced and not modelled), and
  `ModelPrice.intro` (`{in,out,until}`) is the generic launch-rate mechanism (no row uses it now), so a launch rate expires instead of silently
  under-reporting forever. ⚠️ **Claude Code on a Pro/Max subscription is not billed per
  token.** Everything here is the API-*equivalent* cost — right for "where is my quota
  going, in money terms", wrong for "what will my card be charged". **The UI must never
  label it a bill.**
- **`insightsFmt.ts` (33)** — `fmtBytes` / `fmtBps` / `fmtPct` / `fmtSpan`, lifted out of
  `InsightsWindow.tsx` so the Analytics tab can use them without importing its own parent
  (that import would be a cycle). `fmtBytes` is the app's one spaced byte formatter: zero
  is `0 B`, so `fmtBps` shows `0 B/s`. `transferStore.ts` re-exports it, and `FileEditor.tsx`
  and `SettingsModal.tsx` import it. `FileManagerPane.tsx` keeps its own compact `fmtSize`
  (`1.5K`) for the size column.
- **`insightsReport.ts` (428)** — the wire types for `/analytics` and `/claude-usage`,
  plus the one thing you can do with them outside the panel: flatten the screen into a
  plain-text report to paste into Claude, an email, or an incident ticket. Column
  alignment is exactly the kind of thing that stays quietly wrong forever if nothing
  asserts it, which is what the test is for.
- **`insightsCommands.ts` (123)** — "Copy investigation commands". The report answers the
  questions we thought to ask; this hands over the paths, the schema, and a few working
  queries so an assistant with shell access can slice the data itself. **No URL in it on
  purpose**: neither store is exposed over HTTP outside `127.0.0.1`, and nothing here
  suggests changing that — these are local reads on a box the user already has a session
  on. `local` picks desktop paths over remote ones; the metrics block keeps the same schema and queries for local, pointed at `insights-local.db` (`%APPDATA%\ymux` / `~/Library/Application Support/ymux`) — there is no "no history" variant any more.

## Invariants

- **Rule #5** — no `any`. `XtermInternals` in `terminalInstance.ts` is the pattern: a
  minimal typed view into a private API rather than a cast.
- **Rule #9** — `createLogger`, never `console.*`.
- **Rule #1** — the diagnostic flags around links log *that* something matched, never the
  matched text.
- Local and remote RTL behaviour are separated by profile and must stay that way.
- `src/bindings/` is generated. Edit the Rust struct.
- **Prices live in `claudePricing.ts` and nowhere else.** If you find yourself adding a
  rate to Go or Rust, that is the bug.

## Read the source when

You need an xterm addon's exact wiring, the full RTL decision table, or a specific
accelerator's parse rules. All four RTL modules have unit tests
(`textDirection.test.ts`, `bidi.test.ts`, `copyBidi.test.ts`, `mouseRtl.test.ts`) —
those tests are the specification and are deliberately not covered by this vault file.
