// Unified side-panel lifecycle (drawer → float → fullscreen). Each side
// panel (Activity, Monitor, Files, Diff; Browser joins later on its
// own native-webview track) shares one lifecycle: it opens docked as a
// side drawer, then can either float out into an in-app window or expand
// to fill the workspace like a maximized pane. This module owns only the
// small state vocabulary — a per-panel "surface" — that App.tsx drives.

// "activity" (2026-12-08) = Notifications + Queue + Active sessions as tabs
// of one panel (ActivityPanel.tsx); they used to be three panels.
export type PanelId = "activity" | "monitor" | "files" | "diff" | "tickets";

/** The Activity panel's tabs. */
export type ActivityTab = "notifications" | "queue" | "sessions";

const ACTIVITY_TAB_KEY = "ymux.activity.tab";
const isActivityTab = (v: unknown): v is ActivityTab =>
  v === "notifications" || v === "queue" || v === "sessions";

/** The tab the Activity panel showed last; Notifications on a first run. */
export function loadActivityTab(): ActivityTab {
  try {
    const v = localStorage.getItem(ACTIVITY_TAB_KEY);
    return isActivityTab(v) ? v : "notifications";
  } catch {
    return "notifications";
  }
}

export function saveActivityTab(tab: ActivityTab): void {
  try {
    localStorage.setItem(ACTIVITY_TAB_KEY, tab);
  } catch {
    // Storage full or blocked: the panel just forgets the tab.
  }
}

/** Where a panel currently lives. `closed` ⇒ not shown. */
export type Surface = "closed" | "drawer" | "float" | "fullscreen";

/** Sparse map of panel → surface. A missing key means "closed". */
export type PanelSurfaces = Partial<Record<PanelId, Surface>>;

/** Collapse every panel currently docked as a `drawer` except `keep`.
 *  Only one drawer may be open at a time (they share the inline-end dock
 *  + backdrop); `float` and `fullscreen` panels coexist freely. Pure —
 *  returns a new map. */
export function closeOtherDrawers(cur: PanelSurfaces, keep: PanelId): PanelSurfaces {
  const next: PanelSurfaces = { ...cur };
  for (const k of Object.keys(next) as PanelId[]) {
    if (k !== keep && next[k] === "drawer") next[k] = "closed";
  }
  return next;
}
