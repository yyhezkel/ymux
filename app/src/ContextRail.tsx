import { createEffect, createMemo, createSignal, For, on, onCleanup, onMount, Show } from "solid-js";
import { backend } from "./backend";
import { t } from "./i18n";
import { createLogger } from "./logger";
import type { Workspace } from "./types";
import { inQueue, type QueueRow } from "./queueModel";
import { QueueRowView, relAge } from "./QueueRow";
import { AgentLight } from "./AgentLight";
import {
  briefBadge,
  clampRailWidth,
  isClosed,
  isLongText,
  lastTurn,
  logIcon,
  needsYou,
  olderEntries,
  sentPrompt,
  sessionsForPane,
  RAIL_DEFAULT_W,
  type LogEntry,
  type SentPrompt,
  type SessionContext,
} from "./contextModel";

// Phase 105: the Context Rail — a docked column at the inline-end of the
// main layout (a third `.app` grid column, not a SideDrawer: no backdrop,
// it never covers the panes). It shows ONE thing: the context of the
// FOCUSED pane's Claude session (App's activePaneId). Since the 2026-12-08
// redesign ("not readable, not usable" — Yossi) it reads top to bottom:
//   1. What you sent — the latest prompt, wrapped, clamped with "show all";
//      the session's original prompt one toggle away.
//   2. The older progress log, OPEN by default (it fills the space between
//      the prompt and the card), then earlier sessions of the pane.
//   3. The brief card, PINNED at the bottom of the rail, outside the scroll:
//      task + status badge, a prominent "waiting for you" ask + rec, next,
//      what changed, sticky goal / done when. Labels sit ABOVE values
//      (never inline), so a Hebrew label never shares a line with an
//      English value. PR #133 moved it up under the prompt; Yossi's live
//      test of 86e189eb asked for it back at the bottom, in a place that
//      never moves (2026-12-08).
// Nothing is clipped to one line; values wrap. The workspace intent lives
// on the Briefing card only. Data: `session_context_list` for the
// workspace, filtered to the pane, refetched on `context:changed`. All
// agent/user text renders as plain text (Solid escapes it) with dir="auto".

const log = createLogger("CONTEXT");

const WIDTH_KEY = "ymux.contextRail.width";
const COLLAPSED_KEY = "ymux.contextRail.collapsed";

/** Per-machine rail prefs in localStorage. Storage can throw (private
 *  window, blocked site data) — fall back to defaults and keep going. */
export function loadRailPrefs(): { width: number; collapsed: boolean } {
  try {
    const w = Number(localStorage.getItem(WIDTH_KEY));
    const c = localStorage.getItem(COLLAPSED_KEY) === "1";
    return { width: w ? clampRailWidth(w) : RAIL_DEFAULT_W, collapsed: c };
  } catch {
    return { width: RAIL_DEFAULT_W, collapsed: false };
  }
}

export function saveRailPrefs(p: { width: number; collapsed: boolean }): void {
  try {
    localStorage.setItem(WIDTH_KEY, String(clampRailWidth(p.width)));
    localStorage.setItem(COLLAPSED_KEY, p.collapsed ? "1" : "0");
  } catch {
    // Not persisted this time; the rail still works.
  }
}

interface Props {
  ws: Workspace | null;
  /** The focused pane — App's `activePaneId`, the same signal keyboard
   *  and focus routing use. The rail follows it. */
  paneId: string | null;
  /** That pane's agent row (App's allPaneAgentRows), if it has one. */
  row: QueueRow | null;
  nowMs: number;
  collapsed: boolean;
  onToggleCollapsed: () => void;
  /** Live drag (no persistence) and drag end (persist). */
  onResize: (width: number) => void;
  onResizeEnd: () => void;
  width: number;
  onJumpPane: (paneId: string) => void;
}

export function ContextRail(p: Props) {
  const [sessions, setSessions] = createSignal<SessionContext[]>([]);
  const [error, setError] = createSignal<string | null>(null);
  const [showEarlier, setShowEarlier] = createSignal(false);
  // Expansion state lives here, keyed by "<session id>:<what>": a refetch
  // replaces every SessionContext object (and remounts its blocks), and a
  // new turn must not snap an expanded block shut.
  const [open, setOpen] = createSignal<ReadonlySet<string>>(new Set());
  const isOpen = (key: string) => open().has(key);
  const toggle = (key: string) =>
    setOpen((set) => {
      const next = new Set(set);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  const wsId = () => p.ws?.id ?? null;

  // One fetch per workspace; the focused pane is a client-side filter,
  // so switching focus inside a workspace costs no IPC.
  let fetchSeq = 0;
  const refetch = async () => {
    const id = wsId();
    const mine = ++fetchSeq;
    if (!id) {
      setSessions([]);
      return;
    }
    try {
      const list = await backend.call<SessionContext[]>("session_context_list", { wsId: id });
      if (mine !== fetchSeq) return; // a newer fetch (ws switch) won
      setSessions(list);
      setError(null);
    } catch (e) {
      if (mine !== fetchSeq) return;
      log.warn("session_context_list failed", e);
      setError(String(e));
    }
  };

  createEffect(on(wsId, () => void refetch()));
  // A different pane's earlier sessions start collapsed.
  createEffect(on(() => p.paneId, () => setShowEarlier(false), { defer: true }));

  onMount(() => {
    let un: (() => void) | null = null;
    let disposed = false;
    void backend.on<{ session_id: string; ws_id: string | null }>("context:changed", (e) => {
      if (e.payload.ws_id === wsId()) void refetch();
    }).then((f) => {
      if (disposed) f();
      else un = f;
    });
    onCleanup(() => {
      disposed = true;
      un?.();
    });
  });

  // [current, ...earlier] for the focused pane.
  const paneSessions = createMemo(() => sessionsForPane(sessions(), p.paneId));
  const current = () => paneSessions()[0] ?? null;
  const earlier = () => paneSessions().slice(1);
  // The live row's prompt only belongs to the CURRENT session.
  const sent = createMemo(() =>
    sentPrompt(current(), p.row?.brief?.last_prompt ?? null, p.row?.brief?.prompt_ms ?? null),
  );

  // Drag the inline-start edge. In RTL the rail sits on the left, so the
  // pointer delta flips sign.
  const startResize = (e: MouseEvent) => {
    e.preventDefault();
    const rtl = getComputedStyle(document.documentElement).direction === "rtl";
    const startX = e.clientX;
    const startW = p.width;
    const move = (ev: MouseEvent) => {
      const dx = ev.clientX - startX;
      p.onResize(clampRailWidth(rtl ? startW + dx : startW - dx));
    };
    const up = () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
      p.onResizeEnd();
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  };

  return (
    <aside
      class="context-rail"
      classList={{ "context-rail-collapsed": p.collapsed }}
      aria-label={t("context.title")}
    >
      <Show
        when={!p.collapsed}
        fallback={
          <button
            class="context-rail-strip"
            onClick={p.onToggleCollapsed}
            title={t("context.expand")}
            aria-label={t("context.expand")}
            aria-expanded="false"
          >
            <span aria-hidden="true">🧭</span>
          </button>
        }
      >
        <div
          class="context-rail-resizer"
          onMouseDown={startResize}
          title={t("context.resize")}
          role="separator"
          aria-orientation="vertical"
        />
        <div class="context-rail-head">
          <span class="context-rail-title">🧭 {t("context.title")}</span>
          <button
            class="side-drawer-btn"
            onClick={p.onToggleCollapsed}
            title={t("context.collapse")}
            aria-label={t("context.collapse")}
            aria-expanded="true"
          >
            ⇥
          </button>
        </div>

        <div class="context-rail-body">
          <Show when={!p.ws}>
            <div class="context-empty">{t("context.noWorkspace")}</div>
          </Show>

          <Show when={error()}>
            {(err) => <div class="context-error" dir="auto">{err()}</div>}
          </Show>

          <Show when={p.ws}>
            <Show
              when={p.paneId}
              fallback={<div class="context-empty">{t("context.noPane")}</div>}
            >
              <Show when={sent()}>
                {(sp) => (
                  <PromptBlock
                    sent={sp()}
                    keyBase={current()?.session_id ?? `pane:${p.paneId ?? ""}`}
                    nowMs={p.nowMs}
                    isOpen={isOpen}
                    toggle={toggle}
                  />
                )}
              </Show>
              <Show
                when={current()}
                fallback={
                  // No session record for this pane: an agent pane on an
                  // older CLI still gets its live row; anything else (a
                  // plain shell, a Diff / Files pane) gets the hint.
                  <Show
                    when={p.row && inQueue(p.row) ? p.row : null}
                    fallback={<div class="context-empty">{t("context.noSession")}</div>}
                  >
                    {(r) => (
                      <div class="context-card">
                        <QueueRowView row={r()} nowMs={p.nowMs} onClick={() => p.onJumpPane(r().paneId)} />
                      </div>
                    )}
                  </Show>
                }
              >
                {(s) => (
                  // Open by default: the key records a HIDE.
                  <ProgressLog
                    entries={olderEntries(s())}
                    open={!isOpen(`${s().session_id}:log-hidden`)}
                    onToggle={() => toggle(`${s().session_id}:log-hidden`)}
                  />
                )}
              </Show>
              <Show when={earlier().length > 0}>
                <button
                  class="context-link"
                  aria-expanded={showEarlier()}
                  onClick={() => setShowEarlier((v) => !v)}
                >
                  {showEarlier()
                    ? `▾ ${t("context.hideEarlier")}`
                    : `▸ ${t("context.showEarlier", { n: earlier().length })}`}
                </button>
                <Show when={showEarlier()}>
                  <For each={earlier()}>
                    {(s) => (
                      <div class="context-earlier">
                        <Show when={sentPrompt(s, null, null)}>
                          {(sp) => (
                            <PromptBlock
                              sent={sp()}
                              keyBase={s.session_id}
                              nowMs={p.nowMs}
                              isOpen={isOpen}
                              toggle={toggle}
                            />
                          )}
                        </Show>
                        <BriefCard s={s} row={null} nowMs={p.nowMs} />
                      </div>
                    )}
                  </For>
                </Show>
              </Show>
            </Show>
          </Show>
        </div>

        {/* The brief card, pinned to the bottom of the rail: a fixed place
            that does not move as the body above it grows or scrolls. */}
        <Show when={p.ws && p.paneId ? current() : null}>
          {(s) => (
            <div class="context-rail-foot">
              <BriefCard s={s()} row={p.row} nowMs={p.nowMs} />
            </div>
          )}
        </Show>
      </Show>
    </aside>
  );
}

/** Wall-clock time of a log line. */
function clock(ms: number): string {
  try {
    return new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  } catch {
    return "";
  }
}

/** "What you sent": the latest prompt, wrapped. A long one is clamped by
 *  CSS with a "show all" toggle; the original prompt is one toggle away. */
function PromptBlock(p: {
  sent: SentPrompt;
  keyBase: string;
  nowMs: number;
  isOpen: (key: string) => boolean;
  toggle: (key: string) => void;
}) {
  const fullKey = () => `${p.keyBase}:prompt`;
  const origKey = () => `${p.keyBase}:orig`;
  const long = () => isLongText(p.sent.text);
  const full = () => p.isOpen(fullKey());
  return (
    <section class="context-sent" aria-label={t("context.sent")}>
      <div class="context-section-head">
        <span class="context-label">{t("context.sent")}</span>
        <Show when={p.sent.ms}>
          {(ms) => <span class="context-age">{relAge(ms(), p.nowMs)}</span>}
        </Show>
      </div>
      <div
        class="context-sent-text"
        classList={{ "context-clamped": long() && !full() }}
        dir="auto"
      >
        {p.sent.text}
      </div>
      <Show when={p.sent.partial}>
        <div class="context-hint">{t("context.sent.partial")}</div>
      </Show>
      <div class="context-links">
        <Show when={long()}>
          <button class="context-link" aria-expanded={full()} onClick={() => p.toggle(fullKey())}>
            {full() ? `▾ ${t("context.sent.less")}` : `▸ ${t("context.sent.all")}`}
          </button>
        </Show>
        <Show when={p.sent.original}>
          <button
            class="context-link"
            aria-expanded={p.isOpen(origKey())}
            onClick={() => p.toggle(origKey())}
          >
            {p.isOpen(origKey()) ? "▾" : "▸"} {t("context.prompt.original")}
          </button>
        </Show>
      </div>
      <Show when={p.isOpen(origKey()) ? p.sent.original : null}>
        {(o) => <div class="context-prompt-text" dir="auto">{o()}</div>}
      </Show>
    </section>
  );
}

/** The older delta history, open by default. Values wrap. */
function ProgressLog(p: { entries: LogEntry[]; open: boolean; onToggle: () => void }) {
  return (
    <Show when={p.entries.length > 0}>
      <section class="context-history">
        <button class="context-link" aria-expanded={p.open} onClick={p.onToggle}>
          {p.open ? "▾" : "▸"} {t("context.history", { n: p.entries.length })}
        </button>
        <Show when={p.open}>
          <ol class="context-log">
            <For each={p.entries}>
              {(e) => (
                <li class="context-log-line" classList={{ "context-log-degraded": e.degraded }}>
                  <span class="context-log-icon" aria-hidden="true">{e.kind === "closed" ? "✅" : "✔"}</span>
                  <span class="context-log-text" dir="auto">
                    {e.kind === "closed" ? t("context.log.closed") : e.delta}
                  </span>
                  <span class="context-log-time">{clock(e.ts_ms)}</span>
                </li>
              )}
            </For>
          </ol>
        </Show>
      </section>
    </Show>
  );
}

/** One labelled value: the label on its own line, the value below it,
 *  wrapped, with its own bidi paragraph. */
function Field(p: { label: string; text: string; cls?: string }) {
  return (
    <div class={`brief-field ${p.cls ?? ""}`}>
      <div class="context-label">{p.label}</div>
      <div class="brief-value" dir="auto">{p.text}</div>
    </div>
  );
}

/** The latest `[ymux-brief]` as a readable card. */
function BriefCard(p: { s: SessionContext; row: QueueRow | null; nowMs: number }) {
  const turn = () => lastTurn(p.s);
  const badge = () => briefBadge(p.s);
  const closed = () => isClosed(p.s);
  const attention = () => needsYou(p.s);
  return (
    <section
      class="brief-card"
      classList={{
        "brief-card-needs": attention(),
        "brief-card-closed": closed(),
      }}
      aria-label={t("context.brief.label")}
    >
      <Show
        when={turn()}
        fallback={<div class="context-hint">{t("context.brief.none")}</div>}
      >
        {(tu) => (
          <>
            <div class="brief-head">
              <span class="brief-light">
                <Show
                  when={p.row?.light && !closed()}
                  fallback={<span aria-hidden="true">{closed() ? "✅" : logIcon(tu())}</span>}
                >
                  <AgentLight
                    light={p.row?.light ?? null}
                    waitingOnPermission={p.row?.waitingOnPermission ?? false}
                    stateSince={p.row?.stateSince ?? null}
                    nowMs={p.nowMs}
                  />
                </Show>
              </span>
              <Show when={badge()}>
                {(b) => <span class={`brief-badge brief-badge-${b()}`}>{t(`context.status.${b()}`)}</span>}
              </Show>
              <Show when={tu().degraded}>
                <span class="brief-tag" title={t("context.brief.degradedHint")}>{t("context.brief.degraded")}</span>
              </Show>
              <span class="context-age">{relAge(tu().ts_ms, p.nowMs)}</span>
            </div>
            <Show when={tu().task}>
              {(task) => <div class="brief-task" dir="auto">{task()}</div>}
            </Show>

            <Show when={attention() && (tu().ask || tu().rec)}>
              <div class="brief-ask" role="note">
                <div class="context-label">{t("context.label.waiting")}</div>
                <Show when={tu().ask}>
                  {(ask) => <div class="brief-ask-text" dir="auto">{ask()}</div>}
                </Show>
                <Show when={tu().rec}>
                  {(rec) => <Field label={t("context.label.rec")} text={rec()} cls="brief-rec" />}
                </Show>
              </div>
            </Show>

            <Show when={tu().next}>
              {(n) => <Field label={t("context.label.next")} text={n()} />}
            </Show>
            <Show when={tu().delta}>
              {(d) => <Field label={t("context.label.delta")} text={d()} />}
            </Show>
          </>
        )}
      </Show>

      <Show when={p.s.goal || p.s.done_when}>
        <div class="brief-goal">
          <Show when={p.s.goal}>
            {(g) => <Field label={`🎯 ${t("context.label.goal")}`} text={g()} />}
          </Show>
          <Show when={p.s.done_when}>
            {(d) => <Field label={t("context.label.doneWhen")} text={d()} />}
          </Show>
        </div>
      </Show>
    </section>
  );
}
