# CONTEXT — per-session context and the Context Rail

BRIEF (`docs/BRIEF.md`) answers "who needs me right now". CONTEXT answers
"what is this session about, and where does it stand", and it keeps the answer
across restarts. Design history: `docs/DECISIONS.md` § 2026-10-05 — Phase 105.
Implementation notes: `docs/vault/backend-rpc.md` § Session context and
`docs/vault/frontend-shell.md` § ContextRail.

## The model

One record per **Claude Code session id** (`payload.session_id` on every hook):

```
SessionContext { session_id, ws_id, pane_id, cwd,
                 first_prompt (≤ 2000 chars), first_prompt_ms,
                 last_prompt (≤ 2000 chars)?, last_prompt_ms?,
                 goal?, done_when?,
                 log: [LogEntry] (≤ 200, oldest dropped first), version }
LogEntry       { ts_ms, kind: turn | closed, status,
                 task, delta, next, ask?, rec?, degraded }
```

- **First prompt.** Set from `UserPromptSubmit`'s `prompt`, **only while it is
  empty**. Later prompts never overwrite it. An app restart mid-session leaves it
  empty until the next new session.
- **Last prompt.** Every `UserPromptSubmit` overwrites `last_prompt` /
  `last_prompt_ms` (added 2026-12-08 for the rail's "What you sent"). So every
  prompt is now a write. A record from before the change has no `last_prompt`.
  Neither does the Go daemon's store. The rail then falls back to the Queue's
  in-memory copy (clipped to 160), and after that to the first prompt.
- **The log.** Every `Stop` appends one `turn` line built from the parsed
  `[ymux-brief]`. With no brief, the degraded brief is used (status `done`, delta =
  first line of the message, `degraded: true`). `SessionEnd` appends a `closed`
  line, with Claude Code's `reason` enum as its delta. A `SessionEnd` that names
  a session other than the pane's own is dropped first (`claude -p` outside a
  pane borrows the pane in `last.env`). **Nothing calls an LLM.**
  The log costs zero tokens.
- **Goal / Done when.** Come from the brief's sticky `goal:` / `done:` keys
  (`docs/BRIEF.md`). The *last non-empty* value wins, so the many briefs that
  omit them keep what an earlier one said.
- **Placement.** `ws_id` / `pane_id` / `cwd` follow the latest hook. `ws_id` is
  the *screen* workspace holding the pane (`find_workspace_for_pane` on the
  resolved pane). A value that is missing never erases a known one.
- `version` bumps on every write. Phase 105.C uses it.

## Persistence

`<config_dir>/context/sessions/<session_id>.json`:

- Written atomically (tmp + rename, Rule #7).
- The session id must match `[A-Za-z0-9_-]{1,128}`. Anything else is refused,
  so no path traversal.
- A file that fails to parse is **never overwritten**. That session is refused
  for the rest of the process and a warning is logged.
- At startup, files whose mtime is older than **30 days** are deleted. The
  remaining files are loaded into memory on a background thread.

This **reverses** BRIEF's "briefs live in memory only" for the per-session log.
`AppState.briefs`, which drives the Queue, is still in memory only.

## Events and commands

- `context:changed` `{ session_id, ws_id }`: emitted after every write.
- `session_context_list(ws_id) -> SessionContext[]`: one workspace's sessions,
  most recent activity first.
- `session_context_get(session_id) -> SessionContext | null`.

## The Context Rail

The rail is a docked column at the **inline-end** of the main layout: the third
`.app` grid column. It is on the right in LTR and on the left in RTL. It is not a
drawer: there is no backdrop and it never covers the panes.

- **Toggle:** Ctrl+Shift+K (`toggle_context_rail`, rebindable) or the palette
  entry "Context Rail: Toggle".
- **Collapsed:** a 36 px strip.
- **Width and collapsed state:** stored in `localStorage`. Each access is wrapped
  in try/catch.

The rail does **not** show the workspace intent. That stays on the Briefing card
(Ctrl+Alt+Q), and startup injection still uses it.

**Each window shows only its own context.** The rail follows the **focused pane**:
App's `activePaneId`, the same signal keyboard and focus routing use. Changing
focus changes the card. There is no list of the workspace's other sessions and
no strip for other workspaces. Both were in the first cut and were removed at
Yossi's call (DECISIONS 2026-10-05 follow-up).

The rail shows the focused pane's **current session**: the session with the
newest activity whose `pane_id` is the focused pane. It was redesigned on
2026-12-08, when Yossi called the one-line card "not readable, not usable".
**Nothing is clipped to one line.** Every value wraps and is its own bidi
paragraph (`dir="auto"` plus `unicode-bidi: plaintext`). Every label sits on its
own line above its value, so a Hebrew label never shares a line with an English
value.

Top to bottom:

1. **What you sent** (scrolls with the body): the latest prompt
   (`sentPrompt`: `last_prompt`, else the Queue's clipped copy, else the first
   prompt) with its age. A prompt over 280 characters or 5 lines is clamped to 5
   lines by CSS and gets "Show all". "▸ original prompt" opens the session's
   first prompt when it differs. When only the Queue's clipped copy exists, a
   hint says so.
2. **Progress log (N)**: **open** by default, under the prompt, filling the space above the card. It holds every ✔
   delta and ✅ closed line except the newest turn's delta, which the card
   already shows (`olderEntries`), newest first, with clock time. Degraded
   turns are dimmed. Collapsing it is remembered per session until the rail
   remounts.
3. **Earlier sessions in this pane (N)**: a toggle that lists the pane's older
   sessions, for example after a restarted `claude` or a `/clear`. Each one shows
   its prompt block and its brief card inline. The toggle resets when focus moves
   to another pane.
4. **The brief card, pinned** at the bottom of the rail, outside the scroll
   area (at most 62 % of the rail's height, scrolling on its own), so its place
   never moves. PR #133 moved it up under the prompt; Yossi's live test of main
   86e189eb asked for it back at the bottom, in a fixed place (2026-12-08). The
   gap above it is fine. It is built from the latest `turn` line:

   ```
   ● [status badge] [no brief]                         4m
   <task, bold, wrapped>
   ┃ WAITING FOR YOU                (waiting-for-you / stuck / an ask)
   ┃ <ask, prominent>
   ┃ RECOMMENDATION
   ┃ <rec>
   NEXT
   <next>
   WHAT CHANGED
   <delta>
   ───────────
   🎯 GOAL           (sticky)
   <goal>
   DONE WHEN
   <done_when>
   ```

   - The light is the pane's live traffic light (`AgentLight`). Without one, the
     latest turn's status icon is shown instead.
   - The badge is the turn's status (`briefBadge`): Working, Waiting for you,
     Stuck or Done. A closed session shows "Session closed".
   - `needsYou` (waiting-for-you, stuck, or an `ask`, while the session is open)
     gives the card an amber border and shows the ask + rec block.
   - A degraded turn (no `[ymux-brief]`) gets a "no brief" tag.
   - The goal is the sticky brief value only. It no longer falls back to the
     first prompt, which now sits at the top.
   - With no turn yet, the card says that a brief will appear after the first
     turn.

**Empty states.** Each is a one-line hint, never the whole workspace:
- No focused pane: "focus a pane".
- No session record for the pane: "no Claude session in this pane yet".

An agent pane on an older CLI, which has a live row but no record, still shows
that row.

The rail fetches `session_context_list(ws_id)` once per workspace and on
`context:changed`. Picking the focused pane's sessions out of that list is
client-side (`contextModel.sessionsForPane`), so moving focus costs no IPC.

## Privacy

Prompts and brief text are user content (Rule #1). They live in the session
files and the UI only. Log lines carry session ids, pane ids, counts and
versions. The files sit in the user's own config dir, next to `notes.json`.
Everything is rendered as plain text with `dir="auto"`.

## Injection back into the agent (Phase 105.C)

Claude Code's `SessionStart` hook is registered again (hook spec v1.7.0;
existing machines re-run `setup-hooks`). Its only job is
`ymux claude-hook session-start` → RPC `context.inject` → print
`{"hookSpecificOutput":{"hookEventName":"SessionStart","additionalContext":…}}`.
It never creates a feed card and never fires a toast.

| `source` | What the agent gets |
|---|---|
| `compact`, `resume` | The card's shape: `Goal: …`, `Done when: …`, `Now: [status] task`, `Next: …`, then `Recent progress (oldest → newest):` and the last 5 ✔ deltas (`- …`, `- session closed`), and last `Original request: <first prompt ≤ 400 chars>`. A missing field is omitted |
| `startup` | `Workspace goal: <intent>`, then `Other agent sessions in this workspace:` with one `- task — status` line per other OPEN session, most recent first, at most 8 |
| `clear`, anything else | no context |

All sources also get the fixed brief instructions, after the context and
outside the cap. See `docs/BRIEF.md` § How an agent learns the format.

Rules:

- Everything sits under a `[ymux-context]` header line.
- Each field is flattened to one line with control characters stripped.
- The total is capped at **1536 bytes**. When the text doesn't fit, the oldest
  log/sibling lines are dropped first, then the result is hard-clipped on a char
  boundary.
- Nothing to say and `inject_protocol` off → empty → the hook prints nothing.

The budget is **1000 ms** and the hook **fails open**: a missing app, a slow
tunnel or an error
means no context, never a stalled session start. The call costs 3 tunnel round
trips. Set `YMUX_CONTEXT_TIMEOUT_MS` (100–3000) on a remote that needs another
budget. `hook-debug.log` records each attempt at Info as
`session-start outcome=injected|empty|timed_out|error` with the phase timings.

**Off switch:** Settings → General → Briefing → *Inject context into sessions*
(`settings.brief.inject_context`, on by default).

**The Go daemon answers it too** (`server/internal/term/inject.go`, daemon
2.20.0), for sessions the browser created. The text is the same:
`server/internal/agent/testdata/injection.json` is read by the tests on both
sides. The daemon reads the off switch from its own settings document
(`web-settings.json`). Its context store is also its own, so a session the
desktop created has no record on the daemon and gets nothing when it is
resumed in the browser.

**Privacy:** the injected text is the user's own prompt and the agent's own
briefs, returned to that same agent or to an agent working in the same
workspace. Log lines record the source, the ids and the byte count only.
