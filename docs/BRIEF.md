# BRIEF — agent briefs, the Queue, and the Briefing card

ymux runs many agent sessions in parallel (local, zellij, remote tmux). BRIEF is
the layer that answers **"who needs me right now, and what for"** without
scanning panes by eye. Design history: `docs/DECISIONS.md` § 2026-09-01;
implementation notes: `docs/vault/backend-rpc.md` § Briefs,
`docs/vault/frontend-shell.md`, `docs/vault/frontend-panes.md` § QueuePanel.

## The wire format

A cooperating agent ends **every final answer** with a plain-text block, as the
last lines of the message:

```
[ymux-brief]
task: the task in a few words
status: working | waiting-for-you | stuck | done
ask: one closed question — only when you need my decision
rec: your recommendation for that question, in one sentence
next: the immediate next step
delta: what changed since your previous brief
goal: the session's overall goal, one imperative line
done: when this session counts as done, one line
```

Every value is ≤ 80 chars, imperative, and one line. The brief is read at a
glance by someone who did not see the turn, so (2026-12-08, after Yossi could
not act on "ask: Close #180 as already applied on main?"):

- `ask` names the thing, not only its number: "Merge PR #180 (35-package deps
  bump)?".
- `rec` states what the recommended answer costs.
- `task` tracks the current question, not the session's original task.
- No commit SHAs and no internal jargon.

`goal` and `done` are **sticky** (added in the Phase 105 follow-up). Write them
in the first brief, and again only when they change. The per-session context
store keeps the last non-empty value, and the Context Rail shows them as 🎯 and
*Done when*. `done when`, `done-when` and `done_when` are accepted as aliases of
`done`.

Rules the desktop parser enforces / tolerates:

- The marker is a whole line, matched case-insensitively; the **last**
  occurrence in the message wins, so quoting the format mid-answer is safe.
- Keys are ASCII, split on the first `:` — values may be fully Hebrew/Arabic.
- Markdown decoration (`- `, `> `, `**bold**`, code fences) is stripped;
  unknown keys are ignored; every field is clipped to ~200 chars.
- `status` accepts the aliases `waiting` and `blocked`; missing → `done`.
- `ask` should never appear without `rec` — a question with no recommendation
  dumps the work back on the user.

**Language of the values.** Settings → General → Briefing → *Brief language*
(`settings.brief.values_lang`: `auto`, the default, or `he` / `en`). The setting
works at the source. `context.inject` adds one line after the protocol block
(`context_store::lang_rule`) that tells the agent to write every VALUE in that
language and to keep the keys and the `status` words in English, exactly as
written. `auto` follows the app's UI language (`settings.i18n.language`, via
`context_store::effective_brief_lang`; rules exist for he / en / ar / ru, any
other UI language adds nothing). Until 2026-12-08 `auto` added nothing, and an
agent then copied the English protocol text, so a Hebrew UI got English briefs.

The rule is only sent at SessionStart (`startup`, `resume`, `clear`, `compact`),
so a running session keeps the language it was taught until its next `/clear`,
`/compact` or restart. It applies only while *Teach sessions the brief format* is
on, and only to sessions whose hook reaches the desktop (see Limits below).

No block? The desktop synthesizes a **degraded** brief (status `done`, delta =
first line of the message) and never invents an `ask`.

## How it travels

The Claude Code Stop hook already pushes its full payload — including
`last_assistant_message` — through the ymux CLI to the desktop. The brief is
parsed **desktop-side** out of that field: no CLI changes, and agents on remote
machines with older CLIs keep working. `UserPromptSubmit` contributes the
user's last prompt (clipped, in-memory, UI-only) so a running session's queue
row can say "got from you: …". `SessionEnd` keeps the brief and marks the
session ✅ closed.

## The surfaces

- **Activity panel** (2026-12-08) — the Queue, Notifications and Active
  sessions are three tabs of one panel behind one header button, whose badge
  adds unread notifications, waiting/stuck agents and summaries in flight. The
  panel reopens on its last tab; Ctrl+Shift+Q and every palette entry open it
  on their own tab.
- **Queue tab** (Ctrl+Shift+Q, palette "Queue: Open") — every agent pane,
  grouped by workspace with counts, sorted by who needs you: blocked/stuck →
  waiting-for-you → done/closed → running. Live hook state always outranks a
  brief for placement. Its empty state carries a copy-paste CLAUDE.md snippet.
  That snippet is the fallback. The adoption path is the SessionStart injection
  below.
- **Briefing card** (Ctrl+Alt+Q, palette "Briefing: Show") — on entering a
  workspace: the 🎯 intent one-liner (stored on the workspace, schema v3) plus
  that workspace's brief rows. The automatic triggers — return-after-absence
  and idle-return — are **opt-in** under Settings → General → Briefing card;
  the shortcut always works.
- **Sidebar** — a workspace holding a stuck/waiting pane carries the existing
  attention dot at a middle intensity (blocking permission > brief > activity).

- **Active sessions tab** — a session mounted on a connected pane with a
  current Queue state shows that status and text, free, on open. Other sessions
  stay tickable for the on-demand LLM read, labelled "read from screen". The LLM
  verdict never feeds the Queue. Details: `docs/vault/frontend-panes.md`.

- **Context Rail** (Ctrl+Shift+K, Phase 105) — every brief also lands, one
  line per turn, in its Claude session's persisted log, next to the session's
  first and latest prompts. The latest brief is shown as a card anchored at the
  bottom of the rail, under "What you sent". See `docs/CONTEXT.md`.

## How an agent learns the format

`context.inject` appends the fixed instructions to its answer on every
SessionStart source (`startup`, `resume`, `clear`, `compact`), also when there
is no context to send. The block is outside the context's 1536-byte cap. The
text is `app/src/brief-protocol.txt`, which is also the Queue's snippet, so the
two cannot drift.

**Off switch:** Settings → General → Briefing → *Teach sessions the brief
format* (`settings.brief.inject_protocol`, on by default). It is separate from
`inject_context`.

**Limits:** the Go daemon answers `context.inject` with context only, never the
protocol block or the language rule (`server/internal/term/inject.go`), so a
session the browser created does not learn the format. A session on a remote
SSH workspace dials the *desktop* through the reverse tunnel
(`YMUX_SOCKET_ADDR`, `docs/vault/cli.md` § Transport selection) and does get
both. The hook fails open at its budget (1000 ms, `YMUX_CONTEXT_TIMEOUT_MS`).

## Privacy

Rule #1 applies throughout: brief text, intents and prompts never reach a log
line — log lines carry pane ids, lengths and flags. The Queue's per-pane state
(`AppState.briefs`) stays in memory; since Phase 105 the per-SESSION log of
briefs and the session's first prompt are persisted under
`<config_dir>/context/sessions/` (30-day retention) — `docs/CONTEXT.md`.
Briefs are treated as untrusted display data and rendered as plain text.
