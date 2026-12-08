// Seeing a pane = reading its notifications (2026-12-08, Yossi's live test).
//
// A session row in the sidebar kept a "1" after he entered it. The count
// was the pane's "notified" mark, which only `focusPane` cleared (a mouse
// down in the pane), while entering a session from the sidebar sets the
// active pane through other paths. The notification's read flag, which the
// Activity badge counts, was never cleared by focus at all. App now runs one
// effect on the active pane: it clears the mark and marks as read what this
// returns.
//
// Pure and Solid-free so `npm test` can load it (notifSeen.test.ts).

/** The fields of a NotifItem (NotificationCenter.tsx) this needs. */
export interface SeenNotif {
  id: number;
  workspace_id: string | null;
  pane_id?: string | null;
}

/** Ids of the unread notifications that showing `paneId` (in workspace
 *  `wsId`) answers: those from that pane, plus workspace-level ones (no
 *  pane) from that workspace. Empty when nothing changes, so the caller can
 *  skip the write. */
export function notifIdsSeenByPane(
  items: readonly SeenNotif[],
  read: ReadonlySet<number>,
  paneId: string,
  wsId: string | null,
): number[] {
  const out: number[] = [];
  for (const n of items) {
    if (read.has(n.id)) continue;
    const fromPane = n.pane_id != null && n.pane_id === paneId;
    const fromWs = n.pane_id == null && wsId != null && n.workspace_id === wsId;
    if (fromPane || fromWs) out.push(n.id);
  }
  return out;
}
