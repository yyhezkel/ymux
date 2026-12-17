---
vault: frontend-shell
covers:
  - app/src/index.tsx
  - app/src/App.tsx
  - app/src/Sidebar.tsx
  - app/src/LayoutView.tsx
  - app/src/PaneView.tsx
  - app/src/PaneTabs.tsx
  - app/src/AgentLight.tsx
  - app/src/paneAgentState.ts
  - app/src/queueModel.ts
  - app/src/notifSeen.ts
  - app/src/paneTitle.ts
  - app/src/windowPaneName.ts
  - app/src/cwdShort.ts
  - app/src/wsTree.ts
  - app/src/codingAgents.ts
  - app/src/BriefingCard.tsx
  - app/src/QueueRow.tsx
  - app/src/IntentEditor.tsx
  - app/src/ContextRail.tsx
  - app/src/contextModel.ts
  - app/src/Divider.tsx
  - app/src/PanelChrome.tsx
  - app/src/PanelFloat.tsx
  - app/src/PanelSurface.tsx
  - app/src/SideDrawer.tsx
  - app/src/floatingWindow.tsx
  - app/src/paneDrag.ts
  - app/src/panels.ts
  - app/src/CommandPalette.tsx
  - app/src/paletteMatch.ts
  - app/src/WelcomeScreen.tsx
  - app/src/useNarrow.ts
  - app/src/icons.tsx
  - app/src/TechText.tsx
unowned:
  - app/src/tabsHarness.tsx   # Phase 84.F CSS harness, not part of the app
---

# Frontend shell — App, sidebar, layout, panes, panel chrome

**SolidJS**, not React. Signals and `createEffect`, no virtual DOM, no hooks rules.
`index.tsx` (116 lines) mounts `<App/>` (plus, in a browser tab, the Phase 114
notifications banner `WebPushPrompt` in its own root beside it) — **unless the window label says otherwise**.
It is the whole router, and there is no other one: no query params, no `location.search`
anywhere in the tree. A built app's asset protocol serves a blank page for any suffixed
path (`index.html?x`, `index.html#x`), so every pop-out URL is a clean `index.html` and
the id rides the LABEL instead. Two prefixes bail before `<App>` mounts, so none of the
workspace/settings bootstrap runs in those windows:

| label | renders | id |
|---|---|---|
| `popout-<sid>` | `<PopoutTerminal>` | terminal session (origin profile via `ymux.popout.profile.<sid>`) |
| `browser-popout-<ws>` | `<PopoutBrowser>` | workspace |

The browser prefix deliberately does NOT start with `popout-`, so the two checks cannot
collide — and neither can their capability globs, which are prefix-anchored too. The
xterm CSS and `App.css` imports at the top are global on purpose: a popout that skipped
them rendered unstyled, which read as a blank white window.
`App.tsx` `popOutPane` writes `ti.profile` under `popoutProfileKey(sid)` before `popout_pane`;
the `popout:closed` listener removes it first. It also seeds
`localStorage["ymux.popout.pane.<sid>"]=paneId`, since the popout
window only knows its sid; `PopoutTerminal` reads it to arm the tmux wheel proxy.
Every one of those `localStorage` writes (font-size seed, pane id, profile) is individually
try/caught and `log.warn`ed, so a quota error never prevents `popout_pane` from running.

## `App.tsx` (6,109) — one component, ~50 signals

`triggerHooksUpdate` runs `"$HOME/.ymux/bin/ymux" setup-hooks` through
`ssh_exec_in_workspace` (full path: a non-login exec does not load the rc PATH entry).
The banner's `agent` picks the flag: `grok` runs `--agent grok`, anything else
`--agent claude`. Both use `--force --source github`. A
failure rejects into the catch, so the toast cannot claim success.

There is a single `function App()` starting at line 142 and it holds essentially all
application state as `createSignal` pairs: `file` (the whole `WorkspacesFile`),
`activePaneId`, `maximizedPaneId`, `panels`, `notifications`, `feedItems`, `settings`,
`notes`, `paneStatus`, `agentRuns`, `portForwards`, `detectedPorts`, `sidebarWidth`,
`zoomFactor`, the pending-credential signals (`pendingPwFor`, `pendingPassphraseFor`,
`pendingHostTrust`), and the various modal/window toggles.

`hibernatedPanes` (browser mode only) holds the panes whose idle claude the daemon
stopped. It is seeded from `pane_hibernated` at boot and kept by `pane:hibernated`.
`shownStatusText()` puts `t("pane.hibernated")` over the pane's status text, and
`LayoutView` gets that map instead of `paneStatusText` — that is the whole marker.

A `createEffect` after `focusPane` reports the focused **terminal** pane to the backend
(`invoke("pane_set_active", { workspaceId, paneId })`, failures → `log.warn`); non-terminal
focus sends nothing. The backend uses it to pick the ticket pane-cwd tmux session.

**`refreshPersistence()` is the one place the wheel proxy is armed (Phase 91.D).** Every
refresh of `pane_persistence_list` fans out `ti.setTmuxScroll(!!m[pid])` over `terms`,
so a pane the backend lists as holding a tmux/zellij session gets the Shift+Up/Down wheel
proxy and every other pane keeps xterm's native wheel; `pty:exit` disarms synchronously
before the async refresh confirms it. See `frontend-lib.md` § mouse contract.

**Keyboard dispatch is one ordered table, not a chain of `if`s.** `keyBindings`
is a `KeyBinding[]` of `{ id, when?, run }` built once; `handleKey` walks it and the
first entry whose accelerator matches wins. Two rules in it are load-bearing and easy
to break:

- **`when` returning false means "skip and keep scanning", never "swallow".** That is
  how plain `Ctrl+B` (`toggle_sidebar_soft`) toggles the sidebar outside a terminal but
  reaches the PTY inside one — `Ctrl+b` is tmux's prefix, and stealing it would break
  every tmux binding.
- **`run` owns its own `preventDefault()`.** `copy` deliberately does not call it until
  `copyTerminalSelection()` resolves true, so a native text-selection copy still works
  in a non-terminal pane. A central `preventDefault` in the loop would kill that.

`select_all` (Ctrl+Shift+A) sits after `paste` in the table: it fires only in a terminal
with an active pane and calls the active terminal's `selectAll()`; its `when` is `makeSelectAllBinding(...).when` (registry ymux-ymux-none-app-tsx O1) while `run` stays inline in `App.tsx` (literal `term.selectAll()`, pinned by the ymux-app-src-shortcuts-ts O1 registry check); `inTerminal` is also imported (see frontend-lib.md).

Accelerators come from `settings.shortcuts` via `shortcutTable()`, rebuilt on every
`settings:changed`, so a rebind in Settings takes effect without a relaunch. Before
Phase 87 roughly twenty of these were hardcoded `if` branches with no UI at all.

**Three things stay out of the table deliberately.** `Ctrl+1..9` (jump to tab N) is a
numeric family where 9 means *last*, and a `ParsedShortcut` holds exactly one key.
Bare `Escape` is a contextual *dismissal* — it acts only when a fullscreen panel or a
maximized pane exists and otherwise falls through so the escape sequence reaches the
PTY; making it rebindable would let a user strand themselves in a maximized pane. Both
run before the table so no rebind can shadow them. STT push-to-talk is stored in
`settings.stt` rather than `settings.shortcuts`, and it too runs **before** the table:
it used to run after, so when Phase 87 moved `focus_zoom` onto `Ctrl+Shift+Z` a PTT
already bound there went silently dead — no recording, no log line. An enabled PTT now
wins the clash (an explicit choice beats a default that moved under it); a disabled one
falls through to the table. `startPushToTalk` passes `stt.input_device_id` to
`makeSttRecorder` so the Local backend records from the chosen microphone. All three are listed read-only in Settings → Shortcuts so
they are at least visible. `warnShortcutConflicts` runs `conflictingAccels` (PTT
included) on load and on every `settings:changed` and logs each duplicate as
`log.warn`, so a clash is visible in the log and not only in red in Settings. Every
push-to-talk step lands in the unified log: `stt start` / `stt stop requested` at debug,
success as `log.info` with backend + char count only (never the transcript — Rule #1;
chars=0 catches the "pressed PTT, nothing happened" case), and every recorder rejection
as `log.error` before the 5-second toast, so a missed toast is no longer a lost error.

**The workspace header keeps four buttons, not nine.** Browser, Files and
**Activity** stay visible. Activity (2026-12-08, Yossi: "one screen, at most add
tabs") replaced three buttons — the BRIEF Queue, Sessions and the bell — with one
that toggles the `activity` panel on its last tab (`ActivityPanel.tsx`, see
§ Panel chrome). Its badge is the sum of `activityCounts()`: unread notifications
+ `queueNeedsYouCount()` (panes waiting/stuck across ALL workspaces) +
`overviewInFlight` (summaries still being generated). It is red while an agent
waits and `.calm` (accent) when only notifications/summaries count; the tooltip
gives the three numbers. `activityCounts` is a plain function, not a memo — a
memo would run at setup before `allPaneAgentRows`' signals exist. The tray badge
still mirrors unread notifications only. View mode, `+ diff`,
Insights and Tickets live behind a single `⋯` (`.ws-header-more` / `.ws-header-menu`,
sharing `.diff-pane-menu`'s CSS rather than a second dropdown component). Each item
calls the **same handler its old standalone button called** — `setTabsMode`,
`splitPane(pid, "horizontal", "diff")`, `openPanelConnected("monitor")`,
`openPanel("tickets")` — so the menu, the palette command `pane.viewMode.toggle` and
the keyboard path can never diverge. Click-away is a `createEffect` on `wsMenuOpen()`
listening for `pointerdown`, not `click`: a press landing in a terminal pane never
bubbles a click back to the header.

**State lives here and flows down as props.** Child components are mostly
presentational; when a child needs to mutate, it calls a handler App passed it. The two
deliberate exceptions are module-scope stores — `paneDrag.ts` and `transferStore.ts` —
where prop-threading through `LayoutView → SplitView → LeafPane → PaneView` was worse
than a module signal.

**Only a screen is ever active (Phase 92).** `handleSetActive(requestedId)` first runs
`screenOrSelf(file().workspaces, requestedId)`: a header (machine / pinned folder) resolves
to its first screen, a header with no screens is a logged no-op, and the function **returns
the id it actually activated** (`null` when nothing was) — the wizard's `onOpenWorkspace`
gets the ROOT id back from the backend and must look up the first pane on the returned
screen, not on the header. `activePaneId` is cleared when the activated workspace has no
layout. The backend applies the same rule in `workspace_set_active`, so the guard here is
belt. `headerChain()` = `ancestorsOf` of the active screen (folder, then machine): the
main-area `.ws-header` title reads `machine › folder › screen` and its dot takes the
nearest ancestor colour; `allPaneAgentRows` labels every Queue row `machine › screen` (root = last ancestor; folder tier omitted).
`rootIdOf` is the `file()`-bound wrapper of `wsTree.rootIdOf`. `newScreen(w)` is the
header `+` (§ Sessions as rows).

**The event subscriptions are the map of the backend↔frontend contract.** Around
the onMount block (~3840–4100), `App.tsx` registers `backend.on()` for: `pty:data`, `pty:exit`,
`ssh-disconnected`, CLI alignment, the feed (`FeedItem` + resolved), notifications,
`notes:changed`, `workspaces:changed`, `settings:changed`, `pane:agent-run` (the
per-pane Claude traffic light), hooks-outdated, and `update:available`. If you are hunting "who reacts to event X", it is almost always
here.

An `ErrorBoundary` wraps the tree — a thrown render error shows a recovery panel rather
than a white window.

**"New workspace" in a browser** (`openNewWorkspace`, web branch) skips the wizard — the
browser has no wizard targets — and creates `workspace N` directly, N counted over ROOTS
(a root comes with its screens since Phase 115) and bumped past any name in use.
`popOutPane` toasts a failed `popout_pane` (in a browser: a blocked popup) instead of only logging it.

**Pinning a project folder no longer requires git.** `pinProjectFolder` calls
`project_folder_probe` (hard error only for a missing directory or a dead SSH host),
then passes the verdict to `workspace_pin_project_folder` as `isProjectRoot`; a folder
without a repo lands demoted with an explanatory toast (`pf.pinned.noGit`) instead of
being refused with git's fatal message. When the returned file did not grow, the folder was already pinned
there (the backend revealed and activated it) and the toast is `pf.pinned.already`. `recheckGit` (the sidebar's "Check for a git
repository") still uses the always-fatal `git_probe_worktrees` — there, git's own
message IS the answer.

The Monitor mount passes `local={activeWs()?.connection?.type === "local"}` (Phase
84.E) — `InsightsWindow` needs it only to print the right file paths in its
"copy investigation commands" blocks; the fetch routing itself stays in Rust. The F12 /
Ctrl+Shift+I blocker near line 3184 is deliberate and survives the `devtools` Cargo
feature: the main window opts out of inspection because it renders live PTY output;
only the workspace Browser webview is inspectable (`frontend-panes.md` § Browser).

## `Sidebar.tsx` (1,454)

Workspace tree with groups, nesting and pinned project folders (Phase 91.F: worktree
stubs moved to the Diff pane, so a folder shows only its child workspaces).
Drag-reorder, collapse state, the per-workspace action row (🌐 Browser, 🗂 Files,
notes, settings, add-ons), and forwarded-port rows. Reads `Workspace`,
`WorkspaceGroup`, `ForwardRow` from `types.ts`.

**Headers + cards (Phase 91.E — the cmux look).** Every row is still one
`.ws-item[data-ws-id]` (drag/drop hit-tests `closest("[data-ws-id]")`, and the context menu
is shared), but there are two bodies. **Phase 92 made the split structural:** `isHeaderRow(w)`
is `isHeader(w)` from `wsTree.ts` — a root (the machine) or a pinned folder (`is_project_root || is_folder`), full stop; it
holds rows and never panes, and it is never the active workspace. A header renders the
pre-91.E row as a slim `.ws-header`: a chevron on EVERY header (it may hold zero screens
right after a create), glyph, dim small-caps-weight name, worktree chip, the `+`, and a
`.ws-meta` cluster whose waiting / brief / activity dot and live dot **aggregate over the
subtree** (`anyInSubtree`, depth-capped like `isLiveTree`) so a collapsed machine still
shows that a screen under it needs you — and no kind badge (a paneless row has no kind).
Clicking a header calls `onSetCollapsed`, not `onActivate`. Every other row — a session
row, a worktree workspace, a plain `shell` screen — is a `.ws-card` from `renderCardBody(w)`: line 1 = the
`.ws-dot` / terminal glyph (hidden in `full`; it IS the card in icons mode), ✳ when
`cardInfo.agent`, the display name as `.ws-name.ws-card-title` (so per-string bidi and
`.ws-gone` dimming still apply), the `.ws-card-count` attention pill, the pane-count badge
only when `split` (the S/L/B/F letter is a header's business); line 2 = ONE indicator slot
(waiting > brief > activity, else the live dot — Design Pass 01 P3 kept) + the status text;
line 3 = `info().branch` • `shortenCwd(cwd, sshUser)` forced LTR (a plain span — TechText
would pill the path); line 4 = `:port` links that keep the `.ws-port-badge` class because
that is the drag-start exclusion. **Phase 91.F**: the branch comes from `cardInfo.branch`
(App's `branchForCard`, fed by a Diff pane's worktree listing) — the sidebar no longer scans
worktrees itself, so a card shows a branch only after a Diff pane has listed that repo; no
dirty `*` (git status is not known). All of it is fed by App's
`workspaceCardInfo` memo through the `cardInfo` prop (§ Sessions as rows); `cardInfoOf`
falls back to the row's own name / cwd and "idle". The workspace colour is a 3px
`.ws-card-stripe` (a real element — `::before/::after` are the drop lines), hidden on the
active card, whose look is the solid accent block with `--w-on-accent` text (computed by
`applyTheme` from the accent's luminance; themes-redesign.css keys its four per-direction
active rules on `.ws-header` only). Icons mode collapses a card to its glyph, with a
warning ring when `has-attn`; `[data-narrow]` drops the branch, not the cwd.

**Session rows (Phase 90.B / 91.C)** are cards; the ones in `goneIds` are `.ws-gone` and
their status line reads "gone — Connect resumes"; every header carries a terminal-glyph
`+` (`onNewScreen`, Phase 92) — its tooltip says "session" when `sessionsAsRows &&
wsCaps(w).sessionPersistence` and "screen" otherwise; App picks the path. The context
menu's host-level items (sessions, add-ons, pin folder, check git, move to group) render
for headers only; a screen's menu is rename / edit / disconnect / delete. In icons mode a
header is its glyph dimmed over a hairline (`.sidebar.icons .ws-item.ws-header`), so it is
not the same centred dot as the screens under it. See § Sessions as rows.

**"Only rows with live sessions" (Phase 91.A)** — a toggle under the wordmark
(`.sidebar-live-toggle`, `aria-pressed`, localStorage `ymux.sidebar.liveOnly`). The rule
is `isLiveTree`: a row stays if `connectedIds` has it (App's `liveWorkspaceIds()` — any
pane in `paneToSession`, no round trip), if it is the active workspace (the filter can
never hide what you are looking at), or if a descendant qualifies — so a server stays for
its live folder child. Applied to the ungrouped list, each group's members (a group with
none left is hidden, the count shows the visible number) and the children inside a
subtree; `.sidebar-live-empty` says so when nothing at all is live.

**The search box** (`.sidebar-search-input`, full mode only, hidden while the list is
empty) sits under the header and narrows the same three places through the same
`rowVisible`, now `(!liveOnly() || isLiveTree(w)) && matchesSearch(w)`. A match is a
case-insensitive substring of the row's name, its `cardInfo` title or its cwd; a row
stays when it matches, when an ancestor does (`ancestorMatches`, walking `parent_id`
through the `byId` memo — search a folder and see its screens) or when a descendant does
(`descendantMatches`, depth-capped like `isLiveTree` — a screen keeps its headers). While
a query is set, collapsed headers and groups render open (`!w.is_collapsed ||
searching()`) so a match is never counted but hidden; collapse state itself is not
touched. Esc clears the query, a second Esc blurs, and the handler stops propagation so
App's bare-Escape dismissal (un-maximize) never sees it. The query is a plain signal,
deliberately not persisted — a stale filter on the next launch would read as lost
workspaces. Empty result → `.sidebar-live-empty` with `sidebar.search.empty`. The box
hands itself to App through the `searchInputRef` prop; App's `focus_sidebar_search`
binding (Ctrl+Shift+F) calls `focusSidebarSearch`, which widens an icons rail to full
first and focuses + selects on the next microtask, once the box has mounted.

The workspace right-click menu is a fixed-position `.ws-menu` whose items all funnel
through one `onAction(id, action)` prop with a closed string union — rename, edit,
**sessions** (Phase 90, above add-ons on purpose: it is opened several times a day),
addons, pin folder, check git, move-to-group, disconnect, delete. Adding an item means
adding a union member here and a branch in `App.tsx`'s handler; the menu itself owns no
state beyond which row it is open for.

**Worktrees left the sidebar (Phase 91.F).** The scan cache, `scanFolder`, the
`liveSshHosts` retry effect, the `.pf-unopened` stub rows and the `+`/`⟳` buttons are gone
— a project folder's worktrees are listed, opened and created from the **Diff pane's**
worktree strip (`frontend-panes.md` § DiffPane, `backend-panes.md` § diff_pane). The sidebar
keeps only the pinned-folder header and its child workspaces. A card's branch comes from
`cardInfo.branch`, which App's `branchForCard` fills from a Diff pane's listing.

Header glyphs: `is_project_root` → folder + git badge; **`tmux_session` (Phase 90.B) → a
terminal icon**, tooltip = the raw session name; else the colour dot. On a card the same
glyph is the icons-mode face only. A session row is otherwise a plain child — click,
collapse, drag, delete all take the same path.

**Phase 90 — the active-sessions overview's three row actions live in App, not in the
window**, because each needs App-level state. The window's target is `sessionsWin` and
it is **not** cleared on close, so the window keeps its list and summaries for the next
open. The list is a column on the inline-end of the main area. It is about a
quarter of the width. It is visible without opening Activity. `sessionsOpen()` is true
whenever `sessionsWin` is set. The window renders into `sessionsHost`, the column div
(a cleanup clears it only if it still holds the same element). `ensureSessionsTarget()`
runs at startup and when the active workspace changes: the last target if it is on the
active screen's machine, else the nearest folder header of the active screen, else its
machine. Right-click **Active sessions…** = `openSessionsOverview(id)`: that header is
the column target. The Activity Sessions tab does not host the list.
`openSessionAsWorkspace` (90.B) closes the panel unless it is floating and calls `workspace_open_session` — the session gets a **persisted child workspace
row of its own** under the machine or its project folder; the current screen is never
split or tabbed — then activates the row, and only if its single pane is not already live
(`paneToSession.has`, because `pane_connect` on a live pane kills and respawns) waits for
the mount and calls `connectPane(pid, { persistent, tmuxSession })`, the picker's shape, so
the attach-only guard guarantees nothing is typed. **Two fallbacks make the row honest after
a restart:** `connectPane` defaults `tmuxSessionName` / `persistent` to `ws.tmux_session`
for the workspace's FIRST pane (activation never auto-connects, so a plain [Connect] on the
row must attach, not spawn a pane-derived session; a split-off pane stays a plain shell),
and `restoreSessions` uses the same field when localStorage has no hint for that pane.
`newTab` still returns the new pane id from 87; nothing depends on it now.
On a folder header App also passes the window `scopePath` (header cwd) and
`scopeSessionNames` (`sessionRowsIn(subtreeOf(id))`) for its "This folder" view
(`frontend-panes.md`); a machine header passes neither.
**Deleting a session row kills its session (Phase 91):** `commitDelete` walks
`sessionRowsIn(subtree)` (every row with `tmux_session`), best-effort
`workspace_ensure_connected`, `killSessionByName`, toasts `workspace.delete.sessionKillFailed`
on anything but `killed | already_gone | no_session | attempted`, and only then calls
`workspace_delete`. `killSessionByName` routes through the existing `killSession(paneId)` when
`panePersistence()` shows one of our panes holding the name (PTY, maps and restore hint go
the tested way; `killSession` now returns the outcome for that), else
`sessions_kill_by_name`. `renameSessionByName` calls `tmux_rename_session` and then moves
the holding pane's restore hint (`rememberPaneSession`) — the backend migrates its own
maps, but the hint is frontend-owned and would otherwise name a session that no longer
exists on the next boot.

## `LayoutView.tsx` (386) + `Divider.tsx` (72)

Recursively renders `LayoutNode`: a `split` becomes two children plus a `Divider`, a
`pane` becomes a `PaneView` (or `DiffPane` / `HelpPane` by `PaneKind`). `Divider` drives
resize with `requestAnimationFrame` coalescing — `onDrag` during, `onCommit` at the end,
so only the commit hits the backend.

When the workspace has `tabs_mode` set, `PaneTabs` renders above `.layout-root` instead
of the grid. **Browser and File Manager are no longer pane kinds here.** Both moved to
workspace-level floating windows (sidebar 🌐 / 🗂). `BrowserPane.tsx` stays in the repo
as reference for its in-pane Webview wiring; `FileManagerPane.tsx` is still live, mounted
by the `files` `PanelSurface` inside `<Show when={file().active_workspace_id} keyed>` —
keyed on the ID so a `setFile` does not remount it (Phase 98; frontend-panes.md § Files).

## Sessions as rows (Phase 91.C)

Round 1 of Phase 91 shipped a third view mode (a sessions strip above the terminal).
Yossi's first live run said the opposite of what it built — sessions belong in the sidebar
tree as rows, switched on from Settings for every server, and `+` must make a row, not a
tab — so the strip was removed the same day and this took its place. Everything keys on
the **root id, a string** — never on the workspace object, which changes identity on every
persist and would restart timers and re-fire guards (`rootIdOf`, `activeRootId` memo).

- **`refreshSessionRows(rootId, {ensure})`** (gated on `settings.sessions_as_rows`):
  `workspace_ensure_connected` when `sessionBound && ensure` → `pane_list_tmux_sessions(root,
  null)` → **`reachable = rows.length > 0 || !sessionBound`** (a cold password-auth host
  answers an EMPTY list, not an error — the `restoreSessions` precedent — so it greys
  nothing) → `sessionLists[rootId]` → `workspace_remember_sessions(root, …)` (the root's
  memory) → `workspace_mirror_sessions(root, candidates)`. The `cwd` it offers is
  `sessionFolder(r)` (pane cwd → Claude cwd → start cwd → owner cwd), the overview's rule,
  and Open sends the same. **`mirrorCandidates`** drops
  `foreign.kind === "workspace"` rows and every name one of our own panes holds —
  `panePersistence()` (live) ∪ `allPaneSessions()` (restore hints) — because a session a
  plain pane holds is `owned`, not `foreign`, and a row for it would attach a second client;
  the backend applies the pane-derived-name rule too. `mirrorInFlight` coalesces overlapping
  refreshes. Triggers: (a) the active root on activation/boot, once per root
  (`lastMirrorRoot`), with `ensure` following Phase 41's auto-connect opt-out and an early
  return while `settings()` is null; (b) the post-connect 100 ms timer (a `+` or a resume
  CREATED a session); (c) a 30 s visible-only `setInterval` on `activeRootId()` — how a
  session killed elsewhere goes grey; (d) `commitDelete` after it touched session rows.
- **`goneWorkspaceIds()`**: session rows whose root's list is reachable and lacks the name
  (zellij `exited` rows are in the list = live). Sidebar prop `goneIds` → `.ws-gone` (dim,
  italic) + `ws.gone.tooltip`. Rows are never removed on their own; delete is the way out,
  and `commitDelete` skips the kill for a gone row (a password-auth host would only toast
  "kill failed") while always forgetting the name in the root's memory.
- **`boundSessions()`** — pane_id → `BoundSession { name, gone, claudeSessionId, cwd }` for
  the first NOT-live pane of a workspace with `tmux_session` (Claude id + cwd from the live
  row first, else the root's `known_sessions`). LayoutView threads it as `boundSession`;
  PaneView's `smartConnect` short-circuits: gone with a Claude id → `connectPane` with
  `mode: "claude"`, `claudeArgs: "--resume <id>"` (a STRING), `cwdOverride`, and the button
  reads "Resume"; otherwise a plain attach — `new-session -A` recreates a gone session of the
  same name. If the session reappeared between poll and click, `pane_connect`'s attach-only
  guard types nothing.
- **`workspaceCardInfo()`** (Phase 91.E) — one `createMemo` for the whole tree, workspace id →
  `WorkspaceCardInfo { title, status: {kind, text}, cwd, agent, attention }`, passed to the
  Sidebar as `cardInfo` and read by the CARD rows (the Sidebar renders inside `<For>` and must
  not create per-row memos). A workspace the user renamed (`name_is_user`, set by
  `workspace_rename` and by a real name change in `workspace_update`) shows `w.name` as its
  title, full stop. Otherwise title/cwd for a `tmux_session` row follow the live list of its
  root (`sessionDisplay(row)`, `cwd → owner_cwd`), else the root's `known_sessions`
  (`display`, `cwd`), else the row itself. Line-2 precedence, most urgent first: a blocking
  permission card → the text of an UNREAD notification (`notifications()` newest-first, by
  pane then by workspace; it clears itself when the pane is shown — see § Seeing a pane) → gone → the agent's most urgent
  `QueueRow` (`QUEUE_BUCKET` then oldest; needs-input/stuck/waiting = `agent-attn`, text =
  `whatsHappening`, else the status word) → connected → idle. `attention` counts panes that
  are waiting or unread plus needs-input/stuck rows not already counted. Re-runs on the
  250 ms agent clock; O(workspaces × panes + notifications). **Phase 91.F** adds `branch`,
  from `branchForCard`: the longest scanned-worktree path that is a prefix of the card's cwd,
  looked up in `worktreeLists` (App's `Record<wsId, WorktreeEntry[]>`, filled by a Diff pane's
  `onWorktreesListed` or `recheckGit`) against the nearest ancestor that has been listed —
  null until a Diff pane has run for that repo. The sidebar no longer scans worktrees itself.
- **`openDiffPane()`** (Phase 91.F) — focuses an existing `diff` pane in the active workspace
  (`collectPanes` + `findPane` + `paneKindOf`), else splits one off the active pane. Wired to
  the ⋯ menu item, the palette (`pane.openDiff`) and the `open_diff` shortcut (Ctrl+Shift+G).
  `worktreesVersion` bumps on `ProjectFolderModal`'s `onDone` so an open Diff strip re-lists;
  `onDiffOpenWorktree` → `openWorktree(projectRootOf(wsId), wt)`, `onDiffNewWorktree` opens the
  worktree modal for that project root. All threaded through `LayoutView` to `DiffPane`.
- **Diff line-note send** — `diffSendTargets()` lists the active workspace's connected terminal
  panes, numbered because untitled panes share the workspace-name label. `sendDiffPrompt` is the
  send: `pty_write` by session id, one bracketed paste, refused when `term.modes.bracketedPasteMode`
  is off (`frontend-panes.md` § DiffPane). Both threaded through `LayoutView` to `DiffPane`.
- **`+` on a header** (Phase 92: every header, `IconTerminal`) → `newScreen(w)`, which is
  `newSessionRow(w)` when `sessionsAsRows() && wsCaps(w).sessionPersistence` and otherwise
  `workspace_new_screen({parentWorkspaceId, name: null})` → `updateFile` → `handleSetActive`
  (a plain `shell-N` screen that lands on its disconnected overlay). The session path,
  `newSessionRow(w)`: `<slug of w.name>`, `-2`, `-3`… past the live list, the root's memory
  and every `tmux_session` in the file → `openSessionRow(w.id, {name, display, cwd: w.cwd},
  false)` — `workspace_open_session` (placed under the folder by cwd) → `handleSetActive` →
  focus the first pane. **Phase 91.G: `autoConnect` is FALSE for `+`** — the fresh row lands
  on its disconnected overlay rather than blind-connecting. Blind-connecting spawned a bare
  shell in `$HOME` and made that creating connect the attach-only case, so the folder `cd`
  and any command the wizard then offered were both dropped (Yossi's report). Now the pane's
  own [Connect] (a plain shell in the folder) or connect wizard (a command in the folder) is
  the CREATE; the attach-only guard's reachability probe sees the name is not live and lets
  the injection through. `openSessionAsWorkspace` (Open an existing session) still passes
  `autoConnect` true — that session IS live, so attach-only is correct.
- Setting OFF: rows stay (ordinary workspaces); refreshes, greying and `+` stop. ON with
  rows already opened by hand: the host-wide dedupe skips them. Two roots to one host: rows
  land under whichever refreshed first. The live-only filter hides mirrored (and grey) rows
  until they connect — that is its contract. A row's name is fixed at creation.

## `PaneView.tsx` (2,174) — one terminal pane

Owns a `TerminalInstance` (see `frontend-lib.md`), the connect/disconnect UI, the
session picker (tmux/zellij sessions, Claude sessions), pane title and annotation
editing, the persistence toggle, and the right-click menu. `paneCaps()` /
`profileFor()` / `effectiveIdentity()` from `types.ts` decide what a pane can offer
based on its effective connection. The wizard's browse view renders `<DirPicker inline>`
(`frontend-flows.md`) and keeps only a `browsePath` signal for the footer's "Use this";
the directory listing itself no longer lives in `PaneView`.

**The resume picker's search (Orca idea #9, history search).** The search box is
debounced: `ncQuery` follows `ncSearch` 300 ms after the last key. A settled query
refetches `pane_list_claude_sessions` with `query` and `limit: 200` (40 without a
query); `ncLoadSeq` drops a reply that a newer fetch replaced. The filter is
`matchesQuery` from `paletteMatch.ts` (token-AND, case-insensitive) over id, title,
folder, branch, model and both previews — the daemon's `matchTokens` uses the same rule,
and `term/testdata/search_match.json` pins both. A search with no rows shows
`claude_picker.noMatch`, not `claude_picker.empty`. Rows show the branch and model as
badges and the title above the preview. `ncSessionsLoaded` gates the auto-load: before
it, an empty list read as "not loaded" and the effect fetched again in a loop.

**The command menu is `connectCommands(connectAgents)`.** App computes `effectiveAgentsForWorkspace(settings()?.coding_agents, file().workspaces, activeWs id)` and passes `connectAgents` through LayoutView into PaneView. `codingAgents.ts` holds that logic: `enabledAgents` treats a missing `claude` as on and a missing `grok` as off; `effectiveAgents` offers only the default when the machine's `multi_agent` is false (if that default is unchecked, the one agent that is checked); `multi_agent` true offers every checked agent, Claude then Grok; none checked yields an empty list. `machineOf` walks the pane's workspace and `ancestorsOf` (nearest first) and skips folder and project-root headers. No machine ancestor counts as one agent. `connectCommands` always starts with `plain` and ends with `custom`. Claude adds `claude`, `chief`, `--continue`, `--resume`, `--dangerously-skip-permissions`, and `from-list`. Grok adds `grok`, `grok-c`, and `grok-resume`. With neither agent, from-list stays (the session list is still there) and there is no agent launch row. `buildNewConnOpts` sets `mode: "cmd"` for every Grok command and for `chief`, before the Claude branch, so `tuiSignalOnConnect` stays off. `grok` and `grok -c` are fixed strings. `chief` is the constant `ymux session chief` and it sets no `claudeArgs`. `grok-resume` is `grok --resume <id>` only when `grokResumeCommand` accepts the id (one shell token, no leading `-` or `_`); the same check blocks Connect. The list for that command is `pane_list_grok_sessions`. Switching the command clears the loaded rows, so a Claude list cannot stay on screen under Grok. A `createEffect` resets the picked command to `plain` when it leaves the menu. Labels are the command text; `plain` uses `connect.newConn.noneShell` and `chief` uses `connect.chief`. The unused `connect.runClaude` key stays unused.

**The connect wizard probes for a live session before offering a command.**
`openNewConnModal` calls `pane_target_session_state` and disables the command controls
(`attachOnly()`) when the target session is already running — the client half of the
attach-only guard (`backend-core.md`). **Phase 91.G**: the probe's name is
`p.tmuxSession ?? p.boundSession?.name` — a session row whose pane is not locally attached
has no `panePersistence` entry, so without the `boundSession` fallback the probe asked
about the derived `ymux-<paneid>` name, reported "not live" for a session alive on the
host, and the wizard would have enabled a command the backend then dropped.

**The tmux picker's scope toggle owns no data.** *This folder* vs *Whole server* is a
client-side filter over one response — `inWorkspaceScope = s => s.owned || s.in_cwd`,
against rows the backend already annotated (`backend-core.md` § Which folder a session
belongs to). No second round trip, and a count line keeps the hidden ones visible as a
number so a scoped list never reads as an empty server. `pickScopeDefault` opens on
*Whole server* when the folder view would be empty.

Each row carries a `📁` badge when `s.foreign` is set — the session belongs to another
workspace or another directory. The verdict is entirely the backend's and is **never**
set inside the workspace's own scope, so the badge needs no view conditional here; this
file only picks the wording (`foreign.kind` chooses between the workspace and folder
sentences) and appends the full path to the tooltip. It marks, it does not block:
clicking still attaches.

## Tabs and the agent traffic light

**`PaneTabs.tsx` (155)** — the tab strip shown when a workspace has `tabs_mode`. **Owns
no state:** the tab list is the layout tree's leaves in DFS order, the active tab is
`activePaneId`, and selecting a tab is focusing a pane. Reordering came free — each tab
carries `data-pane-id`, which is what `paneDrag` already resolves drop targets against,
so the existing drag store, ghost and `workspace_swap_panes` apply unchanged. The mode is
a flag on `Workspace`, not a `LayoutNode` variant; `crates.md` has the reasoning.

**Phase 93 — the pane header in tabs mode is two buttons.** `PaneView`'s `actions()` memo
returns early on `p.tabsMode` with at most `popout` (connected only); everything else
(annotation, edit-meta, the power/detach split-button, maximize,
both splits) exists only in split mode. The strip already owns close / new / switch, bidi
is a Settings matter (`terminal.rtl.*`), and the power button folds into the X because
`workspace_close_pane` is a detach, not a kill — so in tabs mode the X *is* disconnect +
remove, and its tooltip (`pane.tooltip.close_tab`) says so. Kill session stays reachable
from the tmux session picker (with its confirm) and the sidebar's session rows. App wires
the header's `onClose` to `closeTab` when `tabsMode()` (else `closePane`), so the header X
and the tab's X land on the same neighbour.

**`paneAgentState.ts` (119)** — **pure and Solid-free on purpose.** `trafficLight()` is
the single verdict that both the pane header and the tab strip call, so the two cannot
disagree about what colour a pane is. `failed` (StopFailure, API-error turn) is a fourth
light, painted as a red square; `queueStatus` maps it to `stuck`. Unit-tested in `paneAgentState.test.ts`. It only
decides how to *paint* a state; the transition table is owned by the backend
(`PaneAgentState::apply_hook` in `lib.rs`, arriving as the `pane:agent-run` event) — see
`backend-core.md`. `agentAnnounceKey(prev, next)` is the one rule for what a screen
reader hears: it returns the i18n key only when the SAME focused pane's light key
changed — focus moves, first sight of a pane and unknown (null) lights stay silent.

**Announcement region (App.tsx)** — exactly one `aria-live="polite"` `.sr-only` div in
the `.app` root, so tool-call churn in background panes never speaks. An effect reads
the `allPaneAgentRows()` row for `activePaneId()`, feeds `agentAnnounceKey`, then clears
the text and sets `t(key)` on the next animation frame so a repeated phrase is re-read.
`.sr-only` is clip/1px, not `display:none` (which would hide it from readers). Mount
speaks nothing: the first snapshot has no previous.

**`AgentLight.tsx` (45)** — paints it. Green = Claude is working, yellow = it finished and
it is your move, red = it is blocked on you, a filled square (red, no pulse) = the turn died on an API error (`failed`), **nothing at all = unknown**, which is the
honest answer for a plain shell pane, a disconnected pane, or state old enough to be
untrustworthy. It uses **shape as well as hue** (disc / ring / triangle / square) so it survives
greyscale, 8px, and red-green deficiency.

**`queueModel.ts` (BRIEF)** — the pure model behind the Queue panel: `queueStatus`
(needs-input / stuck / waiting / working / done / ended — live hook state always
outranks a brief for placement), `QUEUE_BUCKET` (who-needs-you sort order),
`compareQueueRows` (the one ordering rule: bucket, then oldest),
`whatsHappening` (running rows show the user's last prompt, ended rows show
`ask · rec` → delta → next), and `groupQueueRows` (group by workspace, the
reference-table "CRM — 5" shape), plus `overviewVerdict` for the active-sessions overview
(`frontend-panes.md`; App passes it `allPaneAgentRows()`). Solid-free and unit-tested in
`queueModel.test.ts`, same reasoning as `paneAgentState.ts`. App.tsx builds its
input rows in `allPaneAgentRows()` — the generalization of `paneAgentLights()` to
every workspace. Its clock is **`staleClockMs` (60 s)**, not `agentClockMs`: the light's
only time input is the 6 h stale cutoff, and on the 250 ms clock every row of every
workspace — and with them `workspaceCardInfo` and the whole sidebar — was rebuilt four
times a second while idle. Only the M:SS tickers read `agentClockMs`; the active-workspace lights, the Queue panel and the sidebar
attention set (`queueAttentionWorkspaceIds`, a fifth Sidebar prop that shares the
row's one dot as `.brief-attn`, precedence blocking > brief > activity) all derive
from those rows, so they cannot disagree. Per-pane brief entries live in the
`briefs` signal, mirrored off `pane:brief` (seq-guarded like `pane:agent-run`)
and hydrated by `pane_briefs`.

**`paneTitle.ts`** — `sessionDisplay` (label → auto_name → claude_title → name, Phase 91,
shared by the strip, the overview and "Open") and the pane display-label precedence
(`title → user-set workspace name → auto_title → workspace name → connection`), lifted out
of PaneTabs so the tab strip, the Queue panel, the Briefing card and the pane header
(`PaneView`'s `headerLabel`, also the drag label) call one function. The user-set step is
`ctx.userName` = `userNameOf(w)`: the workspace name when `name_is_user` AND the screen has
exactly one pane (with several, each pane keeps its own title). Threaded as
`workspaceUserName` through LayoutView / PaneTabs (2026-12-10: a rename used to lose to
Claude's title). The web backend (`backend/web.ts`) carries `name_is_user` in `meta`.
The OS window title uses a separate helper, `windowPaneName.ts` (`title → auto_title →
described connection`, no workspace-name step; `App.tsx` falls back to `ws.name` on null).

**`cwdShort.ts`** (Phase 91.E) — `shortenCwd(path, sshUser, maxLen = 34)` for the card's path
line: `/home/<u>` (the connection's user, or any user when there is none), `/root` for an
ssh root login, `/Users/<u>`, `<X>:\Users\<u>` → `~`; still too long → `…/<parent>/<leaf>`.
Import-free on purpose so `cwdShort.test.ts` runs under plain `node --test`.

**`wsTree.ts`** (Phase 92) — the header / screen rule and the tree walks, shared by the
Sidebar and App and mirrored by `is_header` in lib.rs: `isHeader(w)` (`!parent_id ||
is_project_root || is_folder` — stored, not derived), `ancestorsOf` (nearest first, hop-capped), `rootIdOf`, `childrenInOrder`
(`sort_order` asc, null last, insertion order — the same sort as the Sidebar's `childrenOf`
and lib.rs's `children_in_order`), `firstScreenOf` (skips a root's folder children — they
are headers too), `screenOrSelf` (a screen is itself, a header hands over, an empty header
is `null`). Takes a structural `TreeNode`, not `Workspace`, so `wsTree.test.ts` builds
fixtures without the 20 other fields and runs under plain `node --test`.

**`BriefingCard.tsx` (BRIEF)** — the workspace-entry card: 🎯 intent + this
workspace's brief rows. Since Phase 105 both pieces are separate components:
**`IntentEditor.tsx`** (used ONLY here — the Context Rail dropped it to avoid a
second 🎯; inline edit → App's `saveIntent` → `workspace_set_intent`;
Enter/blur save, plus an explicit Save button whose disabled state doubles as
"saved ✓" — beta feedback: a field that saves invisibly reads as one that
doesn't save at all; empty clears; the draft follows external saves) and
**`QueueRow.tsx`** (`QueueRowView` + `STATUS_EMOJI` + `relAge` — the Queue,
the card and the Context Rail paint one row component; it is a focusable
`role="button"`). Its `briefingWs` signal is **in
`anyModalOpen()`** — the native Browser webview paints over it otherwise. Three
triggers, all but the last opt-in via `settings.brief`: **return-after-absence**
lives INSIDE `handleSetActive` and reads `last_active_at` off the pre-switch
`file()` — `workspace_set_active` stamps it to "now" (in SECONDS) before
returning, so an effect running after the switch would always measure zero
absence; **idle-return** stamps `lastInputMs` from capture-phase passive
pointer/key/wheel listeners and arms on the existing 250ms `pulseTick` (no
second timer; it skips ticks while `document.hidden`), firing on the first input
after the gap; **manual** =
`show_briefing` (Ctrl+Alt+Q) + the palette, which work regardless of the
toggles.

**`ContextRail.tsx` (Phase 105)** + **`contextModel.ts`** — the always-docked
context column; spec in `docs/CONTEXT.md`. It is the `.app` grid's **third
column** (`grid-template-columns: <sidebar>px minmax(0,1fr) <rail>px`, the rail
pinned with `grid-column: 3`), NOT a `SideDrawer`: no backdrop, nothing in
`anyModalOpen()`, it never covers a pane, and in RTL the grid puts it on the
left. App owns `railWidth` / `railCollapsed` (`loadRailPrefs` / `saveRailPrefs`,
localStorage in try/catch — per-machine UI state per the invariant below),
`toggleContextRail` (shortcut `toggle_context_rail` Ctrl+Shift+K + palette
`contextRail.toggle`, one handler). The rail has NO intent editor (Yossi,
2026-10-05: one 🎯 only — the session goal; the workspace intent stays on the
Briefing card and in startup injection). **It shows only the focused pane** (Yossi, 2026-10-05 follow-up): App
passes `paneId = activePaneId()` (the same signal keyboard/focus routing uses;
null with no active workspace) and that pane's row from `allPaneAgentRows()`.
The rail fetches `session_context_list` for the active workspace on workspace
change and on `context:changed` for that workspace (a sequence number drops a
stale response after a switch), then `sessionsForPane` picks the pane's
sessions newest-first client-side — so a focus change costs no IPC. Layout
(2026-12-08 redesign, replacing the one-line HITL card Yossi called "not
readable, not usable"): the scrolling `.context-rail-body` holds
**`PromptBlock`** ("What you sent": `sentPrompt(current, row.brief.last_prompt,
row.brief.prompt_ms)` — the persisted `last_prompt`, else the Queue's clipped
copy, else the first prompt; wrapped, CSS-clamped to 5 lines with "Show all"
when `isLongText`; "▸ original prompt" when the first prompt differs), then,
**`ProgressLog`** (`olderEntries`: the ✔/✅ history minus the newest turn's
delta, OPEN by default — its expand key records a hide — wrapped, clock time,
filling the space above the card), then the "earlier sessions in this pane (N)"
toggle (resets on a pane change; each earlier session renders its `PromptBlock`
+ an inline `BriefCard`). Below the body, OUTSIDE the scroll,
`.context-rail-foot` pins **`BriefCard`** for the current session to the
rail's bottom (max 62 % of the height, own scroll), so its place never moves.
PR #133 had moved it up under the prompt; Yossi's live test of 86e189eb asked
for the fixed bottom place back. The card: head =
`AgentLight` (or the turn's status icon) + `briefBadge` pill
(`context.status.<status|closed>`) + a "no brief" tag on a degraded turn + age;
the task as a bold wrapped line; when `needsYou` (waiting-for-you / stuck / an
ask, session open) an amber-bordered block with the ask and the rec; then
`Field`s for next, what changed (delta) and the sticky goal / done when (goal
only from the brief — no first-prompt fallback any more). Every value is its own
bidi paragraph (`dir="auto"`, `unicode-bidi: plaintext`, `pre-wrap`,
`overflow-wrap: anywhere`) under a label on its own line — no inline
label:value rows, no `oneLine` clipping (removed with `cardGoal` / `waitingText`
/ `doneCount`). Empty states are one-line hints
(`context.noPane` / `context.noSession`); an agent pane with no session record
still shows its live row (plus the Queue's prompt in `PromptBlock`). Expand state
is one `Set` keyed `<session id>:prompt|orig|log-hidden`, so a refetch doesn't collapse
what the user opened. Collapsed = a plain 36 px
strip. The resizer is the inline-start edge; the drag delta flips sign under
RTL. `contextModel.ts` is pure (wire types mirrored by hand from
`context_store.rs`, `last_prompt?` optional because old records and the Go
daemon's store lack it; `lastTurn` / `doneEntries` / `olderEntries` /
`sentPrompt` / `isLongText` / `briefBadge` / `needsYou`, icons,
`sessionsForPane`, width clamp)
and tested by `contextModel.test.ts`.

## Seeing a pane — the notified mark and read notifications

`paneNotified` (pane ids with a hook or OSC notification since they were last seen) drives
the pane pulse, the card's `notif` status and its `.ws-card-count`. **Any path that makes a
pane active counts as seeing it (2026-12-08):** a `createEffect(on(activePaneId))` calls
`markPaneSeen(pid)`, and `focusPane` calls it as well, because clicking a pane that is
already active does not change the signal. Before this, only `focusPane` cleared the mark,
so entering a session from the sidebar (`handleSetActive` sets `activePaneId` directly) left
its "1" stuck. `markPaneSeen` clears the mark AND marks read the ids `notifIdsSeenByPane`
(**`notifSeen.ts`**, pure, `notifSeen.test.ts`) returns: unread notifications from that
pane, plus workspace-level ones (no `pane_id`) from the active workspace. Without that, the
Activity badge's unread count stayed up for a pane you were already looking at. A
notification that lands on the active pane keeps its 2-second flash; then
`seenIfStillShown` marks it seen only if that pane is still active and `document.hasFocus()`.
With the window in the background it clears only the pulse, so the notification stays unread
until you come back.

## Panel chrome — "one body, three surfaces"

Every side panel (Activity, Monitor, Files, Diff, Tickets) shares one lifecycle:
docked drawer → floating window → fullscreen overlay. Four small files implement it:

Panels get their workspace context as props from here rather than reading it themselves —
`<InsightsWindow>` for instance is handed `workspaceId`, `workspaceName`, and
`local={activeWs()?.connection?.type === "local"}`, because App owns `file()` and a panel
that re-derived the active workspace would be a second source of truth.

- **`panels.ts` (~55)** — the state vocabulary. A per-panel `Surface`; `closed` means
  not shown. `App.tsx` drives it. `PanelId` is `activity | monitor | files | diff |
  tickets` — `notifications` and `queue` stopped being panels on 2026-12-08 and are
  tabs of `activity` now. It also holds `ActivityTab` (`notifications | queue |
  sessions`) and `loadActivityTab` / `saveActivityTab` (`localStorage
  ["ymux.activity.tab"]`, Notifications on a first run or a bad value), so the panel
  reopens on the tab it showed last, across restarts. App: `openActivity(tab)` sets the
  tab and opens a CLOSED panel as a drawer (an open one keeps its surface);
  `toggle_queue` (Ctrl+Shift+Q) closes the panel only when it already shows the Queue,
  else `openActivity("queue")`; palette `queue.open`, `notifications.open`,
  `sessions.open` all go through `openActivity`.
- **`PanelSurface.tsx` (99)** — given a surface, render the right chrome. `body` and
  `headerActions` are **thunks**, because `Switch` mounts one arm at a time and the body
  must be freshly created per surface. A panel that must keep fetched data across a
  surface change keeps that data outside the thunk. **The thunk is tracked**: anything it
  reads re-runs it and remounts the body, so a body must read IDs, not `file()` objects
  (the Files remount bug, Phase 98).
- **`PanelChrome.tsx` (81)** — the shared header for the non-drawer surfaces. Which
  buttons appear is driven purely by which callbacks are passed: ⇤ dock, ⛶ fullscreen,
  ⤢ float, ✕ close. The actions cluster carries `.panel-chrome-actions` so the drag
  guard can ignore mousedowns on buttons.
- **`PanelFloat.tsx` (81)** — the floating surface: geometry (persisted per storage key)
  plus drag and 8-way resize.
- **`SideDrawer.tsx` (145)** — the docked surface: click-away backdrop, panel pinned to
  `inline-end`, its own header.

**`floatingWindow.tsx` (211)** is the shared mechanics under `PanelFloat` and the
Browser/File-Manager windows: drag + eight resize handles, with min-size clamping that
**keeps the opposite edge pinned** when dragging a top or left handle. The geometry
signal and its persistence stay owned by each window (different localStorage keys,
different min sizes); this module is pure mechanics over a passed-in signal.

## `paneDrag.ts` (212)

Module-scope pointer-drag store for pane reorder. Module scope is the point: the dragged
pane shows `.pane-dragging` and **every other** pane shows `.pane-drop-target`, so the
state has to be readable by all `PaneView` instances without threading props through
four layers.

## Smaller pieces

- **`CommandPalette.tsx` (~190)** — Ctrl+Shift+P. The command list comes from `App.tsx`,
  so each command calls **the same handler the existing UI uses**. It is a second entry
  point, never a reimplementation. A command with a predicate returning false is hidden
  (e.g. pane commands with no active pane). Search is `matchesQuery` in
  **`paletteMatch.ts`** (pure, zero-import, unit-tested, because `npm test` cannot load
  JSX or the i18n JSON): every whitespace token must be a case-insensitive substring of
  the localized label, the English label (`tEn`) or the command id. Word order and a
  label's colon do not matter. No fuzzy scoring. Each row shows the current accelerator:
  `App.tsx` maps command id to action in `PALETTE_SHORTCUTS` and reads `shortcutTable()`,
  so a rebind shows at once. An unparseable binding shows no hint. `pane.focus.next/prev`
  have no entry, because `tab_next/tab_prev` fire only in tabs mode. **Do not put an
  accelerator in a `cmd.*` label**: shortcuts are rebindable and the text goes stale. The
  hint is `<kbd dir="ltr">`, so its key order stays correct in RTL. The input is an ARIA
  combobox over a listbox: focus stays in the input, and `aria-activedescendant` makes a
  screen reader speak the selected row. A query change resets the selection to the first row.
- **Jump palette (Orca idea #6)** — a second `<CommandPalette>` mount, default Ctrl+Shift+O
  (`jump_palette`, rebindable; also the palette command `jump.open`). Do not move the default
  to J: Ctrl+J is LF for the PTY, `blockDevtoolsKeys` swallows Ctrl+Shift+J in release
  builds, and xterm turns Ctrl+Alt+J into ESC+LF, which is readline's vi-mode switch.
  `showJump` is in `anyModalOpen()`. Rows come from `buildJumpRows` in `queueModel.ts`
  (pure, tested): agent panes in `compareQueueRows` order across ALL workspaces, without the
  workspace grouping that `groupQueueRows` adds, then connected plain shells in layout order.
  A plain shell has `status: null` because a status word for it would be invented. The
  `search` field replaces the default fields with workspace name, pane title and cwd, so a
  hex pane id cannot match a short query. A pane has no cwd of its own, so the cwd is the
  workspace card's (`workspaceCardInfo`). The status is visible text from `queue.status.*`,
  and the emoji is `aria-hidden`. `jumpCommands` is a snapshot taken at open (`untrack`), so
  a live re-sort cannot move a row under the selection. `jumpToPane` is the one activation
  path, shared with the Queue: it re-checks that the pane still exists, then runs
  `handleSetActive` and `focusPane`. Pane and workspace names are `dir="auto"`, the path is
  `dir="ltr"`.
- **`WelcomeScreen.tsx` (54)** — the zero-workspaces state. Pure presentational; every
  action reuses an existing flow.
- **`TechText.tsx` (82)** — wraps technical tokens in `<code><bdi>…</bdi></code>` inside
  RTL contexts, so "edit ~/.ssh/config" reads correctly in a Hebrew sentence. **Does not
  touch xterm.js** — that is the PTY-side bidi filter, a different mechanism.
- **`icons.tsx` (176)**, **`useNarrow.ts` (31)** — inline SVG icons, and the narrow-
  window media query several components collapse on.

## Invariants

- **Rule #5** — no `any`. `unknown` and narrow, or define the type. `backend.call<T>`
  return types are always explicit (the Tauri imports live only in `src/backend/`, see
  frontend-lib.md § The backend seam).
- **Rule #9** — `createLogger(tag)` from `logger.ts`, never raw `console.*`.
- **Nothing idle may cost IPC or paint.** An effect that invokes must track only what it
  needs (`set_tray_badge` goes through the `unreadCount` memo; the modal browser-hide
  broadcast `untrack`s `file()`), and an always-on animation must be opacity/transform
  on a pseudo-element, never `box-shadow` — see `ymux-attn-breathe` in App.css. The
  2026-09-23 macOS GPU hang was all of these at once.
- Per-machine, high-churn UI state (window rects, sidebar width, last directories,
  session-restore hints) goes to **localStorage**, deliberately — it keeps Rule #7's
  atomic-write surface small. `workspaces.json` stays the layout's source of truth.
- A command exposed in the palette must call the same handler as its UI entry point.

## Read the source when

You need a specific effect's dependency list, the exact props of a component, or the
CSS class names. Test files (`*.test.ts`) are intentionally **not** covered by this
vault file — a test edit should not trip the freshness gate.

**Claude-running flag.** `connectPane` applies `tuiSignalOnConnect(mode, restoring, node.claude_running)` before
`pane_connect` (restore + persisted true → signal on, so a reattach starts right). `syncClaudeRunning(paneId, on)`
writes `pane_set_claude_running` only on a transition (`claudeRunningWrite`), called from `connectPane` (non-restoring)
and the `feed:item-added` listener (`session-end` → false). A failed invoke is logged, never thrown.

**Smart bidi at connect.** The header button is gone; the setting is `terminal.rtl.*.smart_bidi`. The filter runs in the
backend, which does not read `terminal.rtl`, so `connectPane` passes `smartBidi` to `pane_connect`:
`getRtlProfile(profileFor(pane.connection ?? ws.connection)).smartBidi`. It does not use `ti.profile`, because `ensureTerm`
builds the instance with the default `local` there. A settings change applies at the next connect.
