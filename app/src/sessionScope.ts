// "This folder" for the Active sessions overview (2026-12-06, widened
// 2026-12-08). Pure, so the node tests can drive it.
//
// The overview lists with `projectPath: null`, so the backend's `in_cwd` is
// never set there; this decides on the client. Yossi's live repro (workspace
// "club"): every session showed under `/home/runner` and "This folder" said
// 0 of 35, because tmux's `session_path` is where a session STARTED (`~`)
// and that was the only path the old rule read. A row now belongs to the
// folder when ANY exact path ties it there — never on a name alone:
//
//   - `owned` / `in_cwd` from the backend, or a name claimed by a child
//     screen of the header (`scopeSessionNames`, an exact match);
//   - `pane_cwd`: tmux's active pane cwd, where the shell is now;
//   - `claude_cwd`: the Claude session's cwd from session-meta (hook payload);
//   - `cwd`: tmux's `session_path`;
//   - `owner_cwd` (claim-time snapshot), only when there is no live `cwd`
//     at all — a live cwd outside the folder wins over a stale claim.
//
// A path outside the folder never excludes a row another signal placed.

import type { TmuxSessionInfo } from "./types";
import { pathKey } from "./diffModel.ts";

/** `path` is `root` or below it. Same normalization as the Diff pane. */
export function isWithin(path: string, root: string): boolean {
  const a = pathKey(path);
  const r = pathKey(root);
  return a === r || a.startsWith(r.endsWith("/") ? r : `${r}/`);
}

export type ScopeRow = Pick<
  TmuxSessionInfo,
  "name" | "owned" | "in_cwd" | "cwd" | "owner_cwd" | "pane_cwd" | "claude_cwd"
>;

export function inFolderScope(s: ScopeRow, root: string | undefined, scopeSessionNames: readonly string[]): boolean {
  if (!root) return true;
  if (s.owned || s.in_cwd || scopeSessionNames.includes(s.name)) return true;
  for (const p of [s.pane_cwd, s.claude_cwd, s.cwd]) {
    if (p && isWithin(p, root)) return true;
  }
  return s.cwd == null && !!s.owner_cwd && isWithin(s.owner_cwd, root);
}

/** The folder a row is grouped under: where it actually runs first, then
 *  where it started, then the claim-time cwd. `null` = unknown. */
export function sessionFolder(s: ScopeRow): string | null {
  return s.pane_cwd ?? s.claude_cwd ?? s.cwd ?? s.owner_cwd ?? null;
}
