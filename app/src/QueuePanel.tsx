import { createSignal, For, Show } from "solid-js";
import { t } from "./i18n";
import { createLogger } from "./logger";
import { groupQueueRows, type QueueRow } from "./queueModel";
import { QueueRowView } from "./QueueRow";
import briefProtocol from "./brief-protocol.txt?raw";

// BRIEF: the Queue — every agent pane across every workspace, sorted by
// who needs the user. Grouped by workspace (the reference table's "CRM —
// 5" shape); all verdicts come from queueModel.ts, this file only paints.
// 2026-12-08: no longer a panel of its own. This is the Queue TAB's body
// inside ActivityPanel.tsx, which owns the drawer/float/fullscreen chrome.
//
// Deliberately dumb about data: App hands it the same rows the sidebar
// indicator derives from (allPaneAgentRows), so the two can't disagree.

interface Props {
  rows: QueueRow[];
  nowMs: number;
  onJump: (workspaceId: string, paneId: string) => void;
}

const log = createLogger("QUEUE");

// The adoption snippet — what the user pastes into a project's CLAUDE.md
// (or the agent's equivalent) so its agents actually write briefs.
// Deliberately English and verbatim: it is instructions FOR an agent, not
// UI copy, and it must match brief.rs's parser exactly. The same file is the
// block SessionStart injects (context_store.rs), so the two cannot drift.
export const BRIEF_SNIPPET = briefProtocol.trimEnd();

export function QueueBody(p: Props) {
  const groups = () => groupQueueRows(p.rows);
  const [copied, setCopied] = createSignal(false);

  const copySnippet = async () => {
    try {
      await navigator.clipboard.writeText(BRIEF_SNIPPET);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch (e) {
      log.warn("copy snippet failed", e);
    }
  };

  return (
    <Show
      when={groups().length > 0}
      fallback={
        <div class="queue-empty">
          <div class="queue-empty-title">{t("queue.empty.title")}</div>
          <div class="queue-empty-desc">{t("queue.empty.desc")}</div>
          <div class="queue-empty-hint">{t("queue.empty.snippetHint")}</div>
          <pre class="queue-snippet" dir="ltr">{BRIEF_SNIPPET}</pre>
          <button class="primary" onClick={() => void copySnippet()}>
            {copied() ? t("queue.copied") : t("queue.copy")}
          </button>
        </div>
      }
    >
      <For each={groups()}>
        {(g) => (
          <div class="queue-group">
            <div class="queue-group-head">
              <span class="queue-group-name" dir="auto">{g.wsName}</span>
              <span class="queue-group-count">{g.rows.length}</span>
              <Show when={g.attention > 0}>
                <span class="queue-group-attn" title={t("queue.attention")}>
                  {g.attention}
                </span>
              </Show>
            </div>
            <For each={g.rows}>
              {(r) => (
                <QueueRowView
                  row={r}
                  nowMs={p.nowMs}
                  onClick={() => p.onJump(r.wsId, r.paneId)}
                />
              )}
            </For>
          </div>
        )}
      </For>
    </Show>
  );
}
