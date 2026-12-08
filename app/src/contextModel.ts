// Phase 105: the pure model behind the Context Rail. Solid-free and
// i18n-free on purpose (same reasoning as queueModel.ts) so
// contextModel.test.ts runs under plain `node --test`.
//
// Since the 2026-12-08 redesign the rail shows "what you sent" on top and
// the latest brief as a card anchored at the bottom, values wrapped — no
// more one-line clipping (`oneLine` / `cardGoal` / `waitingText` are gone).
// Everything here picks WHAT to show; ContextRail.tsx lays it out.
//
// The wire types mirror `context_store.rs` (SessionContext / LogEntry) by
// hand — change both together.
import type { BriefStatus } from "./bindings/BriefStatus";

export type LogKind = "turn" | "closed";

export interface LogEntry {
  ts_ms: number;
  kind: LogKind;
  status: BriefStatus;
  task: string | null;
  delta: string | null;
  next: string | null;
  ask: string | null;
  rec: string | null;
  degraded: boolean;
}

export interface SessionContext {
  schema: number;
  session_id: string;
  ws_id: string | null;
  pane_id: string | null;
  cwd: string | null;
  first_prompt: string | null;
  first_prompt_ms: number | null;
  /** The user's latest prompt (≤ 2000 chars). Optional: records written
   *  before the rail redesign, and the Go daemon's store, lack it. */
  last_prompt?: string | null;
  last_prompt_ms?: number | null;
  /** Sticky: last non-empty `goal:` from a brief. */
  goal: string | null;
  /** Sticky: last non-empty `done:` from a brief. */
  done_when: string | null;
  log: LogEntry[];
  version: number;
}

export const RAIL_MIN_W = 260;
export const RAIL_MAX_W = 640;
export const RAIL_DEFAULT_W = 340;
export const RAIL_COLLAPSED_W = 36;

export function clampRailWidth(w: number): number {
  if (!Number.isFinite(w)) return RAIL_DEFAULT_W;
  return Math.min(RAIL_MAX_W, Math.max(RAIL_MIN_W, Math.round(w)));
}

/** The latest Turn entry — the source of the brief card. */
export function lastTurn(s: SessionContext): LogEntry | null {
  for (let i = s.log.length - 1; i >= 0; i--) {
    if (s.log[i].kind === "turn") return s.log[i];
  }
  return null;
}

/** The ✔ lines, newest first: every turn that reported a delta (degraded
 *  ones included — the UI dims them) and every closed line. `limit` null =
 *  all. Never mutates. */
export function doneEntries(s: SessionContext, limit: number | null): LogEntry[] {
  const out: LogEntry[] = [];
  for (let i = s.log.length - 1; i >= 0; i--) {
    const e = s.log[i];
    if (e.kind === "closed" || (e.delta && e.delta.trim() !== "")) {
      out.push(e);
      if (limit != null && out.length >= limit) break;
    }
  }
  return out;
}

export const LOG_STATUS_ICON: Record<BriefStatus, string> = {
  working: "🔄",
  "waiting-for-you": "⏸️",
  stuck: "⚠️",
  done: "💤",
};

export function logIcon(e: LogEntry): string {
  return e.kind === "closed" ? "✅" : LOG_STATUS_ICON[e.status];
}

export function isClosed(s: SessionContext): boolean {
  const last = s.log[s.log.length - 1];
  return last?.kind === "closed";
}

export function lastActivityMs(s: SessionContext): number {
  const last = s.log[s.log.length - 1]?.ts_ms ?? 0;
  return Math.max(last, s.first_prompt_ms ?? 0, s.last_prompt_ms ?? 0);
}

/** The sessions that ran in one pane, newest activity first: index 0 is
 *  the pane's current session (the one the rail shows), the rest are its
 *  earlier sessions (a restarted `claude`, a `/clear`). Never mutates. */
export function sessionsForPane(sessions: SessionContext[], paneId: string | null): SessionContext[] {
  if (!paneId) return [];
  return sessions
    .filter((s) => s.pane_id === paneId)
    .sort((a, b) => lastActivityMs(b) - lastActivityMs(a));
}

// ─── The redesigned rail (prompt on top, brief card anchored at the bottom) ──

/** A prompt shorter than this many characters and lines shows whole; a
 *  longer one is clamped by CSS and gets a "show all" toggle. */
export const PROMPT_PREVIEW_CHARS = 280;
export const PROMPT_PREVIEW_LINES = 5;

export interface SentPrompt {
  text: string;
  ms: number | null;
  /** True when this is the clipped in-memory copy (Queue state), not the
   *  persisted record — the full text is not available. */
  partial: boolean;
  /** The session's first prompt, when it differs from `text`. */
  original: string | null;
}

/** "What I sent": the session's latest prompt, else the Queue's in-memory
 *  copy (clipped to 160 by brief.rs), else the first prompt. */
export function sentPrompt(s: SessionContext | null, rowPrompt: string | null, rowPromptMs: number | null): SentPrompt | null {
  const first = s?.first_prompt?.trim() || null;
  const last = s?.last_prompt?.trim() || null;
  const row = rowPrompt?.trim() || null;
  let pick: { text: string; ms: number | null; partial: boolean } | null = null;
  if (last) {
    pick = { text: last, ms: s?.last_prompt_ms ?? null, partial: false };
  } else if (row) {
    // The Queue's copy is clipped to 160 + "…". When it is the start of
    // the first prompt, it IS the first prompt — show that, in full.
    const stem = row.endsWith("…") ? row.slice(0, -1) : row;
    pick = first && first.startsWith(stem)
      ? { text: first, ms: rowPromptMs, partial: false }
      : { text: row, ms: rowPromptMs, partial: row.endsWith("…") };
  } else if (first) {
    pick = { text: first, ms: s?.first_prompt_ms ?? null, partial: false };
  }
  if (!pick) return null;
  return { ...pick, original: first && first !== pick.text ? first : null };
}

/** Whether a prompt is long enough to need the clamp + toggle. */
export function isLongText(text: string): boolean {
  return [...text].length > PROMPT_PREVIEW_CHARS || text.split("\n").length > PROMPT_PREVIEW_LINES;
}

/** The badge on the brief card. `closed` outranks the turn's status. */
export type BriefBadge = BriefStatus | "closed";

export function briefBadge(s: SessionContext): BriefBadge | null {
  if (isClosed(s)) return "closed";
  return lastTurn(s)?.status ?? null;
}

/** The "waiting for you" block is prominent while the latest turn is
 *  waiting-for-you / stuck or asked something, and the session is open. */
export function needsYou(s: SessionContext): boolean {
  if (isClosed(s)) return false;
  const t = lastTurn(s);
  if (!t) return false;
  return t.status === "waiting-for-you" || t.status === "stuck" || !!t.ask;
}

/** The progress log under the card: every ✔ line except the newest turn's
 *  delta, which the card already shows. Newest first. */
export function olderEntries(s: SessionContext): LogEntry[] {
  const all = doneEntries(s, null);
  const t = lastTurn(s);
  return t && all[0] === t ? all.slice(1) : all;
}
