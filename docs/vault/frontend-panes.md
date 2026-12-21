---
vault: frontend-panes
covers:
  - app/src/BrowserWindow.tsx
  - app/src/BrowserChrome.tsx
  - app/src/components/PopoutBrowser.tsx
  - app/src/BrowserPane.tsx
  - app/src/browserDevMode.ts
  - app/scripts/devmode-snapshot-check.mjs
  - app/src/FileManagerPane.tsx
  - app/src/FileEditor.tsx
  - app/src/fmPaths.ts
  - app/src/MarkdownViewer.tsx
  - app/src/mdViewerStore.ts
  - app/src/DiffPane.tsx
  - app/src/diffModel.ts
  - app/src/diffNotes.ts
  - app/src/prChecks.ts
  - app/src/PrStatusCard.tsx
  - app/src/PaneTargetSelect.tsx
  - app/src/InsightsWindow.tsx
  - app/src/InsightsAnalytics.tsx
  - app/src/InsightsClaudeCost.tsx
  - app/src/HygienePanel.tsx
  - app/src/PortsWindow.tsx
  - app/src/TicketsPanel.tsx
  - app/src/TicketModal.tsx
  - app/src/QueuePanel.tsx
  - app/src/ActivityPanel.tsx
  - app/src/FeedPanel.tsx
  - app/src/NotificationCenter.tsx
  - app/src/AddonsWindow.tsx
  - app/src/SessionsOverviewWindow.tsx
  - app/src/sessionScope.ts
  - app/src/sessionsOverviewStore.ts
  - app/src/AddonsTab.tsx
  - app/src/YmuxToolsTab.tsx
  - app/src/ClaudeUsageIndicator.tsx
  - app/src/claudeUsageFmt.ts
  - app/src/TransferBar.tsx
  - app/src/transferStore.ts
  - app/src/MobilePairing.tsx
  - app/src/HelpPane.tsx
  - app/src/components/PopoutTerminal.tsx
  - app/src/popoutWheelArm.ts
---

# Panes, windows, and panels

Everything the user opens that is not a terminal and not a wizard. Most of these ride
the shared `PanelSurface` lifecycle from `frontend-shell.md` — drawer → float →
fullscreen — so they get that chrome for free instead of hand-rolling a variant.

## Browser

The page itself is always a **native child Webview** the Rust side mounts
(`workspace_browser.rs`), at most one per workspace. Everything in these three files is
the HTML *around* it. Since Phase 85.C there are **two hosts** for that chrome, and the
split is the thing to understand first:

**`BrowserChrome.tsx` (801)** — the chrome, and the only place the native Webview
lifecycle lives: tabs, the port+path bar, Go, Dev Mode, the Web Inspector button, the
empty state, and the show/hide/navigate effects. Exactly two things differ between hosts
and both are injected — `slotRect()` (where the Webview goes, relative to its host
window) and `windowLabel` (which OS window to attach it to).

It is a **factory plus a body component**, not one component, and that is deliberate:
the state and effects must outlive the JSX. In the floating panel the host stays mounted
while the window is closed and only the inner `<Show>` collapses, and the falling-edge
close effect is what hides the Webview — put it inside the `<Show>` and it would unmount
before it could ever fire. `makeWindowControls` in `floatingWindow.tsx` is the same
shape. Hosts therefore call `createBrowserChrome(...)` unconditionally at their top
level and render `<BrowserChromeBody api={...}/>` wherever it belongs.

**`BrowserWindow.tsx` (216)** — the floating shell only: header drag, `ResizeHandles`,
persisted geometry, the X, and the pop-out button. `windowLabel="main"`, `slotRect`
derived from the drag geometry minus the chrome constants. Both header buttons are named
in `closeGuardSelector` or a click on them would start a window drag.

**`components/PopoutBrowser.tsx` (193)** — the same chrome in its own OS window, a
sibling of `PopoutTerminal.tsx` and built the same way (`index.tsx` bails to it on the
`browser-popout-<ws>` label before `<App>` mounts). Chrome here is tabs + port bar only —
the OS window supplies the title bar, the X and the resize grips — so `slotRect` is the
viewport minus 58px, tracked on a `resize` listener because there is no drag geometry to
key off. It is a **separate JS context and cannot read App's signals**, so it self-serves
the port list and forwards by invoking the same commands App does
(`workspace_ensure_port_watcher`, `list_detected_ports`, `forward_port_start`) and
filtering the app-wide `port-*` broadcasts by workspace id — exactly how PopoutTerminal
filters `pty:data`. Its `anyModalOpen` is hardcoded `false`: ymux's modals all live in
`main` and none of them covers this window.

The 🐞 button toggles Dev Mode (ticket capture); the terminal-icon button next to it calls
`workspace_browser_open_devtools` and opens the Web Inspector on the loaded page — on
macOS that saves a trip through Safari → Develop, and on Windows it is the *only* way in,
since F12 is not wired up for a child webview. **Only this webview is inspectable**: see
`backend-panes.md` for the child-vs-shell split, the two `.devtools(false)` calls in
`backend-core.md`, and the Cargo feature they guard in `build-glue.md`.

**Popping out reloads the page, and that cannot be fixed here** — a child Webview cannot
be re-parented, so `browser_popout_open` destroys and respawns. `backend-panes.md` has
the detail. `App.tsx` closes the panel BEFORE awaiting that command: do it after and the
panel's hide races the popped-out window's own show on the same workspace id, and a slow
hide blanks a window that will never call show again.

**The `shownWsId` invariant.** The chrome must hide the Webview belonging to the
workspace that is **actually on screen**, which is *not* the same as `p.workspace?.id`.
One writer (the show effect's `.then`, after the `backend.call` resolves), one reader
(`hideShown`), and three callers: the workspace-switch effect (hide the **outgoing**
workspace before forgetting which it was), the show effect's no-URL branch, and the
falling-edge close effect. Phase 85.B: all three used to pass the *active* id, so opening
the Browser in ws A and switching to ws B hid B — a no-op — and left A's native Webview
painted over the slot region in every workspace until the app exited. X did the same
thing, so there was no way to clear it. The close effect also no longer requires an
active workspace; that guard was a second leak.

**Chrome errors need their own strip.** `navError` renders only inside the empty state
(`<Show when={!currentUrl()}>`), so it structurally cannot report a failure of an action
taken **on a loaded page**. `chromeError` (Phase 85.A) is that channel, and it lives in
the port-bar row rather than over the slot because the native child Webview paints over
any HTML in the slot. The DevTools button spent a release cycle broken with `log.warn`
as its only failure channel; anything in the chrome that can fail while a page is up
reports here.

**`browserDevMode.ts` (486)** — right-click an element in the workspace browser to
capture it as a ticket. Kept out of the chrome on purpose: with Dev Mode in its
own module, the browser component gains one signal, one toolbar button, and one
re-inject effect, and nothing about tabs or navigation changes.

The element screenshot (`snapshot(el, done)`) calls `done(url|null, reason|null)`:
a missing shot always carries a `ShotError` (`zero-size`, `timeout`, `tainted`,
`load-failed`, `too-large`, `blank` — every pixel alpha 0 — or `error`), sent as
`shot_error` in the `ymux-ticket:` payload and narrowed to that allowlist by
`parseCapture` (unknown → null). Payload build is `capture(el, done)`, exposed as
`window.__ymuxTicket.capture` so a harness can drive it. `TicketModal` shows a
plain-text notice with the reason when `shot` is null, and a dim caption when the
shot exists but the element's own background is transparent. Finding: a transparent
`<pre>` with light text is a **correct** PNG (alpha 0 around the glyphs) — it only
looked broken on the modal's checkerboard, not a `foreignObject` failure.
`app/scripts/devmode-snapshot-check.mjs` re-checks this in headless Chrome: it
evaluates the real `inspectScript()` template against four fixtures
(`bg-box`, `pre-transparent`, `blank-empty`, `zero-size`); run
`node app/scripts/devmode-snapshot-check.mjs [fixture...]` (`YMUX_CHROME` overrides
the binary; exit 1 = FAIL, 2 = no Chrome).

**`BrowserPane.tsx` (546)** — the pre-Phase-53 in-pane Browser. **Not imported by
`LayoutView` any more**; kept as reference for its in-pane Webview wiring. Do not wire
it back up without reading the WebView2 single-environment constraint in
`backend-panes.md`.

## Files

**`FileManagerPane.tsx` (1,657)** — the dual column local + remote SFTP manager. It is
mounted by App's `files` `PanelSurface` (drawer / float / fullscreen, frontend-shell.md),
**keyed on `active_workspace_id`, never on the workspace object** (Phase 98): the body
used to read `activeWs()`, so every `setFile` — fresh objects each time, and Phase 91's
30 s session-rows poll makes one twice a minute — mounted a new pane and reset folder,
list, scroll and an open `FileEditor` with its unsaved text. The pane's teardown
(`disposed` flag, drag-drop `unlisten`, the document `mousedown`/`keydown` menu
dismissers) is registered in the component scope / a sync `onMount`: an `onCleanup`
after an `await` in the async `onMount` has no owner and never runs.
In a browser (`!can("fileManagerLocal")`) everything local stays out: `refreshLocal`
returns early (the toolbar ⟳ and post-transfer refreshes used to ask for `file_list_local`
and paint an error), and "paste to local" / "upload the selected local file" are not
rendered; download stays. Names render inside `<bdi>` (direction isolated, cell alignment kept — `dir="auto"` on the span pushed LTR names to the far edge) and the path input is
`dir="ltr"` — in a Hebrew UI a name starting with a dot (`.bun`, no TechText match) showed
as `bun.`, on the desktop too.

**`fmPaths.ts` (112)** remembers the last directory each column showed, per workspace, in
localStorage — so re-opening lands where the user left off instead of snapping to
`$HOME`. localStorage for the same reason as `sessionRestore.ts`: per-machine state that
changes on every navigation click, where loss costs one click.

**`FileEditor.tsx` (547)** — a modal with a monospace `<textarea>`, Save / Cancel /
Reload, and an unsaved-changes guard. **Syntax highlighting is deliberately out of
scope**: this is "view the file, fix a typo, save", not a code editor.

**`MarkdownViewer.tsx` (118)** + **`mdViewerStore.ts` (31)** — double-clicking a `.md`
in the File Manager opens it here instead of the OS app. **Security:** `html: false`
makes markdown-it drop raw HTML at parse time, and DOMPurify scrubs the rendered output
as a second layer.

**`TransferBar.tsx` (149)** + **`transferStore.ts` (196)** — in-flight SFTP transfers.
A module signal rather than prop-threading, because transfers start from several places
(the File Manager, terminal drag-drop, OSC 8 link downloads) and one listener at the App
root feeds them all into a single list.

## Monitoring

**`InsightsWindow.tsx` (592)** — pull-based server monitor and the tab host. Fetches the
live snapshot through the `insights_fetch` Tauri command, which curls `127.0.0.1:7879`
over the workspace SSH session — **or serves it from `insights_local.rs` for a local
workspace; the routing is transparent to this component.** No mock data: if the daemon is
not installed or not running, the panel says so. Tabs: metrics, analytics, mobile, logs,
health, claude. It threads one `local` prop down from `App.tsx`
(`connection?.type === "local"`), used only by the copy-the-commands blocks so they can
name the right paths.

**`InsightsAnalytics.tsx` (623)** — the Analytics tab: what the server has *been* doing,
as opposed to Metrics' what-it-is-doing-right-now. A thin view over the `/analytics`
endpoint (`server-go.md`), which rolls up the three sampler tables the daemon was already
writing and nobody read. Range picker is 1h / 6h / 24h / 7d. Local workspaces get a real report from the local store (`insights_local.rs`); an empty store is just the "no data yet" state — there is no local marker or `unavailable` field on `AnReport`. Three house rules it keeps on
purpose, and the same three apply to the Claude cost panel below:

- **No polling.** This is an analysis screen. It loads when the tab opens and when Refresh
  is pressed; Metrics owns the live view. Each fetch is a curl over the workspace SSH
  session, so a background poll here would be rude.
- **All aggregation server-side, one round trip.** Never pull raw rows and sum them in the
  client — a 7-day window is ~120k samples.
- **Colour means status, not category.** Every bar is the accent colour, because a bar
  encodes magnitude; red/amber are reserved for "this is a problem" (disk filling, a
  container that keeps dying). Otherwise it turns into a rainbow where nothing stands out.

**`InsightsClaudeCost.tsx` (459)** — sits under the quota bars in the Claude tab. The bars
answer "how much allowance is left"; this answers "where did it go", from the token counts
`/claude-usage` reads out of Claude Code's own transcripts. **The cost column is an
estimate and the UI says so in three places**, because the failure mode is somebody
reading it as a bill: Claude Code on a subscription is not billed per token, these are API
list prices applied to real counts. Right for comparing projects, models and sessions
against each other; wrong for predicting a charge. Prices come from `claudePricing.ts`
(`frontend-lib.md`) — the server deliberately never prices anything.

**`HygienePanel.tsx` (159)** — the Monitor's Cleanup tab. Surfaces the two server-side
leaks Yossi hit (duplicate ymux port-watchers, orphaned claude sessions) from the
daemon's `/hygiene` endpoint, and reaps the safe ones via `/hygiene/kill`. Phase 86: a
port-watcher row also carries `orphan` (ppid=1, its SSH channel gone), rendered like a
duplicate and reaped by the same button — "Kill duplicates & orphans".

**`PortsWindow.tsx` (267)** — detect-only plus click-to-forward. The remote watcher
reports a LISTEN port → a row appears with **[Forward]** → the backend opens the tunnel
(with a TCP sanity probe first, so a dead bind never reaches the browser) → the row
flips to **[Open] [Stop]**. Stop tears the tunnel down; the row reverts to detected-only,
or disappears when `port.closed` fires.

**`MobilePairing.tsx` (428)** — the Monitor's Mobile tab, labelled **"Web & devices"**
since Phase 113: each device row also has a **Terminal access** checkbox (checked when
the stored scopes name `shell:attach` — never implied by "all"; disabled unless the device
is active; granting asks for confirmation) → `mobile_pairing_set_shell`. Drives the nginx-proxy install
and the daemon's pairing endpoints via the `mobile_pairing_*` commands. Host and port are
used **only** to render the URL card.

## Agent surface

**`ActivityPanel.tsx` (2026-12-08)** — Notifications, the Queue and Active sessions as
three tabs of ONE `PanelSurface` (drawer 560 px default, `ymux.drawer-width.activity`;
float `ymux.panel-activity-geometry`). Chrome only: a `role="tablist"` strip, each tab
with its own count (`ActivityCounts` from App — unread / waiting-or-stuck agents /
summaries in flight), and a `Switch` over the selected tab. The bodies are App's thunks
(`notificationsBody`, `queueBody`), so each tab renders exactly what its own panel did;
the header actions (mark all read, clear) show only on the Notifications tab. The
Sessions tab shows one hint (`activity.sessions.columnHint`). It does not host
`SessionsOverviewWindow`. That window portals into the side column in App
(`.sessions-column`), and it stays mounted while a workspace is open. Tab state
and the last-tab persistence live in `panels.ts` (`frontend-shell.md`).

**`NotificationCenter.tsx` (170)** — unifies the two notification streams (OSC 9/99/777
from terminals, RPC/agent notifications from Claude hooks) into one filterable,
read-aware timeline. The item list and read set live in `App.tsx`; this component is
presentational and owns only the active filter. It is the Activity panel's
Notifications tab. Each item carries its originating pane
when known, so a click lands on the exact pane.

**`FeedPanel.tsx` (191)** — the allow/deny cards. The feed mixes cards from every
workspace and session, so each card resolves its owning workspace (by `pane_id` →
layout, falling back to `workspace_id`) and can be filtered or grouped by it. Kind /
subkind / state codes are translated, falling back to the raw code for any value without
a key.

**`TicketsPanel.tsx` (366)** + **`TicketModal.tsx` (377)** — workspace-scoped ticket
list, and the dialog that finalizes a captured element into a ticket on disk. **The
capture came from an untrusted page**, so the element HTML is rendered as **text, never
as markup**, and the preview is collapsed by default.

**`QueuePanel.tsx` (BRIEF)** — exports `QueueBody`, the Activity panel's Queue tab
(no chrome of its own since 2026-12-08): every agent pane
grouped by workspace with a count and a "needs you" badge, rows sorted by
`queueModel.ts`'s buckets (blocked/stuck → waiting-for-you → done/closed →
running), each row = status emoji (🔄 ⏸️ ⚠️ 💤 ✅) + pane title + the
"what's happening" line (`got from you: <last prompt>` while running; `ask · rec`
after a stop) + age. **Owns no verdicts** — App hands it the same
`allPaneAgentRows()` the sidebar derives from; this file only paints (all brief
text renders as plain text with `dir="auto"`, never markup — it is agent
output). Row click = `jumpToPane`; a drawer closes itself on jump. The row itself is
`QueueRowView` from `QueueRow.tsx` (Phase 105, with `STATUS_EMOJI` and `relAge`),
shared with the Briefing card and the Context Rail — see `frontend-shell.md`.
`BRIEF_SNIPPET` (the empty state's copy-paste CLAUDE.md block) is the raw text of
`app/src/brief-protocol.txt`, the same file SessionStart injects (`context_store.rs`).
It carries the sticky `goal:` / `done:` keys and the "≤ 80 chars, imperative,
goal/done once, repeat only on change" rule since the Phase 105 follow-up; keep the
file in sync with `docs/BRIEF.md`.

**`ClaudeUsageIndicator.tsx` (182)** + **`claudeUsageFmt.ts` (120)** — the always-visible
subscription-usage chip. With room it shows session · week · top model (session only when
`session_pct` is non-null — Ultra has no 5-hour window; `InsightsWindow` hides that tile too); narrow, it
collapses to the single most-critical metric with the rest in the tooltip, one per line,
reset times converted to the viewer's **local** timezone.

## Per-workspace management

**`AddonsWindow.tsx` (81)** wraps **`AddonsTab.tsx` (124)** — add-ons live on the remote,
so they are managed per workspace, opened from the workspace's right-click menu and from
the Insights monitor's install prompt. **`YmuxToolsTab.tsx` (126)** is the same shape for
skills. Both are self-contained specifically so they do not bloat `SettingsModal`.
`AddonsTab` also lists Claude Code, Grok, Codex, and Gemini. One button calls
`agents_status`, then `agents_install_missing`, and installs only the missing agents.
Login stays manual. There is no uninstall and no API-key field.

**`SessionsOverviewWindow.tsx` (~740)** — an EMPTY first list triggers
`workspace_ensure_connected` and one re-list (a never-connected SSH host answers `[]`,
meaning "could not ask"); a failed connect shows as the list error, never as "no
sessions". Row display names come from `sessionDisplay`
in `paneTitle.ts` since Phase 91 (shared with the sessions strip and "Open"). Phase 90, the workspace right-click
**Active sessions…** view. The host is the side column on the inline-end of the main
area, not the Activity tab. The Activity Sessions tab no longer provides a host. App
keeps the component mounted and it renders, through a Solid `Portal`, into that column,
only while `open && host`. It has no close button and no Esc-to-close of its own (Esc
only cancels an inline rename). Header pattern from `PortsWindow`, table
class from the Monitor (`.ins-an-table`). **Summaries are pulled, never pushed** (90.C, Yossi via PR #41): every
chunk is a real `claude -p` on the machine and a host holds many sessions the user does not
care about, so selection is the cost control. `pane_list_tmux_sessions` with
`projectPath: null` renders the table at once and nothing else happens until the user ticks
rows — per row, or a whole directory group from its heading — and presses **Summarize
selected (N)**; `sessions_overview_summarize` then runs in chunks of 10 and fills the status
pill + summary column as it lands (10-30 s per chunk), with a spinner only on the rows in
flight. Exited (zellij) rows cannot be ticked — there is no running server to capture from. Rows group by `sessionFolder` (`pane_cwd ?? claude_cwd ?? cwd ?? owner_cwd`, since 2026-12-08), the unplaceable ones last under one "unknown
folder" heading; the name column shows `label ?? auto_name ?? claude_title ?? name` with
the raw name beneath. Row actions are props the window does not implement: **Open**
(90.B: hands App the whole row — name, display name, `cwd ?? owner_cwd` — and App opens the
session on a screen of its own, a child workspace row in the tree; nothing here splits),
**Rename** (inline input, `^[A-Za-z0-9_-]{1,64}$` checked here AND in the backend,
disabled on zellij with the reason in the tooltip) and **Kill** (two clicks, the button
re-arms after 3 s). Summaries are screen-derived content: rendered, never passed to
`log.*` (Rule #1).

**Nothing is lost on close (2026-12-08).** The component is always mounted (App renders it
unconditionally; only its `<Show>` toggles). `open` follows `sessionsWin`, not the
Activity panel, so closing that panel does not drop the list. The list, the selection,
the scope and a running summarize survive, and a change of `open` or workspace refreshes
the list in place. Summaries live in
**`sessionsOverviewStore.ts`**: `localStorage["ymux.sessions-overview.<root id>"]` =
`name → { summary, at }`, keyed by the **machine** (App's `hostId` = `rootIdOf`), so a
machine header, a folder header and the header button all see the same summaries; read
drops anything older than 7 days or malformed, and each list prunes names that are gone.
The status pill's "read from screen" label carries the age (`· 5m`, full time in the
tooltip). A summarize run captures its workspace + machine and writes each chunk to that
machine's store, so it finishes even if the dialog closes or another machine is opened
(one run at a time across machines; spinners only on the machine it belongs to). The list
call has its own request counter (`listReq`), bumped on close and machine change, so a
late list never lands on the wrong machine. `overviewInFlight` (module signal, exported
from this file) feeds the Activity button's badge and the Sessions tab count — see
`frontend-shell.md`.

**Folder scope (2026-12-06).** Opened from a project-folder header (`is_folder ||
is_project_root`), App passes `scopePath` (the header cwd) and `scopeSessionNames` (the
`tmux_session` of every session row in the subtree, via `sessionRowsIn(subtreeOf(id))`).
The window then shows a "This folder / Whole server" toggle (the picker's
`connect.tmuxPick.scope.*` strings and markup) and a "N of M" count. The rule is
`inFolderScope` in **`sessionScope.ts`** (pure, `sessionScope.test.ts`). A row is in the
folder when `owned || in_cwd`, when its name is one of `scopeSessionNames` (exact; those are
claimed by CHILD screens, so `owned` misses them), when **any** exact path is under the
folder — `pane_cwd` (tmux active pane), `claude_cwd` (session-meta), `cwd` (tmux
`session_path`) — or, with no live `cwd` (zellij), when `owner_cwd` is (`isWithin`,
`pathKey` from `diffModel.ts`). Never on a name alone. **Why the paths (2026-12-08):** the
list is called with `projectPath: null`, so `in_cwd` is never set here, and
`session_path` is where a session STARTED — on Yossi's "club" box every session started in
`~`, so "This folder" read 0 of 35. A path outside the folder never excludes a row another
signal placed. Pure client-side filter:
the list call is unchanged. Each load opens on "This folder" only if a row matches, else on
the whole server. A machine header gets no `scopePath`, no toggle and the old view.
`visibleRows` feeds the groups, Select all and the Summarize count.

**One verdict per row (BRIEF).** `overviewVerdict(s.pane_ids, paneRows)` in `queueModel.ts`
decides. A row with a current pane shows `queueStatus` + `whatsHappening` on open, free, with
the checkbox disabled. Every other row keeps the LLM pill, labelled *read from screen*. A
pane is current when it is connected, in the Queue, and no prompt is newer than its brief,
unless a live hook (running, needs-input, failed, permission card) already gives the status;
there is no age cap. Several panes on one session: the most urgent wins (`QUEUE_BUCKET`),
then the most recent. A degraded brief, or a status with no text, keeps the free status but
the row stays tickable for an LLM summary. Tick state filters through `summarizable`, so a
row that gains a brief after it was ticked drops out of the count. The LLM verdict lives only
in this window's signal and never reaches the Queue, the sidebar or the badge. Missing
`pane_ids` (the Go daemon's list does not send them, and `claudetools.go` is unchanged) means
the LLM path, so the browser behaves as before.

**`DiffPane.tsx`** — on mount it subscribes to `diff-pane-updated` **before** calling
`diff_pane_start` (the first emit is hash-gated and never repeats, so a late listener would
miss it; a `disposed` guard covers unmount-before-listen) and `diff_pane_stop` on cleanup.
The event carries the branch, the changed-file list, the diff text and any `error` (shown
verbatim — the "not a git repository" special case is gone). A **worktree strip** along the
top lists the repo's worktrees (`diff_pane_worktrees`); clicking one switches the pane via
`diff_pane_set_cwd` (None = back to the workspace's own cwd), an ⧉ button opens it as a
workspace (App's `openWorktree` under the project root), and `+` opens the new-worktree
modal. A **changed-file list** jumps to a file's hunk via the parser's anchors. Parsing is
`diffModel.ts` (`parseDiff` — which also drops the trailing CR a CRLF working tree puts on
every content line — `fileFromGitHeader`, which fixes the old label extraction on paths
with spaces and renames, `statusLetter`, and `pathKey`, which folds a drive-letter path to
lowercase whole so git's `C:/Users/…` and the picker's `C:\users\…` are one key; it is the
twin of `norm_path` in lib.rs), pure and node-tested (`diffModel.test.ts`). Scroll position
is preserved across the wholesale re-render; the worktree list is fed back to App
(`onWorktreesListed`) so sidebar cards can show a branch. Two CSS facts matter (Phase
91.H, App.css): the diff body's `overflow: auto` is on the compound `.pane-body.diff-pane-body`
because the plain `.pane-body { overflow: hidden }` declared later used to win and the body
never scrolled; and `.diff-pane-pre` pins `direction: ltr` the way `.terminal-container`
does — a unified diff is a fixed-column grid and must not inherit the Hebrew UI's
`dir="rtl"`, which flipped every line's gutter and alignment on Yossi's Windows install.

**Line notes.** The user attaches a note to a diff line and pastes the batch into a pane
of the same workspace. `parseDiff` now also returns `refs`, parallel to `lines`: file +
side + line, numbered from the `@@` header, null for a header or a combined `@@@` hunk.
While a hunk's declared count is open, a raw `--- x` / `+++ x` is content (a deleted `-- x`),
not a file header. `diffNotes.ts` (pure, node-tested) holds the anchor (`noteKey`, plus the
line text), `noteStatus`, `buildNotesPrompt`, the sanitizers and `bracketedPastePayload`.
Status is derived from the current parse, never stored; a note whose line moved reads as
outdated, on purpose, because matching text alone could choose the wrong `}`. Notes live in
a **module-scope** signal keyed by `diffTargetKey` (workspace + cwd + source), because a
workspace switch unmounts the pane. They are not persisted. Rows are rebuilt on every diff
event, so the editor and send controls sit in a tray outside them and the keyboard cursor
is held by anchor: Shift+arrows move it, N opens a note, and the gutter buttons are
`tabIndex=-1` so the whole diff is one Tab stop. The prompt frame is English on purpose; the
preview shows the exact text. `sendDiffPrompt` in App writes to `pty_write` by session id
(so a popped-out pane works), one bracketed paste and no Enter, and **refuses when xterm's
`bracketedPasteMode` is off**, because an unbracketed paste turns each line break into Enter.
Unverified limit: zellij is believed to keep that mode on for itself and to strip the brackets
for an inner shell that did not ask for them; if so, the check cannot see that case. All text is stripped of C0, C1, DEL
and bidi controls twice: when the prompt is built and at the last step before the PTY. Rule
#1: the prompt is pane input and is never logged. `pty_write` exists on both hosts, so
there is no capability gate beyond `diffPane`. The pane picker is `PaneTargetSelect.tsx`, one
component shared by the notes tray and the PR card, so both use one `targetPane` signal.

**PR card.** `PrStatusCard.tsx` sits under the worktree strip, gated on `backend.can("prStatus")`
(the desktop only: the browser build has no `diff_pane_pr_status`). It shows the PR of the
pane's branch from `diff_pane_pr_status` (`backend-panes.md` § `pr_status.rs`): number (opens
the URL through `backend.host.openUrl`, https only), title, state, and the passing / failing /
pending counts. Each non-PR state (`gh_missing`, `not_authenticated`, `no_pr`, `not_github`,
`timeout`, `no_session`, `error`) is one quiet dim line, never a toast. The card is hidden
while the Diff pane shows an error, so "not a repo" stays the Diff pane's own message.
**Polling:** a fetch on mount, on a cwd or branch change, on the card's refresh button and on
the pane's Refresh (`refreshNonce`). Then a timer from `nextPollSecs`: 60 s for `ok` / `no_pr`,
600 s for a state the user fixes outside the app, and a doubling back-off from 120 s to 900 s
for `error` / `timeout` / `no_session`. A tick while `document.hidden` is skipped, and
`visibilitychange` fetches at once when a poll is due. A sequence number drops a late reply.
The pane unmounts with its workspace, which stops the poll. **Fix broken checks** shows only for
an OPEN PR with a failing check. It opens a tray with the prompt preview, the picker and a
send through the same `onSendPrompt` as the notes (bracketed paste, refused without
bracketed-paste mode, no Enter). `prChecks.ts` (pure, node-tested) holds `checkBucket` (CheckRun:
not COMPLETED → pending, SUCCESS/NEUTRAL/SKIPPED → pass, else fail; StatusContext: SUCCESS →
pass, PENDING/EXPECTED → pending, else fail), `rollupCounts`, `failingChecks`, `runIdFromUrl`
(`/actions/runs/<id>`), `safeUrl`, `buildFixChecksPrompt` and `nextPollSecs`. The prompt is
English: PR number and URL, one line per failing check with its URL, one
`gh run view <id> --log-failed` per distinct run id, and "open its URL" for an external CI.
The desktop never fetches log content; the agent reads it on the host. Every gh string goes
through `sanitizeInline` before it reaches the prompt. Rule #1: the frontend log line holds
the pane id, state kind and counts only.

**`HelpPane.tsx` (96)** — renders bundled markdown (currently ssh-key-setup) keyed by
topic and UI language, with a Copy button on every fenced block.

**`components/PopoutTerminal.tsx` (150)** — the pop-out terminal window. Ctrl+wheel font
zoom applies to popouts only (the grid stays Settings-driven); all open popouts share one
zoom level, synced via the `popout:zoom` event and persisted in localStorage. Theme/RTL: the
fresh webview never ran App's settings bootstrap, so `onMount` reads the origin pane's
profile from localStorage (`parsePopoutProfile(popoutProfileKey(sid))`), awaits
`loadSettings()` → `applyTheme(s)` (CSS vars, terminal font + palette, RTL profiles; failure logs the error kind
and keeps defaults), and only then constructs `TerminalInstance(..., profile)` — the
renderer is fixed at construction. A `disposed` flag skips construction after cleanup.
The sticky popout zoom (`setTerminalFontSize`) is applied after attach and overrides the Settings size. After attach it arms the tmux wheel proxy: it reads
`ymux.popout.pane.<sid>` (seeded by `popOutPane` in App.tsx), calls `pane_persistence_list`
and sets `ti.setTmuxScroll(armed)`. The decision is the pure `resolvePopoutTmuxArm` in `popoutWheelArm.ts`
(zero imports, node-tested): a missing id or failed lookup (logged, tag
`POPOUT`) leaves it unarmed, so a plain shell keeps the xterm wheel.

## Invariants

- **Rule #5** — no `any`.
- Content from a page, a remote file, or a transcript is **untrusted**: render as text,
  or sanitize. `TicketModal` and `MarkdownViewer` are the two reference implementations.
- A panel that can float must go through `PanelSurface`, not its own chrome.
- Insights payloads must stay shape-compatible between the remote daemon and
  `insights_local.rs` — this panel parses one shape.

## Read the source when

You need a component's exact props, the Insights JSON field names, or the ticket schema.
The backends are in `backend-panes.md` and `backend-remote.md`; the daemon is in
`server-go.md`.
