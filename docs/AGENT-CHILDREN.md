# Agent children: subagents, agent teams, headless `claude -p`

**Status:** design, 2026-12-08. Nothing here is implemented. Yossi chose option (a), pinning
`in-process` (`docs/DECISIONS.md` § Decided, "Agent children"). The bug in § 3.1 is hub item **Y-2693** (P1).

A Claude Code session in a ymux pane can start other agents. They reach ymux in four ways:

| Kind | Process | Hooks it fires | `session_id` in its hooks |
|---|---|---|---|
| **Subagent** (Agent tool) | inside the parent | `SubagentStart`, `SubagentStop` (+ tool hooks) | the **parent's**, plus `agent_id` |
| **Teammate, in-process** | inside the lead | `SubagentStart`, `SubagentStop`, `TeammateIdle` | the **lead's**, plus `agent_id` |
| **Teammate, split pane** | a new `claude` in a new tmux pane | its own SessionStart, PreToolUse, **Stop**, TeammateIdle… | its **own** |
| **Headless `claude -p`** started from the pane | a child process | its own SessionStart, UserPromptSubmit, **Stop**, SessionEnd | its **own** |

Only the last two fire `Stop`, and both resolve to the parent's ymux pane. That is the bug in
§ 3.1.

## 1. How the facts were checked

Each fact carries a tag:

- **[live]**: seen on s5 on 2026-12-08 with **Claude Code 2.1.339**, in a private tmux server
  (`tmux -L agentexp`). Every hook event was registered to a logger that writes metadata only:
  event, ids, key names, the length of `last_assistant_message`, `YMUX_PANE_ID`/`TMUX_PANE`, and
  the process ancestry (comm plus a few flag names). No prompt or answer text was stored
  (Rule #1). ymux's own hooks were kept out with `--setting-sources project,local`. A fake
  `YMUX_PANE_ID` was set as a session env (`new-session -e`), the way the daemon sets it. The
  experiment's files, teams and transcripts were deleted from s5 afterwards.
- **[binary]**: read from the Claude Code **2.1.121** bundle on the Windows box (minified JS).
  This shows what that build does, and an older build is not 2.1.339.
- **[docs]**: code.claude.com/docs (agent-teams, sub-agents, hooks, headless).
- **[unverified]**: not seen yet.

## 2. Facts

### 2.1 Subagents

- `SubagentStart` carries `agent_id` and `agent_type`, with `session_id` = the parent's.
  **[live]**
- `SubagentStop` carries `agent_id`, `agent_type`, `last_assistant_message` (the subagent's
  final text), `stop_hook_active` and `agent_transcript_path` =
  `~/.claude/projects/<proj>/<parent session>/subagents/agent-<agent_id>.jsonl`, and the file
  exists when the hook fires. **[live]**
- The parent's own `Stop` has no `agent_id`. **[live]**
- Tool hooks fired from inside a subagent get `agent_id` from the same helper. **[binary]**
  (The live run's subagent used no tool, so this is not seen live.)
- 2.1.339 adds `prompt_id`, `effort`, `background_tasks`, `session_crons` and (on
  TeammateIdle) `scratchpad_dir` to payloads. Nothing in ymux reads them. **[live]**

### 2.2 Agent teams

- Off unless `CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS` is set and a server-side gate is on.
  **[binary]**
- **The mode comes from `teammateMode` in settings.json (honoured, including from
  `--settings`) or from `--teammate-mode <auto|tmux|in-process>`.** **[live]** There is no env
  var for it. **[binary]**
- **The default differs by version.** In 2.1.121 the unset default is `auto`. **[binary]** In
  2.1.339 the unset default ran the teammate **in-process even inside tmux**. **[live]**
  `teammateMode: "auto"` set explicitly, or `"tmux"`, **split the window** inside tmux.
  **[live]**
- `-p` sessions always run teammates in-process. **[binary]**
- tmux is detected from **`$TMUX`**, read once at startup. The leader pane is `$TMUX_PANE`.
  iTerm2 is detected from `TERM_PROGRAM`/`ITERM_SESSION_ID`. **[binary]**
- **A split goes into the current window.** The lead dropped from 220 to 65 columns, and the
  teammate took a new pane (`%1`, 154 columns). Claude set the **window** options
  `pane-border-status top`, `pane-border-style` and `pane-active-border-style` on that window
  and did not restore them. **[live]**
- Outside tmux, `tmux` mode uses its own server, `tmux -L claude-swarm-<pid>` (session
  `claude-swarm`, window `swarm-view`). **[binary]** Hiding a pane creates a session
  `claude-hidden` **on the current server**. **[binary]**, not seen live.
- A pane teammate is started by `send-keys` into the new pane, as
  `claude --agent-id <name>@<team> --agent-name … --team-name … --parent-session-id <lead>
  --teammate-mode …`. Its process comm is the **version string** (`2.1.339`), not `claude`.
  **[live]** The pane's shell comes from the tmux server, so it inherits the **tmux session
  env**: the teammate's hooks saw the parent's `YMUX_PANE_ID`. **[live]**
- **A pane teammate is its own session**: new `session_id`, its own SessionStart, PreToolUse,
  **Stop** (with `last_assistant_message`) and TeammateIdle. In two of three runs its `Stop`
  arrived **after** the lead's. **[live]**
- **An in-process teammate fires no `Stop`.** It shows up as `SubagentStart` /
  `SubagentStop`, with `agent_id` = `a<name>-<hex>`, `agent_type` = the teammate's name and
  `session_id` = the lead's, plus `TeammateIdle`. **[live]**
- `TeammateIdle` carries `teammate_name` and `team_name`, and `agent_id` for an in-process
  teammate. **No hook carries a tmux pane id.** **[live]**
- Team state is `~/.claude/teams/session-<first 8 of lead session id>/config.json`. It holds
  `leadSessionId`, `leadProcess.pid` and `members[]` with `agentId` (`<name>@<team>`),
  `agentType`, `tmuxPaneId` (`"leader"` or `"%1"`) and `backendType` (`in-process` | `tmux`).
  Tasks live in `~/.claude/tasks/session-…/`. A lead that exits removes its team dir. **[live]**

### 2.3 Headless `claude -p`

- A `claude -p` fires SessionStart (`startup`), UserPromptSubmit, **Stop** (with
  `last_assistant_message`) and SessionEnd, under a **fresh `session_id`**. **[live]**
- It inherits the caller's env, so `YMUX_PANE_ID` reaches its hooks. **[live]**
- Run from the parent agent's Bash tool, its hook ancestry is
  `sh < claude < zsh < claude -p < …`: another `claude` sits above it. **[live]** When the
  user types it in the pane's shell there is no claude ancestor.
- In the live run the child's Stop and SessionEnd landed **in the middle** of the parent's
  turn, before the parent's own Stop. **[live]**
- `--bare` skips hooks. **[docs]** So does ymux's `YMUX_HEADLESS=1`, through the CLI's early
  exit (`cli.md`).

## 3. ymux today

### 3.1 A child session clobbers the pane's brief, light and session (bug, Y-2693)

`setup-hooks` registers **Notification, PreToolUse (Bash|Write|Edit|MultiEdit|NotebookEdit|
Task), SessionStart, SessionEnd, Stop, StopFailure, UserPromptSubmit** (`hooks/claude-code.json`
v1.8.0). It does **not** register SubagentStart, SubagentStop, TeammateIdle, TaskCreated or
TaskCompleted.

- **Subagents and in-process teammates are safe today.** Their final text travels only on
  `SubagentStop`, which ymux does not register.
- **Headless children and split-pane teammates are not.** Each is its own session, and its
  hooks resolve to the parent's pane through the inherited `YMUX_PANE_ID` (or through `#S`,
  the same tmux session). In `app/src-tauri/src/rpc_server.rs`:
  - `:1520-1526` overwrite `agent_runs[pane].session_id` with the child's id on
    `user-prompt-submit` and `stop`. Only `session-end` is checked
    (`session_end_is_ours`, `:1507`).
  - The `"stop"` arm (`:1654-1711`) folds the light to **Done** mid-turn, builds a brief from
    the child's `last_assistant_message`, and **replaces `briefs[pane]`**.
  - The child's `session-end` now matches the recorded (child) session, so it passes the
    foreign-end check. It clears the light and marks the brief `session_ended` while the
    parent is still working.
  - When the child's Stop comes after the parent's (a pane teammate in 2 of 3 runs, or a
    background `claude -p`), the pane **ends** with the child's brief. The pane's recorded
    session is then the child's, so the parent's real SessionEnd is later dropped as foreign.
  - The child's SessionStart runs `context.inject`. A `claude -p` from the pane gets the
    workspace context **and the brief protocol**, so it prints a `[ymux-brief]` block, which
    the parent then reads back as tool output.
  - A pane teammate's PreToolUse reaches the Gate as the parent pane's card.

  **Repro:** in a remote pane with an interactive Claude that has a brief, ask it to run
  `claude -p "reply ok"` through Bash. The Queue / Context Rail brief turns into a degraded
  "ok" brief, and the light blinks Done and then Unknown mid-turn.

### 3.2 When Claude splits a ymux-owned tmux window

ymux models a remote pane as **one tmux session** attached in one xterm (`backend-core.md`).
It does not model the panes inside a tmux window.

- The split is **drawn inside that one ymux pane**: the lead gets 30% and the teammates the
  rest. Resize still works (tmux reflows), and ymux's layout tree, persistence and pane ids are
  untouched. Nothing breaks structurally, but a normal ymux pane is too narrow for 1+N Claude
  UIs.
- Claude leaves `pane-border-status` and the border styles set on ymux's window. **[live]**
- A hidden teammate would create `claude-hidden` on ymux's tmux server. ymux's session lists
  (TMUX organization, the Active sessions picker, the session-meta prune) would then show a
  session that no workspace owns. **[binary]**
- All of a teammate's hooks land on the lead's ymux pane (§ 3.1).
- macOS local panes run in tmux too, so they behave the same.

## 4. Risks

1. **A wrong brief and a wrong light** whenever a child session runs (§ 3.1). The Queue is
   built to answer "who needs me". This exists today, without agent teams.
2. **Silent tmux mutation** for anyone with `teammateMode: auto|tmux`, or on an older Claude
   whose default is `auto`, because every ymux remote session is inside tmux.
3. **Gate cards with no owner.** A teammate's or subagent's PreToolUse shows as the lead's.
4. **Upstream drift.** Agent teams are experimental, and the default changed between 2.1.121
   and 2.1.339. `claude-swarm`, `claude-hidden`, `--parent-session-id` and the team-dir naming
   are internal names.
5. **Token cost.** Every `claude -p` started in a pane gets the injected context and protocol.

## 5. Recommendations

### (a) Pin `in-process`; do not adopt panes — **decided 2026-12-08**

`setup-hooks` already runs on every connect and in the local wizard. Have it write
`"teammateMode": "in-process"` into `~/.claude/settings.json` **only when the key is
absent**. That is the same merge-a-missing-key pattern as `ensure_grok_tui_prefs`. A user who
chose `auto` or `tmux` keeps the choice. The pin matches 2.1.339's own default, and it guards
older builds whose default is `auto`.

With in-process teammates:

- the teammates stay in the lead's UI;
- tmux is never touched;
- `claude-hidden` is never created;
- the teammates' results arrive as `SubagentStop`, the same channel as subagents, so (b)
  handles both with one code path.

**Pane adoption** would mean modelling tmux panes inside a session and mirroring Claude's
layout changes, on top of an experimental upstream with internal names. Revisit it only if
teams leave experimental and users ask to see teammates side by side. Even then, the cleaner
hook is `CLAUDE_CODE_TEAMMATE_COMMAND` (it overrides the teammate launcher, **[binary]**), so
ymux could start each teammate in its own ymux pane.

### (b) Children under their parent: one agent tree per pane, keyed `(session_id, agent_id)`

```
pane ─ root session (the interactive one)
        ├─ subagent / in-process teammate  (session_id = root, agent_id = A)  SubagentStart/Stop, TeammateIdle
        └─ child session (own session_id, parent = root)                       -p child, pane teammate
```

- Subagents and in-process teammates are keyed `(root, agent_id)`. They are labelled with
  `agent_type`, which for a teammate is its name. `TeammateIdle` marks that row idle.
- A child session is keyed `(child_sid, None)` with `parent_session_id`, read from
  `--parent-session-id` for a teammate (see (c)).
- **Activity → Sessions:** a pane row shows its root session, with children indented under
  it. Each child shows its kind, a running/done dot and elapsed time; a finished subagent
  also shows a one-line delta from its `SubagentStop`. Clicking a subagent opens
  `agent_transcript_path` through the transcript mirror.
- **Sidebar:** a count on the pane row while children run ("+2"). No new rows.
- **Gate card:** show an `agent_type` chip when `agent_id` is set, so an approval says who is
  asking.
- **Hooks to add:** `SubagentStart`, `SubagentStop` and `TeammateIdle`, all state-only (no
  toast, no feed card, like `notification`). That makes spec 1.9.0. The CLI forwards ids,
  `agent_type` and the delta. The delta goes into the child row, **never** into the pane
  brief.

### (c) Child Stops never touch the parent's brief, light or session

1. **The CLI classifies the sender** of every `claude-hook` call and forwards a `role`:
   - `subagent`: `payload.agent_id` is set.
   - `teammate`: the sending claude (the hook's parent process) has `--agent-id` in its
     argv. Forward `--parent-session-id` too. Match on argv, not on comm, because the comm
     is a version string. **[live]**
   - `child`: some ancestor of the sending claude is another claude (Linux: walk
     `/proc/<pid>/stat` ppid and `/proc/<pid>/cmdline`, up to ~10 levels; macOS: `ps -o
     ppid=,args=`; Windows: a Toolhelp32 snapshot). This catches `claude -p` from the agent's
     Bash. **[live]**
   - `main`: anything else.
2. **Desktop:** `feed.push` with a `role` other than `main` feeds only the agent tree from (b)
   and returns `passive`. It does not record the session, does not fold the light, does not
   build a brief, and does not add a feed card. `session-start` skips `context.inject` for
   these roles.
3. ~~**Desktop backstop:** a per-pane owner-session latch~~ — **dropped in phase 1.** The latch
   cannot tell a child's `user-prompt-submit` that arrives during the parent's turn from a new
   session's first prompt after a crash. In both cases `turn_started_at` is still set, because a
   crash never clears it (Y-2557), so the latch would leave a pane stuck after a crash. Old
   CLIs re-converge on the next connect anyway (bootstrap). A `claude -p` typed into another
   window of the same tmux session has no Claude ancestor, so it still counts as `main`; that
   gap remains.

**Shipped as phase 1 (PR #141), CLI only.** `cli/src/agent_role.rs` classifies the sender
(roles `main`, `teammate`, `child`; `subagent` is not needed yet, because no registered
lifecycle hook carries `agent_id`). The CLI then **silent-acks** non-main lifecycle hooks right
after the env gate, instead of forwarding a `role`. The effect is the same as step 2, with no
wire or desktop change. Phase 3 will forward the role when the agent tree needs it.

### (d) Windows and zellij

- A native Windows pane has no `$TMUX` and no iTerm2, so `auto` resolves to in-process.
  Claude Code has no zellij backend, so it never splits a zellij pane. No adoption work is
  needed. The pin in (a) is harmless there.
- § 3.1 does apply on Windows: a `claude -p` inside a zellij pane inherits `YMUX_PANE_ID` /
  `YMUX_PIPE_PATH`. Phase 1 does not walk the process tree on Windows (that needs a new dependency), so this gap
  remains there.
- A forced `teammateMode: tmux` on Windows fails outright (no pane backend, and `tmux` does
  not fall back). That is one more reason the pin is `in-process`, not `auto`.

## 6. Phased plan

| Phase | What | Where | Size |
|---|---|---|---|
| **1** ✅ PR #141 | (c): CLI `role` (Linux `/proc`, other unix `ps`; Windows not walked) with tests; non-main lifecycle hooks silent-acked (no brief, light, session or `context.inject`). Latch dropped, see (c) 3. Closes Y-2693. | `cli/src/agent_role.rs`, `cli/src/main.rs`; vault `cli.md` | done |
| **2** | (a): `setup-hooks` merges `teammateMode: "in-process"` when it is absent, dry-run aware, with a test. | `cli/src/hooks.rs`; `cli.md` | ½ day |
| **3** | (b) data: register SubagentStart/Stop and TeammateIdle (spec 1.9.0, CLI branches); `AppState.agent_trees`, `pane:agent-tree` event; Gate card agent chip. | hooks spec, CLI, `rpc_server.rs`; `backend-rpc.md`, `cli.md`, `BRIEF.md` | 2 days |
| **4** | (b) UI: children under the pane row in Activity → Sessions, sidebar count, open a subagent transcript. Coordinate with the Active-sessions folder-scope work. | `ActivityPanel.tsx`, sessions overview; `frontend-panes.md` | 2 days |
| **5** | Re-check after Claude Code bumps (the default mode, the field names) and decide on pane adoption if teams leave experimental. | — | — |

Phases 1 and 2 are independent. Phase 3 builds on Phase 1's `role`.

The live checks still open: `claude-hidden` on hide, and a subagent's tool hooks carrying
`agent_id` (2.1.339).
