import { For, Match, Show, Switch, onCleanup, onMount, type JSX } from "solid-js";
import { t } from "./i18n";
import { IconBell, IconBot, IconTerminal, type IconComponent } from "./icons";
import { PanelSurface } from "./PanelSurface";
import type { Geometry } from "./floatingWindow";
import type { ActivityTab, Surface } from "./panels";

// 2026-12-08 (Yossi: "one screen, at most add tabs there"): Notifications,
// the agent Queue and Active sessions used to be three header buttons and
// three surfaces. Now they are three tabs of ONE panel on the shared
// drawer → float → fullscreen lifecycle (PanelSurface).
//
// This file is chrome only: the tab strip, which body shows, and the
// combined badge's per-tab numbers. Every body and every action stays where
// it lived before — App passes the Notifications and Queue bodies as thunks,
// and the Sessions tab only hands App a host element that the always-mounted
// SessionsOverviewWindow portals into (its list, selection and running
// summarize must survive a tab switch and a surface change).

export interface ActivityCounts {
  /** Unread notifications. */
  notifications: number;
  /** Agent panes waiting for you or stuck. */
  queue: number;
  /** Sessions whose summary is being generated right now. */
  sessions: number;
}

interface Props {
  surface: Surface;
  tab: ActivityTab;
  onTab: (tab: ActivityTab) => void;
  counts: ActivityCounts;
  onClose: () => void;
  onDrawer: () => void;
  onFloat: () => void;
  onFullscreen: () => void;
  /** Header actions of the Notifications tab (mark all read, clear). */
  notificationActions: () => JSX.Element;
  notificationsBody: () => JSX.Element;
  queueBody: () => JSX.Element;
  /** Called with the Sessions tab's body element on mount and `null` on
   *  unmount (with the element, so a late cleanup cannot clear a newer host). */
  onSessionsHost: (el: HTMLElement | null, prev?: HTMLElement) => void;
}

const TABS: { id: ActivityTab; label: string; icon: IconComponent }[] = [
  { id: "notifications", label: "activity.tab.notifications", icon: IconBell },
  { id: "queue", label: "activity.tab.queue", icon: IconBot },
  { id: "sessions", label: "activity.tab.sessions", icon: IconTerminal },
];

/** The element SessionsOverviewWindow portals into. */
function SessionsHost(p: { onHost: Props["onSessionsHost"] }) {
  let el!: HTMLDivElement;
  onMount(() => p.onHost(el));
  onCleanup(() => p.onHost(null, el));
  return <div class="activity-sessions-host" ref={el} />;
}

export function ActivityPanel(p: Props) {
  return (
    <PanelSurface
      surface={p.surface}
      icon={<IconBell />}
      title={t("activity.title")}
      bodyClass="activity-body"
      drawerStorageKey="ymux.drawer-width.activity"
      drawerDefaultWidth={560}
      drawerMinWidth={340}
      floatStorageKey="ymux.panel-activity-geometry"
      floatDefault={{ x: 180, y: 80, w: 760, h: 660 } satisfies Geometry}
      floatMinW={360}
      floatMinH={360}
      onClose={p.onClose}
      onDrawer={p.onDrawer}
      onFloat={p.onFloat}
      onFullscreen={p.onFullscreen}
      headerActions={() => (
        <Show when={p.tab === "notifications"}>{p.notificationActions()}</Show>
      )}
      body={() => (
        <>
          <div class="activity-tabs" role="tablist">
            <For each={TABS}>
              {(tab) => (
                <button
                  role="tab"
                  aria-selected={p.tab === tab.id}
                  classList={{ active: p.tab === tab.id }}
                  onClick={() => p.onTab(tab.id)}
                >
                  {tab.icon({ size: 14 })}
                  <span>{t(tab.label)}</span>
                  <Show when={p.counts[tab.id] > 0}>
                    <span class="activity-tab-count">
                      {p.counts[tab.id] > 99 ? "99+" : p.counts[tab.id]}
                    </span>
                  </Show>
                </button>
              )}
            </For>
          </div>
          <Switch>
            <Match when={p.tab === "notifications"}>{p.notificationsBody()}</Match>
            <Match when={p.tab === "queue"}>
              <div class="queue-body">{p.queueBody()}</div>
            </Match>
            <Match when={p.tab === "sessions"}>
              <SessionsHost onHost={p.onSessionsHost} />
            </Match>
          </Switch>
        </>
      )}
    />
  );
}
