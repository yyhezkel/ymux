import { createEffect, createMemo, createSignal, For, Show, on, onCleanup } from "solid-js";
import { backend } from "./backend";
import type { KillSessionOutcome, SessionSummary, TmuxSessionInfo } from "./types";
import { sessionDisplay } from "./paneTitle";
import { currentLanguage, t } from "./i18n";
import { IconClose, IconFolder, IconRefresh, IconTerminal } from "./icons";
import { pathKey } from "./diffModel";
import { createLogger } from "./logger";
import { overviewVerdict, type OverviewVerdict, type QueueRow, type QueueStatus } from "./queueModel";
import {
  loadHostSummaries,
  saveHostSummaries,
  type HostSummaries,
} from "./sessionsOverviewStore";

const log = createLogger("SESSIONS");

// Phase 90: the active-sessions overview ("סשנים פעילים"). Opened from a
// workspace's right-click menu; lists EVERY multiplexer session on that
// workspace's machine, grouped by directory, and then asks the machine's own
// `claude -p` for a one-line summary + status per session.
//
// Summaries are PULLED, never pushed (Yossi, 2026-09-02, PR #41 comment): every
// chunk is a real `claude -p` over captured screens and a machine holds many
// sessions the user does not care about, so selection is the cost control.
// The list renders instantly from multiplexer metadata; the user ticks rows
// (or a whole directory group) and presses "Summarize selected".
//
// 2026-12-08: closing the dialog no longer throws anything away. The
// component stays mounted (only its <Show> toggles), so the list, the
// selection and a running summarize survive a close; the summaries
// themselves are stored per machine (`sessionsOverviewStore.ts`) and survive
// a restart. A run keeps going while the dialog is closed and lands in the
// store of the machine it was started on, whichever one is open by then.
//
// BRIEF: a row whose session is mounted on a pane with a current Queue state
// shows that state, free and at once, and cannot be ticked (`overviewVerdict`).
// Only the other rows need the LLM. Its verdict stays in this window: the
// Queue never reads it.
//
// Rule #1: summaries are derived from screen content. They are rendered,
// never logged — `log.*` here only ever sees counts and error kinds.

/** Sessions whose summary is being generated right now. The run continues
 *  while the dialog is closed; App's header button badge reads this. */
export const [overviewInFlight, setOverviewInFlight] = createSignal(0);

/** Backend cap is 25 per call; 10 keeps the first summaries arriving sooner. */
const SUMMARY_CHUNK = 10;
/** Which existing pill colour a Queue status borrows. Colour only: the label
 *  stays the Queue's own word. */
const QUEUE_PILL: Record<QueueStatus, SessionSummary["status"]> = {
  "needs-input": "waiting_input",
  waiting: "waiting_input",
  stuck: "error",
  working: "working",
  done: "idle",
  ended: "idle",
};
/** Mirrors `validate_tmux_rename_target` in lib.rs. */
const RENAME_RE = /^[A-Za-z0-9_-]{1,64}$/;

interface Props {
  open: boolean;
  workspaceId?: string;
  workspaceName?: string;
  /** Root (machine) workspace of `workspaceId`: the key summaries are kept
   *  under, shared by every header on that machine. */
  hostId?: string;
  /** App's allPaneAgentRows(), the same rows the Queue reads. */
  paneRows: QueueRow[];
  /** Windows local workspace: zellij, which refuses rename (docs/ZELLIJ.md §1). */
  isZellij: boolean;
  onClose: () => void;
  /** Open the session on a screen of its own (a child workspace row in the
   *  tree, attached to it). App owns the flow; it needs the whole row for
   *  the display name and the directory. */
  onOpen: (s: TmuxSessionInfo) => Promise<void>;
  /** Resolves to what the backend achieved; `null` when the invoke threw. */
  onKill: (name: string) => Promise<KillSessionOutcome | null>;
  /** Throws with the backend's message on failure. */
  onRename: (oldName: string, newName: string) => Promise<void>;
  /** The folder this dialog was opened from (the header's cwd). Undefined on
   *  a machine header: then there is no folder view and no toggle. */
  scopePath?: string;
  /** `tmux_session` of every session row under that header. Those sessions
   *  are claimed by CHILD screens, so `owned` alone misses them. */
  scopeSessionNames: string[];
}

type Scope = "folder" | "server";

/** `path` is `root` or below it. Same normalization as the Diff pane. */
const isWithin = (path: string, root: string): boolean => {
  const a = pathKey(path);
  const r = pathKey(root);
  return a === r || a.startsWith(r.endsWith("/") ? r : `${r}/`);
};

type Group = { key: string | null; title: string; rows: TmuxSessionInfo[] };

// Phase 91: precedence lives in paneTitle.ts so the strip cannot drift.
const displayName = (s: TmuxSessionInfo): string => sessionDisplay(s);

const lastSegment = (path: string): string => {
  const trimmed = path.replace(/[\\/]+$/, "");
  const idx = Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\"));
  return idx >= 0 ? trimmed.slice(idx + 1) : trimmed;
};

const fmtAge = (unix: number): string => {
  if (!unix) return "—";
  const sec = Math.max(1, Math.floor(Date.now() / 1000 - unix));
  if (sec < 60) return `${sec}s`;
  if (sec < 3600) return `${Math.floor(sec / 60)}m`;
  if (sec < 86400) return `${Math.floor(sec / 3600)}h`;
  return `${Math.floor(sec / 86400)}d`;
};

export function SessionsOverviewWindow(p: Props) {
  const [rows, setRows] = createSignal<TmuxSessionInfo[]>([]);
  const [loading, setLoading] = createSignal(false);
  const [listError, setListError] = createSignal<string | null>(null);
  // The open machine's stored summaries (name → summary + when it landed).
  const [summaries, setSummaries] = createSignal<HostSummaries>({});
  // Which machine the running summarize belongs to (spinners show only there).
  const [runHost, setRunHost] = createSignal<string | null>(null);
  const [summarizing, setSummarizing] = createSignal(false);
  const [summaryError, setSummaryError] = createSignal<string | null>(null);
  // Row-level UI state, keyed by session name.
  const [killArmed, setKillArmed] = createSignal<string | null>(null);
  const [busy, setBusy] = createSignal<string | null>(null);
  const [renaming, setRenaming] = createSignal<string | null>(null);
  const [renameValue, setRenameValue] = createSignal("");
  const [renameError, setRenameError] = createSignal<string | null>(null);
  // Which rows the next "Summarize selected" covers, and which are in flight.
  const [selected, setSelected] = createSignal<Set<string>>(new Set<string>());
  const [inFlight, setInFlight] = createSignal<Set<string>>(new Set<string>());
  // "This folder" vs "Whole server". The backend annotates every row against
  // the header's cwd and never filters, so the toggle is a client-side view.
  const [scope, setScope] = createSignal<Scope>("server");
  const inFolder = (s: TmuxSessionInfo): boolean => {
    const root = p.scopePath;
    if (!root) return true;
    if (s.owned || s.in_cwd || p.scopeSessionNames.includes(s.name)) return true;
    // zellij reports no live cwd: the cwd recorded at claim time is the
    // only signal left. A live cwd outside the folder wins over it.
    return s.cwd == null && !!s.owner_cwd && isWithin(s.owner_cwd, root);
  };
  // Type-to-filter (2026-12-08): name, display name or folder, substring,
  // case-insensitive. Kept across a close like the rest of the view.
  const [filter, setFilter] = createSignal("");
  const matchesFilter = (s: TmuxSessionInfo): boolean => {
    const q = filter().trim().toLowerCase();
    if (!q) return true;
    return [s.name, displayName(s), s.cwd ?? "", s.owner_cwd ?? ""].some((v) => v.toLowerCase().includes(q));
  };
  const visibleRows = createMemo(() =>
    (p.scopePath && scope() === "folder" ? rows().filter(inFolder) : rows()).filter(matchesFilter),
  );
  const verdicts = createMemo(() => {
    const out = new Map<string, OverviewVerdict>();
    for (const s of rows()) out.set(s.name, overviewVerdict(s.exited ? undefined : s.pane_ids, p.paneRows));
    return out;
  });
  const queueVerdict = (s: TmuxSessionInfo) => {
    const v = verdicts().get(s.name);
    return v?.source === "queue" ? v : null;
  };
  let listReq = 0;
  let disarmTimer: ReturnType<typeof setTimeout> | undefined;

  const errText = (e: unknown): string => (typeof e === "string" ? e : String(e));

  // Results are keyed by machine + session name, so a run started here keeps
  // going after a close or a switch to another machine and still lands in
  // the right store. One run at a time, across machines.
  const summarize = async (names: string[], wsId: string, host: string) => {
    if (names.length === 0) return;
    setSummarizing(true);
    setSummaryError(null);
    setRunHost(host);
    setInFlight(new Set(names));
    setOverviewInFlight(names.length);
    try {
      for (let i = 0; i < names.length; i += SUMMARY_CHUNK) {
        const chunk = names.slice(i, i + SUMMARY_CHUNK);
        const out = await backend.call<SessionSummary[]>("sessions_overview_summarize", {
          workspaceId: wsId,
          names: chunk,
          lang: currentLanguage(),
        });
        const at = Date.now();
        const stored = { ...loadHostSummaries(host) };
        for (const s of out) stored[s.name] = { summary: s, at };
        saveHostSummaries(host, stored);
        if (p.hostId === host) setSummaries(stored);
        setInFlight((prev) => {
          const next = new Set(prev);
          for (const n of chunk) next.delete(n);
          return next;
        });
        setOverviewInFlight(inFlight().size);
      }
    } catch (e) {
      log.warn("sessions_overview_summarize failed", e);
      setSummaryError(errText(e));
    } finally {
      setSummarizing(false);
      setRunHost(null);
      setInFlight(new Set<string>());
      setOverviewInFlight(0);
    }
  };
  const isInFlight = (name: string) => runHost() === p.hostId && inFlight().has(name);

  // Only rows that can be captured (an EXITED zellij session has no running
  // server to read from) and that have no free summary already.
  const summarizable = (s: TmuxSessionInfo) => !s.exited && (queueVerdict(s)?.summaryTickable ?? true);
  // Through summarizable: a row can gain a current brief after it was ticked.
  const isSelected = (s: TmuxSessionInfo) => summarizable(s) && selected().has(s.name);
  const toggleSelected = (name: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  const setManySelected = (names: string[], on: boolean) =>
    setSelected((prev) => {
      const next = new Set(prev);
      for (const n of names) {
        if (on) next.add(n);
        else next.delete(n);
      }
      return next;
    });
  const selectableNames = () => visibleRows().filter(summarizable).map((s) => s.name);
  const allSelected = () => {
    const all = selectableNames();
    return all.length > 0 && all.every((n) => selected().has(n));
  };
  const selectedNames = () => selectableNames().filter((n) => selected().has(n));
  const summarizeSelected = () => {
    const names = selectedNames();
    const wsId = p.workspaceId;
    const host = p.hostId;
    if (names.length === 0 || summarizing() || !wsId || !host) return;
    void summarize(names, wsId, host);
  };

  const load = async () => {
    const wsId = p.workspaceId;
    if (!wsId) return;
    const id = ++listReq;
    setLoading(true);
    setListError(null);
    setKillArmed(null);
    setRenaming(null);
    try {
      const listOnce = () =>
        backend.call<TmuxSessionInfo[]>("pane_list_tmux_sessions", {
          workspaceId: wsId,
          projectPath: null,
        });
      let list = await listOnce();
      // An SSH machine nobody has connected to yet answers with an EMPTY list
      // ("could not ask"), not an error — the picker wants that, this dialog
      // does not: it said "no sessions" on a server with seven. So connect in
      // the background (the sessions-as-rows mirror does the same) and ask
      // again. A failed connect is shown as the error it is. Local machines
      // make `workspace_ensure_connected` a no-op.
      if (list.length === 0) {
        await backend.call("workspace_ensure_connected", { workspaceId: wsId });
        if (id !== listReq) return;
        list = await listOnce();
      }
      if (id !== listReq) return;
      // Open on the folder only when it has something to show — otherwise
      // the user gets an empty list and must find the toggle (PaneView rule).
      setScope(p.scopePath && list.some(inFolder) ? "folder" : "server");
      setRows(list);
      log.info(`listed ${list.length} sessions`);
      // Keep a selection and a summary only for rows that still exist; nothing
      // is summarized until the user asks.
      const live = new Set(list.map((s) => s.name));
      setSelected((prev) => new Set([...prev].filter((n) => live.has(n))));
      const host = p.hostId;
      if (host) {
        const stored = loadHostSummaries(host);
        const kept: HostSummaries = {};
        for (const [n, v] of Object.entries(stored)) if (live.has(n)) kept[n] = v;
        saveHostSummaries(host, kept);
        setSummaries(kept);
      }
    } catch (e) {
      if (id !== listReq) return;
      log.error("pane_list_tmux_sessions failed", e);
      setListError(errText(e));
      setRows([]);
    } finally {
      if (id === listReq) setLoading(false);
    }
  };

  const retrySummaries = () => summarizeSelected();

  // Another machine: its own stored summaries, a fresh list and selection.
  createEffect(
    on(
      () => p.hostId,
      (host) => {
        listReq++;
        setRows([]);
        setListError(null);
        setSelected(new Set<string>());
        setFilter("");
        setSummaries(host ? loadHostSummaries(host) : {});
      },
    ),
  );

  // Every open refreshes the list. A close only drops the transient row UI —
  // rows, selection and summaries stay for the next open.
  createEffect(
    on(
      () => [p.open, p.workspaceId] as const,
      ([open, wsId]) => {
        if (open && wsId) void load();
        if (!open) {
          listReq++;
          setLoading(false);
          clearTimeout(disarmTimer);
          setKillArmed(null);
          setRenaming(null);
        }
      },
    ),
  );

  // Esc closes — unless an inline rename is open (cancels it) or a filter is
  // typed (clears it).
  createEffect(() => {
    if (!p.open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      if (renaming()) setRenaming(null);
      else if (filter()) setFilter(""); // a filter clears before the dialog closes
      else p.onClose();
    };
    window.addEventListener("keydown", onKey, true);
    onCleanup(() => window.removeEventListener("keydown", onKey, true));
  });
  onCleanup(() => clearTimeout(disarmTimer));

  // Grouped by directory: the live tmux cwd first, else the cwd ymux recorded
  // when it claimed the session (the only key a zellij row can have). Rows we
  // cannot place go last under one "unknown folder" heading.
  const groups = createMemo<Group[]>(() => {
    const byKey = new Map<string | null, TmuxSessionInfo[]>();
    for (const s of visibleRows()) {
      const key = s.cwd ?? s.owner_cwd ?? null;
      const list = byKey.get(key) ?? [];
      list.push(s);
      byKey.set(key, list);
    }
    const out: Group[] = [];
    const keys = [...byKey.keys()].filter((k): k is string => k !== null).sort();
    for (const k of keys) out.push({ key: k, title: lastSegment(k), rows: byKey.get(k)! });
    const unknown = byKey.get(null);
    if (unknown) out.push({ key: null, title: t("sessions.unknownFolder"), rows: unknown });
    return out;
  });

  const armKill = (name: string) => {
    clearTimeout(disarmTimer);
    setKillArmed(name);
    disarmTimer = setTimeout(() => setKillArmed(null), 3000);
  };

  const doKill = async (s: TmuxSessionInfo) => {
    clearTimeout(disarmTimer);
    setKillArmed(null);
    setBusy(s.name);
    try {
      const out = await p.onKill(s.name);
      const gone =
        out !== null &&
        (out.result === "killed" || out.result === "already_gone" || out.result === "no_session");
      if (gone) {
        setRows((prev) => prev.filter((r) => r.name !== s.name));
      } else if (out?.result !== "attempted") {
        window.alert(t("sessions.killFailed", { name: displayName(s) }));
      }
    } finally {
      setBusy(null);
    }
  };

  const startRename = (s: TmuxSessionInfo) => {
    setRenameError(null);
    setRenameValue(s.name);
    setRenaming(s.name);
  };

  const commitRename = async (s: TmuxSessionInfo) => {
    const next = renameValue().trim();
    if (next === s.name) {
      setRenaming(null);
      return;
    }
    if (!RENAME_RE.test(next)) {
      setRenameError(t("sessions.renameInvalid"));
      return;
    }
    setBusy(s.name);
    try {
      await p.onRename(s.name, next);
      setRenaming(null);
      await load();
    } catch (e) {
      setRenameError(t("sessions.renameFailed", { error: errText(e) }));
    } finally {
      setBusy(null);
    }
  };

  const doOpen = async (s: TmuxSessionInfo) => {
    setBusy(s.name);
    try {
      await p.onOpen(s);
    } catch (e) {
      log.error("open session failed", e);
      window.alert(t("sessions.openFailed", { error: errText(e) }));
    } finally {
      setBusy(null);
    }
  };

  const statusOf = (s: TmuxSessionInfo): SessionSummary["status"] | null =>
    s.exited ? null : (summaries()[s.name]?.summary.status ?? null);

  // A row without a free summary shows the LLM's, if it was asked for one.
  const summaryOf = (s: TmuxSessionInfo): { text: string; dim: boolean } => {
    const v = queueVerdict(s);
    const llm = summaries()[s.name]?.summary.summary;
    if (llm && (!v || v.summaryTickable)) return { text: llm, dim: false };
    const h = v?.happening;
    if (!h) return { text: "", dim: false };
    return { text: h.kind === "prompt" ? t("queue.gotFromYou", { text: h.text }) : h.text, dim: h.dim };
  };

  return (
    <Show when={p.open}>
      <div class="modal-backdrop" onClick={p.onClose}>
        <div class="modal sessions-overview" onClick={(e) => e.stopPropagation()}>
          <div class="settings-head">
            <h3>{t("sessions.title", { workspace: p.workspaceName ?? "" })}</h3>
            <span class="sessions-head-note">
              <Show when={summarizing()}>
                <span class="sessions-spinner" aria-hidden="true" /> {t("sessions.summarizing")}
              </Show>
              <Show when={!summarizing() && summaryError()}>
                {t("sessions.summaryFailed", { error: summaryError()! })}{" "}
                <button class="sessions-link" onClick={retrySummaries}>
                  {t("sessions.retry")}
                </button>
              </Show>
              <Show when={!summarizing() && !summaryError() && selectableNames().length > 0 && selectedNames().length === 0}>
                {t("sessions.selectHint")}
              </Show>
            </span>
            <Show when={rows().length > 0}>
              <button
                class="sessions-head-btn"
                disabled={summarizing() || selectableNames().length === 0}
                onClick={() => setManySelected(selectableNames(), !allSelected())}
              >
                {allSelected() ? t("sessions.selectNone") : t("sessions.selectAll")}
              </button>
              <button
                class="sessions-head-btn primary"
                disabled={summarizing() || selectedNames().length === 0}
                onClick={summarizeSelected}
              >
                {t("sessions.summarizeSelected", { n: selectedNames().length })}
              </button>
            </Show>
            <button
              class="feed-x"
              title={t("sessions.refresh")}
              disabled={loading()}
              onClick={() => void load()}
            >
              <IconRefresh />
            </button>
            <button class="feed-x" title={t("common.close")} onClick={p.onClose}>
              <IconClose />
            </button>
          </div>

          <div class="sessions-body">
            <Show when={listError()}>
              <p class="sessions-empty">{t("sessions.listFailed", { error: listError()! })}</p>
            </Show>
            <Show when={!listError() && loading() && rows().length === 0}>
              <p class="sessions-empty">{t("sessions.loading")}</p>
            </Show>
            <Show when={!listError() && !loading() && rows().length === 0}>
              <p class="sessions-empty">{t("sessions.empty")}</p>
            </Show>
            <Show when={rows().length > 0}>
              <div class="sessions-scope">
                <input
                  class="nc-input nc-search sessions-filter"
                  type="search"
                  placeholder={t("connect.newConn.search")}
                  aria-label={t("sessions.filterLabel")}
                  title={t("sessions.filterLabel")}
                  spellcheck={false}
                  value={filter()}
                  onInput={(e) => setFilter(e.currentTarget.value)}
                />
                <Show when={p.scopePath}>
                <div class="nc-segmented nc-filter" role="tablist">
                  <button
                    role="tab"
                    aria-selected={scope() === "folder"}
                    class={`nc-seg ${scope() === "folder" ? "active" : ""}`}
                    onClick={() => setScope("folder")}
                  >
                    <IconFolder size={13} /> {t("connect.tmuxPick.scope.workspace")}
                  </button>
                  <button
                    role="tab"
                    aria-selected={scope() === "server"}
                    class={`nc-seg ${scope() === "server" ? "active" : ""}`}
                    onClick={() => setScope("server")}
                  >
                    <IconTerminal size={13} /> {t("connect.tmuxPick.scope.server")}
                  </button>
                </div>
                </Show>
                <span class="nc-muted">
                  {t("connect.tmuxPick.scope.count", {
                    shown: String(visibleRows().length),
                    total: String(rows().length),
                  })}
                </span>
              </div>
            </Show>
            <Show when={rows().length > 0 && visibleRows().length === 0}>
              <p class="sessions-empty">
                {filter().trim() ? t("sessions.noMatch") : t("connect.tmuxPick.scope.empty")}
              </p>
            </Show>
            <Show when={visibleRows().length > 0}>
              <table class="ins-an-table sessions-table">
                <thead>
                  <tr>
                    <th class="sessions-col-tick" />
                    <th>{t("sessions.col.name")}</th>
                    <th>{t("sessions.col.state")}</th>
                    <th>{t("sessions.col.windows")}</th>
                    <th>{t("sessions.col.age")}</th>
                    <th>{t("sessions.col.status")}</th>
                    <th class="sessions-col-summary">{t("sessions.col.summary")}</th>
                    <th>{t("sessions.col.actions")}</th>
                  </tr>
                </thead>
                <For each={groups()}>
                  {(g) => (
                    <tbody>
                      <tr class="sessions-group-head">
                        <td class="sessions-col-tick">
                          <input
                            type="checkbox"
                            title={t("sessions.selectGroup")}
                            disabled={summarizing() || !g.rows.some(summarizable)}
                            checked={g.rows.filter(summarizable).every(isSelected) && g.rows.some(summarizable)}
                            onChange={(e) =>
                              setManySelected(
                                g.rows.filter(summarizable).map((s) => s.name),
                                e.currentTarget.checked,
                              )
                            }
                          />
                        </td>
                        <td colSpan={7} title={g.key ?? undefined}>
                          <span class="sessions-group-title">{g.title}</span>
                          <Show when={g.key}>
                            <span class="sessions-group-path">{g.key}</span>
                          </Show>
                        </td>
                      </tr>
                      <For each={g.rows}>
                        {(s) => (
                          <tr classList={{ "sessions-row-busy": busy() === s.name, "sessions-row-selected": isSelected(s) }}>
                            <td class="sessions-col-tick">
                              <input
                                type="checkbox"
                                disabled={summarizing() || !summarizable(s)}
                                checked={isSelected(s)}
                                onChange={() => toggleSelected(s.name)}
                              />
                            </td>
                            <td class="sessions-col-name">
                              <Show
                                when={renaming() === s.name}
                                fallback={
                                  <>
                                    <div class="sessions-name" title={s.name}>
                                      {displayName(s)}
                                    </div>
                                    <Show when={displayName(s) !== s.name}>
                                      <div class="sessions-raw-name">{s.name}</div>
                                    </Show>
                                  </>
                                }
                              >
                                <input
                                  class="sessions-rename-input"
                                  value={renameValue()}
                                  placeholder={t("sessions.renamePlaceholder")}
                                  spellcheck={false}
                                  autofocus
                                  disabled={busy() === s.name}
                                  onInput={(e) => {
                                    setRenameValue(e.currentTarget.value);
                                    setRenameError(null);
                                  }}
                                  onKeyDown={(e) => {
                                    if (e.key === "Enter") {
                                      e.preventDefault();
                                      void commitRename(s);
                                    }
                                  }}
                                />
                                <Show when={renameError()}>
                                  <div class="sessions-rename-error">{renameError()}</div>
                                </Show>
                              </Show>
                            </td>
                            <td>
                              <span
                                class="nc-resume-badge"
                                classList={{ "sessions-badge-attached": s.attached }}
                              >
                                {s.exited
                                  ? t("sessions.state.exited")
                                  : s.attached
                                    ? t("sessions.state.attached")
                                    : t("sessions.state.detached")}
                              </span>
                            </td>
                            <td class="sessions-num">{s.windows}</td>
                            <td class="sessions-num" title={new Date(s.created * 1000).toLocaleString()}>
                              {fmtAge(s.last_attached || s.created)}
                            </td>
                            <td>
                              <Show
                                when={queueVerdict(s)}
                                fallback={
                                  <Show
                                    when={statusOf(s)}
                                    fallback={
                                      <Show
                                        when={isInFlight(s.name)}
                                        fallback={<span class="sessions-dash">—</span>}
                                      >
                                        <span class="sessions-spinner" aria-hidden="true" />
                                      </Show>
                                    }
                                  >
                                    {(st) => (
                                      <>
                                        <span class={`sessions-status ${st()}`}>
                                          {t(`sessions.status.${st()}`)}
                                        </span>
                                        <span
                                          class="sessions-source"
                                          title={new Date(summaries()[s.name]?.at ?? 0).toLocaleString()}
                                        >
                                          {t("sessions.status.fromScreen")} ·{" "}
                                          {fmtAge(Math.floor((summaries()[s.name]?.at ?? 0) / 1000))}
                                        </span>
                                      </>
                                    )}
                                  </Show>
                                }
                              >
                                {(v) => (
                                  <span class={`sessions-status ${QUEUE_PILL[v().status]}`}>
                                    {t(`queue.status.${v().status}`)}
                                  </span>
                                )}
                              </Show>
                            </td>
                            <td class="sessions-col-summary">
                              <span
                                class="sessions-summary"
                                classList={{ "queue-dim": summaryOf(s).dim }}
                                dir="auto"
                                title={summaryOf(s).text}
                              >
                                {summaryOf(s).text}
                              </span>
                            </td>
                            <td>
                              <span class="ports-row-actions sessions-actions">
                                <button
                                  class="primary"
                                  title={t("sessions.open.hint")}
                                  disabled={busy() === s.name}
                                  onClick={() => void doOpen(s)}
                                >
                                  {t("sessions.open")}
                                </button>
                                <Show when={renaming() === s.name} fallback={
                                  <button
                                    title={p.isZellij ? t("sessions.renameZellij") : t("sessions.rename.hint")}
                                    disabled={p.isZellij || busy() === s.name}
                                    onClick={() => startRename(s)}
                                  >
                                    {t("sessions.rename")}
                                  </button>
                                }>
                                  <button
                                    disabled={busy() === s.name}
                                    onClick={() => void commitRename(s)}
                                  >
                                    {t("common.save")}
                                  </button>
                                  <button
                                    disabled={busy() === s.name}
                                    onClick={() => setRenaming(null)}
                                  >
                                    {t("common.cancel")}
                                  </button>
                                </Show>
                                <button
                                  class="danger"
                                  classList={{ armed: killArmed() === s.name }}
                                  disabled={busy() === s.name}
                                  onClick={() =>
                                    killArmed() === s.name ? void doKill(s) : armKill(s.name)
                                  }
                                >
                                  {killArmed() === s.name
                                    ? t("sessions.killConfirm")
                                    : t("sessions.kill")}
                                </button>
                              </span>
                            </td>
                          </tr>
                        )}
                      </For>
                    </tbody>
                  )}
                </For>
              </table>
            </Show>
          </div>
        </div>
      </div>
    </Show>
  );
}
