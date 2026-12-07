# Backlog

Out-of-scope feature ideas, intentional mock/stub code, deferred refactors. The `plan-to-backlog.sh` hook auto-appends bullets from approved plans' `## Out of scope` sections.

Format:

```
- [ ] <YYYY-MM-DD> | from-plan:<plan-name> | <one-line idea>
- [ ] <YYYY-MM-DD> | manual                 | <one-line idea>
```

**The hub is now the source of truth** (2026-12-07): open lines are imported into
ymux-hub (project `ymux`) and carry their key as `[hub Y-n]`. Change them there.

## Open

- [x] 2026-11-09 | from-research:ymux-2026-11-09-orca | **Orca #1** - usage-limit auto-continue from the daemon, so it works with the desktop off; needs a retry cap. Depends on whether a rate-limit `StopFailure` carries an error type and reset time in terminal mode: unverified, check live first. — report: knowledge/research/ymux-2026-11-09-orca.md [DONE 2026-11-09: closed at the research gate: Claude Code has usage-limit auto-continue natively.]
- [x] 2026-11-09 | from-research:ymux-2026-11-09-orca | **Orca #2** - line notes on the Diff pane, sent to the agent as one prompt. Anchors must survive the pane's wholesale re-render. — report: knowledge/research/ymux-2026-11-09-orca.md [DONE 2026-11-09: PR #95.]
- [x] 2026-11-09 | from-research:ymux-2026-11-09-orca | **Orca #3** - CLI verbs `ymux wait --for idle`, `ymux read` and `ymux worktree create`, so one Claude can run others without sleep loops. — report: knowledge/research/ymux-2026-11-09-orca.md [DONE 2026-11-09: PR #97.]
- [x] 2026-11-09 | from-research:ymux-2026-11-09-orca | **Orca #4** - repo-committed worktree recipe: copy ignored files such as `.env`, run setup. A repo file that runs commands needs a trust prompt. — report: knowledge/research/ymux-2026-11-09-orca.md [DONE 2026-11-09: PR #96.]
- [x] 2026-11-09 | from-research:ymux-2026-11-09-orca | **Orca #6** - jump palette over sessions, needs-you first, fed from `allPaneAgentRows()`. — report: knowledge/research/ymux-2026-11-09-orca.md [DONE 2026-11-09: PR #94.]
- [x] 2026-11-09 | from-research:ymux-2026-11-09-orca | **Orca #5** - scheduled prompts on the daemon: cron, precheck, run history. — report: knowledge/research/ymux-2026-11-09-orca.md [DONE 2026-11-11: PR #114, daemon 2.23.0. CLI only, no UI yet.]
- [x] 2026-11-09 | from-research:ymux-2026-11-09-orca | **Orca #7** - PR status and "Fix broken checks" in the Diff pane, `gh` run on the remote. — report: knowledge/research/ymux-2026-11-09-orca.md [DONE 2026-11-11: PR #111.]
- [x] 2026-11-09 | from-research:ymux-2026-11-09-orca | **Orca #8** - hibernate idle agents and resume in place. — report: knowledge/research/ymux-2026-11-09-orca.md [DONE 2026-11-11: PR #113, daemon 2.22.0, off by default (`daemon.hibernate_idle_minutes` = 0).]
- [x] 2026-11-09 | from-research:ymux-2026-11-09-orca | **Orca #9** - transcript search in the resume picker. — report: knowledge/research/ymux-2026-11-09-orca.md [DONE 2026-11-11: PR #112, daemon 2.21.0.]
- [ ] 2026-11-09 | from-research:ymux-2026-11-09-orca | **Orca #10** - Run/Task/Dispatch orchestration, L. Build last: try the #3 verbs plus a skill first. — report: knowledge/research/ymux-2026-11-09-orca.md [hub Y-2629]
- [ ] 2026-11-11 | from-review:PR #114 | Schedules UI: #114 has only `ymux schedule` on the server. Add a list, add and history view in the desktop and the browser. [hub Y-2630]
- [x] 2026-11-09 | from-research:ymux-2026-11-09-daemon-agent-parity | Context Rail daemon parity: only `context.inject` is still missing. Port it with the `brief.inject_context` off switch (rebake + daemon version bump). Add shared golden fixtures for the Go/Rust agent logic. — report: knowledge/research/ymux-2026-11-09-daemon-agent-parity.md (replaces the 2026-10-27 line from ymux-2026-10-05-manual-2) [DONE 2026-11-09: PR #93.]
- [x] 2026-11-09 | from-research:ymux-2026-11-09-portwatch-hooks | Hook pooling: do NOT build (hooks measured at ~2% of burst wall time; 3 round trips, p50 368 ms). Add connect/handshake/reply timing to the hook log and log the `session-start` outcome at Info. — report: knowledge/research/ymux-2026-11-09-portwatch-hooks.md (replaces the 2026-10-27 line from ymux-2026-08-23-manual-2) [DONE 2026-11-09: PR #84 added the timing; pooling not built.]
- [x] 2026-10-05 | manual                 | **P2** - brief parser parity: Rust `brief.rs` gained the sticky `goal` / `done` keys (Phase 105 follow-up) and `PaneBrief` carries them; the Go port `server/internal/agent/brief.go` (+ `brief_test.go`) does not, so a browser-created session's brief drops them. Port the two keys + the `goal_and_done_keys_parse_and_clip` test, then rebake both daemon blobs from the ci-windows artifact and bump the daemon version (CLAUDE.md § Rebaking the server). → intake-ymux-2026-10-05-manual [DONE 2026-11-09: the Go port has `goal` / `done` (Phase 117); PR #93 added shared fixtures.]
- [x] 2026-10-05 | manual                 | **P3** - Context Rail (Phase 105): Go daemon (browser sessions) parity — `server/internal/agent` has the brief parser but no per-session context store, so browser-created sessions get no persisted first prompt / brief log and (105.C) no SessionStart injection — the daemon answers `context.inject` with an unknown-method error and the CLI fails open. Port `context_store.rs` when Phase C's web UI needs it. → intake-ymux-2026-10-05-manual-2 [DONE 2026-11-09: PR #93.]
- [x] 2026-09-14 | manual                 | **P3** - Pane header: the smart-bidi toggle (`bidi` in PaneView.tsx `actions()`) is now hidden in tabs mode (Phase 93) on the argument that RTL is a Settings matter (`terminal.rtl.*`) - the same argument applies to split mode, where it still shows. Yossi scoped Phase 93 to tabs only; decide whether the per-pane `smart_bidi` byte-stream filter (`pane_set_smart_bidi`) deserves a header button anywhere, or a Settings toggle instead. → intake-ymux-2026-09-14-manual [DONE 2026-11-09: PR #89 removed the button and added a profile setting.]
- [x] 2026-09-02 | manual                 | **P1** - DONE in PR #41 (90.C, ephemeral per-open selection; per-host persistence still open below) — USER REQUIREMENT for the active-sessions overview (PR #41): per-session CHOICE of which sessions get an LLM summary — default no auto-summarize, per-row select + "Summarize selected", optional per-host persistence. Full spec posted as a comment on PR #41 (issuecomment-5510542414). Must land with #41 or immediately after; if #41 merges without it, this entry is the reminder that the requirement is still open.
- [x] 2026-09-02 | manual                 | **P3** - Active-sessions overview: persist the summarize-selection per host → session name (the `session-owners.json` keying precedent), so a muted noisy session stays muted across opens. v1 (PR #41, 90.C) is per-open only. → intake-ymux-2026-09-02-manual [DONE 2026-11-09: not built; see the FOLLOWUPS archive.]
- [x] 2026-09-02 | manual                 | **P2** - BRIEF ⇄ sessions-overview unification, half 1: two status vocabularies now ship (PR #41's LLM screen-read `idle|working|waiting_input|error` vs BRIEF's `working|waiting-for-you|stuck|done|ended`, `app/src/queueModel.ts`). Define one mapping so the Queue, the Briefing card and the Active-sessions table never disagree about the same session; the overview's LLM verdict could feed `queueModel` as a fallback source for panes with no hooks. → intake-ymux-manual-p2-brief-sessions [DONE 2026-11-09: PR #88.]
- [x] 2026-09-02 | manual                 | **P2** - BRIEF ⇄ sessions-overview unification, half 2: the overview pays a `claude -p` call per row (`app/src-tauri/src/sessions_overview.rs`) even when the pane has a fresh self-reported brief (free, in `AppState.briefs`) — prefer the brief, LLM only for sessions with no brief. And the reverse: BRIEF's deferred "refresh the picture 🤖" button should reuse sessions_overview's summarize pipeline rather than new plumbing. This SUPERSEDES the 2026-09-01 from-plan:brief entry about that button (removed here). → intake-ymux-2026-09-02-manual-2 [DONE 2026-11-09: PR #88; refresh button not built.]
- [x] 2026-09-01 | from-plan:brief        | **P3** - seed the skills registry with a `ymux-brief` skill (SKILL.md teaching agents the `[ymux-brief]` block). Installer + UI already exist (`skills.rs`, YmuxToolsTab) but the registry ships empty — needs bundling as a Tauri resource + startup seeding. v1 ships a copy-paste CLAUDE.md snippet in the Queue empty-state instead. → intake-ymux-2026-09-01-plan [DONE 2026-11-09: replaced by the SessionStart protocol block, PR #85.]
- [x] 2026-08-23 | manual                 | **P2** - port-watch: replace the /proc/net/tcp{,6} read (2,589 lines on Yossi's server, every tick) with a netlink `sock_diag` INET_DIAG query filtered to `idiag_states = 1<<TCP_LISTEN` - returns only listeners (~50 rows). Phase 86.A fixed the user-space half (skip parse when bytes unchanged, 1s tick); the kernel still renders the whole table each read. Raw netlink, no crate in the tree yet. `app/src-tauri/cli/src/port_watch.rs`. → intake-ymux-2026-08-23-manual [DONE 2026-11-09: not built; PR #84 set a 3 s tick.]
- [x] 2026-08-23 | manual                 | **P3** - hooks: every Claude hook is its own process and pays TCP + forwarded SSH channel + HMAC per call (cli/src/main.rs `rpc_call`). Pooling needs a resident agent on the remote (the Go daemon could proxy: hook -> unix socket -> one long-lived tunnel connection). Only worth it if per-call latency shows up; Phase 86.E already cut pre-tool-use from 3 connections to 1. → intake-ymux-2026-08-23-manual-2 [DONE 2026-11-09: not built; hooks measured at ~2% of burst time.]
- [~] 2026-08-23 | manual                 | **P3** - FIVE byte-formatters, one job. `fmtBytes` now lives in `app/src/insightsFmt.ts` (extracted from InsightsWindow so the Analytics tab could share it), but `FileEditor.tsx:346` and `FileManagerPane.tsx:448` each carry a private `fmtSize`, and `SettingsModal.tsx:74` a private `formatBytes`. They are not identical - the rounding and the unit table differ - so "the same size" reads differently depending on which panel you are looking at. Collapse them onto `insightsFmt.fmtBytes` (and rename the module to something less Monitor-specific when doing it). Mechanical, touches four files, wants its own commit rather than riding along with a feature. → intake-ymux-2026-08-23-manual-3

- [x] 2026-08-03 | manual | **P2** — `typescript` is not a project dependency; there is no reproducible type-check — **DONE 2026-08-19.** `typescript@~5.6.2` is in `app/package.json` devDependencies and `npm run typecheck` now exists. `ci-windows.yml` had been papering over this with `npm i --no-save typescript@5`, which also meant CI type-checked against a different minor than developers ran locally; that line is gone.

  Found during the Phase 2 rebase verification. `app/node_modules` was
  completely empty (0 entries) in the main checkout, so no frontend
  verification had been possible at all until `npm ci` was run. Worse:
  even after a clean install, `typescript` is absent from
  `app/package.json` — there is no `tsc` binary and no `typecheck`
  script, despite `app/tsconfig.json` setting `"strict": true` and
  `"noEmit": true`.

  The Phase 2 type-checks passed, but only against a compiler installed
  outside the lockfile — that result is not reproducible on another
  machine or in CI.

  `vite build` is not a substitute: esbuild strips types without
  checking them, so type errors ship silently today.

  Fix: `npm i -D typescript@<pin>` and add `"typecheck": "tsc --noEmit"`
  to `app/package.json` scripts. Left undone deliberately — it changes
  package.json + package-lock.json, which is out of scope for a
  worktree-cleanup pass.

- [x] 2026-08-03 | manual | Command palette polish — cherry-pick `5413ef9` from `design-pass-01` when the palette outgrows ~23 commands → intake-ymux-2026-08-03-manual [DONE 2026-11-09: PR #87 took another route (token search, live hints).]

  Parked, not dropped. `design-pass-01` is 5 commits; 4 already landed on `main`
  under different SHAs (`7fbc7fe` docs/SVG, `b3c2965` logical properties,
  `cfd50e8` welcome screen, `56bd57d` --wmx-* tokens). `5413ef9` is the only
  real delta and it is pure UX polish, deferred on purpose:

  - fzy-style fuzzy scorer + `<mark>` highlighting + score ranking (replaces
    the `includes()` substring match at `app/src/CommandPalette.tsx:38`)
  - category grouping with sticky headers, derived from the dotted command-id
    prefix (`pane.*`, `ssh.*`) — no churn on the command definitions
  - per-category icons + right-aligned keybinding hints
  - Recent section (localStorage, last 5) when the query is empty
  - footer with nav/run hints + live result count
  - i18n: `cmd.cat.*` + palette hints/count across he/en/ar/ru

  Why deferred: the palette holds ~23 commands. Substring match is adequate at
  that size; a fuzzy scorer earns its keep at 100+. The one genuine bug the
  commit fixed (references to `--w-text-primary` / `--w-text-secondary`, which
  were never defined) is already gone from `main` — the `--wmx-*` token system
  superseded it, 0 references remain in `App.css`.

  Trigger to revisit: the command count roughly quadruples, or discoverability
  complaints come in. The categories + keybinding hints (~40 of the 246 lines)
  are the parts worth having early — cheap to rewrite fresh on `main` if only
  those are wanted.

  Cost when picked up: `CommandPalette.tsx` and the 4 i18n files apply cleanly
  (`main` has not touched them since the fork). The 109 lines in `App.css` will
  conflict — `main` grew that file by ~2355 lines, including the whole new
  design-token system. Resolve by hand.

  Keep branch `design-pass-01` alive as the archive (like
  `browser-dev-mode-tickets`). Do not merge it wholesale — 4/5 of it is already
  in `main` and a full rebase would replay landed work.

- [x] 2026-08-23 | manual | Extend `.github/dependabot.yml` to the `npm` and `cargo` ecosystems — enabled for `github-actions` only so far, because turning on the other two opens a wave of PRs against dependency trees nobody has reviewed. `app/package-lock.json` also carries a stale root `version` (0.4.5 vs package.json 0.5.0) worth fixing in the same pass. → intake-ymux-2026-08-23-manual-4 [DONE 2026-11-09: PR #90.]

## workspace_fs — one exec/filesystem layer instead of six copies

Found while putting tickets on the remote (2026-08-12). There is no
abstraction for "do this in the workspace's filesystem". The same russh
exec loop is hand-rolled **six** times — `addons.rs:71`, `claude_log.rs:113`
(whose own comment admits it mirrors two others), `claude_summary.rs:60`,
`provisioning.rs:1329`, `updater.rs:448`, `file_manager.rs:1464` — and the
SSH handle picker **four** times (`addons.rs:38`, `claude_log.rs:87`,
`claude_summary.rs:49`, `file_manager.rs:525`). `open_sftp` exists twice.

Shape if picked up: a module owning (a) the handle/transport pickers,
(b) one `exec(workspace_id, script) -> (code, stdout)` dispatching
Local -> `Command`, Wsl -> `local_setup::wsl_exec`, Ssh -> the russh loop,
and (c) the path translation that currently lives only in `tickets.rs`
(`wsl_unc_path` / `wsl_linux_from_unc`).

Deliberately NOT done with the tickets work: Yossi's instruction was to
add tickets without touching what already works, and this touches a lot
of working code. `tickets.rs::resolve` is the reference implementation of
the dispatch if someone wants a starting point.

Payoff is real though — diff_pane on remote workspaces is now fixed on the
shared transport (Phase 91.F, `worktrees::run_git_raw`); only addons
misclassifying WSL remains, which this would fix rather than
patching each one separately.

## Done

### `FileManagerWindow.tsx` is dead code (2026-09-24)

**Closed 2026-11-09 by PR #86:** removed.

`app/src/FileManagerWindow.tsx` (151 lines) is imported by nothing — the File Manager is
mounted by App's `files` `PanelSurface` since the drawer/float/fullscreen lifecycle landed.
Its Phase 60 comment describes the same object-identity remount that Phase 98 fixed in the
PanelSurface body, which is how it was noticed. Delete it (and the stale mentions in
`LayoutView.tsx`'s header comment); drop it from `docs/vault/frontend-panes.md`'s covers list.

### `workspace_browser_resize` is dead code (2026-08-23)

**Closed 2026-11-09 by PR #86:** removed.

`app/src-tauri/src/workspace_browser.rs` still exports `workspace_browser_resize`, and it
has zero call sites in `app/src/`. Every geometry change rides the `workspace_browser_show`
fast path instead, which does the same `set_position` + `set_size` and then `.show()`.

Left in place during Phase 85 rather than deleted mid-change. Either delete it and drop it
from the `generate_handler!` list in `lib.rs`, or give it the one job show can't do —
reposition WITHOUT un-hiding — which is the only reason it would earn its keep.

### Single-instance lock on the config dir (2026-08-23)

**Closed 2026-11-09 by PR #91:** a second launch focuses the first window and exits. No plugin was needed; only one instance now rotates the log.

**2026-10-06 update:** the lock half is DONE as diagnostics only — `config_lock.rs` takes an OS lock
on `ymux.lock`, records the holder in `ymux.owner.json`, and the second instance WARNs and carries
on (no refusal, so no recovery UX is needed). Still untouched: `tauri-plugin-single-instance` and the
two-ymux.exe log-rotation race. The text below is the original 2026-08-23 framing.

The other half of the FOLLOWUPS P1 "two builds share %APPDATA%\ymux and the older
one silently strips newer fields". That entry offered two fixes: (b) a schema
version that refuses to write over a newer file, and (a) refusing to START when
another ymux already holds the config dir. (b) shipped 2026-08-23 and is in
FOLLOWUPS-ARCHIVE.

(a) is still open, and it is the only one of the two that can stop a build that
is ALREADY on disk. A 0.4.x binary never reads the schema version and never
will; nothing added to this tree can reach it. A lock file with the holder's
pid, checked at startup, is the one mechanism that does not require the other
side to cooperate.

Not done now because it is a behaviour change that can lock a user out of their
own app: a stale lock after a crash or a kill must be recoverable without
hand-deleting a file, and that recovery UX is the actual work — the lock itself
is twenty lines. `tauri-plugin-single-instance` is the obvious candidate and is
already noted in a separate P2 about two ymux.exe racing on log rotation, so
these two should be looked at together rather than solved twice.

Also worth deciding at the same time: `settings.rs` has the same atomic-write +
load-poison shape as workspaces.json and got no schema gate, deliberately — the
loss mode there is smaller. If a lock lands, it covers both and the question
goes away.

### Scrollback inside a locked zellij pane (2026-08-20 — closed same day)

Filed when the full lock shipped with `mouse_mode false`: no keybinds meant no scroll
mode, the mouse was withheld, and xterm.js's own wheel scrolls a normal buffer that sits
behind zellij's alt screen — so a zellij pane could not scroll back at all.

Closed by giving zellij the wheel (`mouse_mode true`) rather than by building the
`dump-screen --full` viewer this entry proposed. That viewer is not needed: the wheel is
the affordance, and it was the same bet the tmux side had taken (`set -g mouse on`,
decision O-3 in docs/MOUSE-DEBUG.md). 2026-09-08: the tmux side reversed that (Phase
91.B, mouse off + PageUp scrollback — left-click capture was the bug); zellij keeps
`true` because cleared keybinds leave it no scroll mode.

(Also: this entry was originally appended below the `## Done` heading by mistake, so it
read as done on the day it was filed. It is done now, which is a coincidence.)
