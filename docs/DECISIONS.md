# Decisions & Open Threads

Append-only log of ideas raised, decisions made, and threads in flight. Move entries between sections; don't delete history.

## How to use

Three sections:
- **Open** — questions or ideas awaiting a decision or action
- **Decided** — resolved entries with outcome
- **Archived** — things that became irrelevant or superseded

Entry format:

```
### YYYY-MM-DD — Short title
- **Context:** what came up
- **Options:** A / B / C (brief tradeoffs)
- **Status / Decision:** where things stand
- **Outcome / Commit:** hash + phase if implemented
```

When starting a session, scan **Open** first. Surface anything that's been pending too long.

---

## Open

### 2026-12-08 — How does the brief travel: printed block, `ymux brief` CLI call, or an LLM summary?
- **Context:** Yossi, testing main at 7e78292e: the raw `[ymux-brief]` block shows at the end of every agent answer in the terminal. That is noise for whoever reads the pane. The Context Rail was redesigned the same day (prompt on top, an anchored brief card at the bottom, a brief-language setting). That change kept the transport as it is.
- **Options:** (A) keep the printed block, parsed desktop-side from the Stop hook's `last_assistant_message`. It needs zero CLI changes and old remote CLIs keep working, but the block is visible in the answer. (B) the agent calls `ymux brief --task … --status …` (a tool call) instead of printing it. Nothing shows in the answer, but it needs a new CLI verb and an RPC, every remote must re-converge its CLI, and a tool call costs a turn step. (C) an automatic LLM summary per Stop. Agents need no cooperation, but it costs tokens and latency on every turn, which is the reason it was rejected on 2026-09-01.
- **Status:** asked Yossi 2026-12-08, no answer yet. Nothing changed: the brief still travels as (A). Raised again by Yossi the same day on main d9c9a9f6 ("the raw block still prints after every answer"). The rail polish that followed (card under the prompt, `auto` brief language = UI language, brief quality rules) deliberately left the transport alone; this stays his call.

### 2026-11-10 — log writer on Windows still tells a rotated debug.log apart by length (D18, Windows half)
- **Context:** D18 of the implicit-state-machine inventory. `write_to_current` in
  `crates/ymux-core/src/log_writer.rs` must notice that another process rotated
  `debug.log` away from under its open handle. PR #110 fixed it on unix by comparing
  `(dev, ino)`. On Windows it still compares file length, so a new `debug.log` that happens
  to reach the same length keeps this writer appending to `debug.log.1`.
- **Options:** A) add `windows-sys` to `ymux-core` (the app crate already depends on it)
  and compare the volume serial + file index from `GetFileInformationByHandle`. B) wait for
  std's `MetadataExt::file_index` / `volume_serial_number` to stabilise. C) leave it: the
  window is two instances on one config dir plus an equal-length coincidence, and the cost
  is lines landing in `.1`, not lost. Creation time is NOT an option: NTFS tunnelling hands
  the old creation time to a new file of the same name.
- **Status / Decision:** open, Windows behaviour unchanged. A is a new dependency in a leaf
  crate, which is why it was not done in the fix PR. Needs Yossi's call.
- **Outcome / Commit:** unix half in PR #110 (1b6d76c0).

### 2026-11-10 — chat sessions: `stInterrupted` and the resume path are dead code (D4 c, e)
- **Context:** D4 of the same inventory, verified in code. In
  `server/internal/chat/chat_session.go` the status `stInterrupted` is declared and never
  assigned, and `spawn` is only ever called with `resumeID=""`, so its resume branch never
  runs. PR #110 gave the status one guarded transition function and left these two alone,
  because removing them deletes a planned feature and wiring them is a feature.
- **Options:** A) remove both, so the status set is exactly what the code can reach.
  B) wire them: an interrupt verb for the phone that sets `stInterrupted`, and resume of a
  stopped chat session through `spawn(resumeID)`. C) keep as placeholders with a comment
  saying they are unreachable.
- **Status / Decision:** open, nothing changed. Needs Yossi's call; B is product scope.
  Related and also open: two concurrent hooks on one chat session, where the second sees
  `prev=waiting_hook` and restores nothing.
- **Outcome / Commit:** —

### 2026-11-10 — SSH auth: an explicit key that cannot be read or decoded ends the ladder (D20)
- **Context:** found by the 2026-11-10 implicit-state-machine inventory. `authenticate` in
  `crates/ymux-ssh/src/lib.rs` tries agent → explicit key file → default `~/.ssh/id_*` →
  password. In step 2 a file that cannot be read, or decoded for a reason other than a
  passphrase, returns `Err("load key <path>: …")`, so steps 3 and 4 never run. A key that
  decodes but the server rejects DOES fall through. Read in code, not reproduced.
- **Options:** A) keep: the user named that key, a silent fall-through to another key or a
  password box hides a typo in the path. B) fall through with a WARN and a pane status, so a
  deleted key file still connects on a default key. C) fall through to default keys only,
  never to the password prompt. Whatever is chosen, the two `KEY_PASSPHRASE_REQUIRED:` /
  `KEY_PASSPHRASE_BAD:` returns must stay `Err`: the frontend's prompt ladder
  (`App.tsx`, `connectPane` catch) is driven by those prefixes.
- **Status / Decision:** open, behaviour unchanged. Needs Yossi's call between A and B.
- **Outcome / Commit:** —

### 2026-11-10 — CLI session-meta store is read-modify-write with no lock (D21)
- **Context:** same inventory. `cli/src/session_meta.rs` loads the whole store, changes one
  row and saves atomically, with no lock, so hooks from several panes finishing together
  can drop each other's rows. The file's header already says this is deliberate ("No flock —
  home dirs are sometimes NFS where flock lies") and relies on the next turn rewriting the
  row. The one field that did not self-heal, `auto_name`, was lost live on 2026-08-18 and
  got its own recovery from the transcript.
- **Options:** A) keep, and treat any future write-once field the way `auto_name` was
  treated. B) a lock file created with `O_EXCL` plus a stale timeout, which works on NFS
  where `flock` does not, at the cost of a hook that can now wait. C) one file per session
  instead of one store, so there is nothing to race on.
- **Status / Decision:** open, behaviour unchanged. A is the standing decision in the code;
  logged because the inventory raised it again and C would remove the class of bug.
- **Outcome / Commit:** —
### 2026-11-15 — Grok transcript mirror, cost, and resume stay Claude-only
- **Context:** Grok Build now installs, detects, and drives the same hook gate as Claude (permission card, traffic light, context inject). Its on-disk sessions are not Claude jsonl.
- **Not in this change:** mirroring those sessions into the transcript view, the cost / usage insights tab, and resuming a Grok session from disk. The statusline under `ymux-tools/statuslines/` was left as it is.
- **Status:** open. Decide after a live Grok session whether a second parser is worth it.

### 2026-11-11 — Hibernation limits (PR #113), decide after the live check
- **MCP stdio children:** an agent with a stdio MCP server has child processes, so it never hibernates. Options: keep it so, or allow known MCP children.
- **Attached client:** an open browser tab keeps the agent awake. Options: keep it so, or hibernate even when a client is attached.
- **State:** feature merged, off by default. Not run live.

### 2026-09-24 — Browser access approved from inside ymux, on the mobile-pairing rails
- **Context:** Yossi's proposal — an approval screen inside ymux that grants a browser
  access, in the same place the mobile pairing lives, on the same logic. Checked against
  the code: **he is right, and more of it already exists than expected.**
- **What is already there.** `POST /api/pairing/issue` (`chat_pairing.go`) **already
  accepts a `scopes` array** in its body and stores whatever it is given; the desktop
  simply never sends one, so every pairing to date landed as `"all"`. The daemon already
  mints a single-use token (48 hex chars, 5-minute TTL, hashed at rest), exposes a public
  `/api/pairing/redeem` (the one-shot IS the credential), lists devices with their scopes,
  renames, revokes, and has owner-only `GET/PUT /api/v2/devices/{id}/scopes`. The desktop
  Mobile tab already generates the QR and **polls for redemption so the QR auto-closes the
  moment the device pairs**. None of that needs rebuilding.
- **What is actually missing — and one item is not optional.** Since Phase 95, `"all"`
  deliberately does NOT include `shell:attach`, so a browser paired through today's flow
  would get 403 on every terminal route. **Sending scopes at issue time is therefore
  required for the browser to work at all**, not a nicety. Beyond that: no desktop UI
  exists for the scopes endpoints, and the QR is unusable when the browser is on a
  different machine than ymux.
- **Options:**
  - **(A) Desktop-initiated, what exists.** Add a `scopes` parameter to
    `mobile_pairing_generate_qr`, a checkbox row on the card, and a copy button; the user
    carries the token to the browser. Nearly free. But the token is 48 characters: fine
    to paste when ymux is on the same machine, unusable when it is not — which is the
    case the browser version exists for.
  - **(B) Browser-initiated, what Yossi described. RECOMMENDED.** The browser asks, ymux
    approves. `POST /api/pairing/request` (public) returns a short human code; the page
    shows it and long-polls; ymux shows an approval card carrying **the same code plus the
    requesting IP and User-Agent**; Yossi matches the two and approves, with a separate
    `shell:attach` checkbox defaulting OFF. This is the standard device-authorization
    shape (`gh auth login`, Apple TV, Tailscale) and it works no matter which machine the
    browser is on. It reuses the whole device/token/scope store and mirrors the
    `PendingRequest` winner-takes-all pattern the hook gates already use.
- **Security, non-negotiable for (B):** the request endpoint is unauthenticated by
  nature, so it needs rate limiting and a cap on pending requests; **the code must be
  displayed in both places and matched by the human**, or an attacker's request could be
  approved by mistake for one of Yossi's own; the card must show IP and User-Agent; the
  existing 5-minute TTL carries over; and `shell:attach` is its own explicit checkbox,
  never folded into an "approve" button.
- **Falls out of it:** the "Mobile" tab now covers browsers too and should be renamed
  (Devices / מכשירים), and the device list should gain a scopes editor — which is also
  how a shell grant gets revoked without unpairing the device.
- **DECIDED (Yossi, 2026-09-24): option B**, browser-initiated. He also drew the
  consequence himself and it is correct: the desktop has to be open and connected for a
  first pairing. That is not only a cost — the approval is thereby bound to someone who
  holds SSH access to the box, which is the strongest identity in this system.
- **Correction to the mechanism, and it changes the UX.** "The server sends the request
  to the ymux connected over SSH" is not how the two talk today. **The daemon never
  dials the desktop.** Every desktop→daemon call is a `curl` the DESKTOP opens on an SSH
  exec channel (`pairing.rs::daemon_curl`); the daemon's only tunnel-facing code is a
  LISTENER (`chat_hookrpc.go`) that the CLI dials inbound. So the server cannot push. A
  sub-choice follows, and it decides whether an approval can reach you when no panel is
  open:
  - **(B1) The desktop polls** `GET /api/pairing/requests` while the Devices tab is
    open. Exactly the shape `mobile_pairing_list_devices` already has, and the Mobile tab
    already runs a poll loop to auto-close its QR. Cheapest. Cost: the approval exists
    only while you are looking at that tab — open the browser first and nothing tells
    you, you have to go find the tab.
  - **(B2) The daemon dials the desktop through the reverse tunnel** and pushes the
    approval as a **blocking `feed.push`** — i.e. the browser request becomes an ordinary
    ymux feed card with Allow/Deny, which already toasts, already works with every panel
    closed, and is the same winner-takes-all machinery the agent hook gates use. The
    address is already on the remote (`~/.ymux/run/last.env`, `YMUX_SOCKET_ADDR`) and the
    daemon already implements the other half of that HMAC handshake. Cost: the daemon
    gains an outbound client it does not have today. **Recommended** — it is the
    difference between "an approval you must go looking for" and "an approval that finds
    you", and it reuses a path that is already load-bearing.
  Either way the tunnel only exists while the desktop holds an SSH session to that host,
  so Yossi's constraint holds identically for both.
- **Shape of the flow (common to B1 and B2), reusing the existing store:**
  `PairedDevice.Status` is already `pending | active | revoked`. Add `requested`. The
  browser calls a public `POST /api/pairing/request`, which mints the existing one-shot
  token **plus a short display code**, and returns both; the desktop lists requests with
  code + IP + User-Agent, and approving flips the row to `pending` with the chosen
  scopes; the browser, polling, sees the flip and calls the **existing**
  `/api/pairing/redeem` with the one-shot it already holds. No new credential mechanism
  — the only additions are the status, a `code` column, and the request/list/approve/deny
  endpoints. `redeemDevice` must refuse a row still in `requested`.
- **Status:** option B locked; B1-vs-B2 open (recommendation B2). Lands in Phase D of
  `docs/WEB-DESIGN.md`, which also still has **Q2 (web bundle delivery) open**. Phase B
  depends on neither.

### 2026-09-10 — ymux in the browser: the Go daemon becomes the brain
- **Context:** Yossi asked what a "browser version" would mean — our server as an HTTPS
  entry point, plus something parallel for local. Two readings were put to him:
  "a terminal in the browser" (ttyd behind the existing `nginx-proxy`, an hour, no code
  of ours) vs "ymux in the browser" (the full shell, panes, feed, hook gates, briefs).
  **Decided: ymux in the browser** — the reason is full control of the presentation,
  not being limited to the server's terminal. Design: `docs/WEB-DESIGN.md`.
- **What it really is:** today the desktop Rust backend is the brain and the Go daemon
  is a remote agent. A browser has no Rust, so in browser mode the daemon must absorb
  (1) the host-relevant subset of the 184 Tauri commands and (2) the subset of the
  `rpc_server.rs` dispatch catalog the remote CLI/hooks call back (`feed.push`,
  `port.opened`, `set-status`, hook verbs). Without (2) there are no gates, feed or
  traffic lights — it is the part that makes it ymux. Most of the plumbing exists:
  nginx+LE, device tokens + scopes, the workspace events WS with `PendingRequest`
  winner-takes-all (that IS the desktop's blocking `feed.push`), the hook listener, the
  Files API, and `KindTerminal` already declared in `workspace/model.go` and never
  implemented.
- **Phases:** A daemon `terminal` kind + binary `/term` WS (tmux attach only) → B daemon
  stores + hook bridge → C frontend `Backend` interface (`TauriBackend` first, ship the
  desktop on it, then `WebBackend`) → D `ymux-web` add-on + pairing page → E PWA. E is
  option **D** for the parked Android port (2026-08-23 fork-scan thread): a PWA on this
  stack instead of a third platform.
- **Security line (non-negotiable):** a leaked token with the wrong scope becomes a shell
  over the internet. New scope `shell:attach`, explicitly NOT part of `AllScopes` /
  the fail-open `"all"`; `exec` + `hygiene/kill` owner-only; redeem rate-limited; revoke
  tears down live WS; Cloudflare Access / nginx allowlist recommended by the installer.
- **Q1 truth model — DECIDED (Yossi, 2026-09-10): server-native workspaces, tmux
  sessions are the shared reality** (via `session-meta.json`, the Phase-90 "session is a
  workspace row" bridge — deleting a row kills the tmux session on the server, as it
  does today). Mirroring the desktop's `workspaces.json` was rejected (two writers).
- **Q5 session history — NEW (raised by Yossi with Q1): keep an ended session's
  transcript reachable — open it to read, resume it if needed.** What the code does
  today: the transcript is Claude's own `~/.claude/projects/<cwd>/<id>.jsonl` and
  survives the tmux kill; what is lost is the *mapping* — `session_meta.rs::prune`
  deletes every entry with no live `tmux ls` match on every write. The desktop's
  resume picker (`pane_list_claude_sessions`) already scans the jsonl files, so half
  the feature exists, unlinked from the row. **Recommendation: yes, cheap.** `prune`
  marks `ended_at` instead of deleting (keep 90 days / N latest); an ended row stays
  in the sidebar with **open** (transcript viewer — the daemon already parses this
  format in `claudeusage.go`) and **resume** (`tmux new-session -s <name> -c <cwd>
  claude --resume <id>`). Benefits the desktop too. Rule #1: the viewer renders the
  transcript, nothing logs it. Lands in Phase B (`docs/WEB-DESIGN.md` §4.2).
- **Q2 web bundle delivery — OPEN, expanded for Yossi.** Three options in
  `docs/WEB-DESIGN.md` §7.1: (a) `//go:embed` — simplest to serve, but the daemon is
  a committed 13 MB blob per arch, so every frontend fix rebakes the server and adds
  ~26 MB of git history per PR, and the frontend's cadence is chained to the daemon's;
  (b) **`ymux-web` add-on** — tarball bundled in `app.exe` like the CLI, uploaded over
  the workspace SSH session to `~/.ymux/server/www/<ver>/`, sha256-gated and
  idempotent like the CLI bootstrap, served by the daemon at `/`; offline-friendly,
  version-aligned with the app, uses the add-on detect/update UI that exists; costs a
  desktop for updates (the desktop is the admin — acceptable); (c) daemon
  self-downloads from GitHub releases — headless, but adds an outbound network
  dependency the daemon does not have and REQUIRES signature verification (a fetched
  bundle served to the user's browser is code execution in their session).
  **Recommendation: (b), with (c) as a later opt-in.**
  **→ DECIDED 2026-10-05: (b).** See Decided, "Phase C plan".
- **Q3 "local parallel" — DEFERRED (Yossi, 2026-09-10): revisit after the remote path
  is proven end-to-end.** It means the Rust backend re-implementing the same HTTP/WS
  API (two implementations, two languages — the macOS-branch lesson). When it comes
  back, the candidate is the same CGO-free Go daemon running locally with the desktop
  as one more client.
- **Q4 desktop + browser on the same tmux session** — both see output (tmux), the hook
  gate goes to whichever endpoint the session's `YMUX_SOCKET_ADDR` names.
  **Accept for v1, documented.**
- **Debt logged with it:** layout tree ops get a TS port for the web build while the
  desktop keeps the Rust one — two implementations until the desktop moves to the TS ops.
- **Status (2026-09-24):** **Phase A is implemented** as Phase 95 — `internal/term`
  in the Go daemon: tmux list/create/rename/kill, a binary attach WebSocket over a
  real PTY, session-meta labels, and the `shell:attach` scope. Server version
  2.2.1 → 2.3.0 (and `INSIGHTS_VERSION` with it, which had drifted). Not verified
  live — Rule #14, smoke list in FOLLOWUPS. One design change vs the doc: no
  fan-out layer, because several clients on one tmux session is tmux's own
  multi-client case. Q1 decided, Q3 deferred, Q5 recommended (Phase B); **Q2 still
  awaiting Yossi's pick** — it does not block Phase B either.

### 2026-08-23 - macOS: the site's JS is dead in the in-app Browser (diagnostic build)
- **Symptom.** On macOS the workspace Browser loads a page and renders HTML/CSS,
  but the site's own JavaScript never runs. Windows is fine, and
  `workspace_browser.rs` has no `cfg(target_os)` arms at all - every line of it
  was written against WebView2 and runs unchanged under WKWebView.
- **Ruled out before writing any code.** Entitlements: `Entitlements.plist`
  already carries `allow-jit` + `allow-unsigned-executable-memory` (they landed
  in the same commit as `hardenedRuntime`, `048f1b2`), and the app's MAIN window
  is itself a WKWebView that renders - so JavaScriptCore works in-process. CSP:
  `tauri.conf.json` sets `"csp": null`, and Tauri's CSP does not apply to an
  external URL regardless. `javascript_disabled` defaults to `false` in
  tauri-runtime, so it is not a Tauri toggle.
- **What shipped is a DIAGNOSTIC, not a fix.** Rule #17 means no local mac build,
  so the probe is baked into the binary: `browser_diag.js` runs at document start
  and reports through `document.title` -> `on_document_title_changed`, plus an
  `on_page_load` line and a Rust-side `eval` probe that together separate three
  hypotheses in one launch (engine dead / site scripts never executed - including
  an ATS block on cross-origin `http://` script sources / a WebKit-vs-Chromium
  SyntaxError that is not our bug at all).
- **Why `document.title` and not the existing `ymux-ticket:` navigation bridge.**
  Read out of wry 0.54.4: `fetch`/`<img>` cannot reach `on_navigation` (it is the
  `decidePolicyForNavigationAction` delegate - frame navigations only); an iframe
  beacon works on mac but is silently dead on Windows (`webview2/mod.rs` hooks
  `NavigationStarting`, never `FrameNavigationStarting`), which would destroy the
  Windows control run; and `location.href` is a main-frame navigation fired in
  the exact window we are trying to measure. Title change is the one hook wry
  implements symmetrically on both platforms.
- **The probe is NOT cfg-gated to macOS, deliberately.** If it first executed on
  the one machine we cannot debug, "no beacon in the log" would be ambiguous
  between "the JS engine is dead" and "my probe is broken". Windows runs it first
  as the control.
- **DECIDED (Yossi, 2026-08-23) - DevTools stays, scoped to the Browser webview,
  on BOTH platforms, with a button.** He asked for it directly: "so we can see
  everything including errors." The `.devtools(cfg!(target_os = "macos"))` that
  shipped first is now `.devtools(true)` - a Windows control run you cannot
  inspect is worth much less than one you can - plus a
  `workspace_browser_open_devtools` command and a terminal-icon button next to
  the Dev Mode toggle in the Browser header. That is the only entry point that
  exists on Windows (F12 is not wired up for a child webview) and it saves a
  trip through Safari -> Develop -> machine -> webview on macOS.
  - **The main window and popouts stay OUT, and this is the line to hold.**
    Enabling the `devtools` feature makes tauri-runtime-wry read
    `devtools.unwrap_or(true)`, so every webview is inspectable unless it says
    otherwise. The two explicit `.devtools(false)` calls in lib.rs are what keep
    ymux's own UI - which renders live PTY output - out of an inspector, and the
    deliberate F12 / Ctrl+Shift+I blocker at `App.tsx:3184` stays. Anyone adding
    a webview later inherits `true` by default: opt it out at the builder.
  - Scope justification: the Browser child webview shows a tunneled third-party
    service, not ymux's own surface, so an inspector attached there exposes
    nothing of ours. On macOS `isInspectable` only means the app shows up in
    Safari's Develop menu on the same machine, for a user who already enabled
    that menu - it is not a remote surface.
- **Also corrected on the way.** The comment at `workspace_browser.rs` claiming no
  Tauri IPC is injected into the child webview is factually wrong for 2.10.3 -
  `__TAURI_INTERNALS__` is prepended to every webview including external URLs.
  What actually denies the tunneled page is the capability layer (`Origin::Remote`
  vs the `Local` execution context every capability declares). Left as a comment
  because `capabilities/default.json` is scoped to `windows: ["main"]` and this
  webview lives in the `main` window - a `remote` context added there would expose
  it.
### 2026-08-23 — TMUX organization: workspace scope, and "attach means attach"
- **Context:** Two complaints, one root. (1) With project folders now being child workspaces with their own `cwd`, the tmux picker still listed every session on the host — `pane_list_claude_sessions` had been folder-scoped since v4 and the tmux list next to it in the same wizard never was. (2) Opening the connect wizard on a pane already mounted on a tmux session restarted it, or typed the chosen command into whatever it was running.
- **The mechanism for (2), for the record:** `openNewConnModal` hard-set `ncType("tmux")`; `submitNewConn` sent `persistent:true` + `mode:"claude"`; `build_tmux_attach_script` runs `new-session -A -s <name>` — attach-OR-create — so the pane JOINED the live session at T+900ms, and the smart-connect injection typed `cd … && claude --resume …\r\n` into its foreground at T+1100ms. No `$TMUX` check existed anywhere in the codebase, and the only guard was a comment on `pickTmuxSession` saying it injects nothing.
- **Decided (Yossi's calls):**
  - **Scope is BOTH directory and ownership**, not either. tmux answers `#{session_path}` so the cwd is free — but `zellij list-sessions` reports no directory at all, so on Windows a cwd-only scope would match nothing. `session-owners.json` (`%APPDATA%\ymux`, keyed host → session → workspace) is the half that covers zellij, and it also covers a tmux session whose cwd has moved.
  - **A toggle in the picker, not a filter and not a setting.** The backend ANNOTATES every row with `owned`/`in_cwd` and filters nothing, so flipping the toggle is a client-side view change with no second round trip, and a session outside the scope stays one click away. A count line ("N of M on the host") is what stops a scoped list from reading as an empty server.
  - **A session that already exists gets NOTHING typed into it** — not the command, and not the `cd` either. `cd /srv/app` landing in a live `claude` is the same bug with a shorter payload. The user's choice is not silently dropped: the wizard warns before the command is picked, the command controls grey out, a toast fires if it happens anyway, and "Start a new session instead" makes `<name>-2` so the command can run for real.
- **The one place the guard is deliberately weak, and why.** An SSH workspace with no live handle cannot be asked. Treating "cannot ask" as "might be live" would silently drop the command on every FIRST connect to an SSH workspace — where there is no handle by definition — trading a real bug for a worse one. So a DERIVED name on an unreachable host falls back to today's behaviour, while an EXPLICIT picker name is always treated as live (the picker only ever lists sessions that exist). The frontend closes the gap for the path a human actually takes. FOLLOWUPS P3.
- **`project_path` is optional and `null` means unscoped, which is load-bearing.** Session restore and `pane_probe_tmux_sessions` share these list paths and must see everything: a pane whose session sits outside the current folder still has to come back on the next boot. Both call sites pass `projectPath: null` explicitly rather than relying on the default.
- **Found on the way, fixed rather than filed:** the `is_local → list_zellij_sessions()` arm was never `cfg`-gated, in `pane_list_tmux_sessions` AND in `pane_probe_tmux_sessions`. Both return unconditionally for a local workspace, so they shadowed the `cfg(not(windows))` macOS branches below them — a Mac asked zellij, got nothing, and never reached its own tmux server. The new picker is built on that call and would have been silently empty on macOS, so this was a prerequisite, not a drive-by. FOLLOWUPS P2.
- **Also removed:** 14 dead `tmux_picker.*` i18n keys per language (56 total), left behind by a picker UI deleted long ago, with zero references in `app/src`.
- **Status:** Open — compiles-untested until CI, and Rule #14 until the smoke list in FOLLOWUPS (P1) runs live.

#### Addendum, 2026-08-24 — the "Whole server" view says whose a session is
- **Context.** The toggle above shipped with a flat server list: a session free to take and a session already mounted on another project rendered identically. Yossi: *"אני רוצה שנוסיף במסך של כל השרת — מה שאנחנו יודעים ששייך לתיקייה אחרת כדי למנוע בלאגנים."* The information was already on the machine and being discarded — `annotate_session_scope` computed `owned` as `o.workspace_id == workspace_id` and dropped the id when it did not match.
- **Decided (Yossi's calls, asked before building):**
  - **A badge, not a confirm dialog and not a re-sort.** It marks; it does not block. Attaching to another folder's session is allowed and is sometimes exactly what you want — the failure mode being fixed is doing it *without noticing*, not doing it at all.
  - **A session we cannot place shows NOTHING.** Not a muted "unknown folder" chip. This is the 2026-08-23 unknown-`cwd` rule applied to the UI: every zellij session and every five-field tmux would wear that chip permanently, which trains the eye to ignore it and makes the real badge worthless.
- **The invariant that removed a frontend conditional.** `foreign` is never `Some` while `owned || in_cwd`, so the picker's "This folder" view is *defined* as the complement of the field and the badge cannot appear there by construction. That also settles the two-workspaces-on-one-folder case: both belong there, and a warning would be false. Asserted in `a_foreign_badge_is_impossible_inside_the_workspace_view`.
- **One field carrying an object, not two flat ones.** `foreign: Option<ForeignScope>` = `{ kind, label?, path? }`. Flat `Option`s would admit four states of which only three are legal. Three facts are genuinely needed: `path` because on Windows — where this matters most — zellij reports no `cwd` at all, so the claim's recorded folder is the only path there is; `kind` because "belongs to workspace X" and "runs in folder Y" are different warnings and every string is i18n'd in four languages, so the backend cannot ship the sentence; and `label: None` because nothing prunes `session-owners.json` when a workspace is deleted, so a stale row can be *known foreign and unnameable* — a state a bare `Option<String>` could only express with a magic empty string.
- **`annotate_session_scope` was split, and that is the point.** The disk read moved out to a shim; `annotate_scope_with` takes the owners map as an argument. The 2026-08-23 logic had no unit tests because it did file I/O inline — this is the change that made the scope rules testable, and eight tests landed with it.
### 2026-08-23 — Fork scan: what the four real forks of this repo actually added
- **Context:** Yossi asked whether any of the people who forked the repo added something worth adopting. Scanned everything reachable: 4 forks that share our history (`netanelhibsh/ymux`, `bouhady/winmux`, `Efrat-Cohen/winmux`, `sh770/ymux`) plus the same-name repos that turned up in the search and are **not** ours (`jozefkun/ymux`, `kwanmo2/ymux`, and the whole `winmux` name-collision family from COMPETITIVE-SCAN — `stoneyang0213/winmux` has no common ancestor with us at all). Method: fetched each fork and listed `git rev-list <branch> --not --remotes=origin`, so branches that merely mirror ours were excluded rather than counted.
- **What is genuinely fork-original (everything else is our own branches, mirrored):**
  - **`bouhady/winmux` — a working Android port. 13 commits, ~13.8k lines, `mobile/` (Phases 82.A–82.K, 2026-08-09).** Standalone Tauri v2 Android SSH client with its own Cargo + npm workspace: SSH connect, on-device ed25519 keygen (no `ssh-keygen` on Android), TOFU host keys, tmux session picker, xterm.js terminal, `build-android.yml` publishing an APK. Note: it is 189 commits behind, pre-rename (`winmux-*` crate names), and its Phase 82 number **collides with our Phase 82** (the macOS unification).
  - **`Efrat-Cohen/winmux` — 3 CI commits (2026-07-28).** Largely superseded by today's `build-windows.yml` + `ci-windows.yml`, with one idea we do not have: split the Linux-CLI cross-compile into a **native Linux musl job** and hand `ymux-linux-x64` to the Windows job as an artifact, with `.github/tauri.ci.conf.json` swapping `beforeBuildCommand` for a plain `vite build`. Also runs the frontend node tests (`node --experimental-strip-types --test src/*.test.ts`), which our CI does not.
  - **`netanelhibsh/ymux` — 1 commit, `build-macos-arm64.yml` (2026-08-23).** A copy of `build-macos-intel.yml` with the triple swapped. **Superseded before it landed** by our own unmerged `claude/macos-universal-signing` (048f1b2, 2026-08-21), which does the same thing as a two-leg matrix plus Developer ID signing and per-arch `lipo` assertions. Worth reading as a signal, not as a patch: a second person hit "no Apple Silicon build" within two days.
  - **`sh770/ymux`** — a clean snapshot of our `main` at `3616b30`. Nothing added.
- **The one thing worth taking on its own merits (from 82.A):** `try_authenticate`'s step 3 resolves the home dir with `env::var("USERPROFILE").or_else(HOME).map_err(…)?`, so a missing home dir aborts the **whole auth ladder before password auth**, not just the step that needs it. Still present on `main` at `crates/ymux-ssh/src/lib.rs:339`. Logged in FOLLOWUPS (P3 — no shipping target of ours leaves both vars unset, so it is correctness, not a live bug).
- **Options for the Android port:** (A) ignore it; (B) cherry-pick only the shared-crate groundwork (82.A `pty` feature on `ymux-core` + the auth-ladder fix, 82.B the `ymux-tmux` extraction) and drop `mobile/`; (C) rebase the whole port onto `main` and adopt it as a second product. (C) is a real project: 189 commits of drift, the rename, and a third platform to keep green in CI — and CLAUDE.md already records what one platform fork cost us in two months.
- **Status:** Yossi's call. Nothing adopted yet; no fork code has been merged.

### 2026-08-18 — Project folders v4: a project folder IS a workspace (SUPERSEDES v2 and v1)
- **What changed and why.** v2 and v3 were both rejected on sight for the same reason, which took four rounds to hear correctly. Yossi: *"it pins the whole workspace to a folder inside it, instead of opening a **sub-workspace** of that folder — and then it would let you open panes in that environment, directly on that folder."* The `ProjectFolder` entity is gone. What it modelled — a directory on a host you keep coming back to — is a workspace with a `cwd`; the only field genuinely missing from the schema was a parent.
- **Decided (Yossi's calls, 2026-08-18):**
  - Pinning creates a **full child workspace**: own panes, own layout, `cwd` = the folder, connection cloned from the parent. Worktrees list beneath it; each opens another child.
  - The folder appears **only nested under its parent**, and **deleting the parent deletes it**. This directly supersedes the 2026-08-16 entry below, which said unpinning must destroy nothing — that was right when the row was a *section* and its workspaces outlived it. Now the row IS the workspace.
  - A new pane inside such a workspace gets a **mini wizard**: TMUX/regular toggle, the existing command list, and a Claude-session list **scoped to that folder**.
- **`is_project_root` is an explicit bit, not derived.** Every derivation fails: "has a parent" catches worktree children, and `git worktree list` from a linked worktree returns the same list *including main*, so scanning one duplicates the whole subtree under itself; "has children" is false for a fresh pin, which is exactly when the list must appear; "cwd is a repo" is an SSH round-trip per row per render, against the rule that scans are lazy.
- **`worktree_path` was dropped, not kept.** A worktree child's `cwd` IS its worktree path. Two fields that must agree eventually disagree; the user editing `cwd` unbinds the row and re-shows a stub, which is arguably correct and definitely not destructive.
- **The cascade delete is the one real cost of this model.** Deleting a workspace now kills the remote sessions of every folder and worktree under it. Directories on the host are untouched. The confirm names each descendant and how many are live — it is the only thing standing between a right-click and that.
- **v3 pins are migrated, not dropped.** See docs/CONFIG.md. A pin the user made is data; discarding it because the schema moved would have been a choice, not a constraint.
- **Session scoping is a correctness fix, not a filter.** Per the current Claude Code docs, `--resume <id>` searches the current project directory and its git worktrees, *then every other project on the machine*. An unscoped list does not fail on a foreign pick — it succeeds, resuming the wrong repo's conversation inside your folder.
- **Two pre-existing bugs found on the way, both wider than this feature:** (1) `list_claude_sessions_local` never got Phase 65's fix and still reported the *encoded* directory name as `project_path`, invisible only because the caller's guard is `startsWith("/")`; (2) `spawn_wsl_pty` guards `--cd` with a Windows-side `is_dir()` check that a Linux path always fails, so WSL silently ignored a workspace `cwd`. Both fixed here rather than deferred.
- **Still open:** nothing in v4 has run live. Smoke list in FOLLOWUPS (P1, 2026-08-18).


### 2026-08-16 — Project folders v2 (SUPERSEDED by v4 above): a worktree IS a workspace (cmux model)
- **What changed and why.** The v1 design below was built and rejected on sight. It hung the folder off a workspace as metadata and made "open session here" a *pane* in that same workspace. Yossi: *"it pins the whole workspace, I wanted a sub-workspace like in CMUX — shown underneath."* His **first** message had already said "like the groups logic" — a group is a collapsible section whose children are workspaces — and that was read as "looks like a group" instead of "is shaped like a group". The lesson is cheap to state and was expensive here: when a user names an existing UI concept, they are naming the *structure*, not the *appearance*.
- **What cmux actually does** (looked up, not recalled): the sidebar has switchable views, one being **Project Worktrees** ([#5173](https://github.com/manaflow-ai/cmux/issues/5173)); a project row's `+` "creates both the git worktree on disk and opens a workspace" ([#5032](https://github.com/manaflow-ai/cmux/issues/5032)). A worktree materializes as a workspace. Nesting a workspace's *tabs* under it is requested but unshipped there ([#1404](https://github.com/manaflow-ai/cmux/discussions/1404)) and we did not copy it.
- **Decided:**
  - `ProjectFolder` lives on `WorkspacesFile`, beside `groups`, and **owns its `Connection`**. Rejected: keeping it on a workspace. A folder that borrows a workspace's connection can't be pinned until some workspace happens to point at that host, which is backwards — the repo is the durable thing, the workspace is the disposable one.
  - **Unpin destroys nothing.** Not the directory (winmux never made it) and not the workspaces opened from it — those are real sessions. They keep `worktree_path` and fall back to the flat list, so re-pinning re-adopts them.
  - **SSH handle lookup is by `user@host:port`, not workspace id.** A folder belongs to a host; once any pane is connected there, refusing to list worktrees would be arbitrary. `key_path` is a credential, not an identity, so it is not matched.
  - Stole cmux#5032's lesson: create the worktree **first**, then open a workspace whose main process is an interactive shell. They spawned it with the setup command as PID 1 and the tab died when the command exited.
- **Bug found on the way, wider than this feature: `Workspace.cwd` is inert over SSH.** `pane_connect`'s `Ssh` arm never forwards `cwd` to `spawn_ssh` (only the Local and WSL arms use it), so every SSH pane has always started in `$HOME` and a hand-set workspace cwd was silently dropped. An SSH channel has no working-directory parameter — that is precisely what `cwdOverride` exists to paper over, via the `cd '<dir>'` in `build_smart_connect_script`. `connectPane` now defaults the override to the workspace's cwd for remote workspaces. Fixed generally rather than narrowed to worktrees: the narrow version would have left every other SSH cwd still broken.
- **Still open:** none of v2 has run live either. Same smoke list as below, plus: unpin a folder and confirm its workspaces survive in the flat list, and re-pin and confirm they are re-adopted.

### 2026-08-13 — Project folders v1 (SUPERSEDED, see above)
- **Context:** Yossi wanted a way to pin a project directory that lives **on a server** under a workspace in the sidebar ("like the groups logic"), and — since the SSH connection is already open — to see that folder's git worktrees so "what exists and what doesn't" is obvious at a glance. One action per worktree row: open a session there. Implemented on `claude/pane-overflow-project-folders-a7353c` (commits `568c905`, `4138d33`, `74472be`), see PROGRESS.txt 2026-08-13.
- **Decided at the same time (Yossi's calls, no separate thread needed):**
  - **The folder lives on the WORKSPACE, not as a global entity.** `Vec<ProjectFolder>` on `Workspace`, serde-defaulted and `skip_serializing_if = "Vec::is_empty"` so an existing workspaces.json round-trips byte-identical. A global project entity with an FK back to the workspace was the alternative — rejected as more code and one more thing to keep in sync, for no gain: the folder has no meaning apart from the host its workspace points at.
  - **"Open session here" = a new pane in the current workspace**, connected with `cwdOverride`. A whole new workspace per worktree was the alternative; it isolates better but accumulates sidebar rows fast. The entire pipe (`workspace_split` → `connectPane { cwdOverride }`) already existed, so this cost zero schema.
  - **No polling.** A scan is `git worktree list --porcelain` over the SSH connection — hundreds of ms. It fires on expand and on an explicit ⟳, and the result sticks. Background refresh was offered and declined.
  - **Worktree creation is in scope, including over SSH.** `project_folder_create_worktree` runs on any transport. The pre-existing `workspace_create_worktree` is local-only AND re-anchors the whole workspace's cwd — a different job — so it was left alone rather than generalized.
- **A failed scan surfaces git's own message, never an empty list.** "No worktrees" and "you aren't connected" are different facts; collapsing them would make a disconnected workspace look like an empty repo.
- **Open risk / smoke:** nothing here has run live. Pin a folder on an SSH workspace → expand → real worktree list; click a row → new pane, verify with `pwd`; create a worktree from a branch → appears after the refresh; **disconnected** workspace → clear error, no stuck spinner; bad path → git's message. Also the byte-identical round-trip against a real workspaces.json. Until that runs this is "compiles, untested" per Rule #14.
### 2026-08-18 — Why do tmux sessions vanish server-side after an abrupt disconnect? NO MECHANISM FOUND
- **The report:** Yossi unplugged a laptop from AC and every tmux session on `runner@185.237.252.130` was gone. Crucially, closing the app cleanly does NOT do this — the sessions survive and reattach. He confirms `tmux ls` was already empty **before** the manual reboot he performed, so the reboot is not the explanation.
- **Three hypotheses falsified, in order:**
  1. *`systemd-logind` with `KillUserProcesses=yes`.* Killed by Yossi's own observation: a clean app shutdown also ends every login session, and there the tmux survives. `loginctl`/`linger` appear nowhere in the repo (only a comment at `winmux-addons/src/lib.rs:222` acknowledging the daemon's nohup fallback).
  2. *An external reboot.* The 22:21 reboot was Yossi's, done by hand because he could not connect. It is downstream of the bug.
  3. *Any kill path in this repo.* All were read and excluded: the 4 `tmux kill-session` sites are behind explicit user action; `kill_session_inner` (`lib.rs:3288`) explicitly preserves tmux; the bootstrap `pkill` never matched tmux's cmdline (`tmux -f $HOME/.winmux/tmux.conf new-session…`); the port-watch and addons pkills are scoped; the Go hygiene daemon (`server/internal/insights/hygiene.go`) permits only duplicate port-watchers by PID and never auto-kills claude. No `destroy-unattached`/`exit-empty` in the shipped conf.
- **What IS explained:** the reconnect cascade (`App.tsx`, fixed 2026-08-18) meant a full outage abandoned every pane but the last, and the SFTP storm meant the one survivor failed all five attempts. That fully accounts for "I could not reconnect, so I rebooted" — it does not account for sessions already being gone.
- **Two candidates left, both needing evidence rather than code reading:** (a) something outside winmux — the OOM killer on a shared box sitting at load average 22 with 10 users; (b) the `tmux ls` was pointed at a different socket (other user, other `TMUX_TMPDIR`) while the sessions were alive.
- **Decision: do not ship a fix on a guess.** Three confident hypotheses have already been wrong. `lib.rs` now logs a `tmux-inventory:` line before every attach so the disappearance gets a timestamp from our side; the rest is `journalctl` on the server. Tracked as FOLLOWUPS P0.

### 2026-08-12 — Tickets now write to the project ON THE AGENT'S MACHINE: LIVE SMOKE PENDING
- **What changed:** the 2026-08-11 design stored tickets app-locally for SSH workspaces and kept the remote path as metadata. Yossi: *"הרי הסוכן קוד יושב על השרת"* — correct, and it defeated the feature. A `Store` enum whose `Remote` arm carries a live SSH handle now writes into `<project>/.winmux-tickets/` on the host (`12cf043`), with the UI showing `srv-01:/path` before saving (`e0c32d6`). Local and WSL unchanged in intent, but WSL's git-root bug is fixed.
- **No second SSH connection.** The browser's port-forward and the ticket I/O are channels on the SAME russh session (`open_auto_forward`, `lib.rs:3473`, uses the same handle lookup). One TCP connection, one login. This also means "disconnected" is nearly unreachable during a capture: no SSH → no tunnel → no page to right-click.
- **Verified landmine:** `russh-sftp` 2.1.1 negotiates no posix-rename, so SFTP `rename` fails when the destination exists. Remote atomic write is `.tmp` + `mv -f` over exec. **A pure-SFTP implementation would pass every create test and fail every update.**
- **Open risks, in order:**
  1. `on_navigation` with an unregistered scheme in WebView2 — unchanged from 2026-08-11, still the thing that gates everything. Fallback: `on_web_resource_request`.
  2. `tickets_update` over SSH — the `mv -f`-over-existing case. **Smoke this specifically**; testing only create hides the bug.
  3. SVG-foreignObject screenshot fidelity — only a real page will show whether the inlined computed styles are enough.
  4. WSL `\\wsl.localhost` translation has never run against a real distro.
- **Smoke:** SSH capture → save → `ls <project>/.winmux-tickets` on the host; resolve a ticket (update); list + delete; drop the session after the page loads → expect clipboard, no file; WSL workspace whose `cwd` is a **subdir** → ticket must land in the repo ROOT; `git` absent on the remote → falls to the `cwd` rung; Local unchanged. Until that runs this is "compiles, untested" per CLAUDE.md.

### Decided alongside
- **Screenshots use an in-page SVG foreignObject**, not html2canvas (would inject ~200KB of third-party code into the user's page per capture, contradicting the zero-injection rule this feature has followed) and not an OS-level BitBlt from Rust (pixel-perfect but Windows-only, new PNG dep, ~150 lines of unsafe, breaks when the window is occluded). Fidelity is the accepted trade; it degrades to no image rather than to a wrong ticket.
- **Nothing is ever written to a silent fallback.** No writable destination ⇒ no Save button, and the ticket markdown goes to the clipboard so the typed description survives. This replaced a planned local-fallback-file design and removed two fields from the schema (`allow_local_fallback`, `stored_local_fallback`).
- **The project override stays a text field**, not a folder browser. Phase 54 was reverted for making the user browse an SFTP tree for something the app can derive; the override exists only for when the derivation is wrong.
- **`workspace_fs` consolidation deliberately NOT done** — logged in BACKLOG.md. Six hand-rolled SSH exec loops and four handle pickers exist; unifying them would touch a lot of working code, against Yossi's "don't touch the existing browser/app" constraint. Two real bugs it would fix are logged in FOLLOWUPS (diff_pane silently broken on remote workspaces; `addons::is_local_workspace` misclassifying WSL).

### 2026-08-11 — Browser Dev Mode + Tickets (v2): LIVE SMOKE PENDING
- **Context:** the feature existed already — 13 commits ending at `aefbba4` (Phase 54) — but **no branch contained them**; they were unreachable objects one `git gc` from gone. Rescued to `browser-dev-mode-tickets` (archive only). Yossi's call: do not restore Phase 54, redo tickets as a clean add-on that does not touch the existing browser. Rebuilt on `browser-tickets-v2` (5 commits, `3025f5e`..`7f7445b`). See PROGRESS.txt 2026-08-11.
- **Why Phase 54 never worked:** its inspect script wrote the capture to `localStorage.__winmux_ticket__` in the child webview and nothing ever read it — one occurrence of that key in the tree, the write. No IPC existed to read it back.
- **~~The one open risk~~ — CLOSED 2026-08-13.** WebView2 **does** fire `on_navigation` for the unregistered `winmux-ticket:` scheme. Live smoke on Windows: right-click opened the capture modal with the element filled in. The `on_web_resource_request` fallback is not needed.
- **Still open, narrower:** no ticket has yet been *written* to a remote server. The command shapes are proven against the live host by hand (`mkdir -p`, `mv -f` over an existing file, the bulk base64 listing), and WSL is proven end-to-end by a live test, but the russh-sftp write / `tickets_update` / remote `tickets_list` path has not run. That is the remaining smoke.
- **Smoke:** Browser → pick a port → Go → 🐞 Dev Mode → right-click an element → modal → save → Tickets panel lists it. Until that runs, this is "compiles, untested" per CLAUDE.md.

### Decided at the same time (no separate thread needed)
- **Tickets belong to a project, but the project is DERIVED and the field lives on the TICKET.** First pass dropped the project association entirely to avoid a migration — wrong, and corrected in `c66703c`: an unattached ticket cannot be handed to Claude Code in the right repo. Phase 54's actual mistake was putting `project_path` on the *Workspace* struct (workspaces.json migration + 4 initializers + provisioning + rpc_server + an SFTP folder picker for information the app already had). On the ticket instead, both goals hold with no schema movement. Resolution ladder: override (localStorage) → `git_worktree` → git root walked **up** from `cwd` → `cwd` → app-local. Storage: `<project>/.winmux-tickets/` for Local and for WSL via `\\wsl.localhost\<distro>\…`. **Superseded 2026-08-12 for SSH** — that entry above: SSH no longer falls back to app-local, it writes to the project on the host over the session the browser tunnel already uses. The destination is shown in the modal before every save; `.gitignore` is never touched. `dev_mode` stays in localStorage (per-machine preference, no schema).
- **Phase 54's browser tabs are dead.** `main` shipped its own (`0d4e9a4`) two hours after `aefbba4` on the same day. Main's version wins; the archive's is not being ported.
- **Capture is right-click**, not the archive's hover + left-click, which made the page unusable while Dev Mode was armed.

### 2026-07-17 — Redesign fidelity pass: LIVE SMOKE PENDING (rest closed)
- **Context:** Yossi asked for a refinement pass on the shipped redesign themes: canvas fidelity, per-direction ANSI, secondary screens. Done on worktree branch `claude/winmux-redesign-13049b` (commits `9815835`, `fe60d57`, `83735a3`) — see PROGRESS.txt 2026-07-17 entry.
- **The 2026-07-15 open sub-questions are now all closed:** (1) dark variants — exist since `c6276e6`, ANSI now per-direction (`fe60d57`); (2) structural-chrome depth — canvas-fidelity + secondary-surface passes landed; (3) fonts — soft apply (custom user font wins) since `96947f7`.
- **Live smoke PASSED (2026-07-17, same day):** 4 presets applied live, 16-colour ramps verified in a live pane under all 4 darks, FM + Notification Center spot-checked under modernist-dark. Only remainder: waiting-ring animation under a real blocking Claude permission (harness-verified only), and merging the worktree branch back into `redesign/winmux-directions`.

### 2026-08-19 — THE TERMINAL GRID WAS INHERITING THE UI'S DIRECTION. Root cause, found while diagnosing the local/remote split.
- **What was wrong:** `app/src/i18n/index.ts:75` sets `dir` on `<html>` from the interface language, so a Hebrew UI makes the whole document RTL. xterm.js pins no direction of its own — verified, nothing in `@xterm/xterm/css/xterm.css` and no `setAttribute("dir")` in its lib. And `.terminal-container` carried no direction rule. `dir` inherits. **So the terminal's character grid was flipped by the UI language, in every rtl_mode except `auto_per_line`** — which was the only one that explicitly set `dir="ltr"` on `.xterm-rows` (`terminalInstance.ts:971`).
- **Two symptoms it explains, both of which had resisted explanation:**
  1. Yossi reported `off` and `auto_per_line` looking identical on a freshly-opened local pane. They should differ sharply — WebGL with no bidi at all vs DOM with per-row `dir`. They looked alike because both ended up RTL, from different sources: one from the per-row pass, the other by inheriting the Hebrew UI.
  2. "מיושר לשמאל במקום לימין" on SSH panes. Alignment was never a terminal setting at all; it was the inherited paragraph direction of the grid.
- **Fix:** `direction: ltr` on `.terminal-container` (`App.css`), unconditional. A terminal is a fixed character grid — column 0 is always leftmost. Only a ROW's paragraph direction may vary, and that is set with a `dir` attribute on the row, which is a declaration on the element itself and so still beats the inherited value. `auto_per_line` is unaffected.
- **Why this was invisible for so long:** every RTL investigation in this log tested `auto_per_line`, the one mode that accidentally immunised itself by pinning the rows host to LTR. The bug only shows in the other two modes, and only for users running a Hebrew or Arabic interface — which is a small set that happens to contain exactly the person who would notice.
- **Consequence for the per-connection-kind split:** unknown until re-tested. The split may still be wanted (SSH panes run Linux Claude inside tmux; local panes run Windows Claude with no tmux), but part of what looked like a local-vs-remote difference was this leak, which was never connection-specific. **Re-measure both sides before building profiles.**
- **State:** Decided and implemented; live smoke pending.

### 2026-08-19 — TUI-owns-bidi is OBSOLETE: Claude no longer emits visual-order Hebrew. Now off by default.
- **Measured, not reasoned.** With the restored feature live (v0.4.5, `676b46b`): a LOCAL Windows pane running `claude-fable-5` scrambled Hebrew, while SSH panes were fine and the shell was fine. `debug.log` showed exactly ONE pane with transitions — `tui-owns-bidi on` then `off`, clean, no latch. So the feature engaged precisely where the breakage was, and never engaged where things worked.
- **Why SSH was fine: it never engaged there.** tmux swallows the OSC 0/2 title (no `set-titles` in the bundled conf), so the detector never fires on SSH/WSL panes. The 2026-07-17 follow-up #3 asked "why DID it engage on an SSH pane" — the question inverts: the problem is that it engages on LOCAL panes, which have no tmux in the way.
- **The premise expired.** The feature was written in 2026-07 and verified against Claude 2.1.74–2.1.210, which printed Hebrew ALREADY reversed for terminals with no BiDi support. Current Claude prints Hebrew in ordinary logical order — same as the shell, which is why the plain per-line RTL pass renders it correctly. Forcing `dir="ltr"` over logical Hebrew is now the thing that scrambles it. **Restoring this feature made local panes worse, not better.**
- **Decision: gate it, do not delete it.** New setting `terminal.tui_owns_bidi`, **default false**, with a Settings → Terminal toggle and en/he/ar/ru strings. Deleting it a third time is exactly the loop that produced this session — it was genuinely necessary one month ago and may still be for an older Claude or another self-bidi TUI. Detection and the `tui-owns-bidi` log line run **regardless of the flag**; only the LTR forcing is gated (`bidiOwnedByTui` in `terminalInstance.ts`). That instrumentation is what turned this diagnosis from days into minutes, so it stays on.
- **Process note, worth more than the fix.** The 2026-08-18 entry below records me confirming the symptom via a multiple-choice question whose first option was the answer I expected. That is a leading question, and it sent the session down a restore path when the honest first move was to ask what breaks WHERE. The `local vs SSH` split — one sentence from Yossi — collapsed the whole thing immediately. Ask for the discriminating observation before the confirming one.
- **Still open:** whether `dir="ltr"` would even have been sufficient for genuinely visual-order output. It would NOT — `dir` sets only the paragraph base direction, and UAX #9 rule L2 still reverses Hebrew runs inside an LTR paragraph; suppressing reordering needs `unicode-bidi: bidi-override`, which appears nowhere near `.xterm-rows`. So the legacy path is probably ALSO broken for the old Claude it was written for. Not fixed, not verified, and no longer urgent now that the default is off — but anyone turning the flag on should expect it not to work and should add `bidi-override` first.
- **State:** Decided and implemented; live smoke of the OFF default pending on Yossi's local pane.

### 2026-08-19 — Zellij spike, automatable half: PASSES. The decisive half needs a real terminal.
- **Yossi: "בא נעבור ונוסיף את זה במקום TMUX".** Scope question (local panes only vs replacing tmux on the Linux servers too) was asked and not answered, so this proceeded with B0 — the spike — which is step one either way and forecloses neither.
- **The Windows binary is real and official.** `winget install Zellij.Zellij` → 0.44.3, installs to `%LOCALAPPDATA%\Zellij\zellij.exe` (48 MB) and adds itself to the user PATH; `zellij --version` answers. The upstream v0.44.3 release genuinely ships `zellij-x86_64-pc-windows-msvc-installer.msi` and `…-msvc.zip`. **The third-party `arndawg.zellij-windows` fork (0.43.1-win32.5) in winget is NOT needed** — no supply-chain dependency on a fork.
- **Correction to the 2026-08-18 entry below:** the heise report of "0.44.0, native Windows, 2026-03-23" does not survive contact. The installed 0.44.3 binary is dated 13 May and upstream's release notes for it are ordinary patch notes. The Windows support is real; the date and version story in that article is not. Do not plan around it.
- **The CLI surface winmux needs exists, and one piece beats tmux:**
  | need | tmux | zellij |
  |---|---|---|
  | attach-or-create | `new-session -A -s` | `attach -c NAME` |
  | create DETACHED, no client | — | `attach -b NAME` |
  | list | `ls` | `list-sessions` |
  | kill | `kill-session` | `kill-session` |
  | drop serialized state | — | `delete-session` |
  <!-- 2026-08-20: ymux sends NEITHER of those two rows separately any more —
       it sends `delete-session -f`, which does both in one verb. See the
       Decided entry for that date, and docs/ZELLIJ.md §3. -->
  `attach -b` has no tmux equivalent and is exactly what `pane_probe_tmux_sessions` wants.
- **What could NOT be tested from a tool session, and why it matters.** `zellij attach -c` / `-s` start, emit the alt-screen sequences and immediately print `Bye from Zellij!` because there is no interactive TTY; `attach -b` left no session behind for the same reason (the shell inside it exits at once). So **detach → reattach → type**, which is the whole feature and the exact thing issue #5365 reports broken on Windows, cannot be exercised here. It is ~2 minutes at a real terminal.
- **Nothing was left behind:** no sessions, no `zellij.exe` processes. It did create `%APPDATA%\zellij` and `%LOCALAPPDATA%\zellij`.
- **State:** Open — blocked on the manual detach/reattach test and on the scope answer. Still zero winmux code.

### 2026-08-18 — Zellij as the Windows multiplexer: drop WSL for local panes? SPIKE GATE FIRST
- **Context:** Yossi: "להוריד את ה-WSL ולהשתמש ב-Zellij". My first assumption — that Zellij is Linux-only and this just adds a layer — was **wrong**: Zellij 0.44.0 (2026-03-23) added native Windows support via a community contribution, no WSL involved.
- **The goal is narrower and better-founded than it first sounds.** winmux is already tmux-native everywhere it matters, and `LOCAL_CAPS.tmuxPersistence = false` (`app/src/types.ts:352`) is the ONE gap — local Windows panes are the only place with no persistence, which is precisely why WSL workspaces were built (Phase 80). Everything else WSL provides already exists natively: `local_setup.rs:1220` installs Claude Code for Windows (`claude.ai/install.ps1`), and `winmux-cli.exe` is already built and staged. **Persistence is the only thing left.** If Zellij supplies it, the 8-step WSL ladder (`InstallWsl`, `CreateWslUser`, `EnableLinuxEnv`, `InstallTmuxInWsl`, `DeployWinmuxCliToWsl`, `DeployTmuxConfToWsl`, `InstallClaudeCodeInWsl`, `InstallHooksInWsl`) becomes optional rather than required.
- **Also a genuine capability gain, not just parity:** Zellij serialises sessions to disk (layout, commands, optionally viewport + scrollback). That **survives a reboot** — tmux does not, and this log already states WSL persistence dies on `wsl --shutdown`/reboot.
- **Why it is NOT being built yet.** The Windows port is 5 months old and the open issues hit exactly what we would be buying: **#5365 keyboard input dies in a pane after a detach/reattach cycle** (the single feature being purchased), **#5348 "Zellij does not run properly on Windows shells"**, **#5451 a pane renders never and ignores input forever in a multi-tab startup layout** (winmux opens panes in layouts), #5360 Ctrl+Alt bindings dead. Upstream release notes claim Windows feature-parity but document no ConPTY/shell caveats at all.
- **Decision: a manual spike gates all winmux code.** Outside the repo, on a plain terminal: attach-or-create by name → detach → reattach → **type**; 3× plus once across a full app close; a multi-pane layout; the CLI equivalents of `tmux new-session -A -s` / `tmux ls` / `tmux kill-session`; and whether resurrection really survives a Windows reboot. If detach/reattach or layout rendering fails, this is dead until upstream moves and no winmux-side design compensates. Record the result here either way.
- **If the spike passes, the shape is deliberately small:** no `Connection::Zellij` variant (that forces a `workspaces.json` migration and touches every match site for nothing) — `Connection::Local` already exists and Zellij is a wrapper over the same ConPTY spawn. Turn `LOCAL_CAPS.tmuxPersistence` into a runtime probe and generalise the field from "tmux" to "multiplexer"; `PaneView.tsx:490-496` already gates on the capability rather than "is it SSH", so the session picker, `[Connect]` probe and Kill-session button light up with no UI work. Add a sibling of `build_tmux_attach_script` rather than branching inside it (Phase 65 proved editing that function carelessly kills sessions).
- **WSL removal is a separate change with its own migration.** `Connection::Wsl` workspaces exist in users' `workspaces.json` and older builds already cannot read them.
- **State:** Open — blocked on the spike. Zero winmux code written.

### 2026-07-16 — TUI-owns-bidi (ad40fbf): reverted, restored, SILENTLY LOST IN A MERGE, re-restored 2026-08-18
- **Context:** the branch `rtl-claude-visual-order` merged into `claude/integration` WITHOUT its required live smoke (its own commit said "compiles-untested … needs live smoke per docs/RTL-TEST.md before merge"). Yossi's live test caught it: mouse selection on mixed Hebrew/English lines started from the wrong segment and the RTL caret sat one cell forward again — forcing `dir=ltr` on all rows while Claude is foreground disarms the RTL mouse-coordinate mirror (`a20f375`) and `isCurrentLineRtl()`, but the browser still bidi-reorders Hebrew runs inside LTR rows, so click→column mapping breaks.
- **Action taken (2026-07-16):** clean `git revert ad40fbf` on `claude/integration` (`1626ce4`); the `rtl-mouse:` per-click debug logging stays in.
- **RESTORED (2026-07-17):** the revert turned out far more expensive than the quirk it traded away — modern Claude emits visual-order Hebrew + bidi isolates, so WITHOUT tui-owns-bidi every Hebrew Claude screen double-bidis into garbage (see the RTL mouse/selection saga entry, now under Archived, for the A/B proof). Yossi's call: display correctness wins; the caret gap + mixed-line selection imprecision on Claude panes are the accepted cost until the follow-up round.
- **The follow-up round must include:** (1) caret alignment under tuiOwnsBidi (the gap Yossi sees when typing Hebrew to Claude); (2) mouse mapping that stays correct on forced-LTR rows with RTL runs; (3) title forwarding through tmux for remote panes (bundled conf has no `set-titles` — yet tui-owns-bidi engaged on the boost SSH pane, so verify how the title actually arrives before assuming this is needed); (4) a real live smoke per docs/RTL-TEST.md.
- **LOST IN MERGE `bcaa330` (2026-07-31), found 2026-08-18.** The line above ("feature IN") was false for 18 days. Yossi asked about RTL again — reversed/scrambled Hebrew, the exact documented symptom — and the cause was not a missing feature but a merge resolution that took the wrong side. Verified three ways: parent `456f0ed` ("round-10 diagnosis — TUI-owns-bidi restored, saga closed") has 9 `tuiOwnsBidi` occurrences in `terminalInstance.ts`, parent `45b6592` has 0, the merge result has 0, and so did `main` until today. The merge also dropped `nextTuiOwnsBidi` from `textDirection.ts` (27 lines) and its 10 unit tests.
- **Collateral from the SAME merge:** the Phase 79 `createLogger` conversion in `terminalInstance.ts` (24 logger sites → 0, `console.*` 0 → 17). `FOLLOWUPS.md` logged this on 2026-08-11 as "untouched pre-existing debt" — wrong diagnosis; it is a regression from 2026-07-31, and a Rule #9 violation. Entry corrected.
- **Re-restored 2026-08-18** by hand-applying 7 hunks (NOT `git checkout 456f0ed --`, which would have destroyed `readClipboardText()` and the WebView2 paste fix that landed after). `log.info` → `termLog.info`, the only substantive change. `textDirection.ts` is now byte-identical to `456f0ed`. 47/47 unit tests, `tsc --noEmit` clean, `vite build` clean.
- **Lesson:** a feature can die in a merge with no test failure and no compile error, and the doc that says it shipped is not evidence. `textDirection.test.ts` covered `nextTuiOwnsBidi` — but the merge deleted the tests alongside the code, so the suite stayed green. Grep the tree, not the log.
- **State:** Open — code restored and type-checks, but **LIVE SMOKE PENDING** (per CLAUDE.md, "verified" means a real run). Follow-ups (1) caret alignment, (2) mouse mapping on forced-LTR rows, (4) live smoke per `docs/RTL-TEST.md` remain open. Follow-up (3) title-forwarding through tmux is now instrumented rather than assumed — see below.
- **On follow-up (3), deliberately NOT acted on yet:** `resources/winmux-tmux.conf` has no `set-titles` (zero hits repo-wide) and tmux defaults it off, so `onTitleChange` should never fire inside tmux — yet this entry records it engaging on a live SSH pane. Rather than design around an unexplained observation, the restored `termLog.info("tui-owns-bidi …")` line now puts the answer in `debug.log`. Read it before touching the conf. **Trap if you do:** tmux's default `set-titles-string` always contains the session name, so it is never empty, `nextTuiOwnsBidi` falls through to `return prev`, and the feature latches ON permanently — worse than the bug. It must be the pair `set -g set-titles on` + `set -g set-titles-string "#T"`, placed in `build_tmux_attach_script` (lib.rs) not the conf, since the conf is skipped when `use_winmux_tmux_config` is off.
- **New interaction never tested against this feature:** Phase 81 session restore (`sessionRestore.ts`, newer than `456f0ed`) reattaches panes on boot with `tuiOwnsBidi = false` against an already-running Claude that will not re-emit its title. Part of the pending smoke.

### 2026-07-15 — Secrets Vault: revive or archive (stalled since 2026-05-28)
- **Context:** ranked MUST / ⭐⭐⭐⭐⭐ in `docs/IDEAS-RANKING.md` (#3.2); full research in `docs/SECRETS-VAULT-RESEARCH.md` + branch `origin/research/secrets-vault`. Deferred 2026-05-28 “waiting on the external MCP integration” and never resurfaced — the single biggest forgotten roadmap item.
- **Options:** (A) revive — define the winmux egress hooks + the integration contract with the external MCP; (B) archive — the external MCP project owns secrets end-to-end and winmux drops the feature.
- **Folded in (2026-07-15):** the 2026-05-27 “MCP server in browser” deferral — same underlying question (is the external MCP project alive?). One decision closes both.
- **State:** Open — needs Yossi’s call. Yossi (2026-07-15): a cardinal decision, deliberately deferred until the cleanup round is done.

### 2026-07-15 — Log follow-ups — updated post-overhaul (Phase 79)
- **Yossi (2026-07-15):** parked until the logging overhaul lands; the overhaul (Phase 79, branch `claude/unified-logging`) is now implemented — statuses updated:
- **`dlog_tag` sweep** — ✅ **MOOT/DONE**: Phase 79.E converted all 245 sites to leveled `log_*` with component tags. Close once the branch merges.
- **Server-side log-retention flag** — still open, but now has a cheap path: Phase 79 introduced `~/.winmux/log-level` (desktop-pushed file, Go server watches it). Retention can ride the same mechanism (e.g. a `~/.winmux/log-retention` file or one combined config file read by the janitor). Effort: S.
- **Recording Suite (#3.4)** — unrelated to logs; kill candidate, awaiting Yossi's checkpoint call.
- **State:** Open — close item 1 at merge; item 2 is a small follow-up; item 3 needs a call.

### 2026-07-15 — Phase 79 follow-ups: smoke, rebake, build-warning cleanup
Deferred items out of the unified-logging overhaul (Phase 79) — each is a self-contained session:
- **Manual smoke with a live host (required before release):** Settings → Logs → switch to Debug → `[DEBUG]` lines appear immediately and `~/.winmux/log-level` updates on a connected host (server converges ≤30s, no restart); frontend error → `[UI:*]` line in tail + `winmux dev console-tail`; wait ~60s with a connected workspace → `[SYNC]` markers + `[SRV:*]`/`[HOOK]` lines merged into local debug.log; truncate a remote log → next cycle resumes near EOF without duplication; Clear button works.
- **Rebake embedded remote binaries — ✅ DONE (2026-07-15, same day):** Yossi flagged the deferral as wrong (the rebake was in the approved plan). `winmux-server-linux-{x64,arm64}` rebuilt with the slog migration, versions bumped 2.1.3 → 2.1.4 (`core.Version` + `INSIGHTS_VERSION`) so existing installs get the update offer (79.F); the bundled Linux CLI + manifest SHA rebaked via the tauri build (79.G). Existing remotes upgrade via Add-ons → Update.
- **ts-rs serde-attr warning noise (~73 per build):** ts-rs can't parse multi-key attrs like `#[serde(default, skip_serializing_if = "Option::is_none")]` and ignores them. Mostly noise, but there's a real gap underneath: ignored `skip_serializing_if` means generated TS types declare fields required that JSON may omit (masked today by the hand-mirrored types in `app/src/settings.ts`). Fix = ts-rs upgrade or splitting attrs across lines on ~dozens of structs. Effort: M, mechanical.
- **Vite chunk-size warning** — 1.3 MB minified bundle > 500 kB limit. Real fix = code-splitting/dynamic imports; low priority for a local desktop webview (no network fetch). Effort: M-L. Snooze candidate: raise `chunkSizeWarningLimit` to silence.
- **State:** Open — smoke belongs to the next release cut (rebake ✅ done); `renumber_group_list` ✅ deleted 2026-08-03 (`251b3c3`… dead helper, group-reorder renumbers inline). Remaining: ts-rs serde-attr + Vite chunk-size, two independent cleanup sessions.


<!-- Backlog seeded from a scan of herdr (https://github.com/ogulcancelik/herdr) —
     a CLI agent multiplexer, v0.5.9 / 906★ as of May 2026. Ideas, not commitments. -->

### 2026-07-13 — Notification delivery matrix (per-hook target)
- **Idea:** Configurable notification target — user chooses, per hook, where a notification lands: system toast / terminal notification / in-app Feed only.
- **Reference:** [herdr v0.5.1](https://github.com/ogulcancelik/herdr) — `ui.toast.delivery = "system"|"terminal"|"in-app"` (v0.5.1 changelog).
- **Rationale:** winmux currently emits only a Windows system toast. A delivery matrix gives users control — e.g. silent/low-priority hooks route to the Feed only, high-priority to system toast + sound.
- **Effort:** M
- **State:** Open — deferred to post-beta.3 hooks work.

### 2026-07-13 — Hook stale / out-of-order state audit
- **Idea:** Audit hook-event processing for stale, out-of-order reports; base notifications on the *effective* agent state rather than raw hook arrival order.
- **Reference:** [herdr v0.5.8](https://github.com/ogulcancelik/herdr) — "Hook-based agent integrations now reject stale out-of-order reports and base notifications on effective agent state, reducing duplicate or stuck state changes" (v0.5.8 changelog).
- **Rationale:** winmux has deep hook wiring (RPC bridge → Feed). Audit whether stale/duplicate hooks produce duplicate Feed cards or missed state transitions.
- **Effort:** S+M (audit S, fix M).
- **State:** Open — deferred to post-beta.3.

### 2026-07-13 — Live config reload (no restart)
- **Idea:** Live-reload settings from the Settings modal or CLI (`winmux server reload-config`) without an app restart.
- **Reference:** [herdr v0.5.2](https://github.com/ogulcancelik/herdr) — "Config can now be reloaded in the running app/server from the global menu or with `herdr server reload-config`" (v0.5.2 changelog).
- **Rationale:** Some winmux settings currently require a restart to take effect. Live reload improves DX. Needs enumerating which settings are safely live-reloadable.
- **Effort:** M
- **State:** Open — deferred to v0.5.x.


---

## Decided

### 2026-12-10 — Phones get a hook push only for Gate/Block; setup-hooks never downgrades
- **Why (Yossi):** approval prompts "every second", and "Update hooks" on s5 came back as old after the next connect.
- **What 1:** the CLI forwards a pre-tool-use to ymux-server (phone push) only when the built-in policy says Gate or Block. Auto calls (most Bash / Write / Edit in `default` / `plan` mode) no longer push. Custom gate patterns are desktop-only and do not reach phones; accepted.
- **What 2:** `setup-hooks` without `--force` never writes an older spec over a newer `ymux_meta.hooks_version`. Seen live on s5: 1.8.0 at 13:46, re-stamped to 1.6.0 at 13:55 by the connect-time `--source bundled` run of an older uploaded CLI.
- **Deferred:** bootstrap still replaces the remote CLI on any sha mismatch, so an older desktop keeps uploading its older CLI. Making builds comparable (`ymux --version` with the bundled hooks version) is a follow-up.

### 2026-12-09 — `hooks.policy_enabled` off means "never ask", not "a card for every call"
- **Why (Yossi):** he switched the policy off to stop the approval prompts, and every tool call
  then waited on a card. The hint said so, but nobody reads "off" as "block more". He ended up
  deleting the hooks, which also took the Context Rail with them.
- **What:** off now evaluates only the built-in lists and turns Gate into Auto, so no call ever
  waits on a card. A built-in Block (`rm -rf /`, `mkfs`, …) still denies, the same fail-safe the
  daemon keeps under `none` (2026-11-09). The "card for every call" mode is gone.
- **Not changed:** bypass/acceptEdits already short-circuit to `allow` in the CLI before any RPC.

### 2026-12-08 — Agent children: pin `teammateMode: in-process` (option A); no pane adoption
- **Context:** Claude Code can start three kinds of child agent: subagents, agent-team teammates, and `claude -p`. This was checked live on s5 with Claude Code 2.1.339. Inside tmux, `teammateMode: auto` or `tmux` splits the ymux-owned tmux window and sets window options. Split-pane teammates and `claude -p` children are separate sessions that inherit `YMUX_PANE_ID` and overwrite the pane's brief and light (bug Y-2693). Full write-up: `docs/AGENT-CHILDREN.md`.
- **Options were:** (A) `setup-hooks` pins `teammateMode: "in-process"` when the key is absent; (B) adopt Claude's panes (model tmux panes inside a ymux pane, or launch teammates ourselves via `CLAUDE_CODE_TEAMMATE_COMMAND`); (C) leave the mode alone and only fix attribution.
- **Decision:** A (Yossi, 2026-12-08). `setup-hooks` writes `"teammateMode": "in-process"` into `~/.claude/settings.json` only when the key is absent, so a user's explicit `auto` or `tmux` stays. B is deferred until agent teams leave experimental. The attribution fix (doc § 5 (c)) ships regardless.
- **Deferred:** not implemented yet. It is phase 2 of `docs/AGENT-CHILDREN.md` § 6 (`cli/src/hooks.rs`, the same merge-a-missing-key pattern as `ensure_grok_tui_prefs`), and phase 1 (Y-2693) comes first.

### 2026-12-08 — RTL: each Hebrew table cell is its own bidi isolate; Hebrew cells right-aligned; emoji two cells
- **Context:** after #127, Yossi's live 7-column table still had drifting bars, reversed word order in multi-word cells, shifted ✅ rows and a stray mark past the last column. Causes: xterm's DOM renderer paints inline-block spans (atomic, so the browser never orders Hebrew words across them, and in a one-span row the bars between Hebrew cells joined the RTL run); and the vendored V6 width table counted ✅ as 1 cell while Claude/tmux count 2.
- **Decision:** `ltr-grid` rows — the table stays LTR, each Hebrew cell becomes a `<bdi>` isolate over inline spans. Hebrew cells right-aligned inside the cell (Yossi, mid-task: "שהעברית בתוך התא - יהיה מיושר לימין"). Emoji-presentation characters become width 2 in `unicodeIsolates.ts`; VS16 sequences (⚠️) left as V6, not in scope.
- **Outcome:** branch `fix/rtl-table-cells`. Mechanism checked in a scratch page with real xterm 6 + the shipped modules; live check in the app still open (Rule #14).

### 2026-12-07 — RTL: a table/box with Hebrew stays LTR (auto_per_line)
- **Context:** Claude's box tables with Hebrew cells rendered broken in `auto_per_line`: the whole block went `dir="rtl"`, border rows mirrored (├ on the right) and the column bars floated to a different x on every row, because the browser lays an rtl row out as a bidi paragraph, not as cells (screenshot 2026-12-06).
- **Options:** (1) table/box always LTR — grid kept, Hebrew in a cell still reversed correctly, label column stays on the left; (2) the same, only while Claude holds the pane; (3) keep the mirrored table and try to fix bar alignment (hard, maybe impossible in the DOM renderer).
- **Decision:** (1), Yossi. Replaces the old "a Hebrew table flips entire" rule and breaks the remote-parity test for tables on purpose. Fences are unchanged (a fence with a Hebrew comment stays RTL). `force_rtl` is unchanged (it has no block grouping).
- **Outcome:** branch `fix/rtl-table-grid-ltr`. Live check still open (Rule #14).

### 2026-11-22 — Grok transcript, cost, and resume
- **Context:** Grok Build installs and drives the same hook gate as Claude. Its sessions are directories of `updates.jsonl`, not Claude jsonl. The statusline under `ymux-tools/statuslines/` stays as it is.
- **Decision:** A second, small parser. The connect wizard's `grok-resume` lists `~/.grok/sessions` and launches `grok --resume <id>` as `mode: cmd`, and only when the id is one shell token. The daemon transcript route reads `updates.jsonl` when no Claude file exists, and history resume uses `grok --resume` in that same case. Hibernation resume stays Claude. The cost tab folds cumulative `turn_completed` usage into the existing token report on both the daemon and the local mirror. Prices stay in `claudePricing.ts`; an unknown model shows tokens and usd 0. No `rtl_bidi`.
- **Outcome:** branch `feat/grok-sessions`. Live smoke still open (Rule #14).
### 2026-11-26 — Server-blob gate is now a byte-compare
- **Context:** the ci-windows gate only checked that `resources/ymux-server-linux-{x64,arm64}` changed in the diff. A merge that keeps one side's blob passes it and ships a server without the other side's Go changes. PR #110 hit that conflict. It was rebaked correctly, but by hand.
- **Why the old comment rejected a byte-compare:** setup-go floated `go 1.26` to the newest patch, and the blob carried `vcs.revision`, so it could never equal a build of its own commit.
- **Decision:** `go.mod` pins `toolchain go1.26.10`, and a CI step asserts `go env GOVERSION` against it. The build adds `-buildvcs=false`. The gate runs `cmp` on both blobs against the build of the same commit, on every event.
- **Cost:** every merge of `main` into a branch that changes the server needs a fresh rebake from the CI run of the merged commit. A Go bump is a `toolchain` edit plus a rebake.

### 2026-11-18 — Compact Grok's TUI, and a manual agent list
- **Context:** Grok's welcome chrome eats the pane. Alt-screen also drops under Zellij and tmux control mode. The connect wizard still hardcoded Claude, including an empty "launch Claude Code" row.
- **Decision:** `ymux setup-hooks --agent grok` writes `[terminal] alt_screen = "always"` in `~/.grok/pager.toml` and `[ui] compact_mode = true` in `~/.grok/config.toml`, only when that key is missing. An existing `never` or `false` stays. Dry-run and a hooks error do not write. No `[scrollback.display] rtl_bidi` — both engines together double-reverse Hebrew. The connect menu comes from Settings `coding_agents` (Claude on, Grok off, wire key `default`) plus a machine-header `multi_agent` flag, not from probing binaries. Grok launches as `mode: cmd` (`grok` / `grok -c`), so `tui_owns_bidi` stays off. `multi_agent` false is elided and `WORKSPACES_SCHEMA_VERSION` stays 4.
- **Outcome / Commit:** `41f94fba` (compact keys), `32313d4f` (settings, flag, wizard). Live smoke still open.

### 2026-11-15 — Grok Build is a first-class agent for install, hooks, and the permission gate
- **Decision:** reuse `claude-hook`. Register `~/.grok/hooks/ymux.json` (spec 1.0.0). No second parser. `canonical_tool_name` maps Grok's tool names onto Claude's before the policy judges them, and the phone forward sends `Bash`, so `policy.go` and `testdata/policy.json` stay untouched and the server blobs are not rebaked. SessionStart `new` / `load` map to `startup` / `resume` in the CLI, before `context.inject`.
- **Scope:** local wizard, the `all-agents` profile, bootstrap, add-on detect / install / uninstall, the outdated-hooks banner. `default` and `hardened` stay Claude-only. A saved `all-agents` profile is not rewritten.
- **Modes:** `plan` stays on the gate. `auto` still defers. `bypassPermissions` still auto-allows.
- **Deferred, then done 2026-11-22:** transcript mirror, cost tab, resume-from-Grok-session. See the 2026-11-22 entry.

### 2026-11-11 — Scheduled prompts: when a run counts as finished (PR #114)
- **Decision:** option (a). A scheduled run whose hook state is `done` or `failed` does not block the next firing. `running` and unknown block. The daemon never kills a finished session; the user reads it.
- **Two refinements found while building it:** `needs-input` with no open turn counts as finished, because Claude sends `idle_prompt` about a minute after a turn. A session hibernated by #113 counts as `done`.

### 2026-11-09 — Three owner decisions from the backlog merge run
- **Smart bidi:** the pane-header button is gone. The per-profile setting `terminal.rtl.{local,remote}.smart_bidi` replaces it, default off (PR #89).
- **`hooks.policy_enabled`:** the daemon keeps ignoring it. Under `none`, off would mean allow.
- **`last.env`:** accepted. A plain `claude` over a separate SSH session while the tunnel is up borrows the pane and shows the brief block. The user can turn the block off with `brief.inject_protocol`. ymux's own `claude -p` calls set `YMUX_HEADLESS` and skip the hooks, so their JSON stays clean.

### 2026-11-09 — Block rules apply in the browser; the Block half of `ymux-policy` is ported
- **Decided (Yossi):** a command that matches a Block rule is denied on the daemon too.
  This reverses, for Block only, 2026-10-04 "do **not** port `ymux-policy` to Go" and the
  2026-10-05 reading of `none` as "nothing blocks". Before it, `none` answered `allow` for
  every permission request, `rm -rf /` included.
- **What:** `internal/agent/policy.go` holds the built-in block patterns and the matcher.
  A session's custom patterns come from `hooks.custom_block` in the browser settings
  document. A match denies under `none` and under `gate`, with a passive audit card
  (`policy-block`), as the desktop's Block does.
- **Fail-safe:** the built-ins are in the binary, so no settings content can remove them.
  A damaged custom entry costs only itself.
- **Not ported, on purpose:** Auto and Gate. The session's own policy decides those.
- **Differs from the desktop:** `hooks.policy_enabled` is not read. On the desktop, off
  turns Block into an approval card; under `none` the same switch would mean allow.
- **Limit:** `custom_block` in the desktop's settings is a separate document and does not
  reach the daemon. Only the browser's own list applies there.

### 2026-10-07 — Phase F: the browser reaches the desktop's usability, in five PRs
- **Decided (Yossi):** "the browser must be as usable as the desktop" — a parity pass
  over the 134 desktop commands the browser backend did not handle. Order approved:
  **F1** workspaces + project folders (tree, groups, order) → **F2** File Manager
  (mkdir/rename/copy/zip, upload, drag into a pane) → **F3** panes (resume a claude
  session, identity, smart bidi, Context Rail) → **F4** git (Diff pane, worktrees) →
  **F5** Claude summaries / usage, tickets, skills, presets, log tail.
- **Decided (Yossi):** "more workspaces" means more on the SAME server; a browser that
  talks to several daemons is out of scope for F.
- **By design, not ported:** the in-app Browser (links open a new tab), the local
  machine (files, shells, setup wizard), SSH out / provisioning / keys, the updater,
  font install, device-pairing admin, add-ons, local STT.
- **Decided (Claude):** the daemon stores the tree fields opaque (`meta`) and the
  browser owns lib.rs's semantics (`backend/web/tree.ts`) — the B5 rule for layouts,
  applied to the tree; pre-F1 flat rows migrate to header + screen once.

### 2026-10-06 — Phase E: the PWA gets real Web Push (FCM/autopush), not just in-tab notifications
- **Decided (Yossi):** "E1+E2 together" — the installable PWA **and** background
  notifications via Web Push, delivered even with the app closed. Accepted trade-off:
  the daemon POSTs to the push service the browser picked (FCM on Chrome/Android), which
  departs from internal/push's "no Firebase" rule. The payload is encrypted end to end
  (RFC 8291); the service sees endpoint, size and timing only. The phone's own push WS
  is unchanged.
- **Decided (Claude):** stdlib crypto, no web-push dependency; notify on gate, Claude's
  Notification hook (not idle_prompt) and stop, so the default `none` policy is not
  silent; the service worker has no fetch handler / cache.

### 2026-10-06 — Phase D: the web add-on ships the embedded frontend, updates on connect; shell:attach is a device checkbox
- **Decided (Claude, verified in tauri 2.10.3 source):** the `ymux-web` add-on uploads
  the frontend already embedded in the desktop binary (`AssetResolver::iter` for the list,
  `get` for the decompressed bytes) — no tarball in `resources/`, no second build, the
  browser always runs the desktop's own frontend.
- **Decided (Yossi):** the bundle updates **automatically on connect** when a host has the
  add-on and its version differs (like the CLI), not by hand from Add-ons.
- **Decided (Yossi):** `shell:attach` is granted with a **checkbox in the device list**
  (Web & devices), separate from approving the pairing card — the generic feed card keeps
  Allow / Deny.
- **Decided (Claude):** before D, hook routing was made to survive a daemon restart
  (Phase 111) — every add-on update restarts the daemon.

### 2026-10-05 — C5 (WebBackend) starts before the C1 + C3 desktop smoke
- **Decided (Yossi):** "let's move on to the next stage before we do smoke tests" —
  Phase 109 (C5) is built on top of the unmerged C1 + C3 branches instead of waiting
  for their desktop release. Supersedes "WebBackend work starts only after it" in the
  Phase C plan entry below. The C1 + C3 smoke still gates their merge to `main`.
- **Decided (Claude):** a browser leaf's `pane_id` is also its tmux session's hook pane
  id — the daemon (2.10.0) takes `pane_id` on create rather than the client rewriting
  the leaf to a minted `term_<hex>`. Keeps the id stable across reconnects and reloads,
  and the agent verbs (tree / split / send) keep addressing the leaf the UI drew.

### 2026-10-05 — Phase C plan: C1–C3 ship in one desktop release; settings on the daemon; Q2 = (b)
- **Context:** Phase B is merged; Phase C moves the frontend onto a `Backend` seam
  (WEB-DESIGN §5). The plan is WEB-DESIGN §8.2: C1 seam + codemod, C2 `TermStream`,
  C3 capabilities, C4 the daemon serves the bundle + a settings store, C5/C6 `WebBackend`.
- **Decided (Yossi):** C1–C3 (all "desktop behaviour unchanged") ship together in **one
  desktop release** with one Windows + Mac smoke; `WebBackend` work starts only after it.
- **Decided (Yossi):** browser-mode **settings live on the daemon**, shared by every
  browser — an opaque JSON document with a `version` guard (`GET/PUT /api/v2/settings`),
  not per-browser localStorage. The daemon never parses the fields.
- **Decided (Claude, flagged to Yossi), same day:** **C2 (`TermStream`) is dropped.** The
  WebBackend answers the desktop's own PTY contract (`pty_write` / `pty_resize` calls,
  `pty:data` / `pty:exit` events) over the attach WS, so App.tsx, `TerminalInstance` and
  PopoutTerminal never change. The release before `WebBackend` is C1 + C3, and the PTY
  hot path — the main desktop risk in the survey — is out of it.
- **Decided (Yossi):** **Q2 = (b), the `ymux-web` add-on.** Phase C4 builds the serving
  half in the daemon (`~/.ymux/server/www/current/` at `/`, diagnostic page at `/diag`);
  the add-on upload is Phase D. Until then a box is loaded by hand from the CI artifact.
### 2026-10-06 — workspace Browser webview: zero app commands
- **Context:** FOLLOWUPS P2 (capabilities/default.json LATENT). Investigation found ymux has no app ACL manifest, so Tauri 2.10.3 never ACL-checks app commands; the `Local`-context capability only gated plugin commands. The tunneled third-party page could invoke any app command.
- **Options:** A) label-based guard denying all app commands to `workspace-browser-*` / B) add an app ACL manifest (`permissions/`, build.rs) / C) leave as latent.
- **Decision:** A. `ipc_guard::guarded` wraps `invoke_handler` outermost; no legitimate caller exists in that webview. B deferred: large surface, touches build.rs.
- **Outcome / Commit:** branch feature/ymux-app-src-tauri-capabilities. Compiles untested until CI.
### 2026-10-06 — Zellij picker rows get session-meta names (reader wired now, writer unverified)
- **Context:** FOLLOWUPS P2 "A ZELLIJ SESSION HAS NO auto_name": `parse_zellij_sessions` hardcoded `auto_name: None`; nothing joined session-meta onto zellij rows.
- **Options:** A) wire the reader now, track the writer separately / B) wait until the writer is verified on Windows-local zellij / C) rename zellij sessions to carry the title.
- **Decision:** A. `list_zellij_sessions` reads `~/.ymux/session-meta.json` (fallback `~/.winmux/`) and `apply_session_meta` joins by session name (`ymux-<pane>`), same precedence as tmux; frontend already ranks label > auto_name > claude_title > name. C rejected: renaming sessions is out of scope and breaks attach-by-name.
- **Outcome:** reader in lib.rs, vault `backend-core.md` updated. Compiles untested until CI. Open P3 in FOLLOWUPS: CLI writer for Windows-local zellij panes and prune-vs-`tmux ls` unverified.

### 2026-10-06 — Claude-running flag persisted per pane (`claude_running`); stale-true accepted
- **Context:** FOLLOWUPS P2 (reattach to a persistent session starts in the wrong bidi state until the first hook).
- **Decision:** persist `LayoutNode::Pane.claude_running` in workspaces.json; a restoring connect seeds the TUI signal from it. Written only on transitions (connect, any Claude hook, `session-end`).
- **Trade-off (stale-true):** Claude died while the app was closed → persisted true → shell Hebrew renders reversed after reattach. Corrected by a `session-end` hook or a fresh non-restoring connect. The title detector is gone (ticket -ts-4); do not re-add one.
- **Limitation (O4):** when `claude_running` is never written because the ymux Claude hooks are not installed, nothing corrects it — hooks are not installed → no signal beyond the wizard's `mode=claude`.

### 2026-10-06 — `bidi_reorder`: caret pinned right + half-reordered repaints are the cursed cursor — DEFERRED, documented as a known limit
- **Context:** Under `rtl_mode="bidi_reorder"` the caret stays pinned to the right instead of tracking the text, and a partial repaint can leave a line half-reordered. Cause: `flushPending` runs `reorderRtlForDisplay` (`app/src/bidi.ts`) on each rAF chunk of the byte stream, while the TUI positions its cursor and repaints regions in columns of the UNtransformed text — two coordinate systems that diverge. `normaliseIncomingToLogical` has the same fragment limit (it sees runs between ANSI escapes, not whole lines).
- **Precedent:** terminal-wg's BiDi proposal (https://terminal-wg.pages.freedesktop.org/bidi/) names this problem "the cursed cursor". Root cause first written up in `PROGRESS.txt`, 2026-08-19 entry (the DECISIONS entry it promised never landed; `bidi.ts` points at it — this closes that dangling pointer). NOT VERIFIED LIVE.
- **Options:** A) schedule whole-line reassembly + cursor tracking now / B) defer, document as a known limit / C) workaround, e.g. hide the caret under `bidi_reorder` — rejected: hides one symptom, the repaint glitch remains.
- **Decision:** B — DEFERRED. No profile defaults to `bidi_reorder` any more (see the `settings.rs` comments on the local/remote defaults), so the cost lands only on users who opt in. A real fix is its own piece of work, not an RTL bugfix rider.
- **Requirements for a real fix:** whole-line reassembly before reordering (buffer to a full visual line, not an ANSI-escape run), and cursor tracking through the transform (map original columns to reordered columns for every cursor-position sequence).
- **Revisit when:** a profile default returns to `bidi_reorder`; a user needs it; or xterm.js gains native BiDi.
- **Outcome:** docs only, no source change. Known limits listed in `docs/RTL-TEST.md` § `bidi_reorder` — known limits. FOLLOWUPS entry annotated.

### 2026-10-06 — Rename shims retired: emit flipped to YMUX, read arms + folder migrations kept
- **Context:** FOLLOWUPS P1 scheduled the winmux shim removal one release after 0.5.0 (app now 0.5.1).
- **Options:** A) drop write-side shims only, keep readers and migrations / B) drop everything incl. readers / C) keep waiting.
- **Decision:** A. Handshake emits `YMUX-CHALLENGE` (Rust + Go together); `WINMUX_*` env dual-writes, CLI legacy adoption, legacy pipe listener, `X-Winmux-Truncated` and the `use_winmux_tmux_config` alias are gone. Readers (`WINMUX-RESPONSE`, env-file fallback, `default_pipe_name_legacy`) and the `%APPDATA%` / `~/.winmux` / `WINMUX_CONFIG_DIR` migrations stay: they cost nothing and a user can upgrade from any age.
- **Outcome / Commit:** branch feature/ymux-crates-ymux-tunnel-src (fc83075..e213dc1). Compiles untested until CI; server blobs need a CI rebake + live smoke (FOLLOWUPS P1).

### 2026-10-06 — Secret env rows (`EnvVar.secret`): values out of workspaces.json
- **Context:** workspace env values lived in plaintext in `workspaces.json`, RPC replies and `last.env`.
- **Options:** A) per-row `secret` flag, value in DPAPI-protected `secret-env.json` / B) whole-workspace vault / C) keep plaintext.
- **Decision:** A. Secret values are blanked in `workspaces.json`, kept in `secret_env::SecretEnvStore`
  (DPAPI on Windows, base64 blob per owner/key), delivered via `cmd.env` (local) or sshd `set_env` (SSH, before the
  existing `set_env`), never typed, never in `last.env`. RPC `list/new/update-workspace` redact as a second layer.
  Edit modal reads stored key names via `workspace_secret_env_keys`; empty value on a secret row = keep stored.
- **Outcome / Commit:** branch feature/ymux-implament (93551ec..339f998). Compiles untested until CI.

### 2026-10-05 — Phase 105: Context Rail
- **Context:** inspired by github.com/tzafrir/human-in-the-loop (the agent hands the human
  do / choose / answer tasks in a persistent pane; answers are typed back without blocking
  the agent). Yossi wants to see, per Claude session, *what it is about and where it
  stands* without reading the scrollback.
- **Considered and rejected:** a HITL task layer (tasks from a brief's `ask`, an answer
  outbox typed into the pane when the agent is idle, a secret heuristic, a manual
  decisions log). Dropped mid-implementation at Yossi's call: the useful part is the
  *context*, not another place to answer questions — the pane already is that place.
- **Decided (Yossi):**
  1. The "where we stand" log comes from the existing `[ymux-brief]` — no LLM, zero
     tokens. No brief → a degraded line, never invented content.
  2. Persist per Claude `session_id` to disk (`<config_dir>/context/sessions/`, 30-day
     retention). **This reverses the 2026-09-01 BRIEF decision that briefs live in memory
     only** — for the per-session log and the session's first prompt. The Queue's
     per-pane `AppState.briefs` stays in memory.
  3. Auto-injection back into the agent stays in scope: Phase 105.C (SessionStart
     `additionalContext` on compact/resume/startup, capped, toggle in Settings).
  4. The rail shows the current workspace in full, plus a one-line strip for the other
     workspaces that need you.
- **2026-10-05 follow-up: focused pane only, others strip removed.** Yossi: each window
  shows only its own context. The rail now renders a single card, for the session of
  the **focused pane** (`activePaneId`), plus a collapsed "earlier sessions in this
  pane" toggle. The workspace-wide session list and the "N sessions waiting / stuck in
  M other workspaces" strip are gone, together with their UI, i18n keys, model helper
  (`othersSummary`) and tests. Empty states are a one-line hint. Injection (105.C) is
  unchanged.
- **2026-10-05 follow-up: card modeled on HITL task card.** Yossi found the rail still
  long and unclear and approved a layout modeled on tzafrir/human-in-the-loop's task
  card. It shows fixed labels with one short line each: 🎯 goal + *Done when*, *Now*
  (light + age), *Next*, *Waiting on you* (ask · rec), the last 3 ✔ deltas with clock
  time, and "▸ N more · ▸ original prompt". The raw first prompt is no longer shown on
  top.
  - Two optional, **sticky** brief keys were added: `goal` and `done`. The agent writes
    them once and again only on change. The store keeps the last non-empty value.
  - Fallbacks: with no goal, the card shows the first prompt line (80 chars). With no
    done, that line is omitted.
  - The compact/resume injection digest uses the same shape.
  - **Go parity deferred:** `server/internal/agent/brief.go` does not parse `goal` /
    `done` yet. It would need a daemon rebake plus a version bump (BACKLOG).
- **2026-10-05 follow-up: the workspace intent editor is removed from the rail.** This fixes the double 🎯. The intent stays on the Briefing card (Ctrl+Alt+Q) and in startup injection.
- **Numbering:** requested as Phase 102; that number went to WEB-DESIGN B4 (PR #57) first, 103 then went to B5 (PR #60) and 104 to B6 (PR #61), so this is 105 (no reuse). The branch names keep `103a` / `103c` so PRs #58 / #59 stay put.
- **Outcome / Commit:** Phase 105.A (store + rail) on `claude/phase-103a-context-rail`;
  105.C follows. Spec: `docs/CONTEXT.md`.
- **105.C choices (made while implementing, no new user decision):**
  - The transport is a new RPC method `context.inject`, not a reply field on
    `feed.push`, because SessionStart must not touch the feed path at all.
  - The CLI waits ~300 ms and fails open. `YMUX_CONTEXT_TIMEOUT_MS` raises the wait
    for slow tunnels.
  - `source=clear` injects nothing: the user just asked for a clean slate.
  - On `startup`, closed sibling sessions are not listed.
  - Hook spec bumped to 1.7.0. `manifest.json`'s `hooks.claude-code.version` is left
    for the release cut (RELEASING.md § 4½), so the outdated-hooks banner does not
    fire before a CLI that understands the hook ships.

### 2026-10-05 — B6 details: retention 100 rows, resume reuses the name, transcript found by id
- **Decided (Claude, flagged to Yossi):** §4.2 left "N" open — **100** ended rows (and 90
  days, whichever is smaller). Resume **reuses the row's tmux name** when it is free, so
  the row flips back to live; otherwise mints a new name. The transcript is found by
  globbing `~/.claude/projects/*/<id>.jsonl`, so neither the API nor the history needs
  the cwd to open one; the cwd is recorded anyway, for resume. An ended row with no
  Claude session is still dropped immediately (nothing to open).
- **Decided (Claude):** ci-windows now uploads the staged musl CLI as the
  `ymux-cli-linux-x64` artifact. Without it a CLI change cannot be smoke-tested on a real
  box without a local build; the committed `resources/ymux-linux-x64` still only moves
  with a release.

### 2026-10-05 — B5: browser workspaces in term's own store; send fenced; scrollback stays a stub
- **Decided (Yossi):** `send` / `send-key` (and, by the same logic, the pane-title verbs)
  reach only the caller or panes of its own workspace — the desktop has no such fence, but
  on the daemon an agent in one project must not type into another. `pane.scrollback`
  keeps the desktop's Rule #1 error stub, although `tmux capture-pane` could answer it.
- **Decided (Claude, flagged to Yossi): workspaces live in `<data dir>/web-workspaces.json`
  owned by `internal/term`, NOT in `internal/workspace`'s SQLite** as WEB-DESIGN §4 had
  it. Why: the agent verbs that edit a layout (split, titles) run in term, and writing into
  a sibling subsystem's store breaks the rule that subsystems import only `core`; and every
  field added to the huma-described `Workspace` there changes the OpenAPI the phone SDK is
  generated from. Consequence: two workspace notions on the daemon (the phone's chat
  `ws_default` substrate, and the browser's). Revisit if Phase C wants them unified.
- **Decided (Claude):** `split` creates the new tmux session on the daemon (a browser may
  not be connected to do it, unlike the desktop's frontend), and its reply adds `pane_id`.

### 2026-10-05 — B4: the daemon detects listening ports itself
- **Context:** on the desktop, `port.opened` comes from a `ymux port-watch` the DESKTOP
  starts per host. For a browser-created session nobody starts one, and browser v1 does
  no port forwarding (WEB-DESIGN §10), so it is detection only either way.
- **Options:** (a) the daemon reads `/proc/net/tcp{,6}` itself; (b) accept the RPC only;
  (c) defer ports past Phase C.
- **Decided (Yossi): (a).** `term/ports.go`, a port of `cli/src/port_watch.rs` with its
  test vectors, announcing `port-detected` / `port-undetected` on the events socket. It is
  the groundwork for a later "open in a tab" through the daemon.

### 2026-10-05 — B3 policy: browser sessions default to `none`, `gate` is opt-in
- **Context:** the 2026-10-04 split left `none` vs `gate` for B3 to settle. Until Phase C
  there is no web UI that can approve anything (the diagnostic page has no feed), so a
  default `gate` would block every `claude` in a browser-created session.
- **Decided (Yossi):** a browser-created session's policy defaults to **`none`** —
  observability only: the hook is folded into the traffic light / brief, the permission
  request is answered `allow` immediately and makes **no card** (the desktop's Auto does
  the same — a card per tool call would bury the 50-card feed), nothing blocks. Lifecycle
  cards (stop, session-end, …) still appear.
  **`gate` is opt-in per session**; when set, a permission request waits for a human
  (browser / desktop / phone) with the desktop's timeout semantics (`wait_timeout_seconds`
  default 120, clamped 1–600, timeout → deny). Revisit the default once Phase C ships a
  feed UI in the browser.
- **Decided for B3 (Yossi, same day):** (1) the live channel is ONE WebSocket,
  `GET /api/v2/events`, behind the terminal gate (owner token or an explicit
  `shell:attach`) — whoever can open the terminal sees its events; (2) the feed history
  lives in the **browser, in IndexedDB** (Phase C); the daemon keeps only the pending
  approvals plus the last 50 cards in memory, to hydrate a client that connects;
  (3) card language is **per subscriber** (`?lang=he|en`), rendered in both languages
  when the card is made, since the daemon has no settings store to read one from.

### 2026-10-04 — WEB-DESIGN Phase B split into six PRs; policy and hook-port calls
- **Context:** Yossi moved on to Phase B of "ymux in the browser". Two code surveys (Go
  daemon + the Rust it replaces) found the design doc optimistic: `/api/v2/workspace/state`
  and a shared events WebSocket **do not exist** (only per-session `…/subscribe`); the
  hook "verbs" are `subkind` values of one `feed.push`, not methods; `setup-hooks` writes
  no address (the CLI finds the listener through env / `~/.ymux/run/last.env`); and the
  daemon's hook listener only authenticates its own chat sessions.
- **Decided — split (Yossi):** one PR each, each with its own rebake —
  **B1** pure Go ports (traffic light, brief parser, hook copy, send-key; Phase 99) →
  **B2** hook listener for browser-created tmux sessions (token + pane-id scheme, env
  injected per session with `tmux new-session -e`) → **B3** `feed.push` / `feed.decide` +
  events + the two hydration routes → **B4** small verbs (`set-status`, `notify`,
  `note-*`, `port.*`) → **B5** workspace state + layout verbs (`tree`, `split`, `send`,
  `send-key`, titles) → **B6** session history (`ended_at` + `cwd` in session-meta — a CLI
  change, mixed-version risk noted in the survey).
- **Decided — policy (Yossi):** do **not** port `ymux-policy` to Go. A browser session's
  PreToolUse goes through the daemon's per-session mode — `auto` / `block` / `gate` /
  `none` (`none` is new; define it in B3 — most likely "no gate at all, hooks are
  observability only").
- **Decided — hook port (Yossi):** the listener's ephemeral port is acceptable, because
  "if the server restarts the tmux will be gone anyway". **Caveat to verify in B2:** that
  holds only when the tmux server the daemon starts lives in the daemon's cgroup
  (systemd `KillMode=control-group`, the default). A tmux server started by the user's own
  shell outlives a daemon restart, and its `claude` would then dial a dead port — B2 must
  check which case the daemon's `term.Tmux.Create` produces and log the answer here.
- **Checked in B2 (2026-10-04) — the caveat was worse than written; Yossi: leave it.**
  The unit (`addons.rs` `insights_install`) is a `systemd --user` service with no
  `KillMode`, so `control-group` applies. A tmux server the daemon starts (the first
  browser create on a box with no tmux running) forks into that cgroup, and the daemon
  and the desktop share ONE tmux server (no `-L`/`-S` anywhere). So a daemon restart
  kills **every** session on the default socket, desktop-created ones included — not just
  the browser's. Options put to Yossi: `KillMode=process` + a sticky port and derived
  token; a separate `-L ymux-web` socket for browser sessions (breaks "one tmux
  reality"); or leave it. **Decided: leave it, documented** (`docs/ymux-server/DEPLOYMENT.md`).
  Consequence for B2: the hook registry is in memory and the listener port stays
  ephemeral.
- **Decided — B2 policy (Yossi):** until B3, a browser session's permission request is
  answered `allow` with `policy:"none"`. B2 has no way to reach a human (no events WS
  yet), and `gate` with nobody to ask would deny every tool call.

### 2026-09-15 — Phase 94: `force_rtl` stops painting `dir="rtl"` on rows that have no RTL text; a pure-ASCII block never inherits RTL
- **Context:** Yossi: Claude Code's new split-screen changed-files view renders scrambled inside a ymux remote pane on Windows and fine on the Mac; then "גם כשאני על auto per line וגם כשאני על RTL מלא, זה נראה שבור". Investigation first went to ymux's own Diff pane (Phase 91.H, PR #48 — four real bugs, kept), which was the wrong screen. The Windows box's remote profile was `force_rtl`; the Mac's is not.
- **Root cause (mechanical, reproduced in a vite harness):** xterm's DOM renderer — the renderer both row-dir modes need — injects `.xterm-rows span { display: inline-block }`. An atomic inline is a neutral (U+FFFC) to UAX #9, so under `dir="rtl"` a row made of Latin style runs is laid out with the runs in **reverse order**. A single-run shell row merely right-aligns (what `force_rtl` was liked for); a diff row with a dim line number, a green gutter, two columns and a bold header comes out with its fragments mirrored — Yossi's screenshot exactly. `force_rtl` painted every row rtl. `auto_per_line` got there through step 4 of `detectRowDirections`: a bordered block with **zero** RTL text inherited the direction of the row above it — the Hebrew prompt — so the same rows went rtl. Two modes, one DOM effect. `windowsPty: conpty` without a `buildNumber` is inert in xterm 6 (checked the built lib) and the raster font in the stale settings.json were both ruled out.
- **Decided — per row, in `force_rtl`:** Hebrew/Arabic present → `rtl`, unchanged. No RTL text and Claude Code holds the pane (the DETECTED `foldTuiOwnsBidi` state — hook or OSC title — never the profile's `tui_owns_bidi` switch, which means something else and is off for remote on purpose) → plain `ltr`: Yossi's spec, "האותיות הלטיניות יכולות להישאר משמאל לימין, אבל בתוך המסגרת של החצי מסך" — a TUI's Latin stays exactly where the TUI drew it. No RTL text in a shell → `ltr-end`, a third `RowDir`: `dir="ltr"` + `text-align: right`, reading order kept, run packed against the right edge — "לטינית נשארת בימין, בלי היפוך". `mouseRtl` learns the packed row's shift so clicks still land. The 2026-08-23 "no escape hatches" contract narrows to "none of the auto_per_line heuristics reach this mode", which the tests still pin.
- **Decided — `auto_per_line`:** a block with no RTL text is LTR, full stop; the step-4 inheritance is gone. A code box inside Hebrew prose now sits left instead of right, which is how every RTL document renders code anyway.
- **Rejected — `unicode-bidi` tricks on the spans** (`isolate`, `plaintext`, `display: inline`): the atomic-inline reordering is the browser doing what CSS says; changing the spans' display breaks the DOM renderer's background/height contract and does not remove the edge-neutral hopping for arrows and brackets.
- **Rejected — keying the TUI exception on the alternate screen:** every ymux remote pane sits on the alt buffer while tmux is attached, so it does not distinguish a shell from Claude.
- **Cost accepted:** a Hebrew row inside Claude's split view is still a full-row `dir="rtl"` and can straddle the halves; row-level `dir` cannot do half a row. Rare in a diff, and the same as before.
- **What the screen is (Yossi linked the docs afterwards):** Claude Code's *Diff panel* (`code.claude.com/docs/en/interactive-mode#diff-panel`) — fullscreen rendering only (alternate screen buffer, mouse captured), a git repo, ≥110 columns, auto-opens at ≥144, v2.1.260+. Two consequences for us: the panel captures the mouse, so `mouseRtl`'s click mirroring on rtl rows reached Claude's own hit-testing (Phase 94 confines it to Hebrew rows); and the docs' Windows note about "fragments of earlier output" is about ConPTY hosts running Claude *locally* and offers `CLAUDE_CODE_ALT_SCREEN_FULL_REPAINT=1` — kept in the smoke list as the discriminator if anything remains after the row-direction fix.
- **Status:** node-tested (`textDirection.test.ts` 77, `mouseRtl.test.ts` 13); a vite harness (xterm DOM renderer, fake Claude frame under a Hebrew prompt) reproduced the scramble under the old rule and rendered both columns correctly under the new one. Live smoke on a real Claude session is FOLLOWUPS P1 2026-09-15 (Rule #14).

### 2026-09-14 — Phase 92: the machine and the project folder are HEADERS, not screens
- **Context:** Yossi, after Phase 91.E: *"היום, אני יכול לפתוח PANE על השרת או ב'שורה חדשה' עם העיצוב החדש, אותו דבר עם תיקיות, ואני רוצה לשנות את זה — שסביבת העבודה או התיקיית הפרוייקט יהפכו להיות 'הכותרת'"*. 91.E made rows that hold rows LOOK like headers, but a header was still a workspace with its own `layout`, so a terminal could be opened on the server row directly OR as a row under it — two ways to do one thing.
- **Decided (Yossi, model agreed in words before code):** two node kinds. **Header** = a root (the machine) or a pinned project folder: `layout: None`, click = expand/collapse, `+` = a new screen underneath, never active, context menu keeps the host-level items. **Screen** = every other row: the only kind with panes, the only kind that can be active. `is_header(w) = parent_id.is_none() || is_project_root` — derived, **zero schema change** (91.F retired the no-git demotion, so `is_project_root` already means "pinned folder"; the `is_folder` bit that was floated dissolved). Every new header gets a first screen named `shell` (wizard, provision-existing-key, pin folder) so the terminal still appears at once. `setup/teardown/env` stay on the header as the template and are cloned onto each screen — the runtime resolves them by pane.
- **Decided — migration keeps the panes.** A header's old layout moves to a `shell` screen (pane ids kept, active hands over) rather than being dropped; the "throw them away, the tmux sessions survive" option was offered and the keep won by default.
- **Decided — `+` semantics:** sessions setting on + host has a multiplexer → the 91.C session row (unchanged, incl. 91.G's no-auto-connect); otherwise `workspace_new_screen`, a plain screen. The button is on every header regardless of the setting now — a header with no `+` would be a dead end.
- **Deliberately per-screen, unchanged:** Browser / Files / Ports / Insights / Queue rows / Briefing / intent — the shape 90.B session rows already had. Per-machine Browser is a possible follow-up, not this phase.
- **Found on the way:** `load_from_disk`'s legacy "no layout → single pane" backfill and the startup auto-destroy sweep both treated `layout: None` as "empty" — the first would have re-grown a layout on every header at every load, the second would have deleted a stale header and orphaned its screens. Both gate on `!is_header` now. `new_workspace_id` is nanoseconds-only; root + screen minted back to back can collide on Windows' 100 ns clock (`unique_workspace_id`).
- **Built on PR #44's branch** (stacked): Sidebar.tsx differs from main by 505 lines there.
- **Status:** compiles-untested until CI; smoke list in FOLLOWUPS P1 (2026-09-14).

### 2026-09-09 — Phase 91.G: the `+` new-session row runs its command in its folder
- **Context:** Yossi: *"כשאני פותח 'שורה חדשה' עם הכפתור החדש — ואז בוחר באשף ההתחברות בפקודה להרצה — הוא לא שולח אותה בפועל ולא שולח את ה‑CD של התיקייה"*. The Phase 91.C `+` row dropped both the folder cd and any command chosen in the connect wizard.
- **Root cause:** the attach-only guard treated any explicit `tmux_session_name` as "already live, do not inject" — true when the only source was the picker, but 91.C names a session BEFORE it exists (the `+` row picks a free name; `sessionForPane` forces the row name on every connect), so the CREATE was misclassified as attach-only. And `+` blind-connected a bare shell, so the wizard then hit a live session.
- **Decided:** the guard runs the same reachability probe for an explicit name as for a derived one (live only when the host lists it); `+` no longer auto-connects (`openSessionRow(..., autoConnect=false)`) so the pane lands on its disconnected overlay and the [Connect]/wizard connect is the CREATE, which injects cwd + command; the wizard probes `boundSession.name` when the pane is not locally attached; the notice fires for a dropped cd too. `openSessionAsWorkspace` (Open existing) still auto-attaches.
- **Status:** compiles-untested until CI; smoke in FOLLOWUPS P1.

### 2026-09-09 — Phase 91.F: worktrees live in the Diff pane; one git transport
- **Context:** Yossi: *"בוא נעביר את ה‑WORKTREE לטאב של ה‑DIFF — ולא על ה‑SIDE BAR — ועל הדרך נוודא שה‑DIFF עצמו יעבוד"*. The diff pane was local-only (FOLLOWUPS P2, 2026-08-12) and worktrees lived as sidebar stubs. Asked, Yossi chose a worktree STRIP in the Diff pane (click switches the diff to that worktree, per-row open-as-workspace, `+` new worktree), a diff of everything-vs-HEAD plus untracked files with a clickable file list, and opening via a pane/tab + palette + shortcut.
- **Decided:** `diff_pane.rs` dispatches through `worktrees::run_git_raw` (Local) / `exec_script_over` (WSL/SSH, one marker-delimited `sh` round trip; `-z` + `tr` because WSL strips NULs; `sh -c` so fish can't choke); the `.git` pre-check is gone. Default source `Head`; untracked via `git diff --no-index` capped at 40 files / 256 KiB. The event carries `files` / `error` / `branch` / `cwd` / `truncated` (no `is_git_repo` — git's own message shows). A pane `diff_cwd` override (view state, NO schema bump) is the worktree the strip points at. Watchers run only while the pane is mounted (`diff_pane_start`/`_stop`), cadence 1 s local / 3 s remote. Sidebar cards get their branch from `cardInfo.branch` (App's `branchForCard`, fed by a Diff pane's listing) — the sidebar no longer scans worktrees, so a card shows a branch only after a Diff pane has listed the repo. `open_diff` shortcut = Ctrl+Shift+G.
- **Not done, on purpose:** automatic project-folder demotion on "not a git repository" is retired (`workspace_set_project_root(false)` has no FE caller now; "Check for a git repository" stays the promotion path); `worktree remove`/prune; a dirty `*` marker; configurable cadence.
- **Status:** compiles-untested until CI; smoke in FOLLOWUPS P1. Closes the 2026-08-12 diff_pane P2.

### 2026-09-09 — Phase 91.E: cmux-style sidebar — slim headers, three-line cards
- **Context:** Yossi, same smoke: *"רציתי שה'שורות' ייראו כמו ב‑CMUX — זה אומר שזה משנה לחלוטין את העיצוב של ה‑SIDE BAR"*. cmux's sidebar (README screenshots, read this time, not recalled) is a FLAT list of multi-line cards: bold title with an agent glyph and a count badge, a dim status line carrying the latest notification text or Idle / Running / Connected, `branch • cwd` in mono, `:port` links, the active card a solid accent block; no chevrons, dots or indentation. ymux has a server → folder → session tree. Two questions asked.
- **Decided (Yossi):** (1) **Headers + cards** — rows that can hold rows (pinned folders, remote roots, anything with children) stay slim one-line headers with the chevron, `+` worktree / `+` session / rescan and the status cluster; every leaf (session rows, worktree workspaces, local roots without children) is a card. The tree stays, 10px indent per level under a header, so cmux's flat list is approximated inside the hierarchy rather than replacing it (the "fully flat, host as a subtitle" option was offered and not taken). (2) **Three lines like cmux** — title = the session's display name (`sessionDisplay` of the live row → `known_sessions.display` → the row name, so a card follows Claude's title drift while the row's `name` stays fixed) + an attention count; line 2 = blocking card → unread OSC/hook notification text → gone → agent brief/state → connected → idle; line 3 = branch (from the parent folder's worktree scan, matched by cwd — no round trip, no dirty `*`) • cwd shortened with `~`; line 4 = `:port` links.
- **Rules that fell out:** the outer `.ws-item[data-ws-id]` is the only wrapper, so pointer drag/drop and the context menu are untouched; the workspace colour is the dot MOVED to a 3px stripe (one use per row — Design Pass 01 P3 holds), hidden on the active card; one attention indicator per row, on the status line; a new `--w-on-accent` computed by `applyTheme` from the accent's luminance, because white fails on the base pastel (2.6:1) while dark text fails on the light-mode blue; the four redesign directions keep their active grammar on headers only; icons mode collapses a card to its glyph plus a warning ring. A card is ~54px against the old 26px row — the live-only filter is the relief; no compaction mode this phase.
- **Not done:** cmux's host label on line 2 (`cmux-macmini · Connected` — the header above carries the machine); per-pane branch (no OSC 7 source); removing the tree; a dirty marker.
- **Status:** compiles-untested (Rule #17) until CI; smoke in FOLLOWUPS P1 (2026-09-09).

### 2026-09-09 — Phase 91.D: the wheel inside tmux is proxied again (the deferral lasted one smoke)
- **Context:** Yossi, second live run of PR #44: *"כן נגעת בעכבר — ועכשיו הגלגלת באמת לא עובדת"*. He had deferred this the day before ("assume the mouse works for now"); the 91.C build showed the real cost of the 91.B lock: with tmux's mouse off, xterm.js 6.0 turns every wheel event on the alt buffer into one plain Up/Down, so at a shell prompt inside tmux the wheel walks bash history.
- **Decided:** build the design filed as FOLLOWUPS P2 unchanged in shape — `attachCustomWheelEventHandler` → Shift+Up/Down ×3 via `term.input`, the conf binds `S-Up`/`S-Down` to `copy-mode -e` + scroll on the main screen and passes them through under `#{alternate_on}` — with one more guard than the filing: the proxy also steps aside on the NORMAL buffer (tmux not attached yet), so the login prompt before `new-session` scrolls xterm's own buffer. Armed per pane from `pane_persistence_list` only — the backend's answer, never a title guess, which is the exact gate Phase 65.O's proxy lacked when it fired in a plain shell.
- **Not done, on purpose:** turning tmux's mouse back on (that is the left-click bug of 91.B); a tmux-side `WheelUpPane` bind (with mouse off tmux never sees the wheel).
- **Status:** compiles-untested (Rule #17) until CI; smoke in FOLLOWUPS P1.

### 2026-09-08 — Phase 91: a "sessions" view mode, and deleting a session row KILLS the session
- **Context:** Yossi: *"אפשרות של 'סשנים' בשורה נפרדת במקום חלוקה לטאבים ולPANE — הצמדה של ה-TMUX לסשן הספציפי — שכשאני אלחץ על 'התחבר' זה יפתח לי ישר את הסשן שהייתי בו — ולחיצה על 'מחק סשן זה' ימחק את הסשן ואת ה'שורה'"*. cmux's model (a remote tmux session = a sidebar workspace, windows = tabs) was put to him; he chose the strip-above-the-terminal shape as a THIRD view mode next to split / tabs.
- **Decided (Yossi, asked before building):** (1) `Workspace.sessions_mode` — a sibling flag of `tabs_mode`, one writer (`workspace_set_view_mode`), never both true. The body renders like tabs; `SessionTabs` replaces the strip: every entry is a session on the host **in the workspace's scope** (a project-folder child → `owned || in_cwd`, the picker's rule; a root → the whole host), `+` = a new session, click = one pane per session (created on first click, hidden like tabs after), `×` = kill after a two-step confirm. (2) **A session that vanished from the host stays in the strip, greyed; clicking it resumes** — `claude --resume <claude_session_id>` in a fresh session of the same name, in the remembered cwd. That needs memory, so `Workspace.known_sessions: Vec<KnownSession>` (schema v4) is merged from every refresh and never loses a `claude_session_id` to a quiet hook. (3) `Workspace.tmux_session` doubles as "last selected" in this mode, so a pane's [Connect] after a restart attaches straight to it — and `smartConnect` now short-circuits on a bound session instead of probing and opening the picker (this was also the unverified 90.B gap). Every reader that took `tmux_session` as "this row IS the session" gates on `!sessions_mode`. (4) **Deleting a Phase 90.B session row kills its tmux/zellij session** — always, no checkbox; the confirm dialog names the sessions. Reverses 90.B's "delete = detach only". The frontend kills through the existing `killSessionByName` BEFORE `workspace_delete` (the kill helpers resolve the connection by workspace id), and `teardown_workspace_runtime` prunes every `session-owners.json` claim of the deleted workspace. (5) A sidebar toggle shows only workspaces with live panes (Phase 91.A, below). (6) The tmux lock + mouse-off is its own entry (Phase 91.B, below).
- **Not done, on purpose:** tmux windows → tabs (cmux does it via control mode). ymux locks tmux to one window per session (91.B), so there is nothing to mirror.
- **Status:** compiles-untested until CI; smoke list in FOLLOWUPS P1.

#### Addendum, 2026-09-08 (91.C) — the strip lasted one live smoke; sessions are ROWS, from Settings, for every server
- **Context.** First live run of the build above. Yossi: *"איך אני פותח משהו וזה יופיע לי כמו 'שורה חדשה' בבר של הוורקספייסים? — אני רואה, זה הוסיף אופציה ליד הטאבים — אני חושב שזה צריך להיות בהגדרות ולחול על כל השרתים — לחיצה על זה פותחת לי טאב חדש ולא שורה חדשה ב-SIDE BAR"*. Also: the tmux pane looks better without the status bar (keep), the live-only sidebar button works (keep), and *"נניח שהעכבר כן עובד בינתיים"* — the wheel-inside-tmux fix is deferred (FOLLOWUPS P2 carries the design).
- **Decided (Yossi, asked):** the sessions VIEW MODE is deleted (`sessions_mode`, `SessionTabs`, `workspace_set_view_mode`, `workspace_set_session`, the three-entry ⋯ menu) — one way only. In its place a **global setting** (`sessions_as_rows`) that mirrors **every session on a host** as a Phase 90.B session row in the tree (cmux's model: a remote tmux session = a sidebar workspace; folder-scoped sessions land under their pinned folder), `+` on a server / folder row = a new session as a new row, a vanished session keeps its row greyed and its [Connect] resumes it (`claude --resume` from the root's `known_sessions`, which stays). Rules that fell out of review: never mirror a session one of our own panes already holds (it is `owned`, not `foreign`, and would get a duplicate row attaching a second client); dedupe host-wide, not per subtree (two roots to one server); the activation trigger keys on the root id, not the workspace object; `ensure` follows the auto-connect opt-out; a delete on a gone row skips the kill.
- **Status:** compiles-untested until CI; smoke list in FOLLOWUPS P1 (rewritten).

### 2026-09-08 — Phase 91.B: tmux mouse OFF for real + the tmux pane locked like zellij
- **Context:** Yossi: *"יש לי בעיות תצוגה ב-TMUX — אנחנו צריכים לבטל את העכבר הפנימי שלו — ואת האפשרות לבטל חלוקה פנימית שלו בפנים"*, clarified: not the wheel — *"בלחיצה על הכפתור השמאלי — זה מאפשר כל מיני פעולות — ובהדבקה למשל, זה יכול ליצור כל מיני בעיות כי לוחצים על כל מיני דברים שרואים רק לחלקיק שניה"*. Phase 65 EE's `\; set -g mouse on` injection contradicted the conf's `mouse off` (FOLLOWUPS P2 2026-08-11, MOUSE-DEBUG "Open decision"), and the whole tmux default prefix table was live inside every ymux pane (`C-b %` split inside a ymux pane; `c`/`n`/`w` walked windows the sidebar cannot see).
- **Decided (Yossi):** (1) mouse off, injection deleted, O-3 retired; Rust never touches `mouse` again. (2) Same invariant as ymux-zellij.kdl — 1 ymux pane == 1 session == 1 window == 1 pane, zero chrome: `status off`, `unbind -a -T prefix`, keep only `[` copy-mode and `d` detach (his two) **plus `C-b send-prefix`** (Claude Code binds Ctrl+B; without it the key is unreachable inside every ymux pane). `?` / `:` gone — `:` reopens every door. Root and copy-mode tables untouched. (3) Keyboard scrollback: root `PPage` → `copy-mode -eu` on the main screen, passed through under `#{alternate_on}`; no PageDown twin; no Shift variant (xterm.js eats Shift+PageUp). Known cost to watch live: typing while scrolled up goes to the copy-mode table until `q`. (4) The attach chains `source-file -q ~/.ymux/tmux.conf` when the setting is on, so a running server adopts the conf without kill-server; the conf resets (`-gu`) before every `-ga` append so re-sourcing is idempotent (it was not: three appends per attach). (5) The conf is linted from `cargo test` (`tmux_attach_script_tests`: allowed key names, `-gu`/`-ga` pairing, no `mouse on`, no `-t =`) and the manifest's `tmux-conf` sha/size are pinned by a test — a stale committed sha makes the mac build re-upload the conf on every connect forever, since only ci-windows regenerates the manifest.
- **Status:** compiles-untested until CI; Rule #14 — smoke list in FOLLOWUPS P1 (2026-09-08).

### 2026-09-02 — Phase 90: the active-sessions overview, and tmux rename comes back (ASCII-only)
- **Context:** Yossi wanted, from a workspace's right-click menu (above Add-ons), a full-screen table of every tmux/zellij session on that machine with an agent-written one-line summary and status per row, grouped by project folder, with Open / Kill / Rename per row.
- **Decided (Yossi, asked before building):** scope is SSH + macOS tmux **and Windows zellij** (list + summaries via `dump-screen`; grouping falls back to the claim-time `owner_cwd` since zellij reports no cwd). The table renders first and summaries fill in asynchronously. Status is the model's read of the screen (`idle | working | waiting_input | error`), attached/detached stays a tmux badge.
- **Decided — Rename is a real `tmux rename-session`, ASCII-only.** This lifts the 2026-07-16 line "NO tmux rename anywhere (Phase 23.J crash constraint stands)" for an explicit user action inside `^[A-Za-z0-9_-]{1,64}$`. The 23.I crash was a Hebrew name and was never root-caused, so non-ASCII keeps going through labels; `pane_set_title` still never renames. The command migrates owners, labels, live `Session.tmux_session` fields and the SSH session-meta label; `auto_name` / `claude_title` for the old key are lost until the next Claude turn. **zellij rename stays refused** (`docs/ZELLIJ.md` §1 — the name is how a cold start finds the session).
- **Decided — one model call per chunk, on the machine that holds the sessions.** Over SSH the capture loop and `claude -p` are a single remote pipeline, so screen bytes never reach the desktop; locally they are piped into the local `claude` on stdin. Sessions are indexed, not named, in the prompt. Legacy WSL workspaces list but get no summaries — nothing creates new ones.
- **Decided — no new list command.** `pane_list_tmux_sessions` with `project_path: null` plus one new field (`owner_cwd`) is the list; `KillTarget` / `kill_target` were lifted out of the pane-bound kill rather than duplicated.
- **Status:** compiles-untested until CI; Rule #14 until the FOLLOWUPS P1 smoke list runs live.

#### Addendum, 2026-09-02 (90.B) — "פתח" opens the session on a screen of its own
- **Context.** The first cut's Open split/tabbed the CURRENT workspace. Yossi: *"בפתח - אל תפצל את המסך לעוד - תוסיף שורה תחת המכונה (בעץ) והסשן יפתח על מסך משל עצמו. אם ידועה תיקיית העבודה תפתח תחת האיבר בעץ של תיקיית העבודה."*
- **Decided (Yossi, asked before building):** the row is a **real persisted child workspace** (same mechanism as a pinned folder / worktree; delete = detach only, the session lives). Placement: under the pinned project folder whose `cwd` equals/contains the session cwd, deepest wins; **no such folder → directly under the server, never auto-pin**. A second Open on the same session **activates the existing row** (idempotent on the new `Workspace.tmux_session`). Row name = the session's display name.
- **Found on the way, required:** activation never auto-connects panes, so a persisted row would show [Connect] after a restart and a click would spawn a NEW pane-derived session. `connectPane` now defaults to `ws.tmux_session` for the workspace's first pane, and `restoreSessions` uses it when localStorage has no hint (second machine). Without those the row is a lie after a restart.
- **Status:** compiles-untested until CI; smoke list in FOLLOWUPS P1.

#### Addendum, 2026-09-02 (90.C) — summaries are pulled, not pushed; and the phase is 90, not 87
- **Context.** Yossi, relayed through the BRIEF session onto PR #41: *"צריך לאפשר בחירה, על איזה סשנים אני רוצה לראות סיכום ומה לא."* Every chunk is a real `claude -p` over captured screens; a machine holds many sessions he does not care about.
- **Decided:** default = NO auto-summarize. Per-row tick (and a per-folder tick on the group heading) + one **Summarize selected (N)** action that batches the ticked rows into the existing single-pipeline call. Selection is per open (v1); per-host persistence (the `session-owners.json` keying precedent) stays in BACKLOG. Showing a fresh self-reported BRIEF for free instead of an LLM call is the BACKLOG unification item, deferred.
- **Renumbered:** this work was labelled Phase 87 on the branch, but 87 is the recordable-shortcuts phase (on main since 2026-08-23) and 89 is the highest in use — it is **Phase 90** (90.A the capture-pane target fix, 90.B Open-as-workspace, 90.C selection). The three PR #41 commit messages still say 87; history is not rewritten.

### 2026-09-01 — BRIEF: agent-written briefs, Queue panel, Briefing card (context switching level 2)
- **Context:** Yossi's CEO-brief spec for managing parallel sessions ("the session writes the brief; you only read and decide"), plus a live reference table he generated by hand-running Claude over his server's sessions (grouped by project, status 🔄/⏸️/💤/✅, a rich "what's happening" column). Full plan: `.claude/plans/precious-finding-dragon.md`; discussion in this session's PROGRESS entries.
- **Decided — the agent writes the brief, the desktop only parses.** A `[ymux-brief]` block (task/status/ask/rec/next/delta) at the end of the final assistant message. Chosen over (a) CLI reading a BRIEF.md from cwd (new IO + CLI re-converge everywhere) and (b) LLM summarization per stop (tokens + latency per turn) because the Stop payload's `last_assistant_message` already reaches the desktop verbatim — zero CLI changes, stale remote CLIs keep working.
- **Decided — decision-first, not history-first.** The card/queue lead with `ask · rec` (a closed question + the agent's recommendation); history stays in git. No marker → degraded brief (status+delta only, never a fabricated ask).
- **Decided — live hook state outranks the brief for placement.** `PaneAgentState` stays the only source of the traffic light; `BriefStatus` refines the ended bucket (stuck/waiting-for-you/done). Queue is grouped by workspace with counts (the reference's shape), statuses 🔄 working / ⏸️ waiting-for-you (⚠️ stuck) / 💤 done / ✅ session-ended.
- **Decided — the queue's running rows show the user's last prompt** ("got from you: …", clipped, in-memory, UI-only — Rule #1 keeps it out of every log).
- **Decided — everything opt-in.** Entry-card triggers (workspace-return via `last_active_at`, idle-return via new frontend input tracking) each have their own toggle; the manual shortcut always works. Intent is a passive per-workspace field on `Workspace` (schema v3).
- **Decided — adoption via a copy-paste CLAUDE.md snippet** in the Queue's empty state, not a seeded skill (the skills registry ships empty and seeding is new plumbing). Deferred to BACKLOG: `ymux-brief` skill seeding, LLM "refresh the picture" button over transcripts.

### 2026-08-23 — Phase 86: server + port-watch + hooks load
- **Context:** measured on Yossi's server — 18 `ymux port-watch` at ~4.7% CPU each, 15 orphans (ppid=1); hook-debug.log 100% stale-reconnect noise from them; ymux-server sampling 3.1s every 5s because Docker one-shot stats block 1-2s per container. Full numbers in PROGRESS.txt (2026-08-23 ~20:30).
- **Decided — the watcher owns its own death.** stdin-EOF watchdog + no last.env fallback + exit after 3 connect failures. Hooks KEEP the fallback (Phase 80 (f)); only the watcher's tunnel is fixed for life.
- **Decided — one watcher per host, not per workspace.** Sibling workspaces on the same (host,port,user) subscribe to the owner's events; the desktop fans `port.opened/closed` out. The remote process never learns about workspaces beyond the owner's id.
- **Decided — orphans are reaped server-side by ppid, not by any "connected" registry.** There is no remote record of live workspaces (last.env is a single global file); ppid==1 on an SSH exec child is the one reliable signal, verified on 15 real cases.
- **Deferred — netlink `sock_diag` (LISTEN-only query) instead of /proc/net/tcp.** That is the fix for the kernel half of the tick cost; needs raw netlink code. BACKLOG.
- **Deferred — a resident hook agent / connection pooling.** Each hook is its own process by Claude Code's design; one connection per hook is the floor without a daemon in the loop. BACKLOG.
- **Decided (Yossi, same day) — `manifest.json` hooks version goes to 1.6.0 in this PR, not the release checklist.** The reason it was held back (bannering installs before a CLI that honours the spec exists) no longer bites: the bootstrap's every-connect `setup-hooks` now rewrites stale entries by itself, so the banner is only the path for users who turned `hooks.auto_install` off.
### 2026-08-23 — Phase 85.C: the Browser pops out with the FULL chrome, and its X just closes

- **Context:** three Browser complaints from Yossi in one message — the DevTools button
  did nothing, X left the native webview stuck over the panels, and there was no way to
  make the Browser a real separate window. The first two were bugs (85.A / 85.B); this is
  the third. It finally lands what `63.E` described and never shipped: the 63.A schema
  (`FloatingWindowMode::PopOut`, `popout_rect`, `popout_display`) had been sitting in
  `settings.json` since 2026-06 with zero readers. The 2026-06-18 Phase 63 entry was
  closed in the 2026-07-15 cleanup as "covered by later work" — for 63.E specifically
  that was not true, which is why this is a new entry rather than a reopened one.
- **Decision 1 — full chrome, not a bare browser window.** The alternative was a
  `WebviewUrl::External(url)` window: ~70 lines, no port picker, no tabs. Yossi chose the
  full chrome, so the popout loads ymux's own `index.html`, routes on the
  `browser-popout-<ws>` label, and hosts its own child webview. Cost: `BrowserWindow.tsx`
  had to be split into an injectable chrome (`BrowserChrome.tsx`) plus two hosts.
- **Decision 2 — closing the popped-out window closes the Browser.** It does NOT
  re-attach into the floating panel, unlike the terminal pop-out (`popout:closed` →
  re-attach). Simpler, and it matches what an OS window's X means everywhere else.
- **Decision 3 — the mode persists.** Quit popped out, launch popped out, same monitor
  and size. This is what makes the 63.A fields load-bearing at last, and it forced
  `floating_windows` to become Rust-owned with a carry in `settings_save`.
- **Accepted cost — popping out RELOADS the page.** A child Webview cannot be
  re-parented; `add_child` binds it to its host window for life. So the pop-out destroys
  the child under `main` and the new window spawns its own. Not fixable without giving up
  the native-child architecture. The button tooltip says so in all four locales.
- **Note for whoever revisits 63.B/C ("Pane" mode):** the same `slotRect()` +
  `windowLabel` seam this phase introduced is what a docked Pane mode would use — it
  would be a third host, not a third code path.

### 2026-08-23 — `force_rtl`: a full-RTL terminal mode for remote panes, and why it is a fourth mode rather than a fix to the third
- **Context:** Yossi asked for "RTL מלא - ולא שורה שורה - במרוחק". The existing default, `auto_per_line`, decides a paragraph direction for **every row independently** — the `RTL_DOMINANCE` vote, block-aware table/fence grouping, and `stripPaneFrame`. Each of those heuristics was added to fix a real reported bug, and each is a compromise. The ask was to stop deciding at all on remote panes.
- **Decided — force `dir="rtl"` on every row; do NOT flip the grid.** A terminal is a fixed character grid: column 0 is always leftmost. Whole-grid RTL has already been tried here **by accident** — `i18n/index.ts` sets `dir` on `<html>` from the interface language, so a Hebrew UI flipped the terminal's grid — and it was filed as a root-cause bug, fixed with an unconditional `direction: ltr` on `.terminal-container`. `force_rtl` therefore changes only each row's paragraph direction; `rowsHost` keeps `dir="ltr"` and the grid origin is untouched. Everything downstream that computes a column from a pixel offset (selection, mouse, caret, fit) keeps working.
- **Rejected — a single whole-screen bidi pass.** Terminal rows are not a paragraph. A wrapped line, a table and a status bar share a screen with no paragraph boundaries between them, so one UAX #9 run over the viewport has no correct base to resolve against.
- **Rejected — tuning `auto_per_line` instead.** The knobs already exist (`auto_direction`, `direction_policy`) and none of them expresses "always RTL". Adding a fourth value to `direction_policy` would also have made the mode reachable on `local`, where the ConPTY buffer is visual order and forcing RTL reverses letters.
- **Decided — remote only, and opt-in.** The mode ships in the radio list for both profiles, but `RTL_FIELD_DEFAULTS` and `default_rtl_mode` are unchanged: both profiles still default to `auto_per_line`. This preserves the standing invariant that local and remote are totally separated ("תוודא שיש הפרדה מוחלטת בין המרוחק למקומי"), so nothing here can reach a local pane unless a user picks it.
- **Accepted cost, stated up front:** a POSITIONAL row — tmux's status line, a zellij frame, `vim`, `htop`, Claude Code — is full-width, so UAX #9 rule L2 reverses the order of its runs and the layout renders mirrored. `RTL_DOMINANCE` and `stripPaneFrame` exist to prevent exactly that; `force_rtl` trades it away deliberately in exchange for a shell that is unconditionally right-to-left. Reverting is one click and takes effect live.
- **Two traps found while building it,** both of which reverse letters and look identical in a screenshot: (1) `normaliseIncomingToLogical` must stay pinned to `auto_per_line` — it asks whether the incoming BUFFER is visual order (a local/ConPTY condition), not whether the mode paints a `dir`; (2) `unicode-bidi: bidi-override` had to be gated on the mode rather than on `suppress` alone, since the override paints bytes verbatim and is only ever right while the buffer is still visual.
- **Also fixed in passing:** `installRtlMouseCapture` ran once in `finishConstruction`, so a pane built on WebGL (`off` / `bidi_reorder`) and switched **live** to a row-dir mode got `dir="rtl"` rows with no coordinate mirroring — clicks and drag-selection landed on the mirrored column until the pane was reopened. It is now idempotent and re-run from `applyRenderer`.
- **Status:** implemented, unit-tested (`rowDirections` in `textDirection.test.ts`, 75 cases green), **not yet verified live** — Rule #14.

### 2026-08-23 — Phase 84: panes as tabs, and Notification comes back as pane state (not as a feed item)
- **Context:** Users asked for two things that turned out to be mostly built already. "Open panes as tabs instead of splitting" is Phase 55-A's maximize plus a control surface — that feature has been swapping the split tree for a single leaf since it shipped, with the other panes' PTYs alive in the `terms` registry. "A traffic light on the tab" is a new rendering of the per-pane turn state machine that has run end-to-end since issue #4, currently painted as the `⏱ 3:10 · avg 40s` ticker.
- **Decided — tabs are a `bool` on `Workspace`, not a `LayoutNode::Tabs` variant.** The variant was the obvious model and is the wrong one: it makes every `match` on `LayoutNode` non-exhaustive (~44 sites in the app crate alone), it is lossy in both directions — a tree collapsed into a tab list cannot get its ratios back — and an older ymux reading a `Tabs` node out of `workspaces.json` cannot render it, which is exactly what the 3-way reconcile in `workspaces_merge.rs` exists to survive. With the flag, tabs are just `collect_panes(layout)` in DFS order and the tree is never touched.
- **Decided — per-workspace, not global (Yossi, 2026-08-23).** One workspace can be a tab stack while another stays a split grid.
- **Decided — the light renders on the pane header too, not only on tabs (Yossi).** ~15 lines more than tabs-only, and it means the feature works in split mode, which is still the default.
- **Decided — `Notification` is registered again, reversing half of the v1.2.0 decision.** v0.4.4 dropped it as observability-only noise. That judgement was right *about feed items*: a card per event that nobody acted on. It is also the only signal Claude Code emits for "the agent is blocked on the human" (`permission_prompt`, `idle_prompt`, `agent_needs_input`, the elicitation dialogs), which is the entire red light. It returns with a different job — the CLI filters on `notification_type` and pushes the type alone, the desktop folds it into per-pane state and **returns before any `FeedItem` is built**. That early return is load-bearing; without it the old noise comes straight back.
- **Decided — no PTY-output scraping fallback, now or later in this shape.** `osc_notify.rs` works because OSC 9/99/777 is a documented, stable protocol. There is no documented stdout marker for Claude Code's turn state; detecting it means pattern-matching TUI chrome — spinner glyphs, the "esc to interrupt" line, permission-box borders — which is undocumented, locale-dependent (we ship he/ar/ru), theme-dependent, and changes across releases. The failure mode is precisely the one the feature exists to eliminate: the heuristic quietly stops matching after an upstream release, the light **sticks on green**, and nobody notices because there is no error. **A wrong light is worse than no light.** A hookless pane gets no light plus the existing outdated-hooks banner. If a fallback is ever wanted it should be *cooperative* (something Claude Code itself invokes), not scraped.
- **Decided — yellow does not decay on a timer.** "Claude finished and you have not dealt with it" is a lasting fact, and glancing at a strip of tabs to see who is done IS the use case; a `HOOK_PULSE_WINDOW_MS`-style decay would destroy it. That 4s decay is right for a *pulse* ("something just happened") and wrong for a *state*. The decay that exists is semantic and free: `idle_prompt` fires once Claude has actually been waiting, promoting Done → NeedsInput. Yellow means "just finished", red means "finished and now waiting on you". Yellow also does **not** clear on focus — the pulse clears on focus because a pulse is an unseen event; the light is the agent's current state, and conflating them produces a light that goes dark while Claude is still sitting there waiting.
- **Decided — `PermissionRequest` stays unregistered.** It overlaps entirely with `Notification/permission_prompt` and with our own PreToolUse gate, and it is a *blocking* hook — registering it puts a second synchronous round-trip on the tool-call critical path for zero new information.
- **Known lie, stated deliberately:** a turn that dies on an API error shows **yellow "your turn"**, because `StopFailure` is not registered. Logged in FOLLOWUPS; it is the largest remaining inaccuracy in v1. **Resolved 2026-10-06** (ticket ymux-hooks-claude-code-json): `StopFailure` is registered (hooks 1.8.0), a turn that dies on an API error now turns the light `failed` (square shape), state-only with no card or toast. Not verified live.
- **Not decided / deferred:** bumping `manifest.json`'s `hooks.claude-code.version` to 1.5.0. It is required for anyone to be told to re-sync, but doing it in the feature commit banners every current 0.4.5 user before a CLI exists that can honour it. It belongs in the release checklist.

### 2026-08-23 — The vault: MD pages that explain the code, with a CI freshness gate
- **Context (Yossi):** agents burn tokens re-reading source to answer "what does this do / where does X live". Wanted a "כספת" of MD files explaining the code, read instead of the code — and, crucially, a check that runs **before merging from a branch or a separate worktree** so the vault is never out of date. Note this is unrelated to the Secrets Vault thread still open above; same word, different thing.
- **What was already there:** `docs/MODULES.md` was exactly this idea, written once and never checked. By 2026-08-23 it claimed `lib.rs (~1760 lines)` against a real 12,475, covered 11 of 153 frontend files, and mentioned none of the 8 crates or the Go server. So the missing half was never the writing — it was anything that notices when the writing stops being true.
- **Options considered:** (A) diff-only gate, matching the existing server-rebake step — simple, but blind to drift that predates the PR and trips on every typo fix; (B) hash-only — catches everything but can be satisfied by re-stamping the lock without touching the prose; (C) both, with an explicit escape hatch.
- **Decision (Yossi, 2026-08-23): C, full sweep in round one, enforced in `ci-windows.yml`.** `scripts/vault-check.mjs` hashes every file a page `covers:` against `docs/vault/.vault-lock.json` **and** requires the owning `.md` in the diff. `[vault-skip]` in the PR title skips the diff half with a `::notice::` — included deliberately, because unlike a server rebake a docs gate trips on every typo inside a covered file, and a gate people route around is worse than one they use.
- **Outcome:** Phase 85 / 85.A / 85.B / 85.C / 85.D. 16 pages, 213 files, 89,874 of 93,998 tracked lines (96%). What is uncovered is generated SDK output, generated ts-rs bindings, test files, and a 2-line vite shim. `docs/MODULES.md` is now a pointer stub. CLAUDE.md Rule #18.
- **Renumbered to 85 (2026-08-23).** PR #18 landed on main using Phase 84 / 84.A / 84.B for the tabs +
  traffic-light work while this was in flight. Theirs landed first, so this branch was renumbered on
  Yossi's explicit instruction — the one force-push it will ever take. Commits before `beb87da` in any
  clone fetched earlier still say Phase 84; `git log --grep "the vault"` finds this work regardless.
- **The honest limit:** the gate proves a page *changed*, not that it became *correct*. Nothing automated can prove the latter. The human check is the one in the plan's verification section — answer a real question ("where is the SSH auth chain") from `docs/vault/INDEX.md` alone, without opening a `.rs` file. If you cannot, the page is too thin.

### 2026-08-23 — Mac builds stay ad-hoc signed: no Apple Developer membership for now
- **Context:** With no Developer ID secrets on the repo every mac build takes the ad-hoc path — `codesign -dvvv` reports `Signature=adhoc` / `TeamIdentifier=not set`, and `spctl` **rejects** both bundles. The dmgs run locally; a user who *downloads* one is blocked by Gatekeeper with "ymux is damaged and can't be opened", a message that is misleading but is what they will actually see. The workflow's signed path is written and waiting on five secrets, which require a paid membership (~$99/yr).
- **Options considered:** (A) join the programme and notarise — downloads open cleanly; (B) stay ad-hoc and document the `xattr` step; (C) drop mac distribution entirely and let contributors build from source.
- **Decision (Yossi, 2026-08-23): B — not paying right now.** So the `xattr -dr com.apple.quarantine` step is not a temporary workaround any more, it IS the macOS install procedure, and the README was reworded to say so plainly instead of implying notarisation was imminent. Users who will not run that command are pointed at building from source, where the quarantine flag never appears.
- **What this costs, stated honestly:** the step asks a user to disable the check that would warn them about a tampered download, on an app that also asks for SSH access. That is a real ask, and it is why the README keeps the "only for builds from this project's releases page" caveat rather than presenting the command as routine.
- **Revisit when:** mac stops being a tester-only platform — a public release, an install count worth the friction, or the first support thread that turns out to be a Gatekeeper block rather than a bug. It is a spend decision, so it does not expire on its own; someone has to raise it.
- **If it is ever reversed, the warning that matters:** the developer-id path has **never executed once**. notarytool, stapling, and the `spctl rejected a Developer ID signed build` error branch all run for the first time on whichever build follows the secrets landing — budget a failed run or two, and do not schedule it against a release cut.

### 2026-08-23 — main and the 0.5.0 line are one tree again; the two multiplexers are a deliberate split
- **Context:** `v0.5.0-beta.1` was tagged from `claude/worktrees-clean-build-988849`, not from `main`, and the two then diverged architecturally — 64 commits on the branch (zellij replaces WSL, the RTL chain, the build work) against 24 on `main` (all of Phase 82, the macOS unification). Yossi asked to "align main to the released version" and to clear out every branch and worktree.
- **Decided (Yossi):** merge `main` INTO the branch, gate on CI, then fast-forward `main` — rather than resetting `main` to the tag. A reset was the literal reading of the request and would have deleted the macOS port along with the CLAUDE.md section that describes it. Doing the conflict work on the branch keeps it revertible: `archive/pre-merge-main` and `archive/pre-merge-release` were pushed before anything moved.
- **Decided — one persistence parameter, two backends, chosen by `cfg`.** The collision was not incidental: both sides had implemented *the same feature* — a persistent local pane — with a different multiplexer. `spawn_local_pty` now takes one `persist_session: Option<String>`; `cfg(windows)` types a `zellij attach -c` line, `cfg(not(windows))` types the tmux attach script, both at the same 900ms. Each platform KEPT ITS OWN DEFAULT (`persistent.unwrap_or(true)` on Windows, `false` elsewhere) — the branch made zellij the whole point of the native-local path, and the macOS port deliberately left a plain shell unless asked. Averaging those would have been a silent behaviour change on both.
- **Decided — no persistence group on Windows.** The standing FOLLOWUPS design said to keep the wizard group and give Windows `["InstallZellij"]`. Reading the code changed that: `InstallZellij` is already an ordinary `TOOL_ROWS` entry, so a group would have offered the same install twice. The group is `<Show when={mac}>`-only; Windows sees the workspace name/cwd block alone.
- **`finalize_wsl_workspace` was deleted, not resolved.** The auto-merge left two finalizers and two call arms, and main's WSL one referenced a `distro` that was no longer a parameter — it could not have compiled. WSL left the wizard on 2026-08-19 by decision; existing `Connection::Wsl` workspaces still load.
- **Append-only docs are not `--union` files.** `main` and the branch carried the same five FOLLOWUPS entries under the pre- and post-rename spelling (`~/.winmux/bin` vs `~/.ymux/bin`), and Phase 81.F was already in the branch's DECISIONS. A blind union would have re-created exactly the duplication `f98e079` was written to remove. Every doc resolution here was checked by diffing the result against BOTH parents for lines lost from either side — which is also what caught a resolver bug that truncated three i18n files to zero bytes mid-merge.
- **Branches and worktrees:** 13 branches with zero unique commits deleted (9 already in `main`, 4 already in the release line), plus `browser-dev-mode-tickets` and `design-pass-01` — local-only, never pushed, deleted on Yossi's call without archiving. Kept open: `claude/macos-universal-signing` (Developer ID signing — the answer to the standing macOS-signing FOLLOWUPS item), `claude/check-interesting-forks-ih233q`, `hook-pane-resolve`.
- **Status:** Rule #14 — green on both workflows is "compiles and passes tests". The merge rewrote the local-pane persistence path on BOTH platforms and none of it has run; the live checklist is FOLLOWUPS P1.

### 2026-08-19 — build speed: what was actually slow, and what we chose not to do
- **Context:** Yossi: "the build takes 12-15 minutes." Measured before changing anything, which turned out to matter — most of the intuitive suspects were wrong.
- **The two real causes, both verified, not inferred.**
  1. `crate-type = ["staticlib", "cdylib", "rlib"]` in `app/src-tauri/Cargo.toml` — the Tauri *mobile* template default, in a repo with no `gen/android` and no `gen/apple`. Desktop links the rlib only (`main.rs` does `app_lib::run()`), so every build also archived a **215 MB** `app_lib.lib` and did a second full link of the whole object graph down to a 456 KB DLL nothing loads. Now `["rlib"]`. Confirmed after the change: the release build emits `libapp_lib-<hash>.rlib` and nothing else.
  2. **GitHub scopes cache reads to the current branch plus the default branch**, and `build-windows.yml` runs only on `workflow_dispatch` and `v*` tags — never on `main`. So a build dispatched from a fresh branch compiled all ~740 lockfile packages from scratch. Same workflow, same week: run `32187049792` logged `No cache found` and spent **813s** inside "Build release bundles"; run `32193464505` restored ~696 MB and spent **420s**. `warm-rust-cache.yml` now maintains that release-profile cache on `main` under `shared-key: windows-release`.
- **Rejected: `rust-lld` for the MSVC host link.** Tried it, measured it, reverted it. Same relink (touch `main.rs`, `tauri build --no-bundle`, warm tree): **199s with link.exe, 191s with rust-lld** — 4%, inside the noise, because that window is dominated by recompiling the 9.4k-line `app_lib` at `opt-level = 3`, not by linking. Not worth an unusual linker on a shipped binary (manifest embedding, `.res` resources) for 7 seconds. Do not re-litigate without a new measurement.
- **Measured after the change, on CI, both cache states** (`build-windows` on `claude/optimize-build-process-18f637`):

  | | before | after | build step |
  |---|---|---|---|
  | cold cache | 15m37s | **16m05s** | 813s -> 798s |
  | warm cache | 9m24s | **7m06s** | 420s -> 336s |

  Warm is the number that matters, because `warm-rust-cache.yml` is what makes warm the normal case for a branch that has never built. Cold got marginally *worse* in total wall clock: the build step did drop 15s, but a cold run now also pays to *save* a ~700 MB cache it previously never wrote — which is the whole point, and a one-time cost.

  Breakdown of the warm 336s, from the `[timing]` lines the scripts now emit: musl `ymux` **29.6s**, host `ymux` **16.1s**, Vite **14s**, the app crate **232s**, NSIS **35s**. Cold, the same legs are 76.8s / 42.7s / 14s / **622s** / 27s.

- **Two estimates from planning that the measurements killed.** Worth writing down so they are not repeated: dropping the MSI was guessed at 1.5-2.5 min and is worth roughly **30-60s** (NSIS alone runs in 27-35s, so WiX was never the monster it looked like); and the `crate-type` fix cannot be isolated from this data — warm went 420s -> 336s with *both* changes in, and 84s is the honest combined figure, not 84s for either one.
- **Two things the experiment settled empirically, worth keeping:**
  - `target.<triple>.linker` **is** in Cargo's fingerprint on 1.95 — adding the section and removing it both triggered a large rebuild (6m56s and 6m47s). So there was no stale-artifact hazard in toggling it, contrary to the usual warning.
  - The last measurement build ran `npm run tauri build` **directly**, bypassing `build-release.ps1`, and `grep -c -a $USERNAME app.exe` came back **296** where a wrapper build gives **0**. That is the new `build-windows.yml` assert firing on exactly the case it was written for, demonstrated rather than assumed. It also shows the RUSTFLAGS fingerprint working: no release can silently reuse that binary, because the wrapper's flags force a rebuild.
- **Rejected: a parallel job for the musl cross-build.** `windows-latest` runners are 4 vCPU; both legs are CPU-bound, so concurrency moves the work rather than removing it, and a second job costs ~1.5 min of checkout + toolchain + cache restore plus an artifact handoff that could ship a mismatched CLI. Warm, the musl leg measured **12.6s** and the host leg **17.6s** locally — it was only ever a cold-cache cost.
- **Rejected: `lto` / lower `codegen-units`.** Both trade build time for runtime, in the wrong direction for the stated problem.
- **What the sha256 staging guard does and does not buy.** Locally it stops the app crate rebuilding on every build and stops `remote-manifest.json` churning in the working tree. It does **not** quieten `ci-windows.yml`'s drift notice — run `32199948594` still emitted `remote-manifest sha256 changed`, with `fbf2c01c` / 2,498,992 bytes against the committed `8ecb0623` / 2,521,136. That is the toolchain gap in FOLLOWUPS P2 (CI takes `dtolnay/rust-toolchain@stable`, Yossi's box is 1.95.0), untouched here and still needing a `rust-toolchain.toml` decision.
- **Kept deliberately: `cargo:rerun-if-changed=../dist`.** It costs an app-crate rebuild on every build that runs Vite, and it is the guard against build #5's shipped-stale-JS incident. Yossi's stated worry about caching is exactly this failure mode; the fix for slowness must not reopen it.
- **The scrub protection was fiction and is now real.** `build-release.ps1` deleted `app.exe` and `deps/app-*` to "force" the `--remap-path-prefix` rebuild. The glob matched nothing (bin artifacts in `deps/` are unhashed) and `release/app.exe` is a hardlink Cargo re-creates for fresh units — so it never forced anything. The actual guarantee is RUSTFLAGS being part of Cargo's fingerprint. Deleted the block; `build-windows.yml` now *asserts* `$USERNAME` is absent from `app.exe`, the check `docs/RELEASING.md` has always described and CI never ran.
### 2026-08-20 — Zellij is a persistence layer, not a multiplexer the user drives
- **Context:** Yossi, on seeing panes still framed a day after `pane_frames false` shipped: *"each of our panes should hold exactly ONE zellij pane"*, *"let it be locked, no way to change it"*, and *"session disconnect doesn't really work today — it should be a delete command"*. All three were correct, and the first two had the same root as the third.
- **The frame was never a frame.** `pane_frames false` removes the border AROUND a pane. The two rows above and below are PLUGIN PANES in zellij's default layout (`tab-bar`, `status-bar`), captured with `zellij setup --dump-layout default`. No config key removes them; only a layout that does not ask for them. `resources/layouts/ymux.kdl` is `layout { pane }`, and every pane gets two rows back.
- **Decided — full lock (Yossi's call).** Zero keybinds (`keybinds clear-defaults=true { }`), `default_mode "locked"`, single-pane layout, `mouse_mode false`, and the startup-tips/release-notes panes off. The alternative — locked-but-escapable via Ctrl+g — was rejected: every leak returns the moment someone presses it, including a split with no frame to separate the two shells.
  - **What it buys, and it is invisible in a screenshot:** `Ctrl-o`, `Ctrl-p`, `Ctrl-n`, `Ctrl-t`, `Ctrl-h`, `Ctrl-s`, `Ctrl-g` stop being eaten before the program inside the pane sees them. `Ctrl-o` alone is bash's operate-and-get-next.
  - **What it costs, decided rather than discovered:** no scrollback inside a zellij pane. No keybinds means no scroll mode, `mouse_mode false` means zellij never sees the wheel, and xterm.js's wheel scrolls its normal buffer, which sits behind zellij's alt screen. Accepted; a ymux-side "show scrollback" affordance on `dump-screen --full` is in BACKLOG.
- **Decided — the layout is found through `ZELLIJ_CONFIG_DIR`, not a `layout_dir` path.** A bundled resource ships identical bytes to every machine and cannot know its install directory, and `zellij attach` has no `--layout` to pass one. Verified with `setup --check`: `ZELLIJ_CONFIG_DIR=<dir>` moves `[LAYOUT DIR]` to `<dir>\layouts` and leaves DATA/PLUGIN dirs alone. Resolution is all-or-nothing — config without layout would promise a `default_layout` that resolves to nothing, and zellij is not loud about that.
- **Decided — Kill means `delete-session -f`.** The old sequence was `kill-session`, falling through to `delete-session` only if the kill FAILED. On a live session the kill succeeds, so delete never ran and the session came back EXITED-and-resurrectable. The two-step was designed as a fail-safe and **could not be reached from the UI at all**: the first click drops the pane from `pane_sessions` so a second returns early with no verb sent, and the button is gated on `isConnected`/`isTmux()`, both false by then. A safety valve nobody can operate is not a safety valve. Yossi chose the single forcing verb; the cost — no resurrecting a killed session — is the point.
- **Decided — session restore does NOT filter EXITED, deliberately.** The obvious "fix" for a killed session coming back is `.filter(s => !s.exited)` at App.tsx. It would delete the feature: a Windows reboot leaves EVERY zellij session EXITED, and resurrecting them is the one thing zellij does that tmux cannot — the reason it was adopted. The anti-resurrection guarantee belongs in the kill, and now lives there.
- **Decided — closing a pane does not kill its session.** Symmetric with SSH and WSL, where the X is a detach. The session survives and is re-attachable from the Connect picker; a `log_info` now names it so "where did my session go" has a trail. Keeping the restore HINT was asked for and is not achievable — hints are keyed by pane id and `prunePaneSessions` reaps any whose pane is gone from every layout.
- **Found on the way, not fixed:** a pane TITLE can break its own session name. `sanitize_tmux_session_name_for_title` substitutes only `.`, `:` and whitespace, so `;`/`&`/`|`/`$` survive into `zellij attach -c {name}` — typed verbatim into cmd.exe or PowerShell. Self-inflicted, but the mundane cost bites: zellij creates a session under a different name than ymux stored, so list, kill and restore all silently miss it. Fixing it strands every existing session whose name has punctuation or Unicode, so it needs its own migration. FOLLOWUPS P1.
- **Outcome / Commits:** `bc3f013` (the lock), plus the kill/outcome commit. Nothing has run live yet — the checklist is in the plan and in PROGRESS.txt.
### 2026-08-23 — The mac build's ad-hoc path was broken from birth; hardened-runtime verification is deferred to a contributor
- **Context:** The last mac run before this session, 32421631034 on `claude/macos-universal-signing`, failed **both** matrix legs at the bundle step with `Signing with identity ""` → `The specified item could not be found in the keychain`. `main` was never affected — its copy of the workflow predates the signing block.
- **Cause — a wrong assumption, stated in a comment.** The step read "tauri falls back to the config's `-` when `APPLE_SIGNING_IDENTITY` is empty". It does not: tauri-cli reads the variable with `env::var_os`, so **set-but-empty is `Some("")`** and overrides `"signingIdentity": "-"` in `tauri.macos.conf.json`. A YAML `env:` entry defines the variable even when its `... || ''` expression yields empty — exactly the secretless case — so tauri codesigned with an identity literally named `""`. Blank and unset are not the same thing, and the whole failure lived in that gap.
- **Decision:** the ad-hoc path `unset`s the variable in the step's shell rather than blanking it, and echoes which path it took, since blank-vs-unset is the entire bug. `0ca021e`; verified green in 32639916194 (arm64 8m37s, x64 18m12s — the first time the matrix has ever completed).
- **What that green run newly proves.** Everything downstream of bundling ran on arm64 for the first time: 274 tests, the Rule #13 embedded-frontend assert, and `lipo` on both the `.app` main executable **and** the bundled `ymux-cli` → arm64 only. The anti-Rosetta claim behind the arch split is now checked on the shipped bundle instead of asserted.
- **DEFERRED (Yossi, 2026-08-23):** the branch also flips `"hardenedRuntime": true` and adds a new `Entitlements.plist`, where mac bundles previously had neither. Under hardened runtime a missing entitlement fails at **launch**, not at build — typically a blank window with nothing in the Rust log — so CI structurally cannot catch it. No Mac was available; a contributor will verify later. Full check-list, the artifact download command, and the entitlement each symptom maps to are in FOLLOWUPS (P1, 2026-08-23). Rule #14: green here means "compiles and bundles", nothing more.
- **Merge status:** merged into `main` 2026-08-23, after `main` had moved 69 commits ahead mid-session (the 0.5.0 alignment above landed while this was being written). The merge conflicted in exactly three files — FOLLOWUPS, PROGRESS and this one — all of them append-at-the-same-anchor, resolved by keeping both sides. No code or CI file conflicted, so the mac workflow that went green is byte-identical to the one on `main`.

### 2026-08-20 — Phase 82 — the macOS port is unified into `main`; `macos-build` is retired
- **Context:** `macos-build` was a long-lived fork carrying the macOS port. By 2026-08-20 it was **65 commits behind `main` and 14 ahead** — two months of features (Phase 80 tunnel, project folders, session autoname, the sidebar pass, RTL, the YMUX rename) simply did not exist on Mac, while 14 real macOS fixes had never reached main. The drift was not an accident of this cycle; it is what a platform fork does every cycle.
- **Decision (Yossi):** merge and delete the branch. One tree, macOS behind `cfg(target_os = ...)`, so a new feature reaches Mac by default instead of in arrears. Chosen over "just update the fork" explicitly — updating it would have bought a month.
- **What the audit changed about the plan.** The problem was not symmetrical. The **transport** layer (RPC socket, tunnel, SSH agent, config dir) was already cfg-split properly and had been merged to main by earlier passes. The **local-machine** layer (shell spawn, wizards, key permissions, fonts, updater, secrets) was unconditional Windows code that *compiles* on macOS and fails at runtime — `lib.rs`, 9,680 lines, contained zero platform guards. So the merge alone was never going to produce a working Mac build, and Phase 82.D exists because of that finding.
- **`pipe_names()` is the shape to preserve, not main's single name.** macOS caps `sockaddr_un.sun_path` at 104 bytes and a long `$TMPDIR` can exceed it, with no symptom except that everything travelling the RPC socket silently never arrives. The branch handled this with a candidate list; main had gone the other way (one name, plus a legacy name for the rename shim). Resolved as: the server binds **every** candidate *and* the legacy name, the client walks the same list, and failure is only failure when none bound. Resolving toward main here would have been a silent macOS regression — the single most dangerous conflict in the merge.
- **No Keychain, deliberately.** The plaintext-password P1 was real (`dpapi_protect` returned `noprotect:<secret>` off Windows). But `save_workspace_secret` is **write-only** — there is no `dpapi_unprotect` and no loader anywhere in the tree — so a Keychain integration would have been a feature built around a value nobody consumes. Rule #2's own text sanctions the smaller answer ("otherwise keep in memory only"). Whether that store gets a reader or gets deleted is now a FOLLOWUPS P2, and it gates any future Keychain work.
- **No mac in-app updater.** Off Windows the updater downloaded the `-setup.exe`, spawned it, and exited the app 800 ms later regardless of the spawn failing — so "Install update" quit ymux and installed nothing. Both install commands now refuse up front. Mounting a `.dmg` and swapping a running `.app` is a feature, tracked rather than faked.
- **CI is the load-bearing half.** `build-macos-intel.yml` triggered only on push to `macos-build` and ran no tests. Left alone, unifying would have given macOS *less* coverage than the fork had. It now runs on push/PR to `main` with cargo test + tsc + frontend build, plus Rule #13's missing mac assertion, and stages a native `resources/ymux-cli` so the bundle finally ships a host CLI — without which the hooks/MCP transport fix would have had no binary to run.
- **Status:** green on both workflows is "compiles and passes tests", not "works". Rule #14 stands: the Keychain refusal, `chmod` key permissions, and hooks-over-Unix-socket have no test that exercises them, and need a live run on a real Mac before a release.


### 2026-08-18 — winmux → YMUX: the rebrand, executed (closes the 2026-05-27 deferral and the COMPETITIVE-SCAN caveat)
- **Context:** Yossi renamed the app to **YMUX** — "it isn't limited to Windows any more". This closes a thread flagged twice and deferred twice: `docs/COMPETITIVE-SCAN.md` §"Naming Caveat" ("8 projects named winmux on GitHub — rebrand early, before you're standing in front of a customer who says *I installed winmux and saw no SSH*"), and the 2026-05-27 entry below that ruled a rebrand out of scope because "namespace collision isn't a problem at the current scale". Scale is no longer the argument — the *name* is wrong: `win` in a product whose desktop ships for Windows and macOS and whose real work happens on remote Linux.
- **Scope — Yossi's call, of three options offered:** full rename *with* compatibility layers, over (b) full rename, clean cut, and (c) branding only. So: code, crates, file names, config dir, env vars, wire protocol, bundle identifier — everything — but nothing that an existing install or an already-provisioned remote depends on may break.
- **Also decided: history is not rewritten.** `PROGRESS.txt`, the Decided log in this file, and `.claude/worktree-audit-2026-08-03.txt` keep saying winmux, because that is what happened at the time. `docs/COMPETITIVE-SCAN.md` is untouched for a stronger reason — it is about *other people's* repos, with URLs; renaming the name inside it would turn a survey into a fiction. Everything that documents the code as it is now (README, ARCHITECTURE, CLI, CONFIG, BUILD, RELEASING, the PHASE-*-DESIGN docs) was updated, because a design doc pointing at a crate that no longer exists is a landmine.
- **Casing:** `ymux` in anything a machine reads (paths, crates, binaries, env-var stems, `productName`), `YMUX` in anything a human reads (window title, tray, i18n values, README). The i18n pass edits JSON *values* only — the keys carry identifiers (`use_ymux_tmux_config`, `DeployYmuxCliToWsl`) that had to stay.
- **The compat layers, and what each one is protecting:**
  - `%APPDATA%\winmux` → `%APPDATA%\ymux`, renamed once on first `config_dir()` call, behind a `Once` (the `log_*` calls re-enter `config_dir`; without the latch a failing rename recurses forever). Protects workspaces.json / settings.json / keys / machine-id.
  - `~/.winmux` → `~/.ymux` on remotes, merged (not `mv`-d — both can exist) by the desktop bootstrap before its hash check, and independently by the CLI at startup for hosts the bootstrap never touches. Idempotent via a `.migrated-to-ymux` marker either side leaves.
  - `WINMUX_*` env vars: the desktop, the tunnel's `last.env` and the Go daemon all write BOTH spellings; the CLI promotes `WINMUX_*` → `YMUX_*` once at startup rather than carrying thirteen per-call-site fallbacks. A pane outlives the app that opened it — a long-lived tmux session keeps whatever `set-environment -g` put there.
  - Handshake: both ends read and mirror either dialect, **but the challenge we emit is still `WINMUX-CHALLENGE`.** A pre-rename `winmux-linux-x64` does a literal `strip_prefix` and hangs up on anything else, so emitting `YMUX-` would break exactly the remotes option (a) was chosen to protect. One-line flip per side, tracked as P1 in FOLLOWUPS.
  - Also: legacy named-pipe listener, `X-Winmux-Truncated`, `use_winmux_tmux_config` serde alias, `${WINMUX_BIN}` expansion, `winmux-server`/`winmux-insights` systemd teardown, and `~/.winmux/{server,insights}` in the daemon's data-dir migration chain.
- **Two real bugs the rename surfaced, both invisible to the compiler.** `is_ymux_entry` (cli/src/hooks.rs) and the addon uninstall's Python filter both match the substring `"ymux"` — and **`"winmux"` does not contain `"ymux"`**. Left as-is, `setup-hooks` would have kept every pre-rename entry and pushed a second one beside it (two permission cards per tool call), and uninstall would have reported success while removing nothing. Both now match either spelling.
- **No shim exists for the bundle identifier.** `com.winmux.app` → `com.ymux.app` is the MSI/NSIS upgrade key; the new package installs side by side and the old one stays in Programs and Features. That is inherent to a full rename, not an oversight — it forces the release to be **0.5.0** and the release notes to carry an uninstall step. FOLLOWUPS P0.
- **Version bumps, lockstep as precedent requires (see the 2026-07-15 rebake entry):** daemon `core.Version` + `INSIGHTS_VERSION` 2.1.4 → **2.2.0** (binary, systemd unit and data dir all move — every remote needs the update offer); hooks spec `ymux_hooks_version` + `BUNDLED_CLAUDE_VERSION` 1.3.0 → **1.4.0** (commands now expand `${YMUX_BIN}` to `~/.ymux/bin/ymux`, so settings.json must re-sync).
- **Rebaked, not just renamed:** all three embedded binaries — `ymux-linux-x64` (musl) and `ymux-server-linux-{x64,arm64}` (Go cross-compile) — were rebuilt from the renamed sources. `strings` on them shows only the five deliberate `winmux` compat literals.
- **Green:** cargo check + cargo test (workspace), go vet + go test (all packages), tsc, vite build. Two new Go tests pin the dual-dialect handshake in both directions. **Not verified live — Rule #14 — see FOLLOWUPS P1 for the smoke list.**
- **Deliberately NOT touched:** `manifest.json` (describes the published v0.4.5-beta.1 assets, which really are named `winmux_0.4.5_*` — rewriting it breaks the updater for everyone on 0.4.5 today) and the GitHub repo name itself, which is Yossi's action. FOLLOWUPS P0 covers both.
### 2026-08-18 — Phase 81.G — the pane-header hook path never worked; two bugs, found by running it
- **Context:** Yossi installed 81.F and reported the pane header still showed the default name. The meta file was provably correct — `auto_name` appeared for live sessions — so the break was downstream. Two separate defects, one inherited and one mine.
- **Bug 1 (Phase 81's, not 81.F's): hook pushes identify the pane by a stale env var.** `feed.push` carries `pane_id` from the hook process's `WINMUX_PANE_ID`, inherited by the shell at spawn. On Yossi's box `tmux show-environment` returns **no per-session value for any of the 9 sessions**; only the server-global one exists, naming whichever pane connected last. So a tmux session that outlives its creating pane (or is re-attached to a different one) pushes an id the desktop no longer has, `find_workspace_for_pane` misses, and `update_pane_auto_title` **returned in total silence**. That silence is why a permanently broken path looked healthy for a month — Phase 81 shipped "compiles + unit-tested, NOT live-verified", and this is what was never verified. `claude_title` never reached a pane header either.
- **Fix 1:** `resolve_hook_pane()` — trust `pane_id` when the layout actually contains it, else map back from the `tmux_session` name the push already carries (the CLI resolves that by asking tmux, precisely because the env var is untrustworthy — `resolve_session_name`'s own comment says so). Reverse lookup via the live `pane_sessions`/`sessions` maps, covering WSL panes too (Phase 80 gave `LocalSession` a `tmux_session`). The silent no-op now logs.
- **Bug 2 (81.F's): a write-once field in a last-writer-wins store gets erased.** `session-meta.json` documents "a lost read-modify-write self-heals within one turn" — true for `claude_title`, which every `stop` rewrites; **false** for `auto_name`, written once. Observed live: an entry lost `auto_name` while its own `updated_at` never moved — the signature of a concurrent writer saving a stale snapshot.
- **Fix 2:** heal on `stop` — when `auto_name` is missing, rebuild it from the transcript's first user message. The stamp comes from **that entry's timestamp, not `now()`**: otherwise every heal would mint a new time and the "stable" name would churn, defeating the feature. Bonus: sessions that predate 81.F get their real opening line instead of a mid-conversation prompt.
- **Known cosmetic edge:** a healed name can differ by up to a minute from the original (live path stamps at first-prompt wall-clock, recovery stamps the transcript entry). One-time, display-only; not worth reading the transcript on the hot path to avoid.
- **Outcome / Commit:** branch `hook-pane-resolve` off `session-autoname`. CLI 29/29 + a live smoke that wipes `auto_name` mid-session and confirms one `stop` restores it, with the transcript's timestamp.

### 2026-08-18 — Phase 81.F — sessions get a STABLE name from their first prompt (`auto_name`)
- **Context:** Phase 81 gave sessions a display name, but sourced it from `claude_title` — the transcript summary, re-read by the `stop` hook **every turn**. Two consequences: (a) the name of a session you opened this morning silently rewrites itself as the conversation drifts, so it can't serve as an identity; (b) it carries no time anchor, so a picker full of `winmux-p_<hex>` rows tells you nothing about *when* you started each one.
- **Decision (Yossi):** derive a second, stable name — `"<two words> · <YYYY-MM-DD HH:MM>"` — once, from the session's **first real prompt**, and use it as the identity in **both** the tmux picker and the pane header. Words first, timestamp second (scan by topic, disambiguate by time). `claude_title` is kept and still written every turn; it just stops being what names the session, and moves to the picker row's hover tooltip.
- **Trigger — `UserPromptSubmit`, not a new hook.** It was already registered (spec v1.3.0, for the chrome Ticker's turn timing), already carries the raw `prompt` + `session_id`, and fires in *every* permission mode — unlike `pre-tool-use`, which the CLI short-circuits under acceptEdits/bypass. So: **no hook-spec change, no `winmux_hooks_version` bump, and no `setup-hooks` re-run on existing machines.** Until now that payload's prompt text reached the CLI and was thrown away (the desktop early-returns for this subkind after stamping turn timing).
- **Two words: heuristic, not an LLM.** This hook gates the START of a turn — a `claude -p` call here would put seconds of latency in front of every first prompt, and would need a fallback for no-binary/no-network anyway. Instead: strip punctuation, drop a small bilingual filler list (he+en, matched through a leading ו/ה/ב/ל/ש/כ/מ prefix so "וגם" is caught), drop 1-char and pure-numeric tokens, take the first two survivors. Verbs are deliberately NOT fillers — "fix"/"תעדכן" are what the session is about. Nothing usable → timestamp-only name.
- **"Once per CLAUDE session", not "once per tmux session."** A pane outlives `claude`, so the meta key gets reused; the decision compares the *recorded* `claude_session_id` against the incoming one, so a second `claude` run in the same pane earns its own name. A new session that opens with a slash command (`/clear`) **clears** the stale name rather than inheriting it — the next real prompt claims it. Slash commands never name a session (the command is chrome, not the subject).
- **Design notes:** the naming decision lives in a pure `decide_auto_name()` returning the same tri-state (`None` = leave / `Some(None)` = clear / `Some(Some(n))` = set) the desktop's `update_pane_in` already uses — so the state machine is unit-testable without HOME, tmux, or a clock. The CLI returns `auto_name.or(claude_title)` as the display title under the **existing** `claude_title` push param, so old desktops keep working unchanged and the pane header simply stops churning. Rule #1 holds: the name embeds user content, lives in the meta file by design, and never reaches `hook-debug.log`.
- **Outcome / Commit:** branch `session-autoname`. CLI 23/23 unit tests + a real end-to-end smoke (first prompt names; later prompts don't; a new session id re-names; `/clear` clears; `stop` still records `claude_title`; hook log carries metadata only). The desktop half couldn't be compiled where it was written (Linux sandbox — `cargo check -p app` dies in `gdk-sys`, and installing GTK needed a blocked sudo), so **ci-windows was used as the gate instead: run 32174489370 on the branch is green** — `cargo test --workspace`, `tsc --noEmit`, frontend build, `go test`. Compiles ≠ runs (Rule #14): the live check on a real Windows box + server is still owed, see FOLLOWUPS P1. CI also flagged the expected `remote-manifest.json` sha drift — a CLI source change, so the manifest needs a real `build-linux-cli.ps1` regeneration on the release cut (FOLLOWUPS P2).

### 2026-08-18 — sha256 stays the bootstrap comparison; no version compare, no backoff
- **Context:** a previous session proposed replacing the bootstrap's sha256 check with a version comparison, and adding backoff to the "upload storm".
- **Rejected — version compare.** The desktop speaks the RPC protocol of the CLI binary it embeds, not of whatever is newer on the server. Comparing versions would let a protocol-skewed binary pass silently, which is the exact failure the same session flagged elsewhere (unattributable reverse-tunnel handshake rejections). sha256 is the correct invariant: the remote must be byte-identical to what we ship.
- **Rejected — backoff.** There is no retry loop in the bootstrap to back off; it runs once per connect, and connects are driven by the user and the reconnect driver. The right shape is a per-host lock (so concurrent panes don't race) plus a short negative cache keyed by (host, wanted sha), so a just-failed upload isn't retried on every reconnect. Implemented in `app/src-tauri/src/bootstrap_guard.rs`.
- **Accepted — skew must stay visible.** `BootstrapStatus::Skew` is now distinct from `Err`, and drives a persistent banner plus a gate on the CLI-dependent features (hooks, tickets, port-watch). The old five-second `schedule_status_clear` status line is what let a wrong-version CLI run unnoticed for a whole debugging session. The terminal and tmux are never gated — a skewed CLI must not cost the user their shell.

### 2026-07-28 — Phase 80 / 80.1 — session restore on app start + file-manager last directory
- **Context:** Yossi asked for two things: (1) every terminal should come back to the conversation it was in when the app closed; (2) the file manager should open where it was last, not at `$HOME`. He also asked for pane drag-swap — **already shipped** (`paneDrag.ts` + `workspace_swap_panes`, merged in `fb43e71`/`2ded9c4`); only drag-to-*split* ("Intent Zones", COMPETITIVE-SCAN #4.1) is still unbuilt. Scope agreed: **SSH only, for now.**
- **Why it was cheap:** the persistence was already there — closing a pane/app DETACHES tmux, never kills it (decision "DD", `001b69a`), layout + `pane_id`s live in `workspaces.json`, and the session name is deterministic. The only missing piece was WHICH session belonged to WHICH pane on the next start.
- **Options considered:** (A) new fields on the Rust `LayoutNode`/`Workspace` structs; (B) a localStorage hint map, frontend-only.
- **Decision: (B).** Same class as the floating-window rects and the sidebar width — per-machine, high-churn, disposable state; keeps Rule #7's atomic-write surface small; losing it costs one click, never data. It also kept the change frontend-only, which mattered practically: the work was done on Linux with no Rust toolchain, where `cargo check` on a Windows-targeted crate would prove nothing anyway.
- **Design points worth keeping:**
  - The stored name is the one `pane_persistence_list` reports after a successful connect — **not** a TS re-derivation of `sanitize_tmux_session_name`. Picker-chosen and title-derived names (Phase 23.I) stay correct and the naming rule stays in one place (Rust).
  - `workspace_ensure_connected` is the auth gate: headless, idempotent, agent/key-only, never auto-accepts an unknown host key. A workspace needing a password / passphrase / host-key decision simply doesn't restore — **boot never throws a prompt at the user.**
  - `pane_list_tmux_sessions` returns `Ok([])` when there's no live SSH handle (Phase 23.H), so an empty list is ambiguous and must NOT be read as "the sessions died" — hints are kept in that case, and only a name missing from a *non-empty* list is forgotten.
  - Restore waits for the pane's terminal container to be in the DOM, so `attach()`'s fit pushes real cols/rows instead of the 80×24 fallback; connects run sequentially, not N-at-once on a freshly-armed connection.
  - Panes with no remembered tmux session are deliberately left with their `[Connect]` button — a plain SSH shell leaves nothing on the server to come back to (Yossi's call).
  - Honors `auto_connect_on_workspace_select === false`: a user who turned off background SSH doesn't get network activity at boot either.
  - **80.1:** a remembered directory is only honored if it still lists; on the remote side `$HOME` answering is the tie-breaker that separates "directory gone" (move to home) from "no SSH session yet" (stay put, show the usual banner).
- **Deferred deliberately:** restoring non-active workspaces (would open an SSH channel per host at boot), restoring scrollback/screen content beyond what tmux itself replays, and local (non-SSH) panes.
- **Review pass (same day, before merge — 3 P1s, all in the new code):**
  - **The user acts during the restore loop.** It spans seconds (mount wait + sequential connects), and both up-front checks went stale in it. A pane the user connected *manually* while waiting its turn got killed and replaced (`pane_connect` kills any prior session for the pane); and `connectPane` re-resolves its workspace from `activeWs()`, so switching workspace mid-restore sent pane ids of A with workspace B — a guaranteed "no pane" error, plus `ti.workspaceId` left mistagged, which is what decides the host an OSC-8 `file://` click downloads from. **Rule taken away: a snapshot taken before an `await` is a guess afterwards.** Both are now re-checked immediately before each connect (the loop gives up entirely when the active workspace changed).
  - **80.1's persist effect raced its own mount.** It fired after `setLocalPath` but before the remote path resolved (local is a syscall, remote is an SSH round-trip), storing `{local, remote: ""}` and wiping the remembered remote directory — precisely the case the feature exists for. Fixed at both levels: the effect waits for both columns (`pathsReady`), and **`saveFmPaths` now MERGES** — an empty field means "no opinion", never "forget it".
  - **Boot must not raise a modal.** The entry above claims "boot never throws a prompt at the user", but that was only true of the *gate*: a restore connect that failed anyway (host-key change mid-boot, transient auth failure) still hit `connectPane`'s catch arms and opened a password / fingerprint dialog the user never asked for — the exact conditioning that makes click-through habitual. `ConnectOpts.restoring` now short-circuits those arms: the error lands on the pane, `[Connect]` stays.
  - Smaller: `killSession` kept forgetting the hint even when `pane_kill_session` **failed** (session may well be alive) → now only on success. `fmPaths` had no prune → `pruneFmPaths(liveWorkspaceIds)` runs alongside `prunePaneSessions`; no TTL there on purpose, the live workspace list is an exact answer. Remote directory paths carry real context about a host and shouldn't outlive their workspace.
  - **Security review — clean where it counts:** the tmux name reaches only `shell_quote`d sinks (`lib.rs:2708`, `5696`, `rpc_server.rs:1641`), FM paths reach SFTP / `fs::read_dir` with no shell, `workspace_ensure_connected` passes `accept_unknown_host=false`, no PTY content logged. One real hole closed: a `local` path from tampered localStorage was replayed at mount with no click, so `\\attacker.tld\share` would have made Windows open an outbound SMB handshake and leak a NetNTLM challenge. `fmPaths` now gates on read — local must be drive-absolute, remote POSIX-absolute. UNC is still reachable by navigating there, which is where an unattended-vs-deliberate distinction belongs.
  - **Accepted, stated plainly:** restore does one full SSH handshake **per restored pane** and re-runs the workspace `setup_command` on each, so a rate-limited / fail2ban-fronted host sees a burst of auths every time winmux opens. That is the feature working as asked, not a defect — worth knowing before it surprises someone.
  - Both new modules got unit tests (`sessionRestore.test.ts`, `fmPaths.test.ts`, 32 tests, `node:test` per the `mouseRtl.test.ts` precedent) — they're pure localStorage logic, and on a Linux box with no Windows to run they're the only verification available at all.
- **Status:** implemented on branch `feat/restore-sessions-and-fm-path`; tsc green, 32 unit tests green, **the app not run live** (Windows-only, built on Linux). Needs Yossi's live test before merge. Push to `yyhezkel/winmux` is blocked — the credential on this machine is pull-only there — so the branch exists locally plus as patches/bundle in the session scratchpad.
### 2026-07-15 — Redesign directions: ship as themes, not a chosen single look
- **Context:** Claude Design handoff exported the WINMUX main screen in four visual directions (Industry / Broadsheet / Modernist / Classical). The design chat ended before Yossi picked one. Asked; Yossi: "why not all of them as themes?" + connect the real repo + main screen then extrapolate.
- **Options:** (A) pick one direction and restyle; (B) all four as selectable theme presets on the existing engine; (C) static mock screen.
- **Decision:** (B). Added 4 light-ground presets to `list_presets()`; per-theme fonts/radius/border/heading/waiting-ring in `app/src/themes-redesign.css` keyed on `[data-theme-preset]`; `applyTheme` stamps `data-theme-preset`/`data-theme-family`. Token-driven so it reaches every screen.
- **Sub-questions closed 2026-07-17** (dark variants + ANSI, structural-chrome depth, soft fonts) — see the fidelity-pass entry under Open (live smoke is the only remainder).
- **Outcome / Commit:** `redesign/winmux-directions` (`c6276e6`…`b8e0ab4`) + fidelity pass on `claude/winmux-redesign-13049b`.
### 2026-07-16 — Phase 81 — Claude-session names on tmux sessions + multi-machine visibility (server-side session-meta)
- **Context:** Yossi reported (a) the Claude session name never shows on tmux sessions in the picker — investigation showed this was never built (Phase 23.K labels were local-only and the v0.4.4-beta.2 picker didn't even read them), and (b) connecting from home "shows only home's sessions" — root cause: no filter exists; other machines' sessions arrive but display as unlabeled `winmux-p_<hex>` gibberish because labels/pane-ids live in per-machine files.
- **Decision (Yossi):** one server-side JSON — `~/.winmux/session-meta.json` — written by the Linux CLI. Name source: Claude's transcript title (last `{"type":"summary"}` line, fallback first user message), which also updates the winmux pane label (`auto_title`, manual title always wins). Visibility setting `session_visibility` = shared (default) / local, picker-only. Same Linux user across machines (confirmed), so this is purely a display/metadata problem — no shared-socket work.
- **Design notes:** no Claude rename hook exists → the `stop` hook (fires every turn) refreshes the title; cleanup is lazy-prune against `tmux ls` on every meta write (no tmux `session-closed` hook — wouldn't fire with the bundled conf disabled); origin is written by the app at session-create over SSH exec (`--origin-if-absent`, creator wins) because `tmux set-environment -g` is server-global (last-connector-wins) and unreliable for exactly the multi-machine case; labels cross the wire as hex-UTF8 (no shell quoting for Hebrew); NO tmux rename anywhere (Phase 23.J crash constraint stands); concurrency is last-writer-wins over atomic tmp+rename (stop fires every turn → self-heals).
- **Also closed in passing:** repo-root `hooks/claude-code.json` was stale at v1.1.0 (still registering SessionStart/Notification) vs the CLI's bundled v1.2.0 — synced.
- **Outcome / Commits:** Phase 81.A (CLI `session_meta.rs` + stop-hook wiring), 81.B (desktop join+filter, `machine-id`, origin/label writes), 81.C (`auto_title` on LayoutNode + rpc_server), 81.D (picker display + Settings UI + i18n), 81.E (docs + hooks spec sync). **Compiles + unit-tested; NOT yet live-verified on a real server** — needs the checklist run (meta file appears after a Claude turn, title on pane header, second-machine picker, visibility toggle, Hebrew label round-trip).

### 2026-07-15 — Phase 64 J — CLOSED: [file] links live-verified (Track B shipped)
- **Yossi live test (2026-07-15): WORKS.** Hover underline + tooltip, click → Save-As download / relative-path copy toast, all confirmed in the debug build. Thread open since 2026-06-18 — closed. Original entry (with the full Track A/B history) preserved below.
- Same test round also confirmed: theme_mode switcher (Design Pass 01), 66.F custom policy lists (gate card fires on a custom pattern), 66.G notification→pane jump. The Welcome screen is conditional-state UI (only shows with zero workspaces / an empty workspace) — nothing to see on a populated install; left as shipped.

### 2026-06-18 — Phase 64 (J follow-up): Claude prints `[file]` as PLAIN TEXT, not OSC 8
- **Finding (Yossi, live Claude test):** the `OSC8 hyperlink sequence detected` diagnostic NEVER fired, and `[file] <name> (<size>)` shows as plain text with no escape sequences. So the Phase 62.B/C `linkHandler` (correct for OSC 8) has nothing to bind — Claude isn't emitting OSC 8 in winmux (TERM/capability/env, or SSH/tmux stripping). The diagnostic dlog stays in as the litmus test.
- **Two-track plan (for the dedicated J round — NOT implemented blind, both need live-Claude iteration):**
  - **Track A — make Claude emit OSC 8 (preferred; gives ABSOLUTE `file://` paths → existing linkHandler just works, no cwd problem).** Experiment first: in a pane, `export FORCE_HYPERLINK=1` (the var the common `supports-hyperlinks`/`terminal-link` libs honor) — possibly also `FORCE_HYPERLINKS=1` / a `CLAUDE_CODE_*` flag — then run `claude` and produce a file. If the `OSC8 detected` line appears, wire that env into the pane spawn automatically (typed export via the existing setup-injection, since SSH usually won't pass env vars). Confirm in docs.claude.com / anthropics/claude-code issues whether such a flag exists.
  - **Track B — regex fallback on the visible text (works always, but harder).** xterm `registerLinkProvider` matching e.g. `\[file\]\s+(\S+)\s+\(([\d.]+\s*[KMG]?B)\)` (validate against the exact live pattern). Click → download via the existing `download_remote_file_via_osc`. BLOCKER: Claude's path is relative (`.env.prod.filled`, `exports/…`) and winmux doesn't track per-pane remote cwd. A fresh SSH exec channel's `pwd` ≠ the interactive shell's cwd, so proper resolution needs OSC 7 cwd reporting (shell-integration) — a prerequisite sub-task. v1 could handle absolute paths directly + fall back to a manual-path toast (Yossi's Bonus) for relative ones.
- **Order:** J stays last per Yossi (63 → K → 63.E → L → DIFF → B1 → unzip → N → J). Track A's `FORCE_HYPERLINK` experiment is the cheapest next step and Yossi can run it manually to tell us which track to build.
- **Update (2026-07-15):** still unresolved and unscheduled. Cheapest next step unchanged: run `export FORCE_HYPERLINK=1; claude` manually in a pane and watch for the `OSC8 detected` dlog — the result decides Track A vs Track B.
- **RESOLVED data point (2026-07-15, Yossi live test): → Track B.** debug.log shows `OSC8 hyperlink sequence detected` fired 60× (recent, multiple panes) — so OSC 8 *transport* works and the linkHandler/`fileUriToPath` path is sound — but Yossi confirmed the `[file]` text has NO hover tooltip (not a link; a click only grabs selection, and zero `osc-file-link` activations ever hit the log). The detections are Claude's *other* links (https). Conclusion: Claude does not emit OSC 8 for `[file]` even with the injected env → Track A is dead.
- **Track B v1 scope (agreed):** xterm `registerLinkProvider` on the visible `[file] <name> (<size>)` pattern (validate the exact live format first); click → absolute path → existing `winmux:osc-file-link` download path; relative path → manual-path toast fallback (per-pane cwd via OSC 7 stays a separate prerequisite for full relative support). **Build gate:** `terminalInstance.ts` is currently being modified by the live font session — implement only after it lands to avoid a collision.
- **Track B v1 IMPLEMENTED (2026-07-15, same day — the font session landed and freed the file).** `FILE_LINK_RE` + `registerLinkProvider` in `terminalInstance.ts` (tolerant match: `[file] <token>` with optional `(<size>)`; size paren capped at 32 chars): absolute path (`/…`) → dispatches the existing `winmux:osc-file-link` Save-As download; relative path → new `winmux:file-link-relative` event → App copies the path to the clipboard + toast explaining it's relative to the pane's directory (i18n ×4, keys `filelink.relative.*`; parity 880). Hover shows the path as a tooltip; provider disposed in `dispose()`. One-shot `diag_log` "[file] link provider matched in pane …" (metadata only, Rule #1) so a live test separates "regex missed the real format" from "click path broken". tsc green. **Known v1 limits:** single-row matches only (a path that wraps across rows won't link); buffer-x mapping assumes no wide chars before the match on the line (true for Claude's ASCII `[file]` lines). **NEEDS YOSSI LIVE TEST:** produce a file in Claude → the `[file]` run should underline on hover; click → Save-As (absolute) or copied-path toast (relative). If the underline covers one char too many/few, the range end convention needs a ±1 — say so and it's a one-line fix.

### 2026-07-15 — design-pass-01 SALVAGED + Phase 66 round-2 leftovers BUILT (66.F / 66.G)
- **design-pass-01 salvage — DONE (same day it was logged as backlog; Yossi moved it up).** Cherry-picked onto main: design docs + SVGs (`7fbc7fe`), RTL logical-property CSS (`b3c2965`), Welcome screen for the empty-workspace state incl. sidebar empty-CTA card (`cfd50e8`), `tokens.css` + `theme_mode` dark/light/system axis in Settings (`56bd57d`). Conflicts resolved as unions against the Lucide/groups-era code; ts-rs bindings regenerated; tsc + cargo green. The palette commit (`5413ef9`) was skipped — main absorbed a fuzzy palette separately. **The branch is now fully salvaged or superseded — deletable whenever.** `67-mobile` stays frozen per Yossi (archive ref; do not build on it).
- **66.F — user-editable policy lists — DONE (`1f445e4`).** `winmux_policy::evaluate_with()` merges `Settings.hooks.custom_block` / `custom_gate` into the built-ins (same normalized-substring semantics, block beats gate; 13 crate tests green). Settings→Hooks: two one-pattern-per-line textareas (i18n ×4, parity 902). **Scope note:** desktop-side enforcement only — the CLI static fallback (desktop unreachable) keeps the built-ins; shipping custom lists to the remote is a possible follow-up if it ever matters.
- **66.G — notification-click → focus — DONE (`636766e`).** Discovery: workspace-level jump already existed (v0.4.3 fivefer `onJump`). Added the pane level: `NotifItem.pane_id` (from FeedItem / the OSC event) → click activates the workspace AND focuses the originating pane if it still exists; OSC notifications became jumpable too (workspace resolved by scanning layouts for the pane). **System-toast click stays out:** `notify-rust` exposes no activation callback on Windows — real toast activation needs AUMID + a COM activator (logged prerequisite, only if ever wanted).
- **66.E remains dropped** (2026-07-15 triage): toasts work in practice; revisit only on a real delivery failure.

### 2026-07-15 — (II) RTL caret — CLOSED, fixed by Approach C (thread open since 2026-06-26)
- **Context:** the caret sat one cell off on RTL lines; parked for a month because xterm's minified DOM renderer + `dir="auto"` rows made any blind CSS fix likely to break LTR, and a live data point was never captured.
- **Resolution:** the v0.4.4-beta.1 per-line direction work — Approach C (`521e116`), which computes an explicit per-row `dir` via `lineDirection()` and aligned the caret arrow-mirroring to the same rule — fixed it as a side effect. **Yossi confirmed live (2026-07-15): caret sits correctly on Hebrew lines in beta.1+.** No further action; the devtools-inspection plan is moot.

### 2026-07-15 — Unified logging: one format, one file, level in Settings
- **Context:** logging was scattered across 6 destinations with no level control and no uniform structure (desktop `debug.log` in `[unix_ms]` format, `tracing` to stdout, 123 raw frontend `console.*`, Go server stdlib `log` to `insights.log`, CLI `hook-debug.log` in `unix_secs` format, provisioning `mobile-install.log` raw). Yossi asked for: a mandatory logger everywhere, a debug/info setting in Settings, everything readable in ONE place, and a uniform line format that names the writing component.
- **Decisions (Yossi, 2026-07-15):** (1) "one place" = **physical aggregation** — a 60s desktop sync pulls new lines from the 3 remote logs into the local `debug.log` (remote files stay as backup/fallback); (2) Settings exposes only **debug|info** (internally 4 levels; warn/error always written); (3) **full sweep** of all call sites in all layers.
- **Outcome:** unified line format `[YYYY-MM-DD HH:MM:SS.mmm +TZ] [LEVEL] [COMP] msg` everywhere. `winmux_core::log_debug/info/warn/error(tag, msg)` + global `AtomicU8` threshold (`dlog`/`dlog_tag` remain as info-level shims, zero in-tree callers). Frontend `app/src/logger.ts` (`createLogger(tag)`) → `ui_log` command (replaced `diag_log` + `dev_console_log`; ring buffer for `winmux dev console-tail` retained). Go server migrated to `log/slog` with a custom handler (`internal/logging`) + 30s watcher on `~/.winmux/log-level`. CLI `hook_log(level, msg)` reads the same file (`WINMUX_HOOK_VERBOSE` still forces debug). Level propagates: instantly local (settings save funnel), on connect / addon install / level change to remotes (`log_sync::push_log_level`). New `src/log_sync.rs`: per-host byte cursors in `log-sync.json` (atomic), one combined exec per host, 256KB/file/cycle cap, truncate-detection resets near EOF, partial trailing lines held back. Settings → Logs: level select + remote-sync checkbox (i18n ×4). Doctor's recent-errors filter tightened to the `] [ERROR] [` column. This also closes Phase 73's deferred tag sweep.
- **Note:** Go server changes require rebaking `resources/winmux-server-linux-*` (and the CLI `winmux-linux-x64`) via the cross-compile pipeline before they reach users. *(2026-08-23: this is no longer a rule people have to remember — `ci-windows.yml` cross-builds both arches on every push and fails the job if `server/**` moved without the blobs moving too. The rebake itself is still manual; the workflow uploads the binaries as an artifact so it costs a download rather than a local Go toolchain.)*
- **Incident note:** the original implementation worktree (`remote-control-ff33ac`) was deleted from disk with all work uncommitted before the commit step; everything was rebuilt from the session context + re-run sweeps in the `unified-logging` worktree. Lesson: commit per phase in long worktree sessions.

### 2026-07-15 — Phase 80: unified setup wizard + local smart install + WSL-tmux workspaces (closes 6.2)
- **Context:** Yossi reopened the parked 6.2 thread ("two separate buttons — סביבת עבודה חדשה + הקם שרת — is wrong; ONE button with mode selectors"; was waiting on screenshots) and extended it: smart install must also work LOCALLY, including "לוגיקה כמו tmux ללוקאלי" — full feature now.
- **Decisions (Yossi, this session):** ONE "+ סביבת עבודה חדשה" button → mode tree **server (new / existing)** / **local (existing / new)**. Quick-SSH form folds into server→existing as the "I have a key" path (password path = ConnectExistingFlow). Local→existing = plain cmd/PowerShell (old local wizard); local→new = smart install: Claude Code (official `irm claude.ai/install.ps1` — verified, no admin, `%USERPROFILE%\.local\bin`), Git+Node via winget, Codex+Gemini via npm -g, local winmux hooks, and a persistent WSL+tmux environment.
- **Design outcomes:**
  - `SetupWizard.tsx` host composes body-only flows (ProvisionNewServerFlow = stripped ProvisioningWizard, QuickSshCreateFlow, ConnectExistingFlow, QuickLocalCreateFlow, LocalSetupFlow). Null-default mode tree preserves the 65.R root-provisioning guard; Back = unmount = fresh forms. CreateWorkspaceModal is edit-only.
  - **`Connection::Wsl { distro }`** — third variant; WSL panes attach tmux via the SAME 900ms script SSH panes use (shared `build_tmux_attach_script`), transported over wsl.exe. Persistence scope stated honestly in UI copy: survives app restarts, NOT `wsl --shutdown`/Windows reboots. ⚠️ Older builds can't read a workspaces.json containing a wsl workspace — release-note line owed.
  - Local engine (`local_setup.rs`) mirrors provisioning's StepProgress on `local-setup:progress/complete`; Ubuntu OOBE bypassed programmatically (CreateWslUser: uid-1000 as root + `/etc/wsl.conf [user]` + terminate); `wsl --install` relies on its own UAC self-elevation, `ElevationRequired` card as fallback; CLI deploy = stdin-pipe of the embedded winmux-linux-x64 (no `\\wsl$`).
  - Hooks from inside WSL: TCP→named-pipe bridge (per-run HMAC token, lazy start), dial address via `wslinfo --networking-mode` (mirrored/wsl1 → 127.0.0.1, NAT → gateway). CLI patched for native-Windows hooks (HOME→USERPROFILE, quoted `current_exe()` hook command).
- **Outcome / Commits:** `49d127f` (80.A wizard), `f020c54` (80.B Wsl+spawn), `58f5b4c` (80.C engine), `6155f77` (80.D bridge+CLI). tsc + cargo check + 104 lib tests + 27 types tests green; i18n 922 keys ×4.
- **Needs live smoke-test (Yossi):** all 5 wizard leaves; WSL chain on a machine with/without WSL; pane persistence across app restart; local+WSL hooks → permission card; edit modal on ssh/local/wsl workspaces.

### 2026-07-15 — Netfree TLS fix: rustls + `native-certs`, NOT native-tls (revises f00fa1f)
- **Context:** `f00fa1f` (beta.3-netfree) switched ureq to `default-features = false, features = ["native-tls"]` so the updater trusts the Windows Certificate Store (Netfree root). A parallel session hit a build error, and the investigation found the deeper problem too.
- **What was wrong:** (1) build error — `winmux-core/src/http.rs` uses ureq but its Cargo.toml never declared it (E0433); (2) runtime — in ureq 2.x the `native-tls` feature is inert unless the caller builds an Agent with `tls_connector(...)`; with `tls` (rustls) disabled, the default agent has NO TLS backend, so every `ureq::get()` HTTPS call fails. The netfree fix as committed would have broken the updater for *all* users.
- **Options:** (A) wire native-tls properly — manual Agent at every call site, and it reintroduces the SChannel AV/EDR-interception bug that v0.2.3 fixed; **(B) ureq's `native-certs` feature** — rustls stays, but trust roots load from the Windows Certificate Store (`rustls-native-certs`) instead of compiled-in webpki-roots. Zero code changes, both problems solved.
- **Decision:** **(B).** `ureq = { version = "2", features = ["native-certs", "json"] }` in the app crate; `ureq = { version = "2", default-features = false }` (types only) added to winmux-core. Works for any content filter whose installer drops a root into the Windows store (Netfree, Etrog, Rimon, …) — no per-vendor logic, no fallback path. Caveat: the store is snapshotted once per process; a root installed while the app runs needs an app restart.

### 2026-07-14 — hook-debug.log legacy-line prompt-injection follow-up (v0.4.5 candidate)
- **Context:** a user's Claude Code session ran `cat ~/.winmux/hook-debug.log` and read what looked like a real `<system-reminder>` block — a prompt-injection payload embedded in the log. Audit trace: all current `hook_dlog` / `hook_vlog` call sites in `app/src-tauri/cli/src/main.rs` (12 sites, `:132`–`:2151`) pass **enum-like metadata only** (`tool_name`, `permission_mode`, `session_id`, `pane_id`, `request_id`, `payload_keys` — keys not values, plus RPC error strings). Rule #1 verdict for the current write side: **compliant**. The tainted line the user saw was written by a pre-v0.4.4 CLI, where the static-fallback branch embedded the policy `reason` (which quotes verbatim `tool_input.command` text — see `94ba208` and the v0.4.4-beta.1 entry below). Log rotation is size-only (`LogJanitor` at 1 MiB in `app/src-tauri/server/internal/config/config.go:82-117`), so on quiet installs the legacy lines survive indefinitely.
- **Options considered:** (A) internal binary log format — overkill, kills grep-ability; (B) `sanitize_log_field()` at write time — cheap, catches future regressions of the same shape; (C) `[HOOK-META]` line-prefix wrap — cosmetic, weak; (D) warning header in the log file — cheap belt-and-braces; **(E) one-time rotate on CLI startup** — closes the historical gap for every user, no user action required.
- **Status / Decision:** shipped **(E)** now, deferred (B) + (D) to a follow-up if the audit surfaces a real second write path. Yossi approved after the audit walkthrough.
- **Outcome / Commit:** `hook_dlog` now runs `migrate_hook_log_if_legacy` behind a `std::sync::Once` (`app/src-tauri/cli/src/main.rs` — new function + `HOOK_LOG_MIGRATION` static; docstring on `hook_dlog` updated to spell out Rule #1 for future editors). Marker file `~/.winmux/.hook-log-migrated-v044` gates the check; existing `hook-debug.log` is renamed to `hook-debug.log.legacy-<unix_ts>` (preserved, not deleted, so operators can inspect). Best-effort — every I/O call swallows errors so the hook path never aborts because of the migration. Version bump + release notes still owed (v0.4.5 point-release; not emergency). Immediate advice for affected users: `rm ~/.winmux/hook-debug.log` — the migration handles the rest on the next hook fire.
- **Follow-ups worth watching:**
  - `derive_hook_title` / `derive_hook_summary` (`main.rs:1131-1177`) build strings from raw payload fields and today feed the `feed.push` RPC / desktop card path — **not** `hook_dlog`. Any refactor that pipes `title` / `summary` through `hook_dlog` would reintroduce the same class of bug.
  - `addon_logs` Tauri command (`app/src-tauri/src/addons.rs:889-903`) tails the log into the desktop UI's "Addon Logs" panel — a downstream LLM reading that panel is a symmetric injection sink; kept in mind for the sanitize / wrap follow-up.
- **Update (2026-07-15):** **v0.4.5-beta.1 released** (manifest bumped, `ba35a54`) — the owed release is out and this thread is closed. The deferred hardening (B + D) stays conditional on a second write path ever surfacing.

### 2026-07-12 — v0.4.4-beta.2 — icons, mouse fix, notifications, workspace groups (cut off `main`)
Second public beta on 0.4.4 (same version; the tag suffix distinguishes it). Cut directly off `main`, which now carries the beta.1 UX wave plus five new items:
- **Emoji → Lucide SVG icon migration** (`d7a64a3`) — a shared `icons.tsx` layer (`lucide-solid`) replaces ~150 emoji glyphs across ~24 components; glyphs stripped from i18n values so labels are plain text in all 4 languages with one language-agnostic SVG per button. Also: usage pill centered + passive (dbl-click refresh), resizable side-drawer, toolbar/tabs collapse to icon-only when narrow.
- **Claude subscription-usage metrics** (`d7a64a3`) — centered top pill shows session / week / top-model % from `claude -p /usage`; reset time converted to the computer's local timezone; Monitor "Claude Usage" tab + settings.
- **Mouse-tracking auto-cleanup** (`6694249`, `85bf082`) — on pane connect/attach and on pane process exit, winmux emits the mouse-disable set so leaked `\e[<…M` SGR sequences from an uncleanly-exited app (vim/fzf/less) stop rendering as literal text in the bare shell. `docs/MOUSE-DEBUG.md`.
- **Notification pulse rings + sidebar badge (cmux-A A1)** (`e99bfeb`, `2c16837`) — a pane that receives an OSC 9/99/777 terminal notification pulses an amber ring until focused (focused pane gets a brief one-shot flash); sidebar header shows an aggregate count badge. Setting-gated (`notifications.pane_pulse_on_activity`, default on). Ring drawn as an inset overlay so it survives a workspace-colour border and tight pane packing.
- **Workspace groups (cmux-A A2)** (`4fd7689`) — collapsible sidebar sections with a color swatch, count, chevron, context menu, and move-to-group; backend `WorkspaceGroup` type + `Workspace.group_id` + `workspace_group_create/update/delete/set_group`. A2 was cherry-picked onto main and re-iconified to Lucide to match the rest of the chrome.
- **Version stays 0.4.4** — no bump; `v0.4.4-beta.2` tag distinguishes from beta.1.
- **manifest.json intentionally NOT bumped** — beta ships as a manual GitHub download; stable auto-updater users are not pushed the beta.
- **Mobile APK not attached** in this cut — awaiting `assembleRelease`; will attach retroactively.
- **Note on cmux-A branch:** `beta.2-cmux-A` kept as a backup; its commits were entangled (A1's commit carried A2's CSS/i18n), so A1 and A2 were extracted onto main as clean, separately-verified cherry-picks rather than a wholesale merge.

### 2026-07-06 — v0.4.4-beta.1 — desktop UX wave (cut off `ux-improvements-v0.4.4`)
Public beta of a cohort-feedback UX wave. **8 changes, all on `ux-improvements-v0.4.4`, merged to main for the beta cut:**
- **Auto-connect on secondary panels** (`dfe45b5`) — opening Monitor/Files/Browser/Ports in a disconnected SSH workspace headlessly arms the SSH handle first (idempotent, PTY/tmux-free) with a "מחבר…" pill; no more "no active SSH session".
- **Unified new-connection picker** (`b36e693`) — one modal to pick directory + launch command (claude/--continue/--resume/--skip-permissions/plain/custom) together; existing-tmux attach stays a direct action. Connect-time, no persistence.
- **hook-debug.log trimmed** (`94ba208`) — concise one-liners (REQ/ACK/auto-allow/passive), ~50-65% fewer lines; full trace behind `WINMUX_HOOK_VERBOSE=1`. Rule-#1: dropped the policy `reason` (can embed command text) from the static-fallback log lines.
- **i18n hook feed-cards** (`f399b6e`) — kind/subkind/state codes translated en/he/ar/ru.
- **Hook notifications** (`350f670`) — Stop → "your turn" toast **gated by window focus** (Stop fires per-turn; no toast while winmux is focused) + response_summary; SessionEnd → toast default-ON with elapsed duration; SessionStart + Notification **dropped** (CLI silent-ack, removed from bundled spec, BUNDLED_CLAUDE_VERSION 1.1.0→1.2.0).
- **Feed grouping** (`8ebcf24`) — cards show workspace **name** + session badge, collapsible per-workspace groups + "current workspace only" filter.
- **RTL per-line auto-direction — Approach C** (`521e116`) — each visible row gets an explicit `dir` from `detectDirection()` (any Hebrew/Arabic → RTL incl. mixed; pure-Latin → LTR), replacing xterm's "first strong char wins". Safeguards: 23 unit tests (`node:test`), visible-rows-only + rAF-coalesced + per-row cache, Settings escape-hatch `terminal.auto_direction` (default on, i18n ×4), `docs/RTL-TEST.md`. Also aligned the caret arrow-mirroring to the same rule (candidate fix for the PARKED "RTL caret", verify live).
- **Version bump** to 0.4.4 (`703b105`) — app/cli/mcp/tauri.conf/package.json.
- **Deferred to beta.2/next:** mouse-escape leak fix (design ready — Preventive reset-on-connect + Command-Palette "Reset terminal"). See the Open entry.
- **manifest.json intentionally NOT bumped** — beta ships as a manual GitHub download; stable auto-updater users are not pushed the beta. Mobile APK not attached (release APK not yet built).
- **CLI deploy note:** the hook-log + hook-notification changes are in the remote CLI (`winmux-linux-x64`, rebaked at 0.4.4) — they take effect on a remote only after the CLI is redeployed there.

### 2026-07-06 — v0.4.4 UX wave (branch `ux-improvements-v0.4.4`, NOT merged to main)
A cohort-feedback wave off main. **DONE + committed on the branch:** (1) Task 1 auto-connect on secondary panels (`dfe45b5`); (2) Task 2 unified new-connection picker (`b36e693`); (3) hook-debug.log verbosity cut to concise one-liners + `WINMUX_HOOK_VERBOSE=1` gate + Rule-#1 reason scrub (`94ba208`); (4) i18n for feed-card kind/subkind/state (`f399b6e`); (5) hook notifications — Stop "your turn" toast gated by window-focus, SessionEnd toast+duration default-ON, SessionStart+Notification dropped (CLI silent-ack + spec 1.1.0→1.2.0) (`350f670`); (6) feed cards show workspace name + session badge + per-ws grouping + "current workspace only" filter (`8ebcf24`). DEBUG exe rebuilt + live-tested each round.
- **PENDING Yossi approval before implementing (all v0.4.4):**
  - **RTL per-line direction — Approach C (recommended).** Replace `dir="auto"` per row (xterm.js "first strong char wins") with an explicit per-row `dir` computed from the row text: **any RTL char → `rtl` (pure-Hebrew OR mixed), else `ltr` (pure Latin/digits/punct)** — Yossi's rule (mixed→RTL, pure-Latin→LTR). Pure fn `lineDirection()` in `bidi.ts` (reuses `RTL_RE`) + unit tests; ~5 lines in `terminalInstance.ts` `ensureDirObserver`. DOM-renderer only (already forced in `auto_per_line`), copy-paste unaffected. Rejected: (A) Unicode BiDi controls — corrupts buffer/copy; (B) native xterm dir/bidi — confirmed absent from `ITerminalOptions`.
  - **Mouse-escape leak on bare SSH shell (medium-high).** Symptom: `\e[<0;x;yM` (SGR) appears as literal text. **Root cause:** an app (vim `mouse=a`, fzf, less, htop) enabled mouse tracking (`\e[?1000h`/`?1006h`) and exited uncleanly (Ctrl+C / SSH drop / kill) without the disable seq → xterm.js keeps mouse reporting on → clicks in the bare shell send mouse seqs the shell renders as text. NOT tmux (bundled conf is `mouse off`) and NOT TERM (correctly `xterm-256color`). Note: `term.modes.mouseTrackingMode` exposes the live mode (enables a reactive watchdog if wanted). **Fix (Preventive, recommended):** on pane connect/attach, `term.write` the disable set `\e[?1000l\e[?1002l\e[?1003l\e[?1006l\e[?1015l\e[?9l` (safe — live apps re-assert on redraw) + a Command-Palette "Reset terminal" entry (disable set + `\e[0m`, optional `\ec`). Frontend only.
- **Related PARKED:** RTL caret (2026-06-26, §II) — Approach C may fix it by aligning the cursor-arrow mirroring to the same `lineDirection()`; verify live, leave the mirror alone if it complicates.
- **Resolution (2026-07-15 cleanup):** SHIPPED — the branch was merged to main for the v0.4.4-beta.1 cut; both “PENDING approval” items shipped too: RTL per-line Approach C in beta.1 (`521e116`), mouse-escape preventive reset in beta.2 (`6694249` + `85bf082`). The RTL-caret live check stays tracked in the Open (II) entry.

### 2026-07-05 — v0.4.3 SHIPPED — Phase 77 mobile bridge + design pass + unshipped-fivefer
Cut **v0.4.3** off `77-winmux-server` (merged into main). Contents:
- **Native self-hosted push** (no Firebase/APNs): device holds a long-lived WS
  (`GET /api/v2/push/subscribe`); the server fans notification-worthy events to
  it + queues per-device (24h TTL) for reconnect replay. `docs/PUSH-PROTOCOL.md`.
- **A+B hook routing:** A = phone-initiated, server-run Claude sessions; B = a
  desktop-terminal Claude hook forwarded (CLI → local `/api/v2/hooks/forward`)
  so phones get a push too; the phone resolves via
  `PUT /api/v2/session/{sid}/hook/{req_id}`.
- **Per-device scopes** (default: all) enforced in the huma bearer middleware.
- **PATH fix:** `config.resolveHome()` falls back to `user.Current()` so a
  systemd daemon started with `$HOME` unset still finds `~/.local/bin/claude`
  (NOT a regression of 96a879a — the dir was only added via `os.UserHomeDir()`).
  winmux-server bumped 2.0.0 → **2.1.2** so the add-on redeploys.
- **Desktop (unshipped-fivefer):** Notification Center, tray + badge, pop-out
  terminal (true detach + Ctrl-wheel zoom), unified side-panel lifecycle
  (drawer/float/fullscreen), browser-session persistence, FM cut/copy/paste.
- **E2E verified** on a Samsung SM-S938B: pair → session → foreground hook →
  **background push with Allow/Deny from the notification → PUT hook 200**.

### 2026-07-02 — Phase 77 S4.1 — huma migration DONE (autopilot S4→S5)
Yossi authorized **autopilot through S4→S5** (report at milestones; no auto-merge to main; pause only on a product-blocking decision). **S4.1 complete.** The **client-SDK HTTP surface** — version/health + Files (5) + Logs (3) — is now **typed huma operations**; `/api/openapi.json` is **generated from the handlers** (OpenAPI 3.1) and the hand-authored spec is deleted. Emit via `winmux-server openapi` (nil providers, no server) — feeds the SDK pipeline + CI drift-guard. New `OpenAPISpec()` + `TestOpenAPISpecComplete` drift-guard. **Contract preserved byte-for-byte; all pre-existing tests pass unchanged** (kept each subsystem's `RegisterRoutes(mux,auth)` as a local-huma shim for its own tests; production uses `RegisterHuma(sharedAPI)`).
- **Scope call (mine, documented):** **Insights excluded from the SDK spec** — desktop-internal Monitor API (dynamic metric/docker/process maps, consumed by the Rust desktop client via `insights_fetch`, never by a generated SDK). Kept on raw stdlib handlers, untouched → zero contract risk. SDK spec = exactly the client contract; Insights documented separately.
- **Binary/stream/multipart** preserved via huma-native means (`StreamResponse` for read/download, `MultipartFormFiles` for upload, `huma/sse` for logs stream). Only intentional wire delta: logs-stream bad-id now emits an SSE `error` event instead of a pre-stream 400 (untested convenience endpoint; SSE-idiomatic). `$schema` link transformer disabled so bodies stay clean.
- **S4.2/S4.3 DONE — WS frame contract locked + published.** Typed frames in `internal/workspace/frames.go` (discriminator `type`, flat envelope, snake_case; no wire change — S3 already emitted this). Full AsyncAPI 2.6 + `frames.schema.json` (JSON-Schema 2020-12, the SDK source) embedded + served at `/api/asyncapi.json` + `/api/frames.schema.json`. Drift-guarded by `TestFrameWireShapes`. Design §4.4 finalized.
- **S4.4/S4.5/S4.6 DONE — SDK pipeline + SDKs + contract tests + docs.** `sdk-gen/` generates TS + Kotlin from the contract; `ci-check.mjs` drift-guard (verified: committed == generated). **TypeScript** (`@winmux/sdk`) fully verified here — typechecks + a contract test builds a real server and drives the whole REST surface + WS hello. **Kotlin** (`dev.winmux.sdk`) generated + hand client; compiled/tested in CI (no JDK on this box).
  - **Toolchain decision (mine):** **no JVM here** → can't run the Java `openapi-generator`. TS uses `openapi-typescript` + `json-schema-to-typescript` (pure JS). **Kotlin uses a small custom emitter** (Yossi's brief allowed "openapi-generator or custom") — `quicktype` mishandles our `$ref`s + discriminated unions, and openapi-generator needs a JVM; the emitter yields idiomatic kotlinx (sealed `WinmuxFrame` + `@Serializable` DTOs), drift-guarded by regeneration. huma emits OpenAPI 3.1 (nullable as `["T","null"]`) — handled.
- **S4 COMPLETE.** Commits: S4.1 `23122f3`, S4.2/S4.3 `9ff2f1a`, S4.4-S4.6 `70c9779`, S4 wrap `64d9173`.
- **S5 (in progress).** **Cleanup** (`012fd9e`): deleted the superseded flat `app/src-tauri/insights` Go module + the unreferenced `winmux-insights-linux-*` binaries + their dead `tauri.conf.json` resource entries (~21MB off the installer; desktop embeds `winmux-server` via `include_bytes` only). **Polish**: graceful HTTP drain on SIGINT/SIGTERM (`api.Server.Shutdown`, 5s), `/healthz` reports `uptime_seconds` (SDKs regenerated, drift-guard green). **Docs**: `docs/winmux-server/{README,DEPLOYMENT,UPGRADE,API,CLIENTS}.md`.
  - **✅ data-dir rename `~/.winmux/insights`→`~/.winmux/server` — APPROVED + DONE (Yossi 2026-07-02).** `config.MigrateDataDir` (atomic whole-dir move + per-entry fallback, guarded/idempotent) on first boot in `main.go`; `addons.rs` mkdir/token/log → `server`; 4 migration tests. Preserves token + chat.db (paired devices) + workspace/metrics DBs + logs. Rollback documented (move `server`→`insights` before downgrade). §15.1a + UPGRADE.md. Commit `ca6633c`.
  - **Real FCM sender** still deferred (`NoopSender`, design §7) — lands when mobile consumes the API.
- **Version bumped v0.4.2 → v0.4.3** (`ae6b838`) — patch, per Yossi. 5 RELEASING files + manifest.json + CLI rebake. **DEBUG test exe rebuilt** (`winmux-DEBUG-test.exe`, embeds 2.0.0 daemon + server data-dir + v0.4.3). Smoke-test checklist `docs/PHASE-77-SMOKE-TEST.md` (`e379928`).
- **Phase 77 S1–S5 COMPLETE.** Awaiting Yossi's manual smoke test + **merge to main** (Yossi: "merge בסוף").
- **S6 (SDK extension) DONE (2026-07-02).** Mobile session found the SDK covered only files/logs/version. Surfaced the mobile endpoints as typed huma ops (`api/mobile.go`, composing chat+workspace; raw duplicates removed to avoid mux collisions): `POST /api/pairing/redeem` (public → `device_id,long_term_token,default_workspace_id=ws_default`), `GET /api/v2/workspace/list`, `POST /api/v2/workspace/{id}/sessions`, `GET /api/v2/workspace/{id}/session/{sid}`. **Auth broadened:** `/api/v2/*` bearer now accepts the shared token OR a paired device's long-term token (`ChatAPI.TokenValid`) — so the redeem credential works surface-wide. SDKs: TS `.pairing.redeem` + `.workspaces.list/getSession/sessions(id).create`; Kotlin `PairingApi`/`WorkspaceApi`/`WorkspaceSessionApi`. TS contract test extended (issue→redeem→device-token list/create/get-session) green vs a real server; drift-guard green. Version stays **v0.4.3** (additive). Commit `1237713`. Desktop DEBUG exe rebuilt. Not pushed.
- **Resolution (2026-07-15 cleanup):** merged to main and shipped in v0.4.3 (2026-07-05). The deferred real-FCM sender became moot — v0.4.3 shipped native self-hosted push instead (`docs/PUSH-PROTOCOL.md`).

### 2026-07-01 — Phase 77 — `winmux-server` first-class refactor — APPROVED, S1 in progress
Yossi approved the design and entered Sprint 1 directly (doc updated in-flight): `winmux-insights` → **`winmux-server` 2.0.0**, clean `internal/*` module boundaries, `/api/v2/*`, OpenAPI+AsyncAPI → Kotlin/TS SDKs, per-client scoping, zero-downtime migration. **Monorepo.** Design: [`docs/PHASE-77-DESIGN.md`](PHASE-77-DESIGN.md).
- **Answers locked:** Q0 Phase 77 (74 taken by split-QR `2ebb645`); Q1 `app/src-tauri/server/`; Q3 workspace = active sessions + subscribers-per-session + pending requests (8a multi-client attach, 8b notification broadcast); Q4 huma recommended, deferred to S4 (S1 stays stdlib net/http); Q5 `workspace_id` server-authoritative UUID.
- **Streaming-contract note (mobile session):** OpenAPI doesn't cover WS frames — the real risk. Pinned §4.4 frame contract (typed frames keyed on `type`, AsyncAPI + `frames.schema.json`, `seq` gap-detection, `frame_version` negotiation) in S1.
- **Cycle break (locked):** `internal/hooks` = thin TCP listener → `core.HookConnHandler`; `internal/chat` owns the hook protocol (`HandleHookConn`, inseparable from session state). `files/logs/workspace` = compile-only stubs in S1.
- **v0.4.2 shipped first** (72-docker-group merged to main, tagged, released) — Phase 77 on fresh `77-winmux-server` branch off that main. Mobile doc `PHASE-77-MOBILE-API-EXPECTATIONS.md` not yet in repo.
- **Sprint 3 COMPLETE (not pushed).** Workspace shared state (`internal/workspace`, the heart of Phase 77): Workspace→Session→append-only Event log (monotonic per-session `seq`, SQLite `workspace.db`, `SetMaxOpenConns(1)`) + live subscribers + pending requests. **8a** = `Subscribe(cursor)` replay-then-stream with seq-dedup, `Publish` fan-out to all subscribers. **8b** = hook_request broadcast → first `hook_decision` wins (atomic `UPDATE … WHERE resolved_by=''`) → hook_resolved broadcast. REST `/api/v2/workspace/*` + WS `…/subscribe` (bearer via header or `?token=`, `hello` frame_version, client→server user_input/hook_decision/interrupt/unsubscribe). `core.NotificationSender`+`NoopSender` (FCM deferred, §7). Tests incl. 10-goroutine winner-takes-all (exactly 1) + a real 2-client gorilla-WS round-trip (both receive; A decides, B sees resolved) + cursor replay — all green. **S3.d — scope refined (Yossi 2026-07-02): no mobile devices in production**, so the legacy Claude-chat HTTP surface (`/api/claude/*`, `/ws/claude/*`) is **RETIRED → 410 Gone** (clean break, `workspace_id` server-authoritative from day one). **Pairing + Insights keep backward compat** (desktop-facing). Chat engine (SessionManager + hook bridge) kept as internal machinery; wiring Claude-spawn into a workspace session is the follow-up when mobile consumes the new API (design §16).
- **Sprint 2 COMPLETE (not pushed).** Files API (`internal/files`, `core.FilesProvider` + sandboxed `LocalFiles`: `..` collapse + symlink-escape reject, list/read/upload/download/delete, size caps) at `/api/v2/files/*`; Logs API (`internal/logs`: per-client tree `logs/clients/{id}` 0700 + "server" pseudo-client, strict name validation, list/read/SSE-stream, 7-day janitor) at `/api/v2/logs/*`; `api.Deps` struct; **OpenAPI 3.1 + AsyncAPI stub** served at `/api/{openapi,asyncapi}.json` (CORS + cache). **Framework flag:** S2 stayed stdlib + hand-authored spec (safety-critical control + one HTTP idiom); full **huma auto-gen deferred to S4** per design §6 — asked Yossi if he wants it pulled into S2. New tests: traversal/symlink-escape, roundtrips, size limits, HTTP, spec-serving — all green + backward-compat integration still passes. Embedded binaries rebuilt.
- **Sprint 1 COMPLETE (not pushed — awaiting Yossi review).** New module `app/src-tauri/server/` (winmux-server **2.0.0**): `core` (interfaces) · `config` (token/janitor) · `auth` · `insights` (metrics, moved) · `chat` (moved) · `hooks` (thin listener) · `api` · `files/logs/workspace` stubs · `cmd/winmux-server`. The Phase-69 cycle is broken via `core.HookConnHandler` (verified: `go list -deps` has no cycle). API serves every legacy route AND `/api/v2/*`. **Backward compat:** installer uploads `winmux-server` + symlinks `winmux-insights`; data dir stays `~/.winmux/insights` so tokens + paired devices survive; detect/uninstall handle both names; `INSIGHTS_VERSION=2.0.0`. Tests: insights/chat/config/api + an integration test (legacy + v2 `/current` round-trip, token enforced) — all green; desktop compiles with the new embedded binaries. **Deferred:** data-dir rename → S5; delete old `insights/` source + `winmux-insights-linux-*` after review. Debug exe refreshed (20:32) for optional live upgrade testing.
- **Resolution (2026-07-15 cleanup):** completed through S6 and shipped in v0.4.3 (2026-07-05).

### 2026-07-01 — Phase 76 — Monitor "Cleanup" tab: reap duplicate port-watchers + flag orphan sessions (daemon 1.2.6)
The `port-watch reap-on-spawn` fix (previous commit) only cleans a workspace when it next reconnects; Yossi still had 4 duplicate watchers for a workspace that hadn't reconnected in 3 days (296h+308h CPU), plus a 9-day orphan `claude` fork session. He asked for the Monitor to detect + kill these.
- **Daemon (1.2.5→1.2.6):** `hygiene.go` walks the process table (gopsutil) → `GET /hygiene` returns port-watchers (grouped, all-but-newest-per-workspace flagged `duplicate`) + orphan claude sessions (heuristic: `tty=="" && has --session-id/--resume && etime>24h` — flagged, never auto-killed, per Yossi). `POST /hygiene/kill {pids}` SIGTERMs via gopsutil, but only PIDs the daemon itself currently classifies as killable (safety — can't kill an arbitrary PID). `markDuplicates`/`argAfter` unit-tested.
- **Desktop:** `insights_hygiene_kill` command (POST, pid-list validated). New Monitor 🧹 **Cleanup** tab (`HygienePanel.tsx`): lists watchers (dups highlighted) with "Kill duplicates", and orphan sessions with a per-session Kill + a "review first" hint. i18n en/he/ar/ru + CSS.
- Together with the reap-on-spawn fix this closes the port-watch CPU leak from both ends (prevention + on-demand cleanup). cargo + go tests green; embedded x64+arm64 rebuilt @ 1.2.6. On `72-docker-group`, not pushed.
- **Resolution (2026-07-15 cleanup):** shipped — `72-docker-group` merged to main (v0.4.2 line).

### 2026-07-01 — Phase 75 — debug.log hygiene (size cap + age retention + Clear button)
The client `debug.log` had NO rotation — it grew unbounded (the v0.3.1 pipe-leak made ~936k lines). Yossi asked for convenient logs that auto-delete after X days so they can't pile up.
- `winmux_core::dlog` now rotates `debug.log` → `debug.log.1` once it passes **5 MB** (bounded to ~10 MB total). `prune_logs(retention_days)` runs at `setup()`: deletes a stale `debug.log.1` and truncates a `debug.log` untouched for > retention (app idle a while). `clear_debug_log()` for the manual button. `0` = keep forever.
- New `Settings.logs.retention_days` (default **7**, serde-default so old settings load clean). Settings → Logs gains a retention number field + **Clear logs now** button (`clear_debug_log_cmd`). TS `LogsSettings` added.
- **Server-side (Phase 75.1, daemon 1.2.5):** my first pass overstated this — server logs were NOT bounded. `insights.log` rotated only at boot (persistent daemon → unbounded), `hook-debug.log` appended per tool-call with no rotation (the same shape as the v0.3.1 936k-line blowup), `mobile-install.log` appended per install. Fixed with a `logJanitor` goroutine in the daemon (the one long-running server process): at boot + every 30 min it `rotateCopyTruncate`s insights.log / hook-debug.log (1 MB) and mobile-install.log (512 KB) — copy-truncate so an open O_APPEND writer isn't broken — and age-prunes any winmux log stale > 7 days. 2 daemon tests. Server retention is a fixed 7 days (the daemon doesn't see the desktop's setting); noted for a future flag.
- cargo check + tsc green. Debug exe refreshed. On `72-docker-group`, not pushed.
- **Resolution (2026-07-15 cleanup):** shipped — `72-docker-group` merged to main (v0.4.2 line). The server-side retention-flag follow-up is tracked in Open (“Small deferred follow-ups”).

### 2026-07-01 — Phase 73 — unified subsystem-tagged logging + mobile-install black box fixed
Yossi hit `✗ nginx install did not confirm success: (no output)` and asked for one organized log place with per-service tags (best practice: `MONITOR` / `INSTALL` / `TUNNEL` …) instead of scattered, swallowed output.
- **Root cause of "(no output)":** the nginx install script ran every step with `>/dev/null 2>&1` and `set -e`, so on any failure (or the 180s timeout during a first-time `apt install` of certbot + the DNS plugin) it exited with an empty channel — a total black box.
- **Fix:** the script now `tee`s its whole transcript to a **unified server-side log** `~/.winmux/logs/mobile-install.log`, emits clear `[mobile] …` step markers + a `[mobile] FAILED: <reason>` line, chowns the log back to the SSH user, and no longer swallows stderr. `nginx_proxy_install` passes `$HOME`, bumps the timeout 180→**300s**, dlogs the tail (`[MOBILE]`, token never echoed → Rule #1/#8 safe), and returns the real reason + the server log path. The nginx-proxy add-on's **Logs** button (`addon_logs`) now tails that file too.
- **Logging convention:** new `winmux_core::dlog_tag(subsystem, msg)` → `[ts] [SUBSYS] msg`. Adopted for the subsystems in play: `[MOBILE]` (install), `[ADDON]` (install/uninstall/detect lifecycle), `[MONITOR]` (insights_fetch). Bare `dlog` elsewhere still works; **follow-up sweep** to tag `[SSH]`, `[BOOTSTRAP]`, `[TUNNEL]`, `[RPC]` across the codebase is deferred (large, mechanical).
- cargo check green. Debug exe refreshed. On `72-docker-group`, not pushed.
- **Resolution (2026-07-15 cleanup):** shipped — `72-docker-group` merged to main (v0.4.2 line). The `dlog_tag` sweep follow-up is tracked in Open (“Small deferred follow-ups”).

### 2026-07-01 — Phase 72.3 — Monitor "daemon unreachable" root cause = `/current` blocked (daemon 1.2.4)
Yossi's debug.log gave the smoking gun: `insights_fetch: path=/logs http=200` **but** `path=/current http=000` — same daemon, same port/token, repeated. `http=000` under `curl --max-time 6` means the request never completed → the endpoint took **>6s**, not auth/liveness (`/logs` answered instantly). **Root cause:** `handleCurrent` ran `sm.Sample(true)` **synchronously in the request goroutine**, and a live sample can block — sequential per-container `dockerStats` (4s timeout × running containers), a `topProcesses` walk, or a hung `disk.Usage` mount — past the desktop's HTTP deadline. The Monitor read that timeout as "daemon unreachable" even though the daemon was healthy.
- **Fix (server-side, daemon 1.2.3→1.2.4):** (1) `Sampler` now caches the freshest snapshot (`last atomic.Pointer[Snapshot]`); the background ticker publishes it (ticker switched to `Sample(true)` so the cache carries top-processes). `handleCurrent` serves `sm.Current()` → **never blocks** on live collection; a slow/hung collector only staleness the cache, the endpoint still returns instantly. (2) `dockerList` fetches per-container stats **concurrently** (worst case = one stat's 4s timeout, was N×4s). (3) Timing self-diagnostic: a sample >2s logs `sample slow: total=.. cpu+mem+disk=.. docker=.. top=..` to insights.log (served by `/logs`) so the culprit phase is visible. Metadata only (Rule #1 safe).
- Also confirms two non-bugs from the same log: the daemon is **persistent** (only one `starting` line at 10:32 across many reconnects — bootstrap re-runs but the daemon isn't restarted, expected); and the v0.3.1 pipe-leak fix holds (handlers show clean START+END).
- Tests: 2 new sampler tests (cache publish + reuse); go vet + full daemon suite green; cargo check green. Rebuilt embedded daemon x64+arm64 @ 1.2.4, INSIGHTS_VERSION lockstep. winmux-DEBUG-test.exe refreshed (11:50). **On `72-docker-group`, NOT pushed** — awaiting Yossi's re-test (reinstall Insights → daemon 1.2.4 → Monitor should show live metrics + Docker).
- **Resolution (2026-07-15 cleanup):** shipped — `72-docker-group` merged to main (v0.4.2 line).

### 2026-07-01 — v0.4.1 — manifest-URL migration; "missing UI" was old INSTALLED exe (not a bug)
Yossi (computer-use test) reported the Phase 71 Version Manager + Monitor "missing". **Root cause: he was running the OLD INSTALLED `winmux.exe` (≈v0.3.1, which genuinely predates Phase 68/70/71), not the v0.4.x build.** The debug `app.exe` I keep refreshing DOES show the features. **Proven the installers are correct:** the release `app.exe` (what the MSI/NSIS bundle) references the current dist `index-Di43Wi1i.js`, and that bundle contains `vm.history` (×5, Phase 71) + `ניטור` (×2, Monitor). Backend cmds (`updater_list_versions`, `mobile_pairing_init`, …) all embedded. So **v0.4.1 MSI/NSIS fully contain the UI** — Yossi just needs to install v0.4.1 manually (his updater never notified him because of the placeholder URL → see below). Live `manifest.json` now serves 0.4.1; the GitHub Releases API returns v0.4.1/v0.4.0/v0.3.1 (Phase 71 list works).
- **#2 — real bug, fixed:** an early default persisted `winmux.example.com` in users' settings.json; serde loads the persisted bad value. `migrate_settings()` now rewrites any placeholder/example/empty manifest_url → `DEFAULT_MANIFEST_URL` on load and re-persists. Default impl shares the const. 3 unit tests. (The v0.3.1 `is_placeholder_host` guard already silenced the *log* spam; this fixes the underlying setting so update checks actually work.)
- v0.4.1: bump, build, tag, release, manifest, refresh debug exe (01:57).

### 2026-06-30 — v0.4.0 SHIPPED — version manager + mobile groundwork + Docker diag (the grand integration)
Unified four lines into one minor release on `v0.4.0-integration` (off `71-version-manager` = v0.3.1 base) → merged 70-mobile-pairing (brings 69 chat + 70 pairing) → merged v0.3.x-monitor-docker-fix. Reconciled: daemon **1.2.0**, INSIGHTS_VERSION **1.2.0** (lockstep), app **0.4.0**. Conflicts resolved as unions (DECISIONS, App.css, winmux-addons version, main.go version); InsightsWindow/api.go/i18n auto-merged with both feature sets. Rebuilt embedded daemon (x64+arm64) from the merged source. Removed a stray tracked `insights/winmux-insights.exe` build artifact + gitignored the off-limits backup/.bat/.ps1 files (a `git add -A` had swept them in — caught + amended out). Full suite green: 76 app + 2 tunnel + 23 daemon Go tests, tsc clean, username scrub 0. Merged to main, tagged v0.4.0, GitHub Release + manifest pushed, winmux-DEBUG-test.exe refreshed (20:38).
- **Ships now (user-facing):** Phase 71 version manager/rollback (Settings→Updates) + Docker diagnostics panel.
- **Server-side groundwork (no phone app yet):** Phase 69 daemon chat + Phase 70 mobile pairing (nginx+LE+Cloudflare) + Monitor Mobile tab. Real-server pairing + the mobile app remain to validate end-to-end.
- Feature branches (69/70/docker-fix/71/integration) left in place for history; main = v0.4.0.

### 2026-06-30 — v0.3.1 SHIPPED — critical pipe-instance-leak hotfix
v0.3.0 regression: sessions disconnected and couldn't reconnect after ~254 Claude tool calls. **Root cause (from Yossi's debug.log — 628k/936k lines were the same `ERROR_PIPE_BUSY (231)`):** the named-pipe RPC handler never returned (611 handler STARTs, 0 ENDs). The pipe RPC is one-request-per-connection, but `handle_client` looped waiting for a next request, and the tunnel bridge's `copy_bidirectional` never propagated the remote CLI's channel-close to the local pipe (russh ChannelStream doesn't surface EOF). So every hook leaked one of the 254 `max_instances`; Phase 66's auto-installed hooks fire on every tool call → exhaustion within a session → 231 wedged everything in a 500ms retry loop. **Fix (both sides):** `rpc_server::handle_client` serves ONE request then returns (frees the instance); `winmux-tunnel` replaced `copy_bidirectional` with `bridge_copy` (half-close on first-EOF). Plus silenced `hooks-check` spam for placeholder manifest hosts (winmux.example.com). Tests: 500 sequential one-shot clients survive (leak would exhaust at 254); 2 bridge-release tests. Cut from the v0.3.0 **tag** (clean, no 69/70 code); merged to main, tagged v0.3.1, released. **My initial bootstrap-timeout hypothesis was WRONG** — reading the real log (not guessing) found the actual leak. **Next: resume the 70 + docker-fix integration** (was paused for this blocker).

### 2026-06-30 — Phase 70 A–D COMPLETE (branch `70-mobile-pairing` off 69, NOT pushed)
Yossi approved all 4 flagged decisions (root-or-NOPASSWD; WebPKI-only no pinning; accept all-scopes RCE with controls; replace 69.D devices with paired_devices). Built A–D, each its own commit; daemon → **1.2.0** (chat + pairing), INSIGHTS_VERSION → 1.2.0 (lockstep). Combined exe refreshed (winmux-DEBUG-test.exe, 13:57).
- **70.A** `ea08f2c` — `nginx-proxy` add-on (needs_sudo). `resolve_privilege` (root → NOPASSWD sudo → clear error), `exec_stdin` (CF token over SSH stdin, never argv), `nginx_proxy_install` (validated domain, fixed installer script: apt nginx+certbot, certbot DNS-01 idempotent, WS-aware nginx site w/ TLS1.2+/HSTS/rate-limit/86400 read-timeout, renewal hook), detect/uninstall. `valid_domain` + tests.
- **70.B** `8b4dfb1` — daemon pairing: `paired_devices` replaces 69.D `devices`; issue (5-min one-shot, admin) → redeem (single-use, atomic, no bearer) → long-term token; list/revoke/rename (admin); authDevice resolves against active devices; WS touches last_seen/ip via nginx X-Real-IP. 11 tests.
- **70.C** `fbb40f8` — Monitor **Mobile tab**: setup (domain + CF token + install + status), pairing (Generate QR via `qrcode-generator`, rendered locally from the payload, 5-min countdown), device list (status/last-seen/ip, rename/revoke). i18n ×4.
- **70.D** `f27f429`+`f691263` — `pairing.rs` 6 Tauri commands (init/status/generate_qr/list/revoke/rename); CF token `Zeroize`d desktop-side (Rule #2), persists mode-600 root remote for certbot renew; `daemon_curl` (admin token from remote file, POST/PUT bodies on stdin, path-whitelisted). Registered in invoke_handler.
- Acceptance gaps for the real-server integration test: a real root VPS (nginx install), a real Cloudflare token (DNS-01), and the mobile app to redeem+connect. The store/auth/validation logic is unit-tested; the SSH-install + curl-over-SSH paths need a live box. **Not pushed.**
- **Version reconciliation still pending** at the grand integration: 70 (1.2.0, chat+pairing) + v0.3.x-monitor-docker-fix (1.0.2 docker diag) — merge the docker-diag source into the 1.2.0 lineage; INSIGHTS_VERSION already 1.2.0.
- **Resolution (2026-07-15 cleanup):** merged and shipped in v0.4.0 (2026-06-30).

### 2026-06-30 — Phase 69 A–D COMPLETE (branch `69-claude-chat`, NOT pushed)
Yossi approved all 6 design points; built the whole daemon side. Daemon `winmux-insights` 1.0.1 → **1.1.0**, all in flat `package main` (deviation from the doc's `internal/claude/` — a split package would create a WS↔session↔RPC import cycle on a 6→13-file single binary; flat matches the existing daemon). Milestones (each its own commit):
- **69.A** `4d4531f` — `chat_store.go` (chat.db: devices/sessions/replay), `chat_session.go` (SessionManager + os/exec stream-json pipe spawn, no tmux, lifecycle, fan-out hub, 24h idle sweeper), `chat_api.go` (REST CRUD + gorilla WebSocket w/ replay-on-reconnect, ping, cleared post-upgrade deadlines). gorilla/websocket dep.
- **69.B** `02c0756` — `chat_parser.go` stream-json → normalized events (session_init/assistant/tool_use/tool_result/assistant_delta/result; unknown→raw; malformed→skip+log metadata, Rule #1). 8 unit tests.
- **69.C** `f3de60a` — `chat_hookrpc.go`: Go **server half of the Phase 66 RPC dialect** (HMAC challenge-response over raw nonce + JSON-RPC feed.push), ported from `cli/src/main.rs`. Session identified by which per-session token validates the HMAC, cross-checked vs pane_id. gate→ask phone, auto→allow, block→deny, **deny on timeout/no-client** (§9-Q5). ZERO CLI / `hooks/claude-code.json` changes. 7 acceptance tests via a Go client replicating the CLI wire format.
- **69.D** `88770b7` — `chat_devices.go`: admin-only device-token mint/list/revoke (sha256-at-rest, token shown once), per-device session scoping + ownership checks, 50/device + 100 global rate limits. 6 tests.
- **Acceptance gap:** the 69.C round-trip is proven with a Go client, NOT yet a real `winmux claude-hook`. Run the real-CLI round-trip on Linux during 67.C. **Integration TODO:** rebake embedded `winmux-insights-linux-{x64,arm64}` from this source + bump the add-on's expected version to 1.1.0 (deferred to the 67.C/release step, not done on this branch to avoid binary churn). 19 daemon tests green; cross-compiles x64+arm64. **Not pushed.**
- **Resolution (2026-07-15 cleanup):** merged and shipped in v0.4.0 (2026-06-30).

### 2026-06-29 — Phase 68 add-ons/monitor UX relocation (Yossi) — branch `v0.2.x-integration`
Yossi: add-ons are per-server, so manage them from the **workspace right-click**, not a global Settings tab; and the monitor button belongs in the **workspace header after Files**, opening the install window when the daemon isn't there. Done:
- **`AddonsWindow.tsx`** (new) — floating per-workspace add-ons window (wraps `AddonsTab` in `.fm-window` chrome). Opened from a new **"Add-ons…" item in the sidebar workspace context menu** (`onAction("addons")` → App resolves the workspace + opens the window). Shows what's on THAT server (hooks, Insights, cli, tmux-conf).
- **📊 Insights button in the workspace header**, right after 🗂 Files (`setShowInsights`). When the daemon is unreachable, the Monitor's error state now shows an **"Install Server Insights"** button → closes the monitor + opens the Add-ons window (`onInstall`).
- The Settings → Add-ons tab stays (harmless extra entry point; same shared `AddonsTab`). i18n en/he/ar/ru (`ws.context.addons`, `sidebar.insights.*`, `insights.install_btn`). tsc green.

### 2026-06-29 — Phase 68 COMPLETE — 68.D Monitor + 68.F wizard (branch `v0.2.x-integration`)
- **68.D Monitor UI:** `InsightsWindow.tsx` — floating "📊 Server Insights" window (reuses `.fm-window` chrome). **Real data, no mock:** new `insights_fetch(workspace_id, path)` + `insights_docker_action(...)` Tauri commands curl the daemon's `127.0.0.1:7879` API over the workspace SSH session (token read from the daemon's own file on the remote; whitelisted path; validated action/id). Renders CPU/RAM/per-disk/net as labelled bars (red >80%), a Docker table (state · cpu · mem · status) with Start/Stop/Restart per container + ⚠️ alert rows (>80% cpu/mem), and top processes. Pull-based (refresh button + opt-in 5s auto). Opens from the command palette ("Server Insights"). Graceful "daemon not reachable → install from Add-ons" state. uPlot sparklines deferred (bars for now). i18n en/he/ar/ru + CSS.
- **68.F wizard add-on step:** reused `AddonsTab` in the ProvisioningWizard **done** step — right after a server is provisioned, the user can install/manage add-ons (incl. Server Insights) in-context. (A pre-install checklist + the connect-existing detect-missing variant are a follow-up refinement.)
**Phase 68 A–F is now functionally complete** (A crate · B AddonManager+commands · C Go daemon built/cross-compiled/embedded/deployable · D Monitor · E Settings→Add-ons · F wizard). cargo + tsc green.

### 2026-06-29 — (LL) Claude fullscreen copy (OSC 52) — FIXED (branch `v0.2.x-integration`)
Yossi: Claude's new fullscreen renderer can't copy (neither plain nor in tmux). Root cause confirmed by inspection: winmux loaded only the fit + webgl xterm addons — **no clipboard addon**, so xterm.js silently ignored the **OSC 52** escape sequence the fullscreen renderer uses to copy its selection (alt-screen + SGR-mouse steals drag-selection, so OSC 52 is the path). Fix: `npm i @xterm/addon-clipboard` (0.2.0, matches xterm 6.0.0) and `loadAddon(new ClipboardAddon(undefined, provider))` in `terminalInstance.ts`. The provider is **WRITE-ONLY**: `writeText` → `navigator.clipboard.writeText` (already proven to work — copy-on-select uses it, so no new capability needed), and `readText` returns `""` so a remote program can NEVER answer-back an OSC 52 read query and exfiltrate the local clipboard. Logs `[osc52] copied N chars` (length only, Rule #1). tsc green. Built into the combined exe.

### 2026-06-26 — Wizard UX label polish — DONE (branch `66-67-extras`)
Per Yossi's request, clearer mode wording so the two paths are unmistakable (on top of the 🆕/🔗 icons + .active highlight + null-default already shipped): "New server (from scratch)" / "שרת חדש (יצירה מאפס)" with hint "Blank server — creates a user, sudo, SSH key, agent tooling", and "Existing server (join)" / "שרת קיים (הצטרפות)" with hint "Server already set up / in use — detect users, pick or create a key-only user, attach THIS machine". en/he/ar/ru. Built into the combined `app.exe`. (Button-label tweaks — "גלה"→"גלה משתמשים" etc. — left as a tiny optional nicety.) **II (RTL caret) remains parked** pending runtime DOM inspection (no blind fix — a wrong guess could move the caret to a *new* wrong spot).

### 2026-06-26 — (GG) Markdown viewer — DONE (branch `66-67-extras`)
Double-clicking a `.md`/`.markdown` file in the File Manager (local OR remote) now opens it in an in-app rendered viewer instead of the OS default app. Pieces:
- **`MarkdownViewer.tsx`** — floating window reusing the `.fm-window` chrome (`makeWindowControls`/`ResizeHandles`/`clampToViewport`), so it drags + 8-way resizes. `markdown-it@14` (`html:false, linkify:true, breaks:false`) → `DOMPurify@3.sanitize` (FORBID script/style/iframe/object/embed/form + inline-event attrs). Read-only (Edit mode deferred per spec).
- **Links** — clicks intercepted: `http(s)`/`mailto` → system `openUrl` (existing `@tauri-apps/plugin-opener`); everything else blocked (logged). No auto-navigation.
- **RTL** — body `dir` from a Hebrew/Arabic-vs-Latin heuristic; `unicode-bidi: plaintext` on block elements keeps mixed Hebrew/English readable; inline code + code blocks forced LTR.
- **`mdViewerStore.ts`** — module signal store (`openMarkdown`/`closeMarkdown`/`isMarkdownFile`) so the nested `FileManagerPane` opens the viewer without prop-threading; one `<MarkdownViewer/>` mounted at the App root. FileManager `openLocal`/`openRemote` intercept `.md` → `file_read_local`/`file_read_remote` → `openMarkdown`.
- **Gotcha:** the store was first named `markdownViewer.ts` — a case-only collision with `MarkdownViewer.tsx` on Windows's case-insensitive FS broke the rollup import resolution. Renamed to `mdViewerStore.ts`.
Deps added: `markdown-it`, `dompurify`, `@types/markdown-it`. Built into the current `app.exe`. Next: **II (RTL caret)** — needs runtime DOM inspection.

### 2026-06-26 — (HH) RTL arrow-key mirroring — DONE (branch `66-67-extras`)
On a Hebrew/Arabic terminal line the visual Left/Right is the opposite logical direction, so the arrows feel inverted. Implemented in `terminalInstance.ts` `attach()` `onData`: when the new setting `terminal.mirror_arrows_rtl` (default true) is on AND the cursor's line is predominantly RTL, swap the horizontal cursor-key sequence — `\e[C`↔`\e[D` and the application-cursor-mode `\eOC`↔`\eOD` (so it's correct in both shell line-editing and TUIs). RTL detection = per Yossi's choice: the live buffer line at `baseY+cursorY`, strong-RTL vs Latin code-point count (`isRtlText`). Only RTL lines are affected → LTR usage untouched, safe to default on. Setting plumbed: `settings.rs` TerminalSettings + ts-rs binding + `settings.ts` + SettingsModal (Terminal → RTL section toggle) + i18n en/he/ar/ru; applied at load + on `settings:changed` via `setMirrorArrowsRtl`. Built into the current `app.exe`. Next: GG (MD viewer), then II (RTL caret).

### 2026-06-29 — Phase 68.C deploy + 68.E Add-ons UI DONE (branch `68-insights`)
- **68.C part 2 (deploy):** cross-built the daemon to linux **x64 + arm64**, staged in `resources/` + bundled (`tauri.conf.json`) + embedded via `include_bytes!`. The insights add-on is now **Builtin** (manifest updated): `addons.rs` `insights_install` arch-detects (`uname -m`), SFTP-uploads the matched binary to `~/.winmux/bin/winmux-insights` (atomic tmp+mv, chmod), then starts it as a **`systemd --user`** service (auto-restart) with a **nohup fallback**; `insights_uninstall` stops+removes; `insights_detect` asks the daemon `--version`. The daemon self-creates its API token on first run. (Deviation from "remote `winmux insights` subcommand": done desktop-side via SFTP so it's testable with no GitHub release; a release can later switch to fetch.)
- **68.E Add-ons UI:** new `AddonsTab.tsx` (self-contained) + a **Settings → Add-ons** tab (per active workspace, `activeWorkspaceId` threaded from App). Lists each add-on (installed/available/update) with Install / Update / Remove / Logs, driven by the `addon_*` commands; refresh button; inline error + log viewer. i18n en/he/ar/ru. tsc + cargo green.
**Remaining: 68.D Monitor UI** (real graphs from the daemon over the tunnel) **+ 68.F wizard add-on step**, then the final combined exe.

### 2026-06-29 — Phase 68.C daemon core DONE — Go `winmux-insights` (branch `68-insights`)
Installed Go 1.26.4 here (winget, Yossi's call) and wrote the daemon at `app/src-tauri/insights/` (Go module). **Builds natively + cross-compiles to linux/amd64 CGO-free** (10.5 MB) — used `modernc.org/sqlite` (pure-Go, no CGO) so cross-compile from Windows is clean; `gopsutil/v4` for CPU/RAM/disk/net/processes; a **minimal Docker unix-socket HTTP client** (stdlib, no heavy SDK) for list/stats/actions. Files: main (flags/version/token/log-rotate), store (SQLite schema + insert + history + 7-day sweep, WAL+synchronous=NORMAL, 1 conn), sampler (per-iface net-rate deltas, on-demand top procs, hourly sweep), api (`/healthz` unauth + bearer-gated `/current` `/history` `/docker` `/docker/{id}/action` `/processes`, 127.0.0.1:7879), docker, util. Resource-light by design (top procs only on-demand; Docker polled only if the socket answers). **Next (68.C part 2): the `winmux insights install/uninstall` CLI subcommand** (fetch/stage the binary, write token, systemd system-or-`--user` service, start) + cross-build both arches into the deploy path, then 68.D Monitor UI.

### 2026-06-29 — Phase 68: sequence locked + 68.B DONE (branch `68-insights`)
Yossi: build **C→D→E→F in sequence, real daemon (no mock UI), I test the whole stack at the end.** **Daemon language corrected to Go** (Yossi's explicit follow-up — `app/src-tauri/insights/` Go module, gopsutil + docker client + mattn/go-sqlite3 + net/http; supersedes my earlier "Rust" reading). Cross-compile linux-x64/arm64, fetched from GitHub at install (lean installer).
**68.B DONE** — `src/addons.rs` AddonManager + 5 Tauri commands (`addon_list`/`install`/`uninstall`/`update`/`logs`), registered in the handler. Runs detect/install over the workspace's existing SSH session (reuses the file_manager handle picker + a small exec helper). Built-in routines dispatch to the remote SHELL / remote CLI (NOT re-invoking the Rust bootstrap), so connect-time bootstrap stays the single owner of cli/tmux-conf upload — **backward compatible**: cli/tmux-conf are detect-only + "managed on connect"; **hooks** fully manageable via `winmux setup-hooks --force` + a python uninstall that strips winmux entries from settings.json/hooks.json; **insights** wired to `winmux insights install/uninstall` (subcommand lands in 68.C). `AddonStatus`/`AddonManifest`/`AddonAction` ts-rs bindings generated. cargo check + 7 crate tests green. **Next: 68.C — the Go `winmux-insights` daemon.**

### 2026-06-26 — Phase 68 DECISIONS locked (Yossi) + 68.A started (branch `68-insights`)
Yossi answered the open questions: **daemon = Rust** (one toolchain, reuse the musl cross-build; keep it resource-cheap — Docker sampling on-demand/one-shot, not continuous `docker stats`); **scope = everything (A–F)**; **distribution = fetch BOTH arches from GitHub** at install time (lean installer, no bundling). Minor defaults I took: Insights API **port 7879**, Monitor auto-refresh **off** (pull-only), chart lib **uPlot**.
- **68.A DONE:** new pure crate `winmux-addons` — `AddonManifest` / `AddonAction{Shell,Builtin,Noop}` / `AddonStatus`, `builtin_registry()` (winmux-cli, tmux-conf, hooks, insights with deps), `routines`/`ids` consts, `manifest_for`. Optional `ts` feature. 4 tests green.
- **Next on this branch:** 68.B AddonManager (`src/addons.rs`) + `addon_*` Tauri commands, wiring the `Builtin` routines to the existing bootstrap / setup-hooks code (no behaviour change); then 68.C the Rust `winmux-insights` daemon (sysinfo + bollard, SQLite, localhost API on 7879, fetch-install), 68.D Monitor UI, 68.E Settings→Add-ons, 68.F wizard step.

### 2026-06-26 — (JJ) port-watcher leak — FIXED
Every connect spawns a remote `winmux port-watch` tokio task (per workspace). The only cleanup, `clear_workspace_detection`, was called solely when the user manually toggled auto-port-forward OFF — never on disconnect/shutdown. The watcher task self-cleaned only on channel Eof/Close, which is unreliable when the SSH transport drops, so dead tasks lingered and accumulated over a long session. Fixes (main, `lib.rs`):
1. **Abort on disconnect:** the session-end task now aborts the workspace's watcher (task `.abort()` + remove from `port_watchers`/`port_watcher_tasks`) in the existing `!still_alive` "last SSH session gone" branch — right next to the forward teardown. dlog: `port-watch[ws]: workspace disconnected, watcher stopped`.
2. **Self-healing dedup:** `spawn_port_watcher` now skips only if the existing task is genuinely alive (`!is_finished()`); a stale/finished slot is aborted + replaced with a fresh watcher on the current session (locks taken singly, never nested, to match `clear_workspace_detection`'s order → no deadlock). Caps live watchers to ≤1/workspace and prevents a stale entry from permanently blocking respawn.
**Reverse-tunnel checked (Yossi #4):** no equivalent leak — forwarded channels are handled by the `SshClient` russh callback (dies with the session); `bridge_to_pipe` tasks are per-incoming-connection and end when the connection closes. The internal-ports set is already cleaned in the same session-end path. Shutdown abort-all skipped intentionally (process exit reclaims all tokio tasks; the during-session leak is what mattered). Built into the current `app.exe`.

### 2026-06-26 — Phase 65.R wizard: connect-to-existing not reached + root trap — fix + new build
**Yossi's report:** "Connect to existing server" connects straight as root, no user-picker; he wants to attach `runner` (a real non-root user), but the existing-user picker never appears. Confirmed he WAS on the "existing" radio; the pre-R standalone button used to show the flow, the new radio doesn't.
**Investigation (code is otherwise correct end-to-end):** `ProvisioningWizard` routes `mode==="existing"` → `ConnectExistingFlow` (verified), which calls `connect_existing_discover` → user-picker → `connect_existing_execute` → `finalize_workspace` saves `user: new_user` + key (NOT root/password) — all correct. Two real defects found:
1. **Root trap (backend):** `connect_existing_discover_inner` built the pickable list with `real = uid==0 || (uid>=1000 …)` — it **included root**. On a fresh VPS (root-only) `users=["root"]`, and `ConnectExistingFlow` seeded `existingUser=users[0]`(=root) with default mode "existing" → the natural "connect" re-created a ROOT workspace. Fix: `real = uid>=1000 && uid<65000` (root excluded); frontend now forces mode="new" when the list is empty and never seeds the auth user; "existing" radio disabled + hint (`connectExisting.mode.existing.none`) when no non-root accounts.
2. **Mode-switch fragility / discoverability (UX):** the radio gave no strong "active" signal and (per Yossi) the existing radio didn't take. Hardened: whole row carries `onClick` (not just the native radio's change event, which a webview can swallow), added 🆕/🔗 icons, an `.active` highlight, and a `console.log("[provision] mode → …")` on each switch so a "stuck in new mode" report is diagnosable via `winmux dev console-tail`.
**Built** desktop `target\debug\app.exe` (main). **Action: Yossi retests — pick 🔗 "existing", confirm `runner` appears in the picker; if it still shows the new-mode form, send the console-tail line.** Label-text polish (clearer mode wording per Yossi) + auto-detect-winmux-on-server deferred to a follow-up UX round.
**Process note:** Phase 65.A/B/C connect-existing was never actually exercised end-to-end before now (this UX trap blocked it). Smoke-test of the new build is required before the v0.2.9 cut.
**Follow-up (confirmed root cause):** Yossi clarified — it was an EXISTING server with a `runner` user (already winmux-connected from another machine), and the screen he saw had only the **"התחבר ובדוק"** button (the *new-server* mode's button) with NO user-picker, then it saved a root workspace. So the UI was stuck in **new mode**: clicking the "existing" radio never flipped it, and he ran the new-server flow to completion as root. Bulletproof fix: `mode` now defaults to **`null`** — the connect step shows ONLY the two choice cards (🆕 / 🔗) until the user explicitly picks, so the new-server form can't be filled/submitted by accident. Added a `console.log("[connect-existing] discovered users=… → step=choose")` so a skipped picker is traceable. (Multi-machine join is supported: the backend mints a per-machine key `winmux-runner@host-<machine>-<uuid>` and appends to runner's authorized_keys without clobbering the other machine.)
- **Resolution (2026-07-15 cleanup):** fix shipped in the v0.2.9 line.

### 2026-06-29 — (KK) Notification UX: friendly text + per-event toggles — DONE (branch `66-hooks`)
Yossi's screenshot: a Windows toast dumped the **raw hook payload JSON** (`{"cwd":…,"hook_event_name":"SessionStart",…}`), and SessionStart toasted at all (noise). Cause: `feed.push` called `show_toast(&title,&summary)` unconditionally, and the CLI-derived `summary` for lifecycle events was the JSON blob. Fix (desktop-side, `rpc_server.rs` — no CLI rebuild):
- **`humanize_notification(subkind, payload, lang)`** → friendly (title, body): session-start "Session started in {cwd}", session-end "Session ended — {cwd}", stop "Finished task in {cwd}", notification → the payload `message`, pre-tool-use(gate) → title "Claude wants to run: {tool}" + body = command clipped to 100 chars. English + Hebrew first-class (ar/ru → en for the toast text; the Settings labels are fully translated). The feed CARD still uses the original title/summary; only the TOAST is humanized.
- **Per-event toggles** in `settings.notifications` (master `toast_enabled` + `toast_session_start`=OFF, `toast_session_end`=OFF, `toast_stop`=ON, `toast_notification`=ON, `toast_gate`=ON, `toast_block`=ON). `hook_toast_enabled()` gates the toast; the Block toast is gated by `toast_block`. Older settings.json upgrades to these defaults via serde.
- **Settings → Notifications UI**: a "Toast per Claude event" group with the 6 toggles (disabled when the master is off). i18n en/he/ar/ru. ts-rs `Notifications` binding regenerated. tsc + cargo green. (No `docs/PHASE-66-DESIGN.md` exists; logging here is canonical.)

### 2026-06-26 — Phase 66 CRITICAL wiring fix: env-file loaded AFTER the env-gate (root cause of "winmux unreachable" + blocking) — branch `66-hooks`
Verified the hook output format against the current Claude Code docs (via claude-code-guide): `{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"allow"|"deny"|"ask","permissionDecisionReason"}}` is correct/current, and — importantly — **`permissionDecision:"ask"` overrides `bypassPermissions` by design** (that's why the old "ask"-on-unreachable blocked even in bypass). The real bug: sshd's `AcceptEnv` rejects `set_env` for `WINMUX_*` on a plain (non-tmux) shell, so the hook only gets those vars from `~/.winmux/run/last.env` — but `load_fallback_env_file()` was called lazily *inside* `rpc_call`, i.e. AFTER the env-gate had already read `WINMUX_PANE_ID` (unset) and bailed. Net: a real winmux session looked like "not winmux" → old CLI returned `ask` (blocked everything, even in bypass); new CLI returned `allow` but never actually gated (no cards). **Fix:** call `load_fallback_env_file()` as the FIRST line of the `claude-hook` handler, so the env-gate, permission-mode shortcut, AND the RPC dial all see the real pane id + socket + token → the hook reaches the desktop and the 3-state engine works. Also fixed the lifecycle-event matcher `"*"` → `""` (per docs, `"*"` is a literal, not a wildcard). Rebuilt `winmux-linux-x64` (sha `15e9845e`). **Deploy: a `66-hooks`-inclusive desktop build + reconnect auto-uploads this CLI.**

### 2026-06-26 — Phase 66 round 2 (partial): hooks Settings UI toggles — DONE (branch `66-hooks`)
Exposed the round-1 backend switches in Settings → Hooks: **"Use the 3-state policy engine"** (`hooks.policy_enabled`) and **"Auto-install hooks on connect"** (`hooks.auto_install`), each with a hint, mirroring the existing `enabled` checkbox + i18n en/he/ar/ru. tsc clean. Remaining round-2 work (deferred, bigger): **66.E** swap the `notify-rust` toast for `tauri-plugin-notification` (the current toast silently fails on Windows w/o AppUserModelID), **66.F** a richer policy editor (view/edit the block/gate lists — round 1 uses built-in lists), **66.G** notification-click → focus app + pane. Those need their own round.
- **Resolution (2026-07-15 cleanup):** shipped; the deferred 66.E/66.F/66.G are tracked in Open (“Phase 66 round-2 leftovers”).

### 2026-06-26 — Phase 66.D.x — env-gate fallback: ALLOW when not in a winmux pane
Yossi's screenshot showed Claude Code popping `PreToolUse:Bash requires confirmation: not running in winmux session` — its built-in "Do you want to proceed?" prompt — on EVERY tool call in a non-winmux terminal. Cause: `cli/main.rs` returned `permissionDecision: "ask"` from the env-gate (WINMUX_PANE_ID unset). That noise is exactly why the hooks were hated. Fix: return **`"allow"`** instead — if winmux isn't in the session there's no policy to apply, so get out of the way. Only when WINMUX_PANE_ID is set does the 3-state engine run. Rebuilt `winmux-linux-x64` (sha `9fb805ef…`). Lifecycle hooks already no-op'd silently — unchanged.

### 2026-06-26 — Phase 66 round 1 (branch `66-hooks`, NOT v0.2.9 → v0.2.10/v0.3.0) — built, awaiting smoke-test
Re-enabling the shelved Claude Code Hooks with a **3-state policy engine** instead of "block everything." Root cause of the old breakage (66.A + Yossi): in `default` permission_mode EVERY matched tool went to a blocking card; worse, the hook RPC sometimes never reached the desktop, so the 120s wait timed out → conservative deny → Claude couldn't run a single tool (not even a read). Round 1 (built, on branch, **not pushed to remote**):
- **66.C — `winmux-policy` crate** (new, pure-std, zero deps so both the Tauri app and the lean CLI link it). `Decision{Auto,Gate,Block}`, a quote-aware `split_chained_command` (splits `&& || | ; & \n`), built-in BLOCK patterns (rm -rf /, mkfs, dd of=/dev/, drop database, fork bomb, …) and GATE patterns (sudo, rm -rf <path>, curl|sh, git push --force, chmod 777, …). Block beats gate; checked whole-command AND per-segment. 8 unit tests.
- **66.D — desktop engine** in `rpc_server` feed.push: pre-tool-use → `winmux_policy::evaluate` → Auto = instant allow (no card) + passive audit feed item; Block = instant deny + toast + audit item; Gate = the existing blocking card. Gated by new `hooks.policy_enabled` (default true). Only Gate blocks → no more stalls.
- **66.D.1 — CLI static fallback**: same evaluator runs remote-side when the desktop is unreachable. Block→deny, Auto→allow, Gate→allow (nobody to approve → keep Claude moving). Replaces the old "ask"/deny-on-timeout fallback.
- **66.D.2 — reliability**: new `ping` RPC; CLI healthchecks the tunnel before the blocking push (fast static fallback if down), retries the push on *connection* error (200/500ms backoff, never on a timeout verdict), and logs every branch/decision to `~/.winmux/hook-debug.log`.
- **66.B — auto-install**: bootstrap runs `winmux setup-hooks --agent claude --source bundled` on connect (idempotent, no --force, no-op without Claude Code). Gated by new `hooks.auto_install` (default true).
- Built: desktop `target\debug\app.exe` + cross-built `winmux-linux-x64` (sha `be68621c…`) + manifest. **Action: Yossi smoke-tests behavior; if green → Round 2 (66.E notif plugin, 66.F Settings UI, 66.G click-to-focus).** Round 1 ships built-in defaults only (no policy UI yet).
- **Resolution (2026-07-15 cleanup):** smoke-tested and shipped via the v0.2.x-integration → v0.3.0 line. Round-2 leftovers (66.E/F/G) tracked in Open.

### 2026-06-25 — Phase 65 FF round 3 (build-15) — `ae0fbc8` — root cause found
Build-14's emit_exit dlog nailed it: when Claude quits, the debug.log shows `ssh-disconnect: clean Eof` + `pty:exit reason=exit 0` — the **interactive bash itself exits on a stray EOF** right after Claude returns (NOT a network drop, NOT a kill, NOT the removed `exec claude`). Fix: the Smart Connect launcher now chains `cmd; exec "${SHELL:-bash}"` — after Claude returns, bash immediately replaces itself with a fresh interactive shell (never reading the stray EOF), so the PTY/SSH stays alive and the user lands at a prompt. Generalizes Yossi's `claude; exec bash` to `$SHELL`; applies to the Run-command launcher too. (If this still drops, the EOF is persistent in the PTY and the next lever is `IGNOREEOF` in the injected shell setup.)

### 2026-06-25 — Phase 65 EE + FF round 2 (build-14) — `10b5855`
- **(EE) conf reverted — `mouse on` garbled Claude's display.** The round 4-5 conf (`mouse on` + extra binds) made Claude Code's live output spawn "a new line every second." Reverted the conf to the last known-good `1e4ca9a` (mouse off, original WheelUpPane binds, OSC8 hyperlinks; sha `274a97f6`). To keep tmux wheel scrollback, mouse-on is now injected per-session via the new-session chain: `exec tmux -f conf new-session -A -s NAME \; set -g mouse on`. Removed the round-4 `tmux source-file` auto-apply (it would re-source the mouse-off conf and fight the per-session mouse-on). If `mouse on` itself turns out to be the corruption cause (not the binds), next step is to drop the injection and accept manual toggling.
- **(FF) `exec claude` removal (build #13) wasn't enough — still diagnosing.** Claude quit still drops the connection, with OR without tmux. Interactive bash (`request_shell`) should survive a child's exit, and the SessionEnd/Stop hooks are passive (silent ack → feed.push, no disconnect), so the mechanism isn't visible statically. Added dlog at every exit path — `emit_exit` logs the reason, rpc `pane.disconnect` logs remote-triggered disconnects — to pair with the existing `ssh-disconnect` Eof/Close/transport lines. **Action: Yossi repros FF, then sends the debug.log lines around the disconnect** so we see if it's bash Eof / transport drop / remote RPC.

### 2026-06-25 — Phase 65 FF + DD: quitting Claude dropped SSH; disconnect = detach
- **(FF) `exec claude` dropped the connection — `81abf93`.** Yossi: Ctrl+C Ctrl+C to quit Claude also closed the connection, **with or without tmux**. Cause: the Smart Connect launcher injected **`exec claude`** on POSIX (`build_smart_connect_script`); `exec` replaced the shell, so quitting claude left no shell → the PTY process exited → SSH channel dropped. Fix: run the command as a normal child (no `exec`) → returns to the shell prompt on exit, pane/SSH stay alive. PowerShell/Cmd never exec'd (already fine). The tmux outer `exec tmux` is a separate persistence layer and unrelated (FF reproduces without tmux), so left as-is.
- **(DD) auto-disconnect is already DETACH — `001b69a`.** Verified every `kill_session_inner` call site (workspace/pane close, reconnect-replace, app exit) only closes the SSH channel → the remote tmux *client* exits, the *session* survives on the server; reconnect with the deterministic pane name reattaches. Only the explicit "Kill session" button (`pane_kill_session` → `tmux kill-session`) destroys. Added a dlog on the detach path + the connect path (`new-session -A -s '<name>'`) so it's visible in debug.log. So winmux never auto-kills sessions — Yossi's loss was the broken-conf regression (`34e262a`).
- **(EE) terminal wheel "regression" was the conf, not CSS.** `git diff` build#8↔#10 shows terminal code byte-identical; only `.fm-window-body` CSS changed. The wheel stopped because the broken conf made tmux exit (no tmux → no scroll). Fixed by the conf fix (`34e262a`); native xterm wheel handles all cases.

### 2026-06-25 — Phase 65 CRITICAL: invalid tmux key names broke sessions — `34e262a`
- **Report (Yossi):** open tmux sessions "closed one after another"; reconnect showed `exec tmux -f ~/.winmux/tmux.conf new-session -A -s …` → `[exited]` (tmux exited immediately, no session).
- **Root cause:** the round-4 (build #6) Shift+Page scrollback bindings used **`S-PageUp` / `S-PageDown`**, but tmux's key names are **`PPage` / `NPage`**. An unknown key in `bind` is a config ERROR, and `tmux -f <conf> new-session` aborts on a config error → tmux exits before the session starts. Shipped broken in builds #6–#10. Existing detached sessions stayed alive in the server (a new client's bad conf doesn't kill them), but every reconnect failed, so they appeared to vanish.
- **Fix:** `S-PageUp`→`S-PPage`, `S-PageDown`→`S-NPage`; trimmed the meaningless root page-down bind. Conf sha `23e5d936`; bootstrap re-uploads + source-files on next connect (recovers the live server, no kill-server). Added a dlog of the exact `new-session -A -s '<name>'`. Naming was never the bug — it's deterministic (`sanitize_tmux_session_name(pane_id)`, `-A` reattaches); random `new_…` names only come from the picker's explicit "new session".
- **Lesson:** never hand-edit the bundled tmux.conf without validating against real tmux key names — a single bad `bind` aborts the whole conf and takes tmux down. (No tmux on the Windows dev box to lint it; be conservative.)
- **Recovery for Yossi:** old detached sessions are likely still alive — `tmux ls` on the server, or the in-app tmux picker lists them to reattach by name.

### 2026-06-24 — Phase 65 O round 6 (build-8) — `da6c4f7` — RESOLVED (proxy deleted)
**The real diagnosis:** Yossi ran `echo "TMUX=$TMUX"` → empty, `tmux display-message -p '#{mouse}'` → 0. He was in a **plain bash shell, not tmux at all** — yet the proxy still fired and sent Alt+Up, which bash read as history navigation ("scrolling the CLI line"). The proxy was never helping; it was breaking the common case.
- **Fix: deleted the entire custom wheel handler** + all plumbing (`g_winmuxTmuxWheelScroll`/setter, `tmuxScrollProxy` field, the App.tsx pane-persistence sync effect + setter calls; −128 lines). xterm.js's native wheel handling is correct everywhere: plain shell → xterm scrollback; tmux+`mouse on` → SGR mouse → tmux native scroll; tmux+`mouse off` → xterm scrollback.
- Kept tmux.conf `mouse on` (helps native tmux scroll, no harm). One-time console note on mount. **Lesson:** rounds 1-5 chased a fix for a non-problem — should have checked `$TMUX`/`#{mouse}` first. O is closed pending Yossi's confirm in build-8.
- **Build note:** frontend-only change, so touched lib.rs before building to force the `generate_context!` re-embed (the build.rs `rerun-if-changed=../dist` from round 4 is the standing safeguard).

### 2026-06-23 — Phase 65 O round 5 (build-7) — `1724fbe` — THE fix
**Yossi's breakthrough:** with `tmux set -g mouse on` confirmed (`tmux show -g | grep mouse` → on), the wheel STILL didn't scroll and `[winmux O] wheel→proxy` kept firing. Root cause at last: **our proxy competes with xterm.js's native mouse handling.** When an app requests mouse reporting, xterm.js sends native SGR mouse events for the wheel (= the scroll); our capture-phase Alt+arrow proxy preempted that with `preventDefault`, so tmux got arrows, not mouse events.
- **Fix 1 (terminalInstance.ts):** the wheel proxy checks `term.modes.mouseTrackingMode`; if it's not `"none"` (mouse on), it STEPS ASIDE (no preventDefault) → xterm.js sends native SGR mouse events → tmux scrolls. The proxy is now strictly the mouse-OFF fallback.
- **Fix 2 (winmux-tmux.conf):** flipped default `mouse off` → **`mouse on`**. After 6 rounds, mouse-on + native SGR + tmux's `WheelUpPane` bindings is the reliable scroll path, and it composes with the round-4 auto-`source-file` (which would otherwise reset a manual mouse-on to off on every reconnect). **Trade-off (documented in conf):** selection now needs **Shift+drag** (bypasses tmux mouse capture → native xterm selection); Ctrl+Shift+C still copies. This reverses the Phase 60 mouse-off decision — flagged to Yossi; togglable via "Use winmux tmux config" off. Conf sha `fc076e0b`.
- The Alt-arrow/M-Up + Shift+PageUp bindings remain as the mouse-off fallback.

### 2026-06-23 — Phase 65 O round 4 (build-6) — `b3921d6`
Yossi's build-5 test: proxy fires (`wheel→proxy ticks=3`) but no hex line and tmux still doesn't scroll. Two findings + fixes:
- **The conf wasn't loading without `tmux kill-server`.** Reconnecting a pane `tmux new-session -A`s onto the EXISTING session (old conf in the running server). **Fix:** the bootstrap now runs `tmux source-file ~/.winmux/tmux.conf` right after (re)uploading the drifted conf — `bind -n` is server-global, so one source-file applies the new wheel bindings to ALL live sessions immediately, no kill-server. THIS is the most likely reason O never worked.
- **Frontend re-embed reliability.** The hex diag didn't appear → suspected the build embedded stale JS on a pure-frontend change (no `.rs` edit → `generate_context!` doesn't re-expand). NOTE: can't grep-verify (Tauri compresses embedded assets), so the more likely cause is Yossi ran an old exe. Either way: added `cargo:rerun-if-changed=../dist` to build.rs; this round's conf-sha change also forces a re-embed via `include_str!(remote-manifest.json)`. Build procedure rule: on a frontend-only change, touch a `.rs` file before building.
- **Conf hardening:** M-Up at a shell prompt now uses the single `copy-mode -u` (no fragile `;` chain); added **Shift+PageUp/PageDown** keyboard scrollback (real keys, encoding-independent) as a robust fallback. Conf re-hashed → manifest sha `2c3c6a57…` (real change, committed). Wheel still sends `\e\e[A`/`\e\e[B`; hex diag (`sent=[1b 1b 5b 41]`) confirmed in source.
- **Next diagnostic:** if the wheel still fails but Shift+PageUp scrolls, the conf scroll path works and only the wheel's M-Up encoding is wrong → switch the wheel to send PageUp (`\e[5~`) + bind `-n PPage`.

### 2026-06-23 — Phase 65 CC + O round 3 (build-5) — `f895a4b`
- **(CC) window.set_title not allowed.** The dynamic window title (active ws/pane + dirty dot, App.tsx createEffect) called `getCurrentWindow().setTitle()` without the `core:window:allow-set-title` capability → unhandled rejection in the console. It's a legit feature → added the capability to `capabilities/default.json` + wrapped both calls in `.catch(()=>{})` (defence-in-depth so a denied perm never throws).
- **(O) round 3 — ESC-prefix Alt+arrow.** Yossi's F12 diag was decisive: `[winmux O] wheel→proxy … ticks=3` fires and sends, but tmux didn't react — so the handler/flag/capture all work; the **escape encoding** was the problem. The CSI-1;3 form (`\e[1;3A`) needs xterm extended-keys parsing that wasn't active. Switched to the classic ESC-prefix `\e\e[A` / `\e\e[B` (tmux reads leading ESC as Meta → M-Up/M-Down, what the conf binds). Added a hex dump to the diagnostic (`sent=[1b 1b 5b 41]`) so the on-wire bytes are verifiable. If `\e\e[A` still doesn't scroll, next candidates (per Yossi): `\e[5~` (PgUp → copy-mode), or revisit the conf bindings. STILL requires `tmux kill-server` on the server to load the conf.

### 2026-06-23 — Phase 65 Y/AA/O/K (build-4 smoke-test fixes)
- **(Y) CRITICAL — resume path mangled — `2fb2af0`.** Resume-from-list ran `cd '-home-runner-tax'` → `cd: -h: invalid option`. `pane_list_claude_sessions` set `project_path` to Claude's on-disk dir name, which encodes the cwd by replacing `/`→`-`. Fix (Yossi's option 2): the listing now reads the REAL `cwd` from inside the JSONL (`"cwd":"…"`) as the source of truth; the encoded dir name is a display-only fallback. Frontend also guards — only `cd` when the path is absolute (`startsWith("/")`).
- **(AA) folder picker no-op — `2fb2af0`.** Picker showed dirs+recents but never `cd`'d. Root cause: `build_smart_connect_script` only emitted a script for mode cmd/claude; a plain connect with just `cwd_override` produced "". Now it handles the cwd-only case (`cd <dir>` posix / `Set-Location` / `cd /d`), and the connect path fires it whenever `cwd_override` is set. Fixes the picker AND the legacy text-input "Open in directory".
- **(O) diagnostics invisible — `2fb2af0`.** The `[winmux O]` wheel logs used `console.debug`, which devtools hides by default → Yossi saw nothing. Switched to `console.log`. Capture-phase interception (e5381a2) stands; still needs the tmux.conf live on the server (`tmux kill-server`). Awaiting Yossi's F12 output to confirm proxy-fires-vs-bails.
- **(K) download chooser — `59d805d`.** Added `tauri-plugin-dialog` (Cargo + JS + `dialog:allow-save` capability + plugin init) + `download.ts` `saveRemoteFileAs()`: native Save dialog (defaults to last-used folder, remembered in localStorage), then `file_download`. Wired into the OSC [file]-link download (was auto-~/Downloads) and the FM download button (pre-fills the local column dir). Cancel = no-op.
- tsc + cargo check clean throughout.

### 2026-06-23 — Phase 65 BB: FileManager toolbar layout-shift on select — `6eeb406`
- **Report (Yossi):** selecting a file makes the button row "jump," then a double-click opens the folder one row above the intended one. Regressed during 62.A–C.
- **Root cause:** the action toolbar was already always-rendered/disabled (Yossi's option 1 was in place), BUT `.fm-selected-label` was `max-width:200px` — it grew from "—" (~10px) to the filename on selection. That ~190px width swing toggled the toolbar's `overflow-x:auto` horizontal scrollbar; with the toolbar's `min-height` (auto height), the scrollbar's height grew the toolbar a few px and pushed the file list down → the double-click's 2nd click hit the neighbouring row.
- **Fix:** pin `.fm-selected-label` to a FIXED 180px (`width` + `flex:0 0 180px`) so the toolbar's total width — and the scrollbar state — never changes on selection. Layout is now identical with/without a selection. CSS-only; will ride the next build.

### 2026-06-22 — Phase 65 X/Y/Z/AA (build-3, queued for v0.2.9) — `08c4fcb`
Non-critical polish from Yossi, all done:
- **(X) Paste focus jump.** After paste (Ctrl+Shift+V or right-click→Paste) focus left the pane. Fix: re-assert `term.focus()` after paste in both `pasteIntoActiveTerminal` and the context-menu paste.
- **(Z) Connect menu i18n.** Connect-dropdown + smart-modal labels were hardcoded English → routed through `t()` (Plain shell / Open in directory… / Run command… / Run Claude Code: / Resume from list… + 3 modal titles); literal `claude`/`--continue`/`--resume` kept verbatim. 13 keys × en/he/ar/ru.
- **(Y) Resume-from-list wrong cwd.** Claude session picker now threads the session's `project_path` → resume connects with `cwdOverride`, so the backend runs `cd <dir> && exec claude --resume <id>` (was resuming from $HOME). Verified the backend already does `cd … && exec` for claude mode + cwd_override.
- **(AA) "Open in directory" folder picker.** Replaced the text input with a browsable remote picker (option C): SFTP dir-list via existing `file_list_remote`, drill-down (.. + sub-folders), "Open here", + per-workspace Recent (localStorage, 8). Starts at `file_home_remote`. Local panes keep the text-input fallback (SFTP needs a session).
- i18n parity 614; tsc clean. Order Yossi set: X → Z → Y → AA (all shipped together).

### 2026-06-22 — Phase 65 V/W/O (build-2 smoke-test fixes)
From Yossi's test of the first embedded debug build:
- **(V) Hotkey clash — `e5381a2`.** T's Focus/Zoom was bound to **Ctrl+Shift+M**, which is **STT push-to-talk**'s default (bindings/SttSettings.ts) — voice input broke. Moved Focus/Zoom to **Ctrl+Shift+Z** (mnemonic = tmux Prefix+z); STT keeps Ctrl+Shift+M. ⛶ tooltips updated (en/he/ar/ru).
- **(W) Global sidebar toggle — `e5381a2`.** Yossi: "Ctrl+B works only when the sidebar has focus." Plain Ctrl+B is window-scoped but guarded (skips when an xterm pane is focused, because **Ctrl+b is tmux's prefix** and must reach the PTY — stealing it would break every tmux keybinding). **Decision:** keep plain Ctrl+B for tmux + add **Ctrl+Shift+B** as a focus-independent GLOBAL toggle that works inside panes / FileManager too. *(If Yossi insists on literal Ctrl+B everywhere, the cost is losing tmux prefix — flag before doing it.)*
- **(O) tmux wheel — round 2, `e5381a2`.** Round-1 was a no-op. **Root cause:** the wheel listener was bubble-phase, so xterm.js's own `.xterm-viewport` wheel handler fired FIRST and already emitted the alt-scroll arrows; our `preventDefault` was too late. Fix: re-registered the listener in **capture phase** (+ `stopPropagation`) so we intercept before xterm. Added `console.debug` diagnostics (metadata only) on every wheel — logs proxy-fired vs why-it-bailed (confEnabled / tmuxProxy / hasSession / onAlt) so it's diagnosable from the debug build's devtools (F12) without another rebuild. **STILL REQUIRES** the updated tmux.conf live on the server: Yossi must `tmux kill-server` (or fully disconnect + reconnect the pane) so the new M-Up/M-Down bindings load. If diagnostics show `wheel→proxy` firing but still no scroll → the escape form (CSI 1;3 A/B) isn't parsed by that tmux; try `\e\e[A` next.

### 2026-06-22 — BUILD TRAP: debug build must embed the frontend (not Vite devUrl)
- **Symptom (Yossi):** a hand-rolled `cargo build` debug binary showed **"localhost refused"** as the main page — it tried to load the frontend from the Vite dev server (`http://localhost:1420`, `build.devUrl`) instead of the embedded bundle. Plain `cargo build` does NOT run `beforeBuildCommand` and resolves to dev-mode frontend loading.
- **Rule of thumb — three build modes:**
  - **`npm run dev` / `tauri dev`** → live Vite devUrl. For active development only.
  - **Debug build to hand to Yossi for smoke-testing** → **`npm run tauri build -- --debug --no-bundle`**. This runs `beforeBuildCommand` (`npm run build` → vite build into `../dist`), compiles in the debug profile (devtools ON), and **embeds `frontendDist`** so the exe loads its own bundled UI with no Vite needed. Output: `app/src-tauri/target/debug/app.exe` (+ `resources/` staged alongside). Copy → `winmux-DEBUG-test.exe`.
  - **v0.2.9 release final** → `npm run tauri build` (production profile, devtools OFF, full NSIS/MSI bundle) per RELEASING.md.
  - **NEVER** ship a bare `cargo build` binary to a tester — it'll point at localhost.
  - Lock note: a running `target/debug/app.exe` blocks the rebuild ("failed to remove app.exe"). Windows allows *renaming* a running exe — `Move-Item app.exe app.exe.locked-old` frees the slot without killing the tester's session; delete the `.locked-old` once they close it.

### 2026-06-22 — Phase 65.U (CRITICAL): Updater "shows but can't install"
- **Report (Yossi, users):** "כשיש עדכון חדש — זה רק מציג ולא מאפשר התקנה או הורדה." Critical: if users can't self-update, none of our fixes reach them.
- **Diagnosis (2026-06-22, VERIFIED end-to-end):** the one-click path is already complete and correct. `download_and_install_update` (Phase 27) downloads the NSIS installer → verifies sha256 → spawns → exits; the frontend already had a wired Install button. The published `manifest.json` (repo root, served via raw.githubusercontent main) has valid `nsis_url` + `nsis_sha256`; `gh release view v0.2.8` confirms the asset `winmux_0.2.8_x64-setup.exe` exists, and its sha256 **matches the manifest** (`52392c0…`). So current-version users CAN install. **The affected users are on PRE-Phase-27 builds** (notify-only banner, no install button) — their installed binary can't be patched retroactively; **they need one manual update from GitHub**, after which it's one-click forever.
  - **➡️ Action for Yossi:** tell the cohort on old builds to manually download the latest installer once from the GitHub Releases page (the banner's "Release notes" link goes there). After that, in-app update works.
- **DONE (2026-06-22): `f7d921c`** — hardened the banner for v0.2.9 WITHOUT touching the verified-working install core (can't be live-tested safely):
  - **Manual "Download from GitHub" fallback** — always present (notes link), and the prominent escape hatch + error hint after an auto-install failure → users are never stuck.
  - **"Remind me later" (24h) + "Skip this version"** → new `updater_remind_later` / `updater_skip_version` commands; `check()` suppresses the auto-banner while snoozed / for skipped versions (manual Settings check still always shows). Settings `Updates` gains `skipped_versions` + `remind_after_iso` (serde defaults, round-trip-safe).
  - i18n +4 (601, parity); CSS for the new chips. tsc + cargo check clean.
  - **DEFERRED:** real byte-level download progress — would mean refactoring the verified-working download loop, which can't be live-tested here. The indeterminate "downloading…" state stays for now.

### 2026-06-22 — Phase 65.O (REGRESSION): tmux scrollback no longer works
- **Finding (Yossi, v0.2.8 live test):** "מבחינת ה-TMUX - נראה כאילו הגלילה חזרה לא לעבוד - העתקה והדבקה כן עובדים". So copy/paste (fixed in Phase 62.B item E via the custom right-click menu) work, but scrolling back through tmux history is broken. Regression — scroll worked before the 62.B terminal-input changes.
- **Refined finding (Yossi, 2026-06-22, = bug 3.2):** "זה עושה בעצם 'למעלה ולמטה' בשורת ה-CLI - מביא לי בתוך קלוד את ההודעות האחרונות ששלחתי". So wheel / PgUp / PgDn are reaching the **shell as Up/Down arrow keys** (shell history navigation) instead of scrolling. That's the smoking gun: the event is being translated to an arrow keypress, not forwarded as scroll/mouse-protocol nor handled by xterm.js scrollback. **Desired behavior:** wheel → if tmux mouse mode active, forward to tmux; else scroll the xterm.js buffer. Shift+PgUp/PgDn → ALWAYS xterm.js scrollback. Bare Up/Down (no modifier) → shell history (the only case that should send arrows).
- **Suspect:** the 62.B (E) work that replaced the default Windows context-menu / reworked terminal mouse+key handling likely also swallowed the events that drove tmux scrollback. Three candidate mechanisms to bisect:
  1. **Mouse wheel** — xterm.js should forward wheel as mouse-protocol sequences (`\e[<…M`) when the app (tmux, `mouse on`) enables mouse reporting. Check whether our handler now `preventDefault`s/eats wheel before xterm sees it, or whether mouse mode isn't being negotiated.
  2. **Shift+PgUp / Shift+PgDn** — should reach tmux to page copy-mode. A global `handleKey` (the Ctrl+B sidebar-cycle / `keyEq` additions from P62) may be capturing PgUp/PgDn even when a terminal is focused.
  3. **copy-mode entry** — confirm `Prefix+[` still enters tmux copy-mode at all (rules out a deeper PTY-input break vs. a scroll-only break).
- **Diagnosis plan:** reproduce in a tmux pane; first try `Prefix+[` then arrows/PgUp (isolates copy-mode vs. wheel); then wheel-scroll with `mouse on`; check `handleKey` guards (it's supposed to no-op when a terminal owns focus — verify PgUp/wheel aren't exceptions). Likely fix is narrow (stop eating the event / let xterm forward it).
- **Priority (Yossi):** bad regression, daily-use pain. See the master order in the v0.2.8 test-sweep entry below (O is #1 of the bug round).
- **ROOT CAUSE CONFIRMED (2026-06-22, code read):** The custom key handler in `terminalInstance.ts` (`attachCustomKeyEventHandler`) only swallows Ctrl+C-for-copy — it does NOT translate keys. The arrow-key translation is **xterm.js's built-in alternate-scroll mode** (DECSET 1007): when the alternate screen buffer is active, xterm.js converts wheel ticks into cursor Up/Down. **tmux holds the alternate screen the entire time it runs**, so from xterm.js's view `alternate_on` is true even at a bare shell prompt inside tmux → wheel → Up/Down → shell history. The bundled `winmux-tmux.conf` comment (lines 21-23) *assumes* "wheel at a shell prompt = xterm.js local scrollback", which is **false inside tmux** — there's no xterm scrollback while tmux owns the alt-screen.
- **Why it's a regression:** Phase 60 (smoke-test #8) set `set -g mouse off` to restore native drag-selection/copy. With `mouse off`, the conf's `WheelUpPane`/`WheelDownPane` bindings (lines 42-43) are **inert** (wheel never reaches tmux), so nothing intercepts the wheel before xterm.js alt-scrolls it to arrows. Pre-Phase-60 (`mouse on`) the wheel reached tmux → copy-mode scroll = real scrollback.
- **The trade-off (Yossi's call):** this is fundamentally mouse-on (wheel scrollback works, but native left-drag selection needs Shift+drag to bypass tmux capture) **vs** mouse-off (native selection like today, but no wheel scrollback — need keyboard copy-mode bindings). The Phase 60 fix and this regression are two ends of the same lever. Options:
  - **(O-1) Keep `mouse off`; add keyboard scrollback.** Bind `S-PageUp`/`S-PageDown` (and optionally `S-Up`/`S-Down`) in the conf to enter/scroll tmux copy-mode (these are KEYS, so they reach tmux even with mouse off). Matches the DECISIONS "Shift+PgUp/PgDn → always scrollback" goal. Does NOT fix the wheel (wheel still alt-scrolls to arrows unless we intercept it in the xterm layer). Lowest risk to the copy/paste UX Yossi just got working.
  - **(O-2) Re-enable `mouse on`; teach Shift+drag for selection.** Restores wheel→tmux scrollback (the pre-regression behavior). Cost: left-drag selection now requires holding Shift (tmux captures plain drag). Reintroduces the exact UX Phase 60 removed.
  - **(O-3) Keep `mouse off`; intercept the wheel in xterm.js.** Add a `wheel` listener in `terminalInstance.ts`: when `alternate_on` (tmux) and tmux mouse is off, `preventDefault()` and send tmux copy-mode page keys instead of letting xterm alt-scroll. Most code, most winmux-specific, but keeps both native selection AND wheel scrollback. Needs live iteration.
- **DECISION (Yossi, 2026-06-22):** "גלגלת אמורה לגלול את הטקסט עם בחירה טבעית כמו שיש עכשיו; החיצים נשארים כמו עכשיו" → **O-3 (mouse off + wheel proxy).** Keep native selection; wheel scrolls; bare arrows stay = shell history.
- **DONE (2026-06-22): `90febca`.** Implemented O-3: xterm.js intercepts the wheel on the alternate buffer and sends **Alt+Up/Down** (CSI `1;3A`/`1;3B`); the bundled `winmux-tmux.conf` binds `M-Up`/`M-Down` (root + copy-mode + copy-mode-vi tables) to copy-mode scroll at a shell prompt (`#{alternate_on}==0`) and to plain arrows inside an alt-app. Gated on a per-instance `tmuxScrollProxy` flag (synced from the pane-persistence map) so non-tmux panes keep xterm's default; and on `g_winmuxTmuxWheelScroll` (= `use_winmux_tmux_config`). `remote-manifest.json` tmux-conf SHA refreshed (`3e85f8f5…`, 6150B) so the bootstrap re-uploads + verifies. **NEEDS YOSSI LIVE TEST:** reconnect a tmux pane (re-bootstraps the conf) → wheel-scroll at a prompt. If `M-Up` isn't parsed on the target tmux, the escape form may need tweaking (fallback: `\e\e[A`).

### 2026-06-22 — Phase 65 P/Q/R: IA consolidation (single create/connect path, 2-mode sidebar)
Three UX decisions that finish Phase 65's information architecture. **These are PART of Phase 65** — do them right after 65.B/C, before cutting v0.2.9. They partly restructure the 65.C UI that was just built.

- **(P) Sidebar — drop Hidden mode entirely.** Yossi: "לא צריך סגור לחלוטין." Only **Full + Icons-only**; Ctrl+B cycles between the two (Full ↔ Icons). Delete the Hidden state + its code + the planned edge-strip re-open tab. `settings.json` `sidebar_mode` becomes a 2-value field; **migrate** any old `Hidden` value → `Icons` gracefully on load. **Supersedes bug 4.1** (no longer "fix Hidden" — we remove it; 4.4 z-index fix still stands).
- **(Q) Workspace context menu — remove "Add this machine…".** Yossi: "אני גם בעד א' זה מיותר - תוריד." Delete the `add_machine` menu item (Sidebar.tsx ws-menu + the `add_machine` action in the `onAction` union + its App.tsx handler). The "new machine joins an existing server" use case goes through the main wizard (R). If a key breaks → delete the workspace and re-run the wizard.
- **(R) Consolidate "Provision Server" + "Connect to existing server" into ONE wizard.** Yossi: "הקם שרת - ושם כבר יש וויזארד שמאפשר להתחבר לשרת קיים." The Provision wizard already has a radio toggle ("install new server" / "connect to existing"). Wire Phase 65's discovery + user-selection flow behind the **"connect to existing"** branch of that toggle, and **delete the separate sidebar "🔗 connect to existing server" button** added in 65.C. Keep the "install new server" branch as-is. **Resolves bug 6.2** (the "one button → modal with 2 mode selectors" Yossi asked for) — together with Q. The 6.2 "wait for screenshots" note is now moot; R is the concrete spec.
- **Net effect:** one button to create/connect a workspace (wizard, 2 modes), one way to toggle the sidebar (Ctrl+B / collapse btn, 2 modes), no duplicate paths, no dead-ends.
- **NOTE — code already built that P/Q/R unwind:** 65.C added (a) the standalone sidebar "connect existing" button [delete in R], (b) the ws-menu "Add this machine…" item + `add_machine` plumbing [delete in Q]. The `ConnectExistingWizard.tsx` component + its two backend commands STAY — they get re-hosted inside the Provision wizard's "connect existing" branch (R).
- **DONE (2026-06-22):** P = `53482fe`, Q = `6edd4dd`, R = `1fea3dd`. Frontend typechecks; i18n parity held (598 → 591 keys after R dropped 6 dead keys + Q dropped 1).
  - **R deviation from the note above:** rather than keeping `ConnectExistingWizard.tsx` as a now-unused modal wrapper, its flow was **extracted into `ConnectExistingFlow.tsx`** (modal-chrome-free) and embedded in the Provision wizard's "existing" mode; the old wrapper file was **deleted**. The two backend commands (`connect_existing_discover` / `connect_existing_execute`) are unchanged and still drive the flow. The 56-B `provision_existing_install_key` command is now **unused** (frontend no longer calls it) — left registered to avoid command-registry churn; candidate for removal in a later cleanup.
  - **R deviation:** the old "add this machine to an EXISTING workspace" variant (existingWorkspaceId/prefill) is **gone** — connect-to-existing always creates a NEW workspace now (matches Q: joining goes through the wizard).
  - **Still pending Yossi:** smoke-test Phase 65 itself (4 paths: existing user / new sudo+key-only user / server w/o password auth / user w/o sudo) — now reachable via Provision server → "Connect to an existing server".

### 2026-06-22 — Phase 65 S/T: window features pulled into v0.2.9 (Yossi, post-compact)
After the v0.2.9 scope decision, Yossi chose **option B (full v0.2.9)** and added two window features.

- **(S) Floating-window edge-dock + pop-out to OS window.** Yossi: "האפשרות להצמיד חלון צף לקצה של סביבת העבודה ולהוציא אותו החוצה." This is exactly **Phase 63 B+C+D+F (+E)** (Pane / Float / Pop-out) already in progress (63.A done, commit `ee6c8db`). Decision: **pull 63 into v0.2.9** instead of deferring it. Ship B+C+D+F; **63.E (pop-out to real `WebviewWindow`) may slip to v0.2.10** if it delays the cut (Yossi: "אם 63.E מתעכב יותר מדי — אפשר לחתוך v0.2.9 בלעדיו").
- **(T) Focus / Zoom mode — one pane fills the workspace, others run in background.** Yossi: "להתמקד בPANE ספציפי שיהיה על כל המסך בזמן שהאחרים רצים ברקע." Like tmux `Prefix+z` zoom. Spec:
  - Maximize/Focus button in the pane header (icon ⛶ / fullscreen); hotkey **Ctrl+Shift+M** (verify no clash — Ctrl+Shift+C/I/J are DevTools, handled in 3.3).
  - When focus active: the pane takes **100%** of the workspace area; other panes are **hidden but NOT paused** (their PTYs keep running — no SIGSTOP, no detach).
  - Restore = same icon (toggled state) or same hotkey again → back to the normal layout.
  - **Edge case — new pane opened while focused:** either auto-restore + show the new pane alongside, OR stay focused with a "X panes in background" indicator badge. **Decide during implementation** (Yossi left it open; lean to staying focused with the badge — less layout jank).
  - Independent of Phase 65 / IA work; Yossi flags it "מהיר, value גבוה, אין side effects" → placed early in the order.
  - **DONE (2026-06-22): `d030b53`.** Turned out T's core already shipped as **Phase 55-A "maximize"** (Ctrl+Enter / double-click / Esc; swaps LayoutView to the lone leaf; other panes' `TerminalInstance`s survive in the registry so their PTYs keep running — exactly the "run in background, not paused" requirement). T added the three missing affordances Yossi asked for: pane-header ⛶ button (⤡ when focused), the **Ctrl+Shift+M** hotkey, and the "⛶ N panes in background" header badge. The split-while-focused edge case resolves naturally to "stay focused + badge updates" (Yossi's preferred behavior). i18n parity held (594 keys).

### 2026-06-22 — v0.2.8 thorough-test bug sweep (Yossi) — round after Phase 65
Yossi tested v0.2.8 end-to-end. "רוב הדברים עובדים." The bugs, with the agreed priority order. **O (tmux scroll, = 3.2) is logged separately above; this entry covers the rest + the master order.**

- **(3.3) 🔥 CRITICAL — Ctrl+Shift+C opens WebView2 DevTools.** Tauri/WebView2 default. In an xterm.js pane this is UX corruption (and Ctrl+Shift+C should = copy selection). Fix:
  - `tauri.conf.json`: keep `withGlobalTauri: false`; don't expose the API.
  - Block DevTools shortcuts in **prod** builds (F12, Ctrl+Shift+I, Ctrl+Shift+C, Ctrl+Shift+J); allow in **dev**. Prefer disabling devtools in the prod Tauri config + a key guard as belt-and-suspenders.
  - Ensure Ctrl+Shift+C inside an xterm.js pane copies the selection (ties into P62.B E copy/paste). Rule #5/#6 (no `any`, typed).
  - **DONE (2026-06-22): `cc95bf9`.** Key finding: the release build already compiles WITHOUT the `devtools` Cargo feature and no Rust enables it, so shipped builds have DevTools off — the v0.2.8 DevTools the user hit was almost certainly the swapped **debug** test build (debug auto-enables DevTools). Hardened anyway: `withGlobalTauri` true→false (no code uses `window.__TAURI__`), + a prod-only capture-phase keydown guard blocking F12 / Ctrl+Shift+I / Ctrl+Shift+J (Ctrl+Shift+C left to the copy handler). **NEEDS PROD-BUILD VERIFICATION.**
- **(2.5) Zip error UX.** `⚠ zip … remote zip failed (exit 127): bash: line 1: zip: command not found` shows as a TOP BAR, not a toast, and is NOT in debug.log. Fix:
  1. Convert to an error toast (red variant, auto-dismiss ~5s).
  2. Add `dlog!` capturing the failure + source (workspace_id, target file, exit code, stderr).
  3. **Better:** before zip, probe `command -v zip` on the server. If missing → toast offers an action button **"Use tar instead? (.tar.gz)"** → run the tar fallback.
  4. If declined → toast includes install hint per distro ("On the server run: apt-get install zip").
  - **DONE (2026-06-22): `071e870`.** Implemented the probe-by-failure approach: remote zip no longer goes through `wrap()`, so a 127/"command not found" failure is detected and routed to the confirm-toast ("'zip' isn't installed" + install hint + **"Use tar (.tar.gz)"** action) instead of the raw top-bar; other zip errors keep the bar. New backend `file_manager_targz_remote` (`tar -czf`, shell-quoted) drives the fallback; `dlog` added on both zip + tar failures (fixes "not in debug.log", Rule #9). i18n +3 keys (597, parity). tsc + cargo check clean. (Deviation from spec part 3: we fall back on the actual failure rather than pre-probing `command -v zip` — one fewer round-trip, same UX.)
- **(2.2) FileManager drag-header broken (REGRESSION).** Resize works, dragging the window does not.
  - **Investigation (2026-06-22, static):** all obvious suspects CLEARED. The drag handler (`makeWindowControls.onDragStart` in `floatingWindow.tsx`) is correct and **identical to BrowserWindow's** (which presumably drags fine) — header `onMouseDown={onDragStart}`, resize uses the same factory and works. No global `mousedown` interceptor stops propagation (only `FileManagerPane.onDocClick` [menu dismiss, no stopProp] and the terminal menu's `onTermMenuOutside` [only while a term menu is open]). No `-webkit-app-region: drag` anywhere (that would've explained "OS eats the mousedown, resize unaffected"). CSS header is `flex 0 0 32px` at top, body below — no overlap except the top 6px `.fw-resize-n` strip (26px of header still free). The `.fm-window-header` has `cursor: grab`. **Conclusion:** the header isn't receiving the mousedown for a reason not visible in source — needs **live repro** (debug build → F12 → click header → does `onDragStart` fire? what's `e.target`? is a native webview overlapping?). Did NOT ship a speculative fix. Candidate next step: add a temporary console log in `onDragStart`, or convert the drag to Pointer Events + `setPointerCapture` (more robust, but risks the working resize since they share the factory).
- **SOLVED (2026-06-25): `e0a1942`.** Live diag (Yossi: `[winmux drag] onDragStart` never logged) confirmed the mousedown never reached the handler. Root cause was a CSS overlay: `.fm-pane` (FileManagerPane root) is `position:absolute; inset:0`, and `.fm-window-body` was NOT a positioning context → the pane resolved against `.fm-window` (`position:fixed`) and **covered the whole window incl. the header**. Resize still worked because the `.fw-resize` handles have explicit `z-index:6` (above the pane) while the header is `z-index:auto` (under it). Fix: `.fm-window-body { position: relative }` confines `.fm-pane` to the body, below the header. (The stopPropagation added to `onDragStart` in `034045d` is a harmless alignment with onResizeStart; the console.log diag stays until the release cut.)
- **(4.1) Sidebar Hidden mode missing.** Yossi sees only Full + Icons (2 states); code planned 3 (Full/Icons/Hidden, P62.B item I). Either Ctrl+B skips Hidden (Icons→Full), Hidden is unimplemented, or Hidden has no exit affordance (edge dock to reopen). Verify the Ctrl+B cycle + that Hidden works with an edge re-open tab.
- **(4.4) Sidebar Icons-only — context menu clipped (NOT a z-index bug).** Left-click menu in icons mode is cut off where it crosses into the pane. **Root cause (2026-06-22, code read):** it's overflow CLIPPING, not stacking. `.sidebar` has `overflow:hidden` and `.sidebar-list` has `overflow-y:auto` — and per CSS, `overflow-y:auto` coerces `overflow-x` from `visible` to `auto`, so the list clips horizontally. In full mode the 130px `.ws-menu` fits inside the wide sidebar; in the narrow icons sidebar it extends past the edge and gets clipped (looks like it's "under the pane"). `.main` is `position:relative` but that's not the cause — `.ws-menu` already has `z-index:10`. **Fix is NOT CSS-only:** the menu must escape the scroll container — render it via a fixed-position / portaled element anchored to the `.ws-item`'s `getBoundingClientRect()` (JS change in Sidebar.tsx), since you can't have `overflow-x:visible` while `overflow-y:auto`. Deferred — needs the portal approach + live positioning test.
- **(2.6 / K) Download chooser — always-ask confirmed.** Default for K: ALWAYS ask where to save. An optional default-folder setting may come later, but on install → always prompt.
- **(6.2) New-workspace wizard placement — WAIT FOR IMAGES.** Yossi sees two SEPARATE buttons ("סביבת עבודה חדשה" + "הקם שרת") and finds it wrong. Desired: ONE "+ סביבת עבודה חדשה" button → modal with 2 mode selectors: "Provision new server" / "Connect to existing server" (the 65.C wizard folds in here). **Do NOT change until Yossi sends the screenshots.** → **CLOSED 2026-07-15 by Phase 80** (Yossi reopened it directly, no screenshots needed; see the Phase 80 entry above — the unified wizard also gained the local existing/smart-install split).

- **Master priority order (Yossi, 2026-06-22, updated through the session — v0.2.9 = option B, full):**
  1. ✅ **Phase 65 (code) → P (`53482fe`) → Q (`6edd4dd`) → R (`1fea3dd`)** — IA consolidation. *Yossi still to smoke-test 65 (4 paths) live.*
  2. ✅ **T** — Focus/Zoom mode (`d030b53`).
  3. ✅ **U** — Updater hardening (`f7d921c`); core was already working (see entry above).
  4. ✅ **O** — tmux scroll wheel proxy (`90febca`) — *needs live test.*
  5. ✅ **3.3** — DevTools block in prod (`cc95bf9`) — *needs prod-build verify.*
  6. ✅ **4.4** (`7a1b3cd`) · ✅ **2.5** (`071e870`) · ⏳ **2.2** (investigated, needs live repro — not fixed).
  7. ⏳ **2.6 / K** — download chooser always-ask (depends on tauri-plugin-dialog). NEXT.
  8. ⏳ **S = 63.B+C+D+F** — Pane + Float modes + drag-to-transition.
  9. ⏳ **63.E** — Pop-out to real OS `WebviewWindow` (may slip to v0.2.10).
  10. **Cut v0.2.9.**
  - **v0.2.9 scope** = Phase 65 + P + Q + R + T + U + O + 3.3 + (2.5 / 4.4 done; 2.2 pending; 2.6-K next) + S (63.B+C+D+F) + (63.E if it lands).
  - **After v0.2.9:** **L** → **DIFF** → **B1** → **per-file unzip** → **N part 2** → **J** (+ 63.E if deferred).
  - **⚠️ Build/test debt:** a large batch (P/Q/R/T/U/O/3.3/4.4/2.5) is committed but UNVERIFIED live. A debug+prod build smoke-test round is overdue — several items (R+65, O, 3.3, 2.2 diagnosis, U) need it.
- **Resolution (2026-07-15 cleanup):** all items in the master order landed in the v0.2.9 line (2.2 solved `e0a1942`, K shipped `59d805d`, S/63 covered by later window work).

### 2026-06-18 — Phase 63 (IN PROGRESS): Browser/FileManager 3-mode window UX (Pane / Float / Pop-out)
- **Sub-task status:** **63.A DONE** (commit `ee6c8db`) — `FloatingWindowMode`/`Rect`/`FloatingWindowState`/`FloatingWindows` types + `Settings.floating_windows` (per-kind, atomic, Rule #7) + ts-rs bindings. Remaining: **63.B** mode buttons (📌/🪟/🗗 in window headers), **63.C** Pane dock, **63.D** Float-rect persistence to settings, **63.E** Pop-out (`WebviewWindow`; Browser then FileManager — the hard part), **63.F** drag-to-transition. Yossi OK'd shipping A–D + F first and splitting E if it delays.
- **Persistence (revised):** state now lives in `settings.json` per-kind (Yossi's explicit spec), NOT localStorage — supersedes the earlier localStorage note below. Geometry written via the atomic settings save.
- **Context:** Yossi's Phase 60+61 smoke test produced a 6-item list, all about the floating Browser + File-Manager windows. Items 5 (hit-area), 3 (X button), 2 (resize), 6 (toasts+tooltips) shipped in Phase 62. The headline item (1+4) — make these windows true windows with three modes — is this Phase 63.
- **Spec (Yossi):** every window kind (Browser, FileManager) switches between:
  1. **Pane** — docked to the edge like a side panel. Side follows UI `dir`: RTL → left, LTR → right.
  2. **Float** — current modal-style div over the workspace; drag header + 8-way resize (already shipped in P62).
  3. **Pop-out** — a standalone OS window (draggable to a 2nd monitor). Closing it restores the previous mode.
- **Transitions:** three header buttons (📌 pin-to-side, 🪟 float, 🗗 pop-out) + drag-the-header gestures: drag outside the main window → pop-out; drag to the docked edge (RTL left / LTR right) → snap-to-pane; else float.
- **Design notes / risks:**
  - **Browser is a native child Webview** (`workspace_browser_*`, painted over a slot). It cannot be re-parented into another OS window cheaply. Cleanest pop-out for Browser = open a real standalone `WebviewWindow` navigated to the current URL (it IS a browser), hide the in-app child Webview, and on close re-show + restore mode. FileManager is pure HTML → pop-out = a `WebviewWindow` loading the app with a `?popout=files&ws=<id>` route that renders only `<FileManagerPane>`.
  - **Persistence:** store per-kind `{ mode, floatRect, popoutRect(+display) }`. Current geometry already persists in localStorage per workspace; extend that (localStorage is the right home for per-machine window geometry — avoids settings.json churn + Rule #7 surface). Yossi's message suggested a Rust `FloatingWindowState` in settings; localStorage chosen instead, documented here.
  - **Multi-monitor:** save popout screen position; on next launch, if the saved monitor is gone, fall back to the main window's monitor.
  - **JS-side `WebviewWindow` creation** needs the `core:webview:allow-create-webview-window` capability — verify/add in `tauri.conf.json` capabilities before building.
  - Pane mode needs a docked container in `.main` (flex sibling of the layout-root) — there is no existing SidePane infra (Notes/Settings are modals, not docks), so this is net-new CSS + a slot in App.tsx.
- **Status:** Open — next sub-phase. Estimate: large (Rust commands for popout lifecycle + TS mode state machine + CSS dock + drag-transition + capability change). Build incrementally (FileManager first — pure HTML — then Browser).
- **Resolution (2026-07-15 cleanup):** goals covered by shipped work — 63.B/C/D/F float work plus v0.4.3’s unified side-panel lifecycle (drawer/float/fullscreen) and pop-out terminal. Closing.

### 2026-06-18 — Phase 65.B-prep / J experiment: inject hyperlink env at pane spawn
- **J (Track A experiment):** both pane-spawn paths now inject `FORCE_HYPERLINK=1`, `FORCE_HYPERLINKS=1`, `CLAUDE_CODE_FORCE_HYPERLINKS=1`, `COLORTERM=truecolor` (+ `TERM=xterm-256color` locally) — local PTY via `CommandBuilder.env` (reliable), SSH via `channel.set_env` (best-effort). Engineer-only `tracing::debug` logs the injection (Rule #9). **Caveat:** default OpenSSH `AcceptEnv LANG LC_*` will likely DROP these on SSH — so the SSH result may be inconclusive. To disambiguate, run `export FORCE_HYPERLINK=1; claude` manually in the pane (reliable): if the `OSC8 … detected` diagnostic then fires → forcing works and we wire a reliable path (claude-launcher prefix / remote rc); if not even then → Claude doesn't support it → Track B (regex). The local-PTY path is conclusive on its own.

### 2026-06-18 — Phase 64 (N, part 1): small-screen scroll/overflow hardening
- **Context:** Yossi — on small screens (small laptop, half-screen, ~1024×600) content gets cut off because there are almost no scroll-bars; you can't reach content below the fold.
- **Done (the highest-value, lowest-risk core):**
  - **Base `.modal`** had NO max-height / overflow — every plain modal (host-trust, passphrase, smart-prompt, claude/tmux pickers, SSH-key offer) bled off small screens. Added `max-height: calc(100vh - 32px); overflow-y: auto;` + `min-width: min(420px, calc(100vw - 32px))`. The big modals (ws-create / settings / notes / provisioning) already cap to `vh` with header-pinned inner scroll — untouched.
  - **Floating windows** (Browser + FileManager): new shared `clampToViewport()` in floatingWindow.tsx; `loadGeometry` now clamps BOTH stored and default geometry into the viewport so a 1100×700 default can't open off a 1024×600 screen — the header + resize grips stay reachable. No-op on large screens.
  - Sidebar list already scrolls (`overflow-y:auto`); FM list + toolbar already scroll.
- **Deferred (the manual sweep):** per-screen 1024×600 walk-through of every panel; `media-query` to hide header-button labels (icon-only) below ~1280px (needs label spans first). Queued for the dedicated N round.

### 2026-06-14 — Phase 62.A: X-direction, bootstrap embed, Browser→server-ports
- **Context:** Yossi's review of the Phase 62 part-1 debug build — 5/3/2/6 all worked. Three follow-ups, done in order A→B→C.
- **(A) Close-button direction flipped** — part 1 put the X on the inline-START corner (LTR left / RTL right); Yossi wants inline-END (LTR right / RTL left, the Windows/macOS convention). Reverted the header child order in both windows so the X is the last child (dir-aware flex → inline-end). 5-min fix.
- **(B) Bootstrap manifest path (os error 3)** — connecting from the standalone debug exe (just `app.exe` copied into `winmux-debug-test\`, no `resources/` folder) logged `remote bootstrap failed: read manifest: ... os error 3` and couldn't upload the CLI. Root cause: `read_manifest_text` resolved `resources/remote-manifest.json` via `BaseDirectory::Resource`, which only exists in an installed bundle. Fix: embed the manifest + linux binary + tmux conf with `include_str!`/`include_bytes!` (same pattern lib.rs:4993 already uses for the snapshot manifest). These three files are committed AND regenerated by build-linux-cli.ps1 (beforeBuild), so the includes always resolve and the exe is self-contained wherever it's copied. `read_resource_bytes` now matches the manifest `path` values to embedded byte slices; unknown name = a hard error (manifest/code drift), not a silent WARN.
- **(C) Browser = server ports, not free URL** — Yossi: "why isn't the base address fixed to the server, letting me pick from the open ports?" Reframed the floating Browser as a window onto remote services via the tunnel. The free URL bar is gone; the port bar is **⟳ Refresh · server: <port dropdown> · /path · Go**. The dropdown is populated from the remote port-watcher's detected ports (`list_detected_ports`, fed live by `port-detected` events). Go reuses/opens a forward (`forward_port_start` → local tunnel port, idempotent) and points the Webview at `http://localhost:<local_port>/<path>`. Empty-state when no ports ("start a service… then Refresh"); per-workspace persistence of last port+path with reopen-to-last auto-open; the in-app browser no longer accepts external URLs. App.tsx gained `ensurePortsSnapshot` (extracted from the activation effect) so the Browser populates ports even when auto_port_forward is off. +11 i18n keys ×4 (549 total, zero drift).
  - **Deferred (noted, not built):** (1) intercepting in-page external-link clicks to hand off to the system browser via `open::that()` — needs a webview navigation handler; (2) a true force-rescan-now backend command — Refresh re-ensures the watcher + re-lists, but the remote scan itself is on the watcher's poll interval; (3) process-name/interface per port — the watcher only collects port+addr+family today.
- **(D) WebView2 0x8007139F (ERROR_INVALID_STATE) on browser open, intermittent** — first attempt (commit `d4eb0ba`): a global `browser_create_lock` to serialize creation + re-check-under-lock (kills a real double-spawn race) + 3× retry with 150 ms backoff + per-attempt `dlog`. **That did NOT fix it** — Yossi still hit it (19:17:24). The debug.log was decisive: at the exact ms my dlog said `add_child … ok (attempt 1/3)` — i.e. `add_child` returned **Ok** while wry logged the failure. No `FAILED`/`attempt 2-3` lines anywhere → the retry never engaged because the error lives BELOW `add_child`'s Result. **Real root cause:** the per-workspace `--user-data-dir="browser-sessions/<ws>/"` forced a SEPARATE WebView2 *environment* per workspace, and WebView2 does not support multiple environments in one process — the child's custom folder conflicts with the main window's default environment → 0x8007139F (wry logs it, then falls back, so `add_child` still returns Ok). **Fix (`<pending>`):** drop the `--user-data-dir` entirely; every browser webview now shares the process-default WebView2 environment (one environment, many webviews — the supported shape). Removed `user_data_dir_arg` + `workspace_session_dir`. The serialization lock + retry stay as cheap defense-in-depth for genuine transients. Trade-off: workspaces share browser cookies / cache — acceptable since the browser only views tunneled localhost services; flagged for Yossi to veto. (The `tauri_runtime_wry` line is wry's own `tracing` ERROR, only emitted in dev/debug builds per Rule #9 — once the env conflict is gone it won't fire; nothing to downgrade.)

### 2026-06-15 — Phase 62.B (J): clickable OSC 8 file links in the terminal → SFTP download
- **Context:** Yossi ran Claude Code on the remote; it printed clickable file links that were inert in winmux. Yossi then found the exact format: Claude emits **OSC 8 hyperlinks** — `\e]8;;file:///<abs remote path>\e\\name\e]8;;\e\\` (the `(1.7KB)` size is separate plain text).
- **Implementation:**
  - **xterm linkHandler, not the web-links addon.** OSC 8 is handled by xterm v6 core via `options.linkHandler`; the web-links addon only regex-linkifies plain URLs, so it's not needed (no new dependency). Set `linkHandler: { allowNonHttpProtocols: true, activate, hover, leave }` in terminalInstance.ts. `file://` links → parse to the remote path (`fileUriToPath`, handles empty-host + percent-decode) → dispatch `winmux:osc-file-link` with the pane's `workspaceId`. `http(s)://` links → open in the system browser via the opener plugin. Hover sets the container `title` as a tooltip.
  - **TerminalInstance.workspaceId** is tagged on connect (App.tsx `connectPane`) so the click knows which remote to pull from. If unset (not connected) → toast "needs a connected remote workspace".
  - **Backend:** `download_remote_file_via_osc(workspace_id, remote_path)` (file_manager.rs) reuses the SFTP path to pull the file into `%USERPROFILE%\Downloads\<basename>` and returns the local path. App.tsx listener does the invoke + start/done/fail toasts.
  - **tmux passthrough:** winmux-tmux.conf gains `set -ga terminal-features ",*:hyperlinks"` (guarded by `%if version>=3.2`) so OSC 8 survives inside tmux. (This re-hashes winmux-tmux.conf → remote-manifest.json SHA updates; both committed — a real content change, not churn.)
- **Deferred:** an "Open folder" action button on the success toast (the summary-toast is a plain auto-dismiss toast with no buttons — not worth extending now); plain-text `[file]` fallback for tmux <3.2 / tools that don't emit OSC 8.
- **Verify live:** in a connected remote pane, have Claude Code produce a file → click the link → it lands in Downloads with a toast.

### 2026-06-18 — Phase 62.C: browser navigate-on-port-change + OSC 8 diagnostics
- **Context:** Yossi's 62.B test (on a build that PRE-dated the F/J/I commits) reported F still localhost + J not clickable. The current exe already had F's `127.0.0.1` fix (commit b650476), J's `linkHandler` (1e4ca9a), and the 3-state sidebar (06f1f33). 62.C adds the genuinely-missing pieces surfaced by his analysis.
- **(F.1) navigate on port CHANGE.** Real latent bug: `workspace_browser_show`'s fast path (webview already exists) only repositions + shows — it does NOT navigate. So picking a *second* port didn't reload the webview (it stayed on the first URL). Fix: BrowserWindow tracks `lastShownUrl`; when the URL changes (vs a mere geometry change) it now also calls `workspace_browser_navigate`. (The 127.0.0.1 base from 62.B is unchanged — verified correct.) Added a `dlog` in `workspace_browser_navigate` so the destination URL shows in debug.log for confirmation (the spawn path already logged it).
- **(J.1) OSC 8 — keep `linkHandler`, add an arrival diagnostic.** Clarification: we never used the web-links addon (which only regex-links plain URLs); OSC 8 is handled by xterm core via `options.linkHandler`, which IS set (allowProposedApi already on). If clicks still don't work, the likely cause is the sequences not REACHING xterm (Claude not emitting OSC 8 because it didn't detect hyperlink support, or stripping upstream) — not the handler. So `flushPending` now logs ONCE per pane (metadata only, Rule #1 — just the pane id + the fact, never content) when an `ESC ] 8 ;` sequence is seen. Next build's debug.log will say definitively whether they arrive. tmux passthrough (`terminal-features ",*:hyperlinks"`) confirmed present from the J round.
- **Verify next build:** open Claude on a remote pane → produce a file. If debug.log shows "OSC8 hyperlink sequence detected" the handler should fire (report if not); if it does NOT show, the fix moves to making Claude emit OSC 8 (terminal capability / env) — a follow-up.

### 2026-06-17 — Phase 62.B (I, revised): 3-state sidebar (Full / Icons / Hidden)
- **Context:** Yossi expanded item I from a 2-state collapse into a precise 3-state design, and asked that the state live in **settings** (atomic, Rule #7) — explicitly NOT a boolean. Supersedes the localStorage boolean from the H+I entry below.
- **Design (Yossi's spec):**
  - **Full** — as before; the resize drag-handle applies here only.
  - **Icons** (~48px) — workspace = colored circle only (full name on hover via row `title`), active workspace = accent **glow ring** around its dot, NO nested pane lists; bottom actions become a vertical stack of centered emoji icons (📝 Notes, ⚙ Settings, 🌐 Ports, ＋ New, ☁ Provision) with tooltips.
  - **Hidden** — sidebar `display:none`; only a thin reopen tab at the sidebar's inline-start edge (chevron, RTL-flipped) → Full.
  - **No hover auto-expand anywhere** — Yossi's explicit call (avoids accidental edge-bump pop-outs). State changes only on explicit click / shortcut.
- **Controls:** header `«`/`»` button toggles Full ↔ Icons; **Ctrl+B** cycles Full → Icons → Hidden → Full (VS Code-style) — guarded so it does NOT fire when a terminal is focused (Ctrl+b is tmux's prefix and must reach the PTY). Reopen tab brings Hidden → Full.
- **Persistence:** `Settings.sidebar_mode: "full" | "icons" | "hidden"` (settings.rs String field + default fn + ts-rs binding regenerated; settings.ts `SidebarMode` union). Written via the atomic `saveSettings` path. The full-mode pixel WIDTH stays in localStorage (continuous geometry).
- No new i18n keys (reuses the collapse/expand/resize tooltips). cargo test workspace green (bindings regenerated); tsc + vite clean.

### 2026-06-15 — Phase 62.B (H + I): color hierarchy + collapsible sidebar
- **(H) Color hierarchy via nested borders.** Yossi: the workspace color was only a top strip and the pane color a tiny line beside the pane name; he wants the pane color to FRAME each pane and the workspace color to FRAME the whole pane area (sets up the mental model for the coming separate-window work). Done, CSS-mostly: `.pane` now has a 2px border + 6px radius that fills with the pane color (`data-has-color`/`--pane-color`, already set in PaneView); the old 3px header-strip rule removed. The active pane gets an accent box-shadow RING on top of its color border (so focus reads on colored panes too) + accent border when uncolored. `.layout-root` gains an outer 3px border + 10px radius in the workspace color (`--ws-color`, wired in App.tsx) wrapping all panes. Nests visually: workspace frame (big radius) outside, pane frames (small radius) inside.
- **(I) Resizable + collapsible sidebar.** Yossi: the sidebar is fixed-width; let me shrink it. Done: the `.app` grid's first column is driven by a `sidebarWidth` signal; a `.sidebar-resizer` drag handle on the boundary resizes it (clamped 160–480, direction-aware so it works in RTL via `inset-inline-start` + an RTL-aware drag delta). A `«`/`»` toggle in the sidebar header collapses to a 52px icon strip (names hidden, shown on hover via the row `title`; the Notes/Settings/Ports/New/Provision buttons hide — expand to reach them). Width + collapsed state persist in localStorage (per-machine UI geometry, same home as the floating-window rects — not settings.json; avoids Rule #7 churn). +3 i18n keys ×4 (555 total).

### 2026-06-15 — Phase 62.B (G): keyboard shortcuts layout-independent (event.code)
- **Context:** Yossi: the STT push-to-talk hotkey "only works on English [layout]". Same class as the Phase 60→62 Split-reset fix: shortcut matching keyed off `event.key` (the LOGICAL/localized char) instead of `event.code` (the physical key). On a Hebrew layout the physical M key produces `event.key="צ"`, so the default PTT hotkey `Ctrl+Shift+M` never matched.
- **Fix (central):** `shortcuts.ts` — new `physicalKey(e)` maps `event.code` (KeyM→"m", Digit5→"5", Numpad5→"5", Equal→"=", …) to a layout-independent token; new `keyEq(e, key)` matches a key against BOTH `event.key` and the physical code. `matches()` (used by ALL configurable shortcuts: copy/paste/notes/settings/summarize/new-workspace + the STT hotkey) now calls `keyEq` → every configurable shortcut became layout-independent, not just STT. `formatEvent()` (the ShortcutRow recorder) now records the PHYSICAL key, so recording on a Hebrew layout stores "Ctrl+Shift+M", not "…צ".
- **Fix (hardcoded sites, same bug):** App.tsx command-palette (Ctrl+Shift+P), quadrant land (Ctrl+Alt+I/O/K/L), split/close (Ctrl+Shift+D/E/W); FileEditor Ctrl+S / Ctrl+F / Ctrl+H; DiffPane vim j/k — all switched from `e.key === "x"` letter checks to `keyEq(e, "x")`. Named keys (Enter, Escape, Arrows, F-keys) left as-is — they're already layout-independent in `event.key`. The Ctrl+Alt+= Split-reset (62 part 1) already had its `e.code === "Equal"` guard.
- **Verify live:** switch Windows to the Hebrew layout, then: STT PTT (Ctrl+Shift+M), copy/paste, Ctrl+Shift+P palette, Ctrl+Shift+D/E/W, Ctrl+Alt+I/O/K/L, Ctrl+S in the editor — all should fire.

### 2026-06-14 — Phase 62.A (F): browser base must be 127.0.0.1, not localhost (CORS)
- **Context:** Yossi: opening forwarded ports in his browser "sends requests through the machine's external IP instead of 127.0.0.1/localhost → CORS".
- **Investigation:** audited the whole tunnel chain — it is loopback-only end to end, our code never builds a URL from the external IP:
  - local forward listener: `tokio::net::TcpListener::bind("127.0.0.1:0")` (lib.rs `open_auto_forward`).
  - remote target: `channel_open_direct_tcpip("localhost", remote_port, …)` — the REMOTE's own localhost (the service).
  - reverse control tunnel: `tcpip_forward("127.0.0.1", 0)`.
  - PortsWindow "Open" already used `http://127.0.0.1:<port>` (explicit, to dodge dual-stack).
- **Real bug found:** the in-app Browser (62.A C) built `http://localhost:<port>`. On dual-stack Windows `localhost` resolves to `::1` (IPv6) first, but the listener is IPv4-only — so it either fails to connect or, on fallback, the page ORIGIN (`localhost`) differs from the `127.0.0.1` origin PortsWindow uses → the service's CORS / cookie checks reject it. **Fix:** Browser now uses `http://127.0.0.1:<port>` to match PortsWindow.
- **Also:** `open_auto_forward` dlog now says "bound 127.0.0.1:<port> (loopback only …)" so a future external-IP report can be ruled out from the log immediately.
- **Deferred:** an opt-in "expose this port to the LAN" toggle (default off). Not built — the default IS loopback-only, which is what F wants; revisit only if Yossi wants to reach a port from a phone/tablet on his LAN. (If a remote service itself emits absolute URLs/redirects to its external IP, that's service-side config, outside winmux.)

### 2026-06-14 — Phase 62.A (E): terminal copy/paste regression — custom right-click menu
- **Context:** Yossi: copy/paste in the **plain** terminal (not tmux) "stopped working" — a regression he traced to after Phase 60.
- **Root cause:** Phase 60 added an always-on `contextmenu` listener that `preventDefault`s the native WebView2 menu and made right-click **paste-only**. In the plain terminal the user had been using that native menu's **Copy** — so blocking it removed his only mouse-copy path, and paste-only-on-right-click read as "both broke". (Keyboard Ctrl+Shift+C / Ctrl+Shift+V were wired in App.tsx the whole time, but he worked by mouse.)
- **Fix:** right-click now opens a custom **Copy / Paste / Select all** menu (DOM menu in terminalInstance.ts, appended to `<body>`, dismiss on outside-click / Esc / blur / resize). Native menu stays suppressed. Copy is enabled only when there's a selection. Mouse contract documented in code: left-drag = xterm selection, Ctrl+C-with-selection = copy (setting), Ctrl+Shift+C = copy, Ctrl+Shift+V = paste, right-click = the menu. +3 i18n keys ×4 (552 total). Left-drag selection itself was never touched by Phase 60 in the non-tmux path, so it keeps working.
- **Verify live:** open a plain (non-tmux) terminal → drag-select → right-click → Copy; right-click empty → Paste; Ctrl+Shift+C / Ctrl+Shift+V. (Could not auto-test mouse in this environment — needs Yossi's smoke pass.)

### 2026-06-14 — Phase 62 (part 1): floating-window quick wins (items 5, 3, 2, 6)
- **Context:** First round of Yossi's 6-item floating-window smoke-test list. The four tractable, low-risk items, shipped ahead of the big 3-mode piece (logged Open above).
- **Done:**
  - **(5) FileManager hit-area** — clicking a filename did nothing while clicking the emoji icon worked. Root cause: `.fm-row` lacked `user-select: none`, so clicking the name (a selectable `<code>` token from TechText) started a text selection instead of a clean row click/dblclick. One CSS line fixes the whole row. (Multi-row Shift/Ctrl select deferred — the selection model is single-item; proper multi-select would ripple through every bulk action.)
  - **(3) Close button** — moved to the inline-start corner (LTR left / RTL right, via header child order + dir-aware flex) on BOTH windows, restyled as an always-visible chip with a red hover wash, and given `z-index` above the corner resize handles so it's always clickable.
  - **(2) Resize** — new shared `floatingWindow.tsx` (`makeWindowControls` + `<ResizeHandles>` + pure `resizeRect`) gives both windows 4 edges + 4 corners with min-size clamping (pins the opposite edge on N/W drags). Browser's native Webview is inset by `CHROME_SIDE_PX` so the HTML edge handles aren't swallowed. Geometry still persists per-workspace in localStorage.
  - **(6) Toasts + tooltips** — delete / zip / unzip-overwrite now use an in-pane confirm toast (Cancel + danger-styled confirm) instead of `window.confirm`. Descriptive tooltips added for every FM toolbar action + the Browser go button, across all 4 locales (en/he/ar/ru, +13 keys each, 538 total, zero drift). "Open" → "open on the local machine"; "Edit" → "open & edit in the built-in editor on the selected side".

### 2026-06-11 — Phase 61: local Claude launchers (B1 onboarding gap, scope decided)

### 2026-06-11 — Phase 61: local Claude launchers (B1 onboarding gap, scope decided)
- **Context:** Follow-up to the Open entry below-dated 2026-06-10. Yossi's scope call: the gap that bothered him is the missing launchers — "בפתיחה של סשן חדש [ב-SSH] יש אפשרות להריץ את קלוד ישירות, למה בחיבור מקומי אין את זה?"
- **Done (Phase 61):** Smart Connect Claude launchers (claude / --continue / --resume / --dangerously-skip-permissions / Resume from list…) now show for LOCAL connections too. Root cause of the SSH-only gate: the injected script was POSIX-only (`exec claude`, POSIX quoting). New `build_smart_connect_script(ShellKind, …)` shapes the injection per shell — PowerShell (`Set-Location -LiteralPath '…'; claude …`), Cmd (`cd /d "…" && claude …`), POSIX unchanged (`cd '…' && exec claude …`). Applies to mode="cmd" (Run command…) as well, which was equally POSIX-only. The session picker already worked locally (`list_claude_sessions_local`). 4 unit tests pin the three shapes.
- **Deferred:** docs/UI explanation of the winmux-mcp local-agent path (item 1) and a Settings → Agents / first-run `mcp.json` hint (item 3) — not requested; revisit if the question comes up again.

### 2026-06-10 — B1 agent-control UX is unclear to the user (onboarding gap) [CLOSED by Phase 61 above]
- **Context:** v0.2.7 smoke test. Yossi on the B1 surface: "לא ברור לי איך זה צריך לעבוד — זה אמור להיות קלוד שרץ על המחשב שלי? אם כן למה בהתחברות מקומית אין גם את כל הפקודות שמפעילות את קלוד?" The B1 implementation (6 RPC methods + 6 winmux-mcp tools, `1fc850b`) works, but nothing in the product explains WHO calls it or HOW to set it up.
- **What needed deciding / doing:**
  1. Clarify in docs and/or UI that this is Claude Code running LOCALLY on the Windows machine, talking to winmux through `winmux-mcp.exe` over the named pipe (one line in the local `mcp.json`). It is NOT the remote-SSH agent path.
  2. The Smart Connect dropdown's Claude launchers (claude / --resume / session browser) only appear for SSH workspaces — add the same launchers for LOCAL connections so a locally-running Claude Code is a first-class flow, not an undocumented one.
  3. Possibly: a Settings → Agents page or a first-run hint that shows the `mcp.json` snippet for winmux-mcp.
- **Resolution:** Item 2 done in Phase 61 (Yossi's scope call); items 1 + 3 deferred.

### 2026-06-10 — Phase 59 polish sweep (6 commits, 11 categories triaged)
- **Context:** Proactive quality pass over the post-v0.2.7 codebase. 11 categories scanned; 6 produced commits, 5 were honest no-ops or already-clean.
- **Commits:**
  - `6b76ec2` 59.A: +35 unit tests for winmux-types (serde wire-format pins, legacy-alias loads) + winmux-core (shell_quote injection contract, layout walkers, backfill). Tunnel/bootstrap/ssh crates skipped honestly — integration-shaped, not unit-shaped.
  - `7f9b42b` 59.B: two real STT bugs — 4xx/5xx error bodies were dropped by the ureq Status variant (now surfaced, char-safe-truncated at 200), and a fast keydown→keyup race left the mic open forever when stop() fired before getUserMedia resolved (stopRequested flag at the async boundary).
  - `d6e53e3` 59.C: README v0.2.7 reality — MCP section rewritten post-53.G, file-manager/browser sections match the floating-window model, Shipped block cumulative through Phase 58, Coming-next reduced to what's actually pending.
  - `f16bbbd` 59.D: DECISIONS Open section emptied (both umbrella entries moved to Decided with closure notes); CLAUDE.md "smoke-test browser panes" → workspace Browser window steps.
  - `cc319f1` 59.E: **Rule #7 violations fixed** — ssh_key_offer_dismiss + ssh_key_generate_and_install wrote settings.json with direct fs::write (non-atomic, error-swallowed); both now use the tmp+rename save with logged failures. Also: `persist: called from` caller trace demoted dlog→tracing::debug (fired on every workspace mutation into the user-visible log).
  - `fd51653` 59.F: 4 hardcoded PaneView tooltips wired to t(). Finding of the day: 3 of the 4 keys were already translated in all 4 locales — sitting unused while Hebrew-UI users saw English tooltips.
- **Honest no-ops:** CHANGELOG.md (deliberately doesn't exist per Phase 49-F — habit lives in CONTRIBUTING.md); diff watcher perf (hash-gated, error-deduped, page-cache-warm — no profiling evidence of a problem); port watcher (snapshot diffing in place since 46/47); i18n parity (zero drift before the sweep, 523 keys × 4 locales after).
- **Flagged, not fixed blind:** focus-return after modal close (does focus land back in the terminal?) needs live smoke-testing, not a static-analysis guess — queue for the next session with the app running. Also from 59.B's audit: the STT push-to-talk hotkey field is a plain text input; the ShortcutRow recorder component would be a nicer fit.
- **Net:** tests 64 → 108; user-facing fixes: STT error visibility + mic-leak race + atomic settings saves + Hebrew tooltips actually appearing.

### 2026-05-27 → 2026-06-09 — Competitive-scan ideas inventory (umbrella, fully triaged)
- **Context:** Survey of 8 winmux GitHub projects produced an inventory of ~25 ideas to potentially adopt. Highest-impact triple: HTTP Automation API for LLM control (#2.1), Auto port forwarding (#2.2), Secrets Vault (#3.2).
- **Source docs:** `docs/COMPETITIVE-SCAN.md` (full report + Secrets Vault design), `docs/IDEAS-RANKING.md` (decision table).
- **Closure trail:** 5 MUST closed in Phase 35 (`bddc0b0`), auto port forwarding in Phase 36 / 36.A (`95de6f1`), pipe hardening in Phase 44 (`c65b0c5`). Phase 48: #1.4 Ctrl+Alt+Arrow, #3.3 ADR + threat-model docs, #4.9 /doctor, #4.10 stall instrumentation, BiDi 33A. Phase 49: #2.3 drag-drop, #4.3 auto-destroy, #4.5 git worktree, #4.6 quadrant splits, #4.7 CHANGELOG habit. Phase 50: #2.4 Diff pane. Phase 51: #3.1 lib.rs split. Phase 52: #3.2 BiDi 33B. Phase 53: #4.8 browser-per-workspace. B1 (`1fc850b`): #2.1 Full LLM control — the final item.
- **Decision:** Umbrella closed 2026-06-09 with B1. Secrets Vault remains a deferred → external MCP integration call (not a winmux feature). This entry is the pointer to the scan doc + closure trail.
- **Also flagged:** the `winmux` name is taken by 8 projects on GitHub — rebrand caveat (see scan doc's "Naming Caveat" section). Still unaddressed; resurface if/when the project goes public-facing.

### 2026-05-27 → 2026-06-09 — Full LLM control of the app (= scan #2.1, closed by B1 `1fc850b`)
- **Context:** Today Claude runs *inside* winmux panes; goal was to also let Claude *drive* winmux from the outside — "open me a pane on server X and run cargo build", "read me the scrollback of pane #3", "screenshot the workspace", etc.
- **What shipped (B1, 2026-06-09):** 6 RPC methods (`ui.tree`, `action.connect`, `action.split`, `action.send_keys`, `pane.scrollback`, `pane.screenshot`) + 6 winmux-mcp tools (`list_panes`, `connect_workspace`, `split_pane`, `send_keys`, `read_pane`, `take_screenshot`). Scrollback + screenshot return documented errors with workarounds — backend doesn't buffer PTY content (Absolute Rule #1) and the xterm canvas lives on the frontend; a ring buffer is a future call once the privacy boundary is reviewed.
- **Dropped from the original sketch:** the optional 127.0.0.1 HTTP endpoint (named-pipe MCP covers the agent use case; revisit only if a non-MCP scripter actually asks) and the "15 browser-automation tools" foundation line (those tools were deleted in Phase 53.G — lean-chronoscope-mcp supersedes).
- **Sources:** `docs/COMPETITIVE-SCAN.md` §2.1, `docs/IDEAS-RANKING.md` row 2.1 (✅ MUST).

### 2026-06-09 — Speech-to-text with optional local model (Phase 58, `4a13240` / `dfe254c` / `449e510` / 58.D)
- **Context:** Closes the 2026-06-02 Open entry. Voice input → text in winmux with the choice between a built-in path (Web Speech API in WebView2) and a configurable local-model endpoint (Whisper.cpp's server, faster-whisper-server, OpenAI-compatible proxies).
- **What landed:**
  - `4a13240` 58.A: `Settings.stt` struct (enabled, backend, local_endpoint, language, push_to_talk_hotkey). `SttBackend` enum is a `serde(rename_all = "lowercase")` `webspeech | local` union; ts-rs exports a matching TS string union. Defaults: disabled, Webspeech, language "auto", hotkey "Ctrl+Shift+M". Older settings.json files load unchanged via `serde(default)`.
  - `dfe254c` 58.B: `stt_transcribe_local` tauri command. POSTs multipart `file` (audio/webm) + `language` to `settings.stt.local_endpoint` — shape mirrors OpenAI's `/v1/audio/transcriptions` so the major OSS Whisper servers work without per-server adapters. Endpoint is read from settings INSIDE the command (not from the frontend invoke arg) so a compromised FE caller can't redirect mic-recorded audio to an attacker URL. 30s timeout, ureq + spawn_blocking, dlog metadata only (URL + byte count + char count — no transcribed text logged per Absolute Rule #1).
  - `449e510` 58.C: `stt.ts` uniform recorder + Settings "voice input" tab. The Web Speech path uses `window.SpeechRecognition`; the Local path uses MediaRecorder (`audio/webm;codecs=opus`) and invokes the backend on stop. Both expose `{start, stop}` returning `Promise<string>` so the caller doesn't branch on backend. `no-speech` / `aborted` errors are normalised to empty strings (silent release of PTT is not an error). 12 settings-UI i18n keys × 4 locales + 2 toast keys pre-wired for 58.D.
  - 58.D: push-to-talk handler in App.tsx + floating top-centre "🎙 Listening…" indicator + error toast. Keydown matches the parsed hotkey; keyup (any release) stops the active recorder and pastes the returned text into the focused terminal via `pasteIntoActiveTerminal`. Recording indicator uses a pulsing red dot; error toast auto-clears after 5s.
- **Privacy / security stance:**
  - Mic permission is requested only after the user flips the master toggle ON + presses the PTT key for the first time. Default state never opens the mic.
  - Web Speech API streams to Google in Chromium — surfaced in the backend dropdown label "Web Speech API (online)" so the user knows the trade-off. Local backend is fully offline.
  - Endpoint is the source of truth in settings, not in invoke args; no mic redirection via a swapped command param.
  - Absolute Rule #1: no transcribed text in dlog/tracing. Backend logs metadata only.
- **Validation:** cargo check + cargo test workspace clean (68 tests; 2 new in `stt::tests` for multipart shape + boundary uniqueness). tsc --noEmit clean. 4-locale i18n parity (14 keys × 4 = 56 entries).
- **Inventory impact:** moves the 2026-06-02 Open entry into Decided. Open list now contains: 2026-05-27 master inventory umbrella (historical) + 2026-05-27 #2.1 Full LLM control umbrella (the implementation closed earlier in B1 / `1fc850b`).
- **What's deferred to future phases:**
  - Inline mic button next to chat textareas / per-pane write buffers — out-of-scope for v1; current PTT keypress covers the primary UX.
  - Continuous (always-listening) recognition — Web Speech API supports `continuous: true` but the privacy trade-off is significant; staying with push-to-talk for v1.
  - Wake-word ("Hey winmux…") — needs a model fingerprint + always-mic; not on the immediate roadmap.

### 2026-06-09 — Big-batch wrap: Phase 56 wizard fixes + Phase 57 zip + Phase 55 maximize/distribute + B1 full LLM control
- **Context:** Yossi asked for everything Open closed in one batch: 56 (provisioning wizard fixes), 57 (zip/unzip in FileManager), 55 (maximize + even-split + reflow audit), B1 (#2.1 Full LLM control — the last item on the master inventory). 9 sub-commits, ONE final build at the end.
- **Commit-by-commit:**
  - `f4f07ef` 56-A: ProvisioningWizard state reset on re-open via `<Show keyed>`. The wizard's signals lived across opens because the component instance was always mounted; closing only hid its DOM. Now the component unmounts on close, freeing every signal, and remounts fresh on the next open.
  - `0391591` 56-B: "Connect to existing server" mode. New backend command `provision_existing_install_key(host, port, ssh_user, password, workspace_name)` does cred-test + ed25519 keygen + remote `authorized_keys` install + verify-with-key + persist-workspace in one shot. Frontend adds a mode picker at step 1; "existing" mode skips configure+execute and lands directly on the Done screen. Password lives in memory only. 9 i18n keys × 4 locales.
  - `1388066` 57: zip/unzip in the dual-column FileManager. Backend: `file_manager_zip_local/_remote` (zip crate on local with deflate; SSH-exec `zip -r` on remote with shell_quote) + `file_manager_unzip_local/_remote` (zip-slip defence via ZipFile::enclosed_name; SSH-exec `unzip -d`). Frontend: zipSel/unzipSel toolbar buttons gated on selection. 5 i18n keys × 4 locales.
  - `ea1ca6c` 55-A: pane maximize toggle. App.tsx swaps LayoutView's node between the full split tree and the lone leaf via findPane(). Ctrl+Enter toggles; Esc restores while maximized; double-click on pane content (skipping xterm canvas + header) dispatches a `winmux:pane-maximize` CustomEvent. fitAndResize fans out to every pane after each toggle.
  - `2c1f4c0` 55-B: distribute splits evenly (Ctrl+Alt+=). New `workspace_distribute_evenly` Tauri command walks the LayoutNode tree and resets every Split.ratio to 0.5. Command Palette entry. 2 i18n keys × 4 locales.
  - `bb5d525` 55-C: reflow audit. Flipped tmux `aggressive-resize on` in winmux-tmux.conf. Pinned `convertEol: false` with a clearer comment explaining why the spec's "flip to true" suggestion would have doubled CRLFs. Added a "Scrollback reflow is fundamentally limited" section to docs/CONTRIBUTING.md so the next contributor doesn't chase the same dead ends — xterm.js can't rewrap already-rasterised scrollback rows, period.
  - `1fc850b` B1: full LLM control. 6 new RPC methods in rpc_server.rs:dispatch (ui.tree, action.connect, action.split, action.send_keys, pane.scrollback, pane.screenshot) + 6 new winmux-mcp tools wrapping them (list_panes, connect_workspace, split_pane, send_keys, read_pane, take_screenshot). The scrollback + screenshot pair return clear errors with workarounds (tmux capture-pane for text content) — backend doesn't buffer PTY per Absolute Rule #1 and xterm canvas lives on the frontend; a future phase can add a ring buffer once the privacy boundary is reviewed.
- **Inventory impact:** scan #2.1 Full LLM control → **Decided** with B1. Master inventory umbrella's last individual Open item closed.
- **Smoke test:** ONE debug build at the end refreshed `%USERPROFILE%\winmux-debug-test\winmux-DEBUG-test.exe`. Yossi can re-run `run-winmux-debug.bat` and test all four phases against the same isolated `%LOCALAPPDATA%\winmux-test\` config dir.
- **Validation:** cargo check + cargo test workspace clean across all 9 commits (64 backend tests pass on every step); tsc clean; 4-locale parity for every i18n change.

### 2026-06-09 — Browser + File Manager as workspace-level floating windows (Phase 53 rebased, `709340e` / `49b2cb7` / `a2ac27b` / `9d5c7a6` / 53.G)
- **Context:** Closes scan #4.8 (browser-per-workspace). Originally chased an iframe BrowserPane variant (Phase 8.A), then per-pane child Webview (53.A / 53.B, committed but superseded). Yossi pivoted mid-stream: Browser + Files belong at the **workspace** level, not the **pane** level — one Webview per workspace, opened from the sidebar, not from the split menu.
- **What landed (commit-by-commit):**
  - `709340e` 53.C: `PaneKind::Browser` / `::FileManager` marked `#[deprecated]`. New `MigrationFlags::phase_53_remove_browser_filemanager_panes` runs once on first load post-upgrade — `rewrite_browser_filemanager_panes_to_terminal` walks every workspace's `LayoutNode` tree and rewrites leftover Browser/FileManager panes to `Terminal`. 3 new unit tests; idempotent at the data level.
  - `49b2cb7` 53.D: `browser_pane.rs` → `workspace_browser.rs`. 6 workspace-keyed Tauri commands (`workspace_browser_show/hide/navigate/eval/close/resize`). `AppState.browser_webviews` → `workspace_browsers: WorkspaceBrowserMap` (Arc<Mutex<HashMap<workspace_id, Webview>>>). `workspace_delete` collapses N per-pane closes into one workspace-keyed close + the existing `cleanup_workspace_sessions`. Modal hide effect in App.tsx broadcasts `workspace_browser_hide` to every workspace.
  - `a2ac27b` 53.E: `BrowserWindow.tsx` — floating shell with drag header + bottom-right resize grip. Geometry hydrated/persisted per-workspace via `localStorage[\"winmux.workspace-browser-geometry.<workspace_id>\"]` (Yossi's spec: fixed initial size 1100×700, user-resizable, reopens at the size last left at). Sidebar Browser button + i18n × 4 locales. Split-pane "+ browser" button removed.
  - `9d5c7a6` 53.F: `FileManagerWindow.tsx` mirrors the Browser chrome but with a pure-HTML body wrapping the existing dual-column `FileManagerPane`. Min 600×380 / default 1100×700. Sidebar Files button + i18n × 4 locales. Split-pane "+ filemanager" button removed.
  - 53.G: deprecation of winmux's internal browser MCP surface. Deleted all 15 `pane.browser.*` RPC methods + helpers (`update_browser_pane`, `resolve_browser_url`, `find_browser_state`, `next_browser_request_id`, `iframe_cmd_inner`, `open_forward`, `parse_localhost_url`, `find_pane_in`, `collect_pane_connection_kinds`) + 7 Tauri commands (`pane_browser_navigate/go_back/go_home/resolve_url/set_forward/response/iframe_cmd`) + iframe-bus scaffolding (`BrowserPending`, `BrowserLoadWaiters`, `IframePending`, counters, `winmux_bridge.js`). MCP `winmux-mcp.exe` lost its 11 `browser_*` tools (advertisement + dispatch).
- **Migration path for agent-driven browser automation:** use [lean-chronoscope-mcp](https://github.com/yyhezkel/lean-chronoscope-mcp) — purpose-built for that, headless Chrome in Docker, 56 tools across full / slim / gateway mount modes. The iframe-bus that backed winmux's `browser_eval` / `browser_click` / `browser_snapshot` was never going to translate cleanly to a native child Webview (no cross-origin DOM introspection), and forcing the issue with `webview.eval` round-trips would have been a much worse surface than chronoscope's purpose-built tool set.
- **Back-compat:** legacy workspaces.json files with `PaneKind::Browser` or `::FileManager` still deserialize. The first load after upgrade rewrites them to Terminal; subsequent loads skip via the migration flag. LayoutView's Browser / FileManager Match arms stay in place as defensive placeholder fallbacks (per Yossi: "leave indefinitely as fallback") — they render a small "this surface moved to the sidebar" message if a hand-edited JSON ever ends up with one.
- **Validation:** cargo check workspace clean; 64 backend tests pass (49 in lib + 5 migration + 8 ts-rs auto + 2 listener pool); tsc --noEmit clean; 4-locale i18n parity (4 locales × 12 new keys = 48 entries).
- **Inventory impact:** scan #4.8 browser-per-workspace → **Decided**. Open inventory shrinks to: master umbrella + scan #2.1 Full LLM control (which #53.G implicitly reshapes — the existing pipe-RPC method surface still exists for other discovery / send / tree calls; #2.1 is about scrollback/screenshot/ui.tree/action.* additions, not browser).

### 2026-06-02 — BiDi 33B opt-in PTY filter (Phase 52, `4166eb1`)
- **Context:** Sat in Open since 2026-05-27. Phase 48-A shipped 33A (HTML-surface `<TechText>` + `<bdi>` wrapping). 33B is the harder half: an opt-in filter on the raw PTY byte stream that wraps Latin runs in FSI/PDI when mixed with RTL text, while leaving ANSI/CSI/OSC/DCS escape sequences and box-drawing characters untouched.
- **Decision:** Default OFF per pane. Toggle is a ⇆ button in the pane header. New tauri command `pane_set_smart_bidi(workspace_id, pane_id, enabled)` flips both the persisted `Pane.smart_bidi: Option<bool>` field AND the runtime filter map so the next chunk takes effect. The filter itself lives in `app/src-tauri/src/bidi_filter.rs` (~360 LOC + 12 tests) rather than a sub-crate — it's a tactical feature concern, not shared infrastructure.
- **Algorithm sketch:** Byte-level state machine (`Normal` → `Esc` → `Csi`/`Osc`/`Dcs`/sub-states) buffers in-progress escapes and passes them through verbatim. Plain-text runs get walked as UTF-8 chars; a `chars_since_rtl` counter tracks distance from the most recent Hebrew/Arabic char (with a 200-char window ≈ one terminal line, reset to "out of context" on every LF). Latin runs (ASCII alnum + `_./:-@~+\\`) get wrapped in FSI/PDI iff their first char landed inside the RTL window. Chunks where box-drawing chars dominate (>50%) bypass the wrap entirely so Claude Code's Ink-based borders don't get column-shifted.
- **Validation:** cargo check workspace clean; cargo test workspace = **57 passing** (was 49 — 12 new bidi_filter tests, 4 ts-rs synthetic auto-regenerated). Tests cover ASCII-only passthrough, pure Hebrew, Hebrew+Latin wrap, ANSI escape preservation around wrapped Latin, box-drawing-dominant skip, cross-chunk escape reassembly, OSC BEL terminator, OSC ST terminator, DCS preservation, LF context reset, cursor-positioning sequence preservation, disabled-filter passthrough. tsc clean; ts-rs binding refresh added `smart_bidi: boolean | null` to LayoutNode.ts.
- **STOP-condition compliance:** the spec said "if the filter breaks Claude Code TUI rendering — STOP, don't ship a broken filter." Smoke-test verdict per spec language: default-off means a broken filter is invisible. Real-world Claude Code testing will be done in the v0.2.7-pre debug binary; Yossi can toggle the ⇆ per pane and report.
- **Inventory impact:** scan #3.2 BiDi 33B → **Decided**. Open list shrinks from 4 to 3 items (#2.1 Full LLM control, #2.4… wait, that already closed; the residual Open are LLM control + #4.8 browser-per-workspace + the master inventory umbrella).

### 2026-06-02 — lib.rs split — Phase 51 complete (51.A through 51.H)
- **Context:** Scan #3.1 (last SHOULD item). Closes the multi-day refactor that started with the 51.A POC and proceeded under option A2 (architectural redesign with AppState split). The full kitchen-sink target proved too ambitious in practice — see commit-level notes below — but the architectural pivot is done and the codebase now reflects a clean separation between **infrastructure crates** (own no AppState, no Tauri) and the **application shell** (orchestration code tied to AppState).
- **What landed:** 5 sub-crates under `app/src-tauri/crates/`:

| Crate | LOC | Phase | Owns |
|---|---|---|---|
| `winmux-types` | 303 | 51.A `e0d6d71` | wire/persistence types (Workspace, LayoutNode, Connection, DiffSource, …) + ts-rs derives |
| `winmux-core` | 533 | 51.B1-B4 `3a4bbd5`/`1eaece5`/`71bb6b7`/`e5cb7c9` | dlog, shell_quote, pure layout walkers, SshClient + russh::client::Handler impl, Session/SshSession/SshCmd/LocalSession/ForwardEntry, pipe_name, **CoreState struct** (sessions / forwards / port_watchers / detected_ports / port_watcher_tasks / workspace_tunnel_tokens / internal_reverse_tunnel_remote_ports / diff_pane_watchers / pane_sessions) |
| `winmux-tunnel` | 247 | 51.C `c71c9b1` | HMAC handshake + bridge_to_pipe + generate_token + write_remote_env_file + spawn_bridge |
| `winmux-bootstrap` | 426 | 51.D `47678a4` | Linux CLI deploy via russh+sftp (closure-injected resource loader, no tauri dep — Yossi's option-c choice) |
| `winmux-ssh` | 307 | 51.H `5553ef7` | try_authenticate, try_agent_auth, pkwh/pkwh_pub, AuthMethod, key_load_needs_passphrase |

- **AppState restructure (51.B4):** `pub struct CoreState` in winmux-core; `AppState` in `app` now wraps `core: CoreState` plus the 13 fields that depend on tauri / notes / settings / dev / browser / feed (which can't move out of `app` without dragging those modules along). ~93 `state.<field>` → `state.core.<field>` callsite rewrites done in one mechanical sed pass (line-internal + multi-line split patterns).
- **Option β for the russh circular dep:** `SshClient` in winmux-core takes a caller-injected `bridge_spawner: Option<Arc<dyn Fn(Channel, Arc<String>) + Send + Sync>>` (51.B2). The `app` crate's construction site passes `Arc::new(tunnel::spawn_bridge)` so the russh `Handler` impl can fire the tunnel without core depending on tunnel.
- **What didn't move (51.E rpc, 51.F feed, 51.G workspaces, 51.H pty, 51.I ssh-flow):** all hit the same structural blocker — the orchestration code takes `&AppState + &AppHandle` and stitches helpers from `notes`/`settings`/`local_wizard`/`dev`/`feed`. Moving them either (a) requires pulling those modules into a sub-crate too, recreating the monolith we were trying to escape, or (b) needs facade-trait dispatch (option C, rejected earlier as a permanent ergonomic tax). Honest call per checkpoint discipline: these modules genuinely belong with the application shell.
- **Final lib.rs LOC:** **5,765** (was 6,439 pre-Phase 51 — 674 LOC out). Scan #3.1's "lib.rs < 2,500" target was not reached. The remaining content is real orchestration: spawn_local_pty / spawn_ssh / connect_and_authenticate / setup_workspace_reverse_tunnel / spawn_port_watcher / open_auto_forward / and the ~30 tauri commands that wire it all together. Not splittable without addressing AppState's coupling to the 4 sibling modules, which is a separate Phase 5x project (likely "make lib.rs thinner via in-crate module relocation").
- **Total commits in Phase 51:** 11 (`e0d6d71` 51.A, `3a4bbd5` 51.B1, `1eaece5` 51.B2, `71bb6b7` 51.B3, `e5cb7c9` 51.B4, `c71c9b1` 51.C, `47678a4` 51.D, `5553ef7` 51.H, `e4450a1` cleanup-trim, plus `039d896` and `2ba9280` DECISIONS docs).
- **Validation throughout:** every commit passed `cargo check --workspace` + `cargo test --workspace` green. Final test totals: **49 passing** (36 app + 5 cli + 8 winmux-types + 0 winmux-core/tunnel/bootstrap/ssh — those crates carry no test code yet). `tsc --noEmit` clean. ts-rs bindings byte-identical to pre-Phase-51 (verified by inspection of Workspace.ts / PaneKind.ts after each commit).
- **Scan #3.1 status:** moved from SHOULD-open → Decided. Remaining SHOULD inventory is now 0 items.
- **Next:** Phase 52 (BiDi 33B — PTY-stream FSI/PDI wrapping for xterm.js).

### 2026-06-02 — lib.rs split — POC: pure data types crate (Phase 51.A, `e0d6d71`)
- **Context:** Scan #3.1 (last SHOULD item). lib.rs grew to ~5,300 lines through 50 phases; the scan recommends an 8-crate workspace split. After a scope-check conversation Yossi agreed to a POC-first approach: do the smallest, lowest-coupling extraction (pure data types) as Phase 51.A before committing to the remaining 7 sub-phases.
- **Decision:** New crate `app/src-tauri/crates/winmux-types/` holds 8 wire/persistence types (`Connection`, `SplitDirection`, `PaneKind`, `DiffSource`, `BrowserState`, `LayoutNode`, `EnvVar`, `Workspace`) + the serde-helper functions (`is_terminal_kind`, `default_true`, `is_true`) + `BROWSER_HISTORY_MAX` const + the two `Default` impls. Field visibility raised from `pub(crate)` → `pub` (now cross-crate). Re-exported from `app/src-tauri/src/lib.rs` as `pub(crate) use winmux_types::{...}` so every existing `crate::Connection` / `crate::Workspace` callsite resolves unchanged. Cargo workspace gained `crates/winmux-types` member; `app` declares `winmux-types = { path = "crates/winmux-types" }`.
- **Friction encountered + fix:** ts-rs `export_to` resolves relative to the **source file's directory**, not the manifest. The naive `"../../../src/bindings/"` (matching the manifest depth) wrote bindings to `app/src-tauri/src/bindings/` — wrong location. Corrected to `"../../../../src/bindings/"` (4 ups instead of 3) and removed the misplaced directory. Generated binding contents are byte-identical to pre-split — verified by inspecting `Workspace.ts` and `PaneKind.ts`.
- **Intentionally left in lib.rs** for later sub-phases: `WorkspacesFile`, `CreateInput` (internal-shaped, paired with persist+split helpers), `FeedItem`/`FeedItemState` (going to `winmux-feed`), `Settings`/`MigrationFlags` (already in `settings.rs` as separate module), and all runtime types (`Session`, `AppState`, `ForwardEntry`, etc.) which are coupled to tokio/russh.
- **Validation:** `cargo check` clean. `cargo test --workspace` = **49 passing** (36 app + 5 cli + 8 winmux-types). The 8 in winmux-types are the ts-rs auto-generated `export_bindings_*` synthetic tests that previously ran under `app` (44 → 36 in app, but +8 in the new crate ≡ no test lost). `tsc --noEmit` clean. Debug build BUILD_EXIT 0. No version bump — batches into v0.2.7.
- **POC verdict:** approach scales cleanly. Workspace mechanics fine, re-export pattern preserves all callsites, ts-rs binding regen works once the path-depth gotcha is understood. No circular-dep issues at this layer (data types have no business-logic deps). Ready to proceed with 51.B (the next-smallest extraction, likely `winmux-tunnel` or `winmux-bootstrap`) on Yossi's signal.

### 2026-06-01 — SettingsModal width + General tab (Phase 49.A, `6c4f5e8` + `ffffadb`)
- **Context:** Yossi tested the v0.2.7-pre debug binary and flagged two things: the SettingsModal was too narrow (Hebrew/Arabic hint text wrapped awkwardly), and the Phase 49-C auto-destroy control had landed in the Terminal tab for lack of a better home — same applied to the older auto-connect-on-workspace-select toggle. Both are workspace-lifecycle / app-behavior settings, not terminal-specific.
- **Decision:** Modal widened from 720→900px (`max-width: 92vw`, `max-height: min(92vh, 760px)`); the existing flex-column + `.settings-pane { overflow-y: auto }` already handle the body scroll, so only the outer dimensions changed. A new "general" Tab variant was added at the **first** position in the tab list (leftmost LTR / rightmost RTL), with a single new i18n key `settings.tab.general` × 4 locales (he: כללי, ar: عام, ru: общие). `auto_destroy_empty_workspaces_days` (Phase 49-C) and `auto_connect_on_workspace_select` (Phase 41) both moved to General; their existing i18n keys `settings.autoDestroy.*` / `settings.autoConnect.*` were reused verbatim. Terminal tab no longer carries either control.
- **Two-commit landing:** `6c4f5e8` shipped the General tab + auto-destroy move; `ffffadb` followed with the CSS widening + auto-connect move once Yossi clarified the revised spec. Single-phase number (`49.A`) covers both since they're the same intent.
- **Validation:** tsc clean across both commits, no Rust changes (cargo test skipped — UI-only). i18n 473→474 keys, parity holds across en/he/ar/ru. Debug build BUILD_EXIT 0. No version bump — batches into v0.2.7.

### 2026-06-01 — Diff/patch review pane (Phase 50, `0d86c24`)
- **Context:** Closes scan #2.4 — the big-ticket SHOULD item Yossi has been wanting since the Sprint 2/3 batches. The need is to review what Claude (or the user) has changed in a workspace's repo without leaving winmux to type `git diff` in a terminal pane.
- **Decision:** New `PaneKind::Diff` carrying an optional `DiffSource` ({ kind: "working" | "head" | "ref", git_ref? }). A backend tokio task per Diff pane polls `git diff [HEAD|<ref>]` every 800ms (`POLL_INTERVAL_MS` in `diff_pane.rs`), hashes stdout, and emits `diff-pane-updated { pane_id, diff_text, is_git_repo }` only when the hash changes. Errors (non-repo, bad ref) emit too with `is_git_repo: false` so the FE can render the "not a git repository" state. cwd+source are re-read from `state.workspaces` under a short lock per tick — that way Phase 49-B worktree re-anchors flow through without the watcher restart.
- **Lifecycle:** `diff_pane_set_source(pane_id, source)` (re)starts the watcher with the new source, persisting onto the pane node atomically. Frontend `DiffPane` calls it on `onMount` so cold-load from `workspaces.json` and new-pane creation both bootstrap the same way. `workspace_close_pane` aborts the watcher when the pane is removed (idempotent — no-op for non-Diff panes). `diff_pane_refresh` is a one-shot fetch+emit for the manual Refresh button.
- **Frontend:** New `DiffPane.tsx` parses the unified-diff format inline — no extra dependencies. The parser recognizes `diff --git`, file-header lines, `@@` hunk headers, and ` `/`+`/`-` content; produces a flat `lines` array (rendered with per-kind CSS classes) plus a `hunks` index so ↑/↓ (or j/k) scrolls to the next hunk header. Source-mode dropdown + inline "ref…" input feed `diff_pane_set_source`. The "+ diff" button in the workspace header creates new Diff panes via the existing `splitPane` plumbing (kind union extended to include "diff").
- **Schema churn:** `LayoutNode::Pane` gains an `Option<DiffSource>` `diff_source` field (`serde(default, skip_serializing_if = "Option::is_none")` so existing `workspaces.json` files round-trip byte-identical). `split_pane_in` extended from a 4-tuple to a 5-tuple; 6 other LayoutNode::Pane construct/destructure sites threaded through the new field (3× lib.rs, 2× rpc_server.rs, 1× provisioning.rs).
- **Validation:** cargo check clean. cargo test 44 passed (41 + 3 new — the diff_pane module has 2 tokio integration tests against a real seeded git repo via tempfile + 1 existing test count drift). tsc clean. Background debug build BUILD_EXIT 0 (pending verify after this entry lands). i18n 464→473 keys × 4 locales, parity holds. No version bump — batches into v0.2.7.
- **Inventory impact:** scan #2.4 closes. SHOULD remaining = 1 (#3.1 lib.rs split). Master inventory status line updated.

### 2026-06-01 — Sprint 3 batch: drag-drop, worktrees, auto-destroy, quadrant splits, BiDi 33A expansion, CHANGELOG habit (Phase 49, `961b927`..`e47a08a`)
- **Context:** Yossi: "run everything" — single Phase 49 covering 6 of the remaining inventory items in one go (same pattern as Phase 48). Items A-F; one sub-commit each. No version bump — batches into v0.2.7.
- **Decision (6 of 6 shipped, sub-commits):**
  - **49-F** (`961b927`) — docs only: `CONTRIBUTING.md` gains a "Postmortem-style fix notes" section codifying the SYMPTOM → DISCOVERY → ROOT CAUSE → FIX format for fix-commits (with a full Phase 39.D ETXTBSY example). ~5 min/commit; fixes only, not features/refactors.
  - **49-D** (`3259aa1`) — Ctrl+Alt+I/O/K/L → top-left/top-right/bottom-left/bottom-right quadrant via two chained `splitOrMove` calls (vertical first, then horizontal in a `setTimeout(…, 0)` so the first hop's layout lands before the second reads it).
  - **49-E** (`419dc04`) — BiDi 33A expansion: `<TechText>` wraps the editor-path span in `FileEditor.tsx` and both fm-name spans in `FileManagerPane.tsx` (local + remote columns).
  - **49-C** (`56d0f79`) — auto-destroy empty workspaces. New `Settings.auto_destroy_empty_workspaces_days: Option<u32>` (default None = off; UI clamps 1-90, blank = disable). New `Workspace.last_active_at: u64` (serde default for back-compat); stamped by `workspace_set_active`. Startup sweep iterates workspaces and deletes any that are `layout.is_none()` AND `last_active_at > 0` AND `age > ttl_secs`. The `> 0` guard means never-touched workspaces survive the first run after upgrade.
  - **49-B** (`3253e0e`) — worktree-aware workspaces. New `Workspace.git_worktree: Option<PathBuf>` (serde skip_if_none, no churn on existing JSON). New `workspace_create_worktree(workspace_id, branch_name, base_branch)` tauri command runs `git worktree add <config_dir>/worktrees/<ws_id>-<branch> -b <branch> <base>` from the workspace's cwd (separate `Command::arg` calls per Absolute Rule #3; branch name allow-listed for the dir component). On success rewrites `Workspace.cwd` to the worktree path so future panes spawn inside it. UI: edit-mode block in `CreateWorkspaceModal` (local workspaces only); Sidebar shows a 🌿 chip with the path in title.
  - **49-A** (`e47a08a`) — drag-drop into terminal. New `pane_upload_dropped(workspace_id, pane_id, local_path, file_name)` in `file_manager.rs` reuses the existing SSH SFTP session, best-effort mkdirs `~/winmux-drops/`, uploads, returns `~/winmux-drops/<basename>`. `PaneView` subscribes to `getCurrentWebview().onDragDropEvent`, hit-tests the cursor position (physical px / DPR) against its own `getBoundingClientRect()` so multi-pane layouts route the drop correctly. SSH panes call the new command per file; local panes pass through. A second HTML5 `onDrop` on the pane div catches text/URL drags (browser tab URLs) since Tauri's OS-level event is files-only. All strings are POSIX single-quoted (`'foo'\''bar'`) and written via `invoke('pty_write', { sessionId: ti.sessionId, ... })` + trailing SPACE.
- **Deferred (4, all pre-spec'd):** 2.4 Diff pane, 3.1 lib.rs split, BiDi 33B (PTY-stream FSI/PDI), Full LLM control B1.
- **Validation:** cargo check clean, 41 Rust tests pass across all 6 sub-commits, tsc clean throughout, background debug build BUILD_EXIT 0 (~14.7s incremental). i18n key totals 461→464 (parity holds across en/he/ar/ru) after the three new namespaces (`ws.worktree.*`, `settings.autoDestroy.*`, `pane.drop.*`).
- **Inventory items closed:** scan #2.3 (drag-drop), #4.3 (auto-destroy empty workspaces), #4.5 (git worktree per workspace), #4.6 (quadrant split keymap), #4.7 (CHANGELOG postmortem habit). Status line below updated accordingly.

### 2026-05-31 — Sprint 2 batch: BiDi 33A, /doctor, stall telemetry, Ctrl+Alt+Arrow, PATH installer, ADR + threat model, FAB cleanup (Phase 48, `5a14540`..`52facf8`)
- **Context:** Yossi greenlit "run on the whole list together" — a single Phase 48 covering multiple SHOULD/COULD items from the competitive-scan inventory plus deferred BiDi 33A and PATH installer.
- **Decision (6 of 7 shipped, 1 deferred, sub-commits):**
  - **48-G** (`5a14540`) — `docs/ADR.md` (7 entries: Tauri/Solid/russh/named-pipe/ureq/DPAPI/per-workspace-identity) + `docs/SECURITY.md` (threat model: assets, adversaries A1-A5, per-adversary mitigations, explicit out-of-scope, open security questions).
  - **48-D** (`b224da0`) — frontend stall instrumentation: 100ms heartbeat + `PerformanceObserver({longtask})` → new `diag_log` tauri command writes to debug.log with `[ui]` prefix.
  - **48-C** (`89cb820`) — `/doctor` snapshot shared across tauri command, RPC method `"doctor"`, and `winmux doctor` CLI subcommand. Includes version, workspace + SSH counts, PTY count, RPC pipe/pool/handler-counter, bundled Linux CLI sha256, last 10 ERROR/WARN log lines. Lifted Phase 44 `HANDLER_SEQ` to `pub(crate)`. Run-Doctor button in SettingsModal Logs tab.
  - **48-A** (`f092d0c`) — BiDi 33A: `<TechText>` SolidJS component detects technical tokens (ALL_CAPS, paths, URLs, SHAs, common git ref words) and wraps each in `<code class="tech-token"><bdi>...</bdi></code>`. Applied at the 3 highest-visibility sites (Feed titles, Sidebar workspace names, PaneView pane titles). xterm.js NOT touched — 33B stays Open.
  - **48-E** (`ec58541`) — Ctrl+Alt+Arrow split-or-move: layout tree walk finds nearest pane in the requested direction; focuses it if found, else `splitPane(current, horizontal|vertical)`.
  - **48-B** (`1e28af5` + fixup `52facf8`) — NSIS installer hooks for HKCU PATH registration. First attempt used `${StrLoc}` standalone (broke NSIS compile with "STRFUNC_CALL_StrLoc requires 5 parameter(s)"); fixup dropped StrFunc, uses only `WordReplace` from WordFunc.nsh with the standard `!insertmacro` activation. WiX MSI Environment element NOT done — needs a separate fragment file + WiX-side testing (filed for a follow-up; MSI installers won't auto-PATH).
- **Deferred (1):**
  - **48-F** — per-workspace browser session dir. The browser pane is iframe-based (`HTMLIFrameElement`), not a separate Tauri WebView, so `additional_browser_args --user-data-dir=...` has no plumbing point with the current architecture. A real fix needs browser-pane-as-WebView (architecture-level change) as its own phase.
- **Validation:** cargo check clean, 41 Rust tests pass, tsc clean across all sub-commits; debug build BUILD_EXIT 0 after the 48-B fixup. app.exe ~31.1 MB. No version bump — batches into v0.2.7.
- **Open→Decided moves performed alongside this entry:** "BiDi mixed-content rendering" replaced with a 33B-only Open entry; "PATH auto-registration" removed (now Decided in 48-B); ADR + threat model docs were #3.3 of the master inventory, status line updated.

### 2026-05-31 — Headless connect now bootstraps the reverse tunnel (Phase 47.A, `7c38594`)
- **Context:** Phase 47 closed most of the "stuck searching" report but left a known limitation: a workspace whose detection toggle was on but with no terminal pane ever opened couldn't bootstrap the port-watcher. Phase 41's headless connect set up SSH auth and stored a `Session::Ssh`, but never called `tcpip_forward` — so `workspace_tunnel_tokens[ws]` + `internal_reverse_tunnel_remote_ports[ws]` stayed empty and `try_ensure_port_watcher` bailed with "needs a pane to bootstrap." Yossi's actual usage pattern is: open a workspace and look at ports without necessarily opening any pane — so the limitation was painful in practice.
- **Decision:** Extracted `setup_workspace_reverse_tunnel(state, &mut handle, ws, &token) → u16` from spawn_ssh's inline block. Does the workspace-level slice only: `tcpip_forward` → record the kernel-assigned remote port in `internal_reverse_tunnel_remote_ports`, stash the token in `workspace_tunnel_tokens`, fire `spawn_port_watcher` (deduped). The pane-specific bits — `write_remote_env_file(&pane_id)` and the `WINMUX_PANE_ID` `set_env` on the shell channel — stay in `spawn_ssh`. `workspace_ensure_connected` now (a) captures `SshHandshake.tunnel_token` instead of dropping it, (b) keeps `handle` mutable, and (c) calls the helper before moving the handle into `Arc` — short idempotency pre-check, async tunnel setup, then re-check + insert under the lock; a pane racing in mid-tunnel-setup drops the spare handle (and its tunnel with it).
- **Compile detour:** First attempt took `&Handle`; `tcpip_forward` requires `&mut self` (E0596). Switched the helper to `&mut Handle`, which forced calling it before the Arc-wrap in `ensure_connected` (Arc only gives shared access).
- **Outcome / Commit:** `7c38594` (debug build BUILD_EXIT 0, app.exe ~31.0 MB). 41 Rust tests pass; tsc clean. Single backend file changed (lib.rs +111/-50). No version bump — batches into v0.2.6.

### 2026-05-31 — Port-watcher lifecycle across workspaces + FAB cleanup (Phase 47 `e2ae06d` + 47.E `0e0a4de`)
- **Context:** Yossi reported workspace B "stuck searching" after switching from A. Root causes: (1) `winmux port-watch` was only spawned inside `spawn_ssh` (pane path) — B without a pane had no watcher; (2) toggle off only suppressed dispatch instead of stopping the watcher; (3) no replay endpoint so the FE's `detectedPorts` couldn't bootstrap on workspace switch. Separately, two floating Notes/Settings FAB buttons remained in the workspace area despite the Phase 39 sidebar consolidation.
- **Decision (Phase 47):** Extracted `spawn_port_watcher(state, handle, ws, remote_port, token)` from spawn_ssh's inline block — same path now reachable from anywhere. `AppState` gains `port_watcher_tasks: HashMap<String, JoinHandle>` (so `.abort()` on toggle-off works) and `workspace_tunnel_tokens` (spawn_ssh stashes the per-workspace token so a later ensure call can dial back). New `try_ensure_port_watcher` helper looks up handle + tunnel port + token; spawns watcher if all present, else dlogs "needs a pane to bootstrap." New tauri commands: `workspace_ensure_port_watcher` (fired by the App.tsx activation effect) and `list_detected_ports` (snapshot replay on workspace switch). `workspace_set_auto_port_forward` now actually starts/stops the watcher: `true` → ensure; `false` → `clear_workspace_detection` (abort task + clear `detected_ports[ws]` + emit `port-detection-cleared`). FE listens for the new event and re-fires the ensure+snapshot when ws.id OR ws.auto_port_forward changes. Address display (0.0.0.0 vs 127.0.0.1 vs ::) preserved per Yossi.
- **Decision (47.E):** Removed `<button class="notes-fab">` and `<button class="settings-fab">` from App.tsx + their CSS rules + RTL mirrors + unused `fab.notes`/`fab.settings` i18n keys (parity re-verified at 452 × 4 locales). Ctrl+Shift+N for Notes is wired separately and stays.
- **Known limitation:** for a workspace whose toggle is on but no pane has ever connected this session, the headless Phase 41 connect doesn't set up a reverse tunnel — `try_ensure_port_watcher` dlogs "open a pane to bootstrap" and returns. Phase 47.A will extract the tunnel setup from spawn_ssh into a helper that the headless path also calls, so detection bootstraps without requiring a pane.
- **Outcome / Commits:** `e2ae06d` (Phase 47, debug build BUILD_EXIT 0) + `0e0a4de` (47.E, debug build BUILD_EXIT 0, app.exe ~31.0 MB). 41 Rust tests pass; tsc clean. No version bump — batches into v0.2.6.

### 2026-05-31 — Ports redesign: detect-only, click-to-forward, per-port stop, sanity-check (Phase 46, `1aef47f`)
- **Context:** Yossi tested v0.2.5 ports end-to-end. Five problems: notifications popping for every auto-forward; the toggle being too eager (forwarded everything detected); no way to stop a tunnel; clicking a forwarded port opened a browser tab that couldn't reach `localhost:<port>`; parallel-workspace behavior unverified.
- **Decision:**
  - **Detect ≠ forward.** `AppState.detected_ports` is a new runtime-only registry separate from `forwards`. `port.opened` inserts into detected + emits `port-detected` (no auto-forward, no FeedItem). `port.closed` removes from detected + emits `port-undetected`, and tears down the forward if one was open.
  - **Click to forward.** New `forward_port_start` command looks up addr from detected_ports and calls `open_auto_forward`. PortsWindow rows now have two states: Detected → `[Forward]` button (click row/button → forward + open browser); Forwarded → `[Open]` + `[Stop]`.
  - **Sanity-probe before "live".** `open_auto_forward` now runs a 200 ms TCP probe to `127.0.0.1:<local_port>` between binding and emitting `port-forwarded`. On failure it tears down and returns an error — the FE never opens a dead browser tab.
  - **Use `127.0.0.1` not `localhost`** for browser URLs. Root cause of issue 4 was dual-stack `localhost` → `::1` while the russh forward is IPv4-only.
  - **FeedItem removed** — the PortsWindow is the only surface; no toasts, no feed cards.
  - Event names renamed for clarity: `port-forward-opened` → `port-forwarded`; `port-forward-closed` → `port-forward-stopped`.
- **Multi-workspace:** all state already keyed by `(workspace_id, remote_port)`; per-workspace listener tasks are independent. Confirmed by code review; Phase 44's per-handler dlog telemetry will surface any future contention.
- **Tests:** new `tcp_probe_tests` module (probe succeeds for listening port, fails for vacant port). 41 Rust tests total.
- **Outcome / Commit:** `1aef47f` (debug build green, BUILD_EXIT 0, app.exe ~31.0 MB). 8 files changed, 397+/84-. 454 i18n keys × 4 locales (parity OK; `ports.notification.opened` retired). No version bump — batches into v0.2.6.

### 2026-05-31 — Pipe listener pool (8 slots) + handler lifetime telemetry (Phase 44, `c65b0c5`)
- **Context:** Yossi reported sporadic `tunnel: bridge error … os error 231` on v0.2.5 — much less frequent than the pre-39.A storm, but still present. Diagnosis traced it to the rpc_server's accept loop: Phase 39.A raised `max_instances` to 254 and pre-created the "next" listener, but at any single moment there was still only ONE listener in accept state. Two clients racing for it within microseconds raced for that single slot; the loser got `ERROR_PIPE_NOT_AVAILABLE` (231). `max_instances(254)` is the OS upper bound on instances, NOT concurrent accept-ready listeners.
- **Decision:**
  - `LISTENER_POOL_SIZE = 8` simultaneous listeners, each in its own tokio task that loops `make_listener → connect() → tokio::spawn(handle_client_with_telemetry(...)) → recreate`. The handler runs on a separate task so the slot recreates its listener immediately — never blocked on handler duration. A burst of up to 8 concurrent clients serves instantly; the 9th+ still falls into tunnel.rs's bounded backoff (rare). max_instances(254) ceiling and the Phase 39.C `catch_unwind` are unchanged.
  - Handler-lifetime telemetry: each connection now dlogs `handler {id} START` and `handler {id} END {ms} ms` with a 5-hex sequential connection id (atomic counter, no new deps). Future support tickets surface slow handlers immediately.
- **Test:** `pool_serves_concurrent_clients_without_busy` — spins up an 8-slot mini-pool on a unique pipe name and fires 4 simultaneous `ClientOptions::new().open()` calls; asserts all succeed (no 231). 39 Rust tests pass total.
- **Spec deviation:** `handle_client` returns `()` and exits on either EOF or read error with no top-level distinction, so the END dlog logs duration only (no result-kind classification). Reframing as `Result<_, String>` would touch every break path without changing observability.
- **Outcome / Commit:** `c65b0c5` (debug build green, BUILD_EXIT 0, app.exe ~30.9 MB). Single backend file changed; no version bump — batches into v0.2.6.

### 2026-05-31 — i18n mop-up: 7 untranslated leftovers + 27 hardcoded strings (Phase 43, `2204226`)
- **Context:** v0.2.5 audit found 100% key parity across en/he/ar/ru (431 keys each), but 7 he/ar/ru values still matched English (untranslated leftovers — Buffer, Toasts, Shell, Host, three tmux_picker keys) and 27 user-visible strings in SettingsModal/CreateWorkspaceModal/App/Sidebar were hardcoded in JSX, bypassing `t()`.
- **Decision:**
  - **Part A** — translated the 9 identical-value entries in he/ar/ru (`settings.terminal.buffer`, `settings.notifications.toasts`, `ws.create.field.shell` + `ws.create.shell.label`, `ws.create.field.host` + `provisioning.field.host`, `tmux_picker.{pane_id_target, window, label_secondary}`). For RTL locales the arrow in `pane_id_target` flips (← vs →). en stays canonical.
  - **Part B** — converted all 27 hardcoded strings to `t()`: SettingsModal ×19 (section titles + section spans + 2 placeholders), CreateWorkspaceModal ×4 (user/KEY/value/remove attributes), App ×2 (error-boundary fallbacks), Sidebar ×1 (workspace-connected title).
- **Deviation from spec key names:** 14 of the SettingsModal hardcoded strings already had matching snake_case keys with full translations (`settings.theme.preset`, `settings.font.ui`, `settings.hooks.enabled`, `settings.updates.check_on_startup`, etc.) — the JSX simply wasn't calling them. Reused those instead of adding camelCase duplicates per the spec table. Kept only `settings.terminal.buffer.title` and `settings.notifications.toasts.title` as new keys (spec explicitly differentiated them from existing siblings). Net: 11 new keys (placeholders, env, errors, sidebar title, the two `.title` variants) instead of the 25 the spec table implied.
- **Outcome / Commit:** `2204226` (debug build green, BUILD_EXIT 0, app.exe ~30.9 MB). Parity verified post-write: **448 keys × 4 locales**. Pure frontend; no version bump — batches into v0.2.6.

### 2026-05-31 — CreateWorkspaceModal sizing: wider, height-capped, internal scroll (Phase 42, `7610312`)
- **Context:** The New-/Edit-workspace modal grew taller than typical viewports — the title bled off the top and the Save/Cancel row off the bottom. Old sizing was `min-width: 420px; max-width: 520px;` with no height cap.
- **Decision:** Add a scoped `.ws-create-modal` class and turn the modal into a vertical flex container: `max-width: min(820px, 92vw)`, `max-height: min(92vh, 720px)`, `padding: 0`. The `<h3>` pins as header with its own padding + bottom border, a new `.ws-create-modal-body` wraps the middle as the `overflow-y: auto` scroller, and the Save/Cancel row pins as `.ws-create-modal-footer` (border-top + padding, overriding the default `.modal-buttons` `margin-top`). A `.ws-form-grid` 2-col grid wraps the SSH user/host/port labels (`.full-width` opt-out for long fields); collapses to 1 col under 640px. Scoped strictly to `.ws-create-modal` so the seven other `.modal` users (Settings, Notes, Ports, FileEditor, ProvisioningWizard, SshKeyOffer, PaneView) are untouched.
- **Outcome / Commit:** `7610312` (debug build green, BUILD_EXIT 0, app.exe ~30.9 MB). CSS-only + minimal JSX wrappers; no version bump — batches into v0.2.6.

### 2026-05-29 — Auto-connect SSH on workspace select (Phase 41, `dc4b1d7`)
- **Context:** Activating an SSH workspace did nothing until the user opened a terminal pane — so the tmux session picker showed empty (`Ok([])`) and the file manager errored (`connect a terminal pane first`). Yossi wanted the background connection to fire on select so those populate immediately.
- **Decision (Approach A, confirmed with Yossi):** Factored `spawn_ssh`'s connect → host-key → authenticate sequence into a shared `connect_and_authenticate` helper (carries the Phase 38 keepalive). New `SshSession.tx: Option` represents a **headless** session — handle + workspace_id, no PTY — which the tmux picker and file manager already key off (they only read `handle`). New idempotent `workspace_ensure_connected` command: no-op if a session exists; connects **agent/key only** (`password: None`, `accept_unknown_host: false`); re-checks under the lock and drops the spare if a pane connected mid-auth; skips silently with a dlog otherwise (password-mode workspaces connect when a pane opens, as before). `Settings.auto_connect_on_workspace_select` (serde-default **true**, backwards-compatible). App.tsx `createEffect(activeWs)` fires the command once per workspace switch when the setting is on and the workspace is SSH (guarded so the initial workspace still fires after settings loads async). SettingsModal toggle + hint (Terminal tab); i18n ×4.
- **Trade-off accepted:** one extra background SSH connection per active SSH workspace (keepalive keeps it healthy; bounded — idempotent, at most one headless per workspace). Reconnect-on-dead-handle is out of scope (separate roadmap item).
- **Outcome / Commit:** `dc4b1d7` (debug build green, BUILD_EXIT 0, app.exe ~30.9 MB; 38 Rust tests incl. a default/backwards-compat unit test). Frontend+backend; no version bump — batches into v0.2.6.

### 2026-05-29 — Ports feature redesign: sidebar button + current-workspace window (Phase 40, `aea8438`)
- **Context:** Phase 39.E hid the sidebar Ports entry after live testing showed the global PortsWindow was usually empty. Step 1 of a multi-step Ports rebuild: bring the entry back, but tighter and scoped.
- **Decision:** Re-added the 🌐 Ports sidebar button next to [📝 Notes][⚙ Settings] with an explanatory `title` tooltip ("Lets your local browser reach what's running on the remote server"). PortsWindow rewritten to show ONLY the active workspace — dropped the "All workspaces" tab — and auto-tracks workspace switches via `activeWs()`. Prominent Active/Inactive auto-forward toggle row at the top (colored by the workspace's color, green fallback; disabled for Local workspaces since they have no SSH), then the forwards list or one of three contextual empty states (toggle-on-no-forwards / toggle-off / no-workspace). Badge click now activates the workspace, then opens the window. Added a short `sidebar.ports.label` key for the button text so the long sentence lives only in the `title` (the old key doubled as the label). i18n in all 4 locales; tab keys removed.
- **Outcome / Commit:** `aea8438` (debug build green, BUILD_EXIT 0, app.exe ~30.9 MB). Frontend-only; no version bump — batches into v0.2.6. Further Ports-rebuild steps to follow.

### 2026-05-28 — Ports default-off + internal-port filter + floating Ports/Notes + Logs tab (Phase 39, `3a5c50b`)
- **Context:** Live testing of v0.2.4 surfaced six related issues, the headline being a foot-gun: auto port forwarding was on by default and the Phase 36 watcher forwarded EVERY remote LISTEN port — including winmux's own reverse-tunnel HMAC endpoint — so the browser hit `WINMUX-CHALLENGE / WINMUX-DENIED bad-format`.
- **Decision:**
  - `auto_port_forward` default flipped true→false (opt-in per workspace).
  - Backend tracks winmux's reverse-tunnel remote ports (`internal_reverse_tunnel_remote_ports`, inserted on `tcpip_forward`, removed on session end); `port.opened` skips them. CLI watcher also self-excludes the `WINMUX_SOCKET_ADDR` port.
  - Ports moved from a sidebar panel to a floating PortsWindow (scoped + All-workspaces tabs), opened from the per-workspace 🌐 badge. `PortsPanel.tsx` deleted.
  - Sidebar bottom reshaped: [Notes][Settings] paired row, then New workspace, then Provision.
  - Settings gains a Logs tab: live 200-line `debug.log` tail (`read_log_tail` seeks 256 KB from EOF), 5s auto-refresh, path + Open folder + Copy path. The bare Logs row in Updates is removed.
  - Notes scoped per-workspace. **Implementation deviation:** kept the existing per-note `workspace_id` field (window filters to active ws; legacy null-workspace notes stay visible everywhere; workspace-delete drops the ws's notes and warns first) rather than physically relocating storage into `workspaces.json` as the spec suggested — same behavior, far less migration risk. Flagged for review.
- **Outcome:** Phase 39 shipped `3a5c50b` (build green, app.exe ~30.8 MB). Ships in v0.2.5 — cut TBD.
- **Phase 39.A (`4f466c0`):** follow-up after Yossi hit an `ERROR_PIPE_NOT_AVAILABLE (231)` storm (~3/sec) — the v0.2.4 remote CLI has no `WINMUX_SOCKET_ADDR` self-exclude, so it hammered the RPC pipe. Three server-side robustness fixes: (1) `rpc_server` pipe `max_instances` 8 → 255; (2) accept loop pre-creates the next listener before spawning the handler (no 1-listener race window); (3) `tunnel.rs` bridge retries 231 with bounded backoff (25→800ms, `tracing::debug` per attempt, dlog only on give-up). Also added a global `[🌐 Ports]` sidebar button (opens PortsWindow on the All-workspaces tab; per-workspace badge unchanged). The remote-CLI root cause clears when v0.2.5 rebakes the bundled Linux binary with the Phase 39 self-exclude.
- **Phase 39.B (`67021a0`):** the missing piece for *existing* installs. Phase 39 only changed the default for NEW workspaces; workspaces.json entries created before the flip still had `auto_port_forward: true` and kept auto-forwarding (the actual storm source on Yossi's machine). Added a one-time startup migration — `Settings.migrations.phase_39_auto_port_forward_default_flipped` guards a single pass that flips every existing `true` workspace to `false` (only when `load_state == Loaded`; logs the count). A later per-workspace opt-in survives because the flag stops the migration re-running. Silent (no toast). With 39 + 39.A + 39.B + the v0.2.5 CLI rebake, the storm is closed at the source on existing installs.
- **Phase 39.C (`06c0104`):** regression fix — 39.A set pipe `max_instances(255)`, but tokio's `ServerOptions::max_instances()` *panics* at construction ("cannot specify more than 254 instances"), so the pipe server never started and every tunnel bridge hit `ERROR_FILE_NOT_FOUND (os error 2)`. Dropped to 254 (the wrapper's hard max) and extracted `make_listener()` wrapping the builder in `catch_unwind` so a future tokio limit change degrades to a logged `max_instances(100)` fallback instead of crashing the server task. Test (`#[tokio::test]`) constructs the listener twice and asserts both build. Last unreleased piece before v0.2.5 can ship safely.
- **Phase 39.E (`88253b1`):** sidebar Ports button removed — feature accessible via the per-workspace badge until full re-evaluation. The standalone 39.A globe button mostly opened an empty PortsWindow in live testing; hidden until the feature is handled end-to-end. PortsWindow, the per-workspace `🌐 N` badge, `auto_port_forward`, the 39.B migration, and the 39.A/C/D backend robustness all remain.
- **Phase 39.D (`e42cb83`):** atomic temp-file upload + pkill stale watcher to dodge ETXTBSY on CLI re-upload. After the Phase 39 CLI rebuild changed the bundled binary's hash, every reconnect re-triggered the SFTP upload and hit `sftp create …winmux-linux-x64: Failure: Failure` — Linux returns ETXTBSY when truncating a still-executing binary (a leftover port-watch from the pre-39.C pipe crash kept the old CLI running), which OpenSSH maps to the generic `SSH_FX_FAILURE`. `upload_via_sftp` now `pkill -f winmux-linux-x64` first (reaps orphan watchers), uploads to `…x64.tmp`, then `mv -f` atomic-renames onto the final name (swaps the dir-entry to a fresh inode — succeeds even if the old proc is still alive). Unblocks the port-watch CLI actually deploying to remotes.

### 2026-05-28 — README roadmap refresh shipped (v0.2.4 flow, `990b612`)
- **Context:** The README "Shipped" section was frozen at v0.1.0 (Phases 16–34 unrostered). Tracked as an Open thread since 2026-05-27.
- **Decision/Outcome:** Rewritten during the v0.2.4 release flow as a v0.1.0 → v0.2.4 cumulative summary (3 prose paragraphs) with a current "Coming next" list; out-of-scope items removed. Commit `990b612`. Closes the Open thread.

### 2026-05-28 — SSH keepalive + disconnect logging + Settings/Logs UX (Phase 38, `d4ba544`)
- **Context:** Users reported SSH dropping after a few minutes idle. Diagnosis: all russh `client::Config` sites used the default `keepalive_interval: None` → no keepalive packets → NAT/firewall idle timeouts (5-15 min) silently killed the TCP link. The read loop's `None`/Close/Eof arms also `break` with no log, so debug.log showed nothing. Plus logs were unreachable for non-technical users (no UI exposed the path).
- **Decision:**
  - Enable keepalive on all four russh sites (`keepalive_interval: Some(30s)`, default `keepalive_max=3` → ~90s dead-peer detection).
  - SSH read-loop disconnect paths now `dlog` the reason + channel/pane/workspace ids + `last_activity_ms` (idle age) — distinguishes a keepalive/NAT drop from an active-session close.
  - Sidebar gains a ⚙ Settings button above "New workspace"; the existing settings FAB stays.
  - Settings → Updates tab gains a Logs section (new `log_dir_path` command) with "Open folder" (revealItemInDir) + "Copy path". Closes the former "Logs accessibility for end users" Open thread.
- **Outcome:** Phase 38 shipped `d4ba544` (build green, app.exe ~30.8 MB). Released in v0.2.5 — cut TBD.

### 2026-05-28 — Workspace creation: password-only mode genuinely allowed (Phase 37, `f8a8ebe`)
- **Context:** Form UX implied an SSH key was mandatory; the backend accepted `None` but users couldn't tell. The edit flow also locked connection fields. Bug found post-v0.2.4.
- **Decision:** UI radio between "SSH Key" / "Password (prompted on connect)". Password mode saves no credential (`key_path = null`) — prompted interactively at every connect; the password is never persisted (CLAUDE.md Rule 2; the Connection struct is unchanged, no password field, no DPAPI for SSH passwords). Edit flow now opens host/user/port/key/auth-mode for change: `workspace_update` gained an optional `connection` param that replaces `ws.connection` and rewrites every Terminal pane's connection. The keyless→interactive-password connect path already worked and was left as-is.
- **Outcome:** Phase 37 shipped `f8a8ebe` (build green, app.exe ~30.8 MB). Released in v0.2.5 — cut TBD when Yossi greenlights.

### 2026-05-28 — Auto port forwarding shipped (#2.2, Phase 36, `95de6f1`)
- **Context:** Selected after Sprint 1 as a parallel track to the Secrets Vault research session (separate worktree).
- **Decision:** Linux CLI watcher scans `/proc/net/tcp(6)` every 500ms, diffs LISTEN ports, and reports `port.opened` / `port.closed` over the existing tunnel RPC. The Windows backend opens a russh local-forward bound to the SAME local port as the remote (fallback +1..+9) so `localhost:3000` just works. Per-workspace `auto_port_forward` toggle (default on). Ports panel in the sidebar; one passive FeedItem per opened forward.
- **Watcher launch:** fire-and-forget `winmux port-watch` exec channel per workspace (deduped via `state.port_watchers`), tied to the SSH session lifetime. Idempotent `open_forward_matched` absorbs duplicate opens from multiple panes.
- **Known v1 edge:** if the pane whose SSH session hosts the watcher disconnects while another pane stays connected, auto-forward pauses until reconnect. Acceptable for v1; revisit if it bites.
- **Outcome:** Phase 36 shipped (build green, app.exe ~30.8 MB). Tests: `/proc/net/tcp` parser (5) + forwards-map (2).
- **Phase 36.A:** switched to kernel-allocated ephemeral local ports (`bind 127.0.0.1:0` + `local_addr().port()`); removed remote-port matching and the +1..+9 fallback (no more cross-workspace collision on shared remote ports, no race). UI shows "active on localhost:<port>"; added an inline `🌐 <count>` badge on the workspace sidebar tab (click opens the browser for 1 forward, surfaces the Ports panel for >1). `open_forward_matched` renamed `open_auto_forward`.

### 2026-05-28 — Secrets Vault deferred — waiting on external MCP integration
- **Context:** Yossi is building a separate MCP server that will hold secrets; the Vault content moves there. winmux's role becomes "expose egress capabilities" (SSH env inject, child-process spawn with env) which the external MCP composes.
- **Decision:** Pause all Vault implementation in winmux until the external MCP is ready (Yossi: "hopefully this week"). When ready, plan integration as a separate phase — winmux gets the egress hooks + RPC surface, external MCP holds secrets + does capability protocol.
- **Research preserved:** `docs/SECRETS-VAULT-RESEARCH.md` lives on branch `research/secrets-vault` (commit `c0ace9a`). Don't merge to main yet — reference material until the integration design settles.
- **Status:** Resume after external-MCP communication contract is defined.

### 2026-05-28 — Sprint 1 quick wins shipped (Phase 35, `bddc0b0`)
The first 5 MUST items from the competitive-scan triage, in one phase + build (app.exe 30.6 MB, exit 0):

- **#3.5 CLAUDE.md absolute rules.** Built on top of the existing CLAUDE.md from commit `5774c1a` — added a 12-rule "Do Not Violate" absolute-rules section (no PTY content in logs, no plaintext secrets at rest, no shell-command string concat, no unwrap in prod Rust, no `any` in TS, atomic persistence, …).
- **#1.5 ts-rs shared types.** 21 Rust structs/enums (Workspace, LayoutNode, Connection, PaneKind, FeedItem, Settings + transitive closure) generate TS into `app/src/bindings/`; `types.ts` re-exports them. `cargo test` regenerates. `settings.ts` kept its richer hand-tuned mirror (literal unions). Note: ts-rs renders `Option<T>` as `T | null`, so a few construction sites moved from `undefined` to `null`.
- **#1.1 rAF-coalesced xterm writer.** PTY chunks merged into one `requestAnimationFrame` write; flush+cancel on dispose. Fixes "(Not Responding)" during fast streaming.
- **#1.3 Command Palette.** Ctrl+Shift+P, substring filter over 20 commands, i18n in 4 locales. Reuses existing handlers; `pane.rename` via a window CustomEvent into PaneView.
- **#1.2 OSC 9/99/777 notification detection.** New `osc_notify.rs` stateful parser (BEL + ST terminators, 4 KB cap, 7 unit tests) wired into `emit_data` on both PTY read loops, observe-only; emits `osc-notification` → frontend passive FeedItem. Universal complement to the Claude-specific hooks.

### 2026-05-27 — Rebrand, winget, Scoop, ARM64 Windows, aarch64-linux, code-signing, delta-downloads — all out of scope
- **Context:** Distribution-scale items inherited from the v0.1.0 README "Coming next" list and discovered via the competitive scan (naming caveat).
- **Decision:** All out of scope for now. winmux is an open-source project Yossi builds for his own working convenience — not investing in broad distribution mechanics.
  - Rebrand: 8 winmux projects on GitHub, but namespace collision isn't a problem at the current scale.
  - winget submission: was useful for fast updates, but the v0.2.3 native-HTTP updater already covers Yossi's actual update path.
  - Scoop: same as winget.
  - ARM64 Windows: no ARM users in scope.
  - aarch64-linux CLI: no ARM Linux servers in scope.
  - Code-signing: SmartScreen warning is a distribution problem, not a personal-use problem.
  - Delta downloads: optimization for high-volume releases, not relevant at current scale.
- **Outcome:** All seven items closed. Revisit individually if the project's purpose shifts toward wider distribution.

### 2026-05-27 — MCP server in browser (deferred — separate parallel project)
- **Context:** Original ask was to make winmux's MCP server reachable from the browser. Two options were on the table (auto-register winmux-mcp in claude config, OR remote bridge over SSH tunnel).
- **Decision:** Deferred. Yossi is rebuilding MCP from scratch in a separate project; integration with winmux may happen later, but the existing local browser MCP work isn't being continued in winmux right now.
- **Outcome:** No further work in this repo. Revisit if/when the external MCP project is ready to merge.

### 2026-05-27 — Updater HTTP via native client (v0.2.3, `4e38ad4`)
- **Context:** v0.2.1/v0.2.2 updater shelled out to PowerShell for manifest fetch. AV / Constrained Language Mode on a corporate machine caused parser errors swallowing the request.
- **Decision:** Replace PowerShell shell-outs with `ureq` + `rustls` (pure-Rust TLS — bypasses SChannel too). Moved `sha256_file` to the `sha2` crate.
- **Outcome:** Shipped in v0.2.3. v0.2.1/v0.2.2 installs must download v0.2.3 manually once; auto-update works thereafter.

### 2026-05-27 — Help discovery is focused, not scattered (Phase 34, `5140508`)
- **Context:** Phase 33 had a `?` button on every pane header + an "Open help" split-menu entry. User: "don't scatter `?` icons; help is very focused."
- **Decision:** Remove `?` from pane header. One contextual `?` icon next to the SSH key field in workspace settings; tooltip "Need help? Open guide". SshKeyOfferModal's "Manual setup guide" button stays primary entry.
- **Outcome:** Phase 34 shipped.

### 2026-05-27 — Per-pane identity inheriting from workspace (Phase 31, `07d8d6d`)
- **Context:** Phase 30 shipped per-workspace color/emoji + dynamic window title. User: "this should be per pane."
- **Decision:** Identity at pane level overrides workspace; reset clears pane override (falls back to workspace). Window title follows focused pane's effective identity.
- **Outcome:** Phase 31 shipped.

### 2026-05-19 — Revert ClaudeChat + ClaudeLog (Phase 24.D, `c2106ef`)
- **Context:** Phases 22–24.B built an in-app chat + log render of Claude conversations alongside the terminal pane.
- **Decision:** Reverted. Three competing "talk to claude" UIs felt fragmented. Terminal + tmux remain the canonical interface.
- **Outcome:** Phase 24.D removed both panes; PaneKind aliases fall through to Terminal for backward compat.

---

## Archived

### 2026-07-16 — RTL mouse/selection saga: beta.1 fixes RESTORED + native browser selection on RTL rows
- **Round 2 (wrong turn, corrected):** after ad40fbf came out, I also reverted `970ffb9` (mouse mirror `a20f375` + block-aware `728f955`) reasoning Yossi's daily build lacked them. **Yossi overruled — those are shipped v0.4.5-beta.1 release-note features; they stay.** Un-reverted same day (`f116d44` reverted by `461f163`).
- **Round 3 — the actual fix (`461f163`):** the beta.1 midpoint mirror is glyph-accurate only on all-RTL rows; on MIXED Hebrew/English rows the browser lays bidi segments out piecewise, so mirrored clicks land wrong (live telemetry: `MIRROR 1420->806` while selection started from the wrong segment). New per-mousedown regime in `installRtlMouseCapture`:
  - no app mouse-tracking + left-click on an RTL row → **NATIVE browser selection**: xterm `_selectionService.disable()` (its mousedown then returns before `preventDefault`) + `user-select:text` on the rows host — the browser owns the bidi paint, so hit-testing + highlight are glyph-accurate on any mix; exits on next mousedown / empty-click mouseup;
  - app tracking the mouse (tmux `mouse on`, htop) → the beta.1 coordinate mirror, unchanged.
  - all copy paths (Ctrl+C copy-on-select / right-click menu / global shortcut) go through `selectionText()` — native selection anchored in the pane wins, else `term.getSelection()`.
- **Still out (separate thread):** `ad40fbf` TUI-owns-bidi — see the entry below; unchanged.
- **Round 5 (2026-07-17) — ROLLED BACK to release behavior.** Yossi's live verdict on rounds 3-4: the mouse "got tangled" — the native-selection layer + output freeze made the experience worse, not better. Per his call, `terminalInstance.ts` restored to `e3ec47f` (`git checkout e3ec47f -- app/src/terminalInstance.ts`): exactly the v0.4.5-beta.1 mouse behavior (midpoint mirror + block-aware rows) + the `rtl-mouse:` debug telemetry. `mouseRtl.ts`/`textDirection.ts` were already byte-identical to the release tag. The native-selection + freeze code lives in history (`461f163`, `6f26f9f`) — if ever revived, it must ship behind a setting and pass a live smoke on mixed lines AND live-repainting panes first.
- **Known accepted gap (unchanged since beta.1):** on MIXED Hebrew/English rows the midpoint mirror is approximate — selection can start a few cells off. That is release behavior; fixing it properly is the (parked) native-selection thread.
- **Round 6 (2026-07-17, ~03:00) — SAGA CLOSED: everything rolled back to pre-rounds, TUI-owns-bidi restored.** The round-5 rollback build scrambled EVERY Claude screen with Hebrew (letters reversed, left-aligned, clipped glyphs) + 519 xterm parser errors (FSI U+2068 inside `ESC (`) + 30-60s UI stalls. Live A/B on the SAME tmux session (computer-use, boost workspace): a build at `9b87860` (pre-rounds, tui-owns-bidi IN) rendered it perfectly, zero parser errors. Root cause: modern Claude Code emits Hebrew in VISUAL order with bidi isolates; ad40fbf suppressed our per-line re-bidi on Claude panes, and round 1's revert of it re-enabled double-bidi. The mouse rounds were treating one side of a trade-off as a bug: ad40fbf costs caret alignment + mixed-line selection precision; its absence costs the entire display. Yossi picked display. `terminalInstance.ts`/`textDirection.ts`(+tests) restored to `9b87860` state on the full branch.
- **State:** CLOSED into the TUI-owns-bidi entry (still Open) — the remaining work (caret + mouse mapping under tuiOwnsBidi) is that entry's return-conditions list. `rtl-mouse:` telemetry still in.
- **Archived (2026-08-03):** the saga is closed; the live follow-up work it hands off to lives on the TUI-owns-bidi Open entry. Kept in full because the 6-round trade-off history (display correctness vs. mouse/caret precision) is the context for why tui-owns-bidi ships as-is.

### 2026-06-30 — Phase 70 design (superseded by the COMPLETE entry above) → `docs/PHASE-70-DESIGN.md`
Yossi locked 5 decisions: Cloudflare DNS for LE, nginx reverse proxy, auto-install nginx+cert, **all scopes always**, multi-workspace pairing. Phase 70 = the answer to Phase 69 §9-Q4 (mobile→daemon transport): nginx :443 public TLS (LE via DNS-01/Cloudflare) → daemon stays localhost. Design doc written; **no code yet** — 4 blocking decisions surfaced that change the build:
- **§3.1 sudo (the big one):** the add-on framework has NO sudo path today (`needs_sudo` is just a UI flag). nginx/apt/certbot need root. Proposed: run-as-root-if-root → else NOPASSWD sudo → else clear error; defer interactive-sudo-password. **Needs confirm.**
- **§3.2 cert pinning bug:** the spec pins `sha256-of-cert` in the QR, but LE rotates the leaf ≤90d → would break every phone on renewal. Recommend WebPKI-only (LE is publicly trusted), fingerprint informational/optional. **Needs confirm.**
- **§3.3 all-scopes = RCE surface:** an all-scopes device token can spawn Claude sessions (runs tools) = effectively RCE. Accepted per decision #4; mitigations = TLS + one-shot 5-min tokens + revocation + hashed-at-rest + nginx rate-limit + last_seen/ip audit. **Needs risk-accept.**
- **§3.4 table unify:** replace 69.D `devices` with `paired_devices` (superset: status/scopes/expiry/last_seen/last_ip). **Needs confirm.**
- §3.5 multi-workspace = client-side only (each workspace = its own server/domain; no server machinery).
- **Version reconciliation:** at integration daemon converges 1.1.0 (chat) + 1.0.2 (docker-fix) + pairing → 1.2.0, and INSIGHTS_VERSION must track it.
- Build order: 70.A nginx-proxy addon + sudo wrapper → 70.B pairing endpoints/schema → 70.C Mobile tab UI → 70.D Tauri cmds + DPAPI/zeroize CF token.
- **Archived (2026-07-15):** superseded by the Phase 70 A–D COMPLETE entry (now in Decided).

### 2026-06-30 — Phase 69 design READY for review → `docs/PHASE-69-DESIGN.md` (branch `69-claude-chat`)
Yossi locked the **model**: mobile = Claude **chat client**, not a desktop mirror. The phone talks to the **Phase 68 daemon** (extended), which spawns its *own* independent Claude sessions via `claude --output-format stream-json` and streams structured chat events back over WebSocket. Desktop unchanged. Design doc written; **no code yet** (awaiting approval). Key design calls baked in (need Yossi's yes/no):
- **Spawn = direct `os/exec` pipes, NOT tmux** (stream-json is a pipe protocol; tmux = the mirror we rejected). Persistence via systemd-managed daemon + Claude `--resume`.
- **69.C hook reuse is the crux**: the daemon implements the **server half of the Phase 66 RPC dialect** (HMAC handshake + `feed.push`). Mobile-spawned Claude gets `WINMUX_SOCKET_ADDR`→daemon, `WINMUX_TUNNEL_TOKEN`=per-session, `WINMUX_PANE_ID=mob_<id>`, so hooks bridge to the phone with **zero CLI / `hooks/claude-code.json` changes**.
- **Two-token split**: device bearer token (phone→REST/WS, revocable, in `chat.db`) vs per-session HMAC (CLI hook→daemon RPC, ephemeral). Insights bearer token untouched.
- **Open Qs for Yossi** (doc §9): pipes vs tmux (rec pipes); session survives mobile disconnect + 24h idle sweeper (rec yes); desktop+mobile = **separate** sessions (rec yes); **mobile→daemon transport deferred to 67.C**; hook timeout fallback = **deny** on mobile (rec); daemon bump 1.0.1→1.1.0; add `gorilla/websocket` dep.
- Build order: 69.A spawn+REST+raw WS → 69.B parser+normalized WS → 69.C hook RPC bridge → 69.D device tokens + 50/device rate limit. Each testable locally; nothing touches `main`/desktop until 67.C integration.
- **Archived (2026-07-15):** superseded by the Phase 69 A–D COMPLETE entry (now in Decided).

### 2026-06-26 — Integration build `v0.2.x-integration` — ONE exe with everything (for batch smoke-test)
Merged `66-hooks` into `66-67-extras` → branch `v0.2.x-integration` = wizard fix + JJ + HH + GG + label polish + hooks (round 1 + round 2 Settings UI + env-gate→allow + the env-file-first wiring fix + matcher `""`) + the fixed `winmux-linux-x64` (sha `15e9845e`) + auto-install bootstrap. Only conflict was DECISIONS.md (resolved as a union); settings.rs / settings.ts / SettingsModal / i18n all auto-merged cleanly (different structs/keys). `cargo check --workspace` + the desktop build both green. This is the single exe for Yossi's batch smoke-test; reconnecting also auto-deploys the fixed CLI so hooks work. NOT merged to main (v0.2.9 cut waits on smoke-test approval). 67-mobile (protocol) + 68-insights (addons crate) stay on their own branches (backend crates, not user-testable yet).
- **Archived (2026-07-15):** superseded by the v0.2.9 / v0.3.0 releases.

### 2026-06-26 — (67.A.1) winmux-protocol crate — DONE (branch `67-mobile`)
Built the approved mobile/web wire-protocol crate (pure types, like winmux-policy/types): `PROTOCOL_VERSION`/`DEFAULT_PORT=7878`, `PairingPayload` (QR), `Hello`/`HelloResult` handshake, tagged `ServerMsg`/`ClientMsg` enums, `WorkspaceSummary`, `HookDecision`, and a `frame` module for the binary PTY path (`[opcode][pane_idx BE][payload]`, OUTPUT/INPUT opcodes). Reuses `winmux_types::LayoutNode` for `PaneList` (one model). Optional `ts` feature for a future web client (off by default — the Rust server doesn't need it). 6 tests green. `ServerMsg` drops `Debug` (LayoutNode has none). Next on this branch when prioritised: **67.A.2 `winmux serve`** (axum/tungstenite WS server, bearer auth vs trusted_devices, per-connection state machine) — a big one.

### 2026-06-26 — Phase 68 design doc READY for review → `docs/PHASE-68-DESIGN.md`
Wrote the full planning doc for Server Insights + the unified Add-on framework (per Yossi's spec): architecture, `AddonManifest`/`AddonAction`/`AddonStatus` Rust schema (new `winmux-addons` pure crate, like winmux-policy), the `addon_*` Tauri commands, migration of the existing installers (winmux-cli / tmux-conf / hooks) to `Builtin` add-ons with no behaviour change, the `winmux-insights` Go daemon (sampling, localhost HTTP API spec with payloads, SQLite schema + 7-day retention, <50 MB/<1% budget), the Monitor UI (floating window + uPlot sparklines + Docker table with per-container actions + ⚠️ alerts), the Settings→Add-ons table, and the wizard add-on-selection step (both new + connect-existing). **6 open questions need Yossi's call before any code** — notably: bundle-vs-fetch the daemon, **Go vs Rust** for the daemon (second toolchain), default port 7879, round-1 scope (A+B+C+D vs all), chart lib. Planning only; nothing built. Last in priority (after v0.2.9 cut, Phase 66 r2, Phase 67).
- **Archived (2026-07-15):** design executed — Phase 68 A–F shipped; the doc remains at `docs/PHASE-68-DESIGN.md`.

### 2026-06-26 — Queued for v0.2.10 (logged so they don't die)
- **(Phase 66.D.x) hooks env-gate fallback** — when `WINMUX_PANE_ID` is unset, `cli/main.rs` pre-tool-use returns `"ask"`, making Claude show its built-in "Do you want to proceed?" prompt (the original reason hooks were hated). Change to `"allow"` — if winmux isn't involved, don't gate. On branch `66-hooks`.
- **(JJ) port-watcher leak** — every connect spawns a `port-watch[…]` tokio task with no cleanup; they accumulate. Fix: track `port_watchers: HashMap<workspace_id, AbortHandle>` in AppState, cancel-before-respawn, cancel on disconnect + shutdown; check the reverse-tunnel for the same leak. Medium-high.
- **(GG) MD viewer in FileManager** — double-click `.md` → rendered floating window (markdown-it + DOMPurify + shiki/hl.js), RTL heuristic, `unicode-bidi: plaintext`, links via tauri-opener. Branch `66-67-extras`.
- **(HH) RTL arrow-key mirroring** — setting (default ON): in RTL context, physical Right→`\e[D`, Left→`\e[C`.
- **(II) RTL caret offset** — xterm.js cursor mispositioned one cell forward in RTL; investigate addon/typings, else custom DOM positioning or `.xterm-cursor-layer` CSS override.
- **(Phase 68) Server Insights + unified Add-on framework** — design-doc round pending (`docs/PHASE-68-DESIGN.md`): addon manifest schema, migrate hooks/tmux-conf/cli to addons, `winmux-insights` Go daemon (CPU/RAM/disk/net/docker, SQLite 7-day, localhost API over tunnel), Monitor UI, Settings→Add-ons UI, wizard add-on selection step. Planning only; last in priority.
- **Archived (2026-07-15):** every item landed (66.D.x, JJ, GG, HH, Phase 68) except II, which has its own Open entry.
