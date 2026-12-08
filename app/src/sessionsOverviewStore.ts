import type { SessionSummary } from "./types";

// What the Active sessions dialog keeps after it closes (2026-12-08: Yossi
// closed it, reopened it, and the summary he had just generated was gone).
//
// Summaries are keyed by MACHINE (the root workspace id) and session name: a
// session is a machine-wide thing, and the same machine can be opened from
// its header, a folder header, or the header toolbar button. They persist in
// localStorage so a restart keeps them too; `at` makes the age visible, and
// anything older than SUMMARY_TTL_MS is dropped on read.
//
// Rule #1: a summary is screen-derived. It is stored and rendered, never
// passed to `log.*`.

export interface StoredSummary {
  summary: SessionSummary;
  /** ms since epoch, when the summary landed. */
  at: number;
}
export type HostSummaries = Record<string, StoredSummary>;

const KEY_PREFIX = "ymux.sessions-overview.";
export const SUMMARY_TTL_MS = 7 * 24 * 3600 * 1000;

const STATUSES: ReadonlySet<string> = new Set(["idle", "working", "waiting_input", "error", "unknown"]);

const isStored = (v: unknown): v is StoredSummary => {
  if (typeof v !== "object" || v === null) return false;
  const o = v as { summary?: unknown; at?: unknown };
  if (typeof o.at !== "number" || typeof o.summary !== "object" || o.summary === null) return false;
  const s = o.summary as { name?: unknown; status?: unknown; summary?: unknown };
  return typeof s.name === "string" && typeof s.summary === "string" && typeof s.status === "string" && STATUSES.has(s.status);
};

export function loadHostSummaries(host: string, now = Date.now()): HostSummaries {
  try {
    const raw = localStorage.getItem(KEY_PREFIX + host);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return {};
    const out: HostSummaries = {};
    for (const [name, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (isStored(v) && now - v.at < SUMMARY_TTL_MS) out[name] = v;
    }
    return out;
  } catch {
    return {};
  }
}

export function saveHostSummaries(host: string, s: HostSummaries): void {
  try {
    if (Object.keys(s).length === 0) localStorage.removeItem(KEY_PREFIX + host);
    else localStorage.setItem(KEY_PREFIX + host, JSON.stringify(s));
  } catch {
    // Quota or a locked-down storage: the summaries still live for this run.
  }
}
