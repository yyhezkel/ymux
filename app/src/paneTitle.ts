// BRIEF (commit 2): the pane display-label precedence, lifted out of
// PaneTabs so the tab strip, the Queue panel and the Briefing card cannot
// drift apart on what a pane is called. Pure.
import { collectPanes, describeConnection, type Connection, type LayoutNode } from "./types";

export type PaneNode = Extract<LayoutNode, { kind: "pane" }>;

export function paneLabel(
  pane: PaneNode,
  ctx: {
    workspaceName?: string;
    workspaceConnection?: Connection | null;
    /** The workspace name when the user set it (`name_is_user`). It beats
     *  Claude's `auto_title`; only a pane's own manual title beats it. */
    userName?: string;
  },
): string {
  return (
    pane.title
    ?? ctx.userName
    ?? pane.auto_title
    ?? ctx.workspaceName
    ?? (pane.connection
      ? describeConnection(pane.connection)
      : ctx.workspaceConnection
        ? describeConnection(ctx.workspaceConnection)
        : "—")
  );
}

/** `paneLabel`'s `userName`: the workspace name when the user set it AND the
 *  screen has one pane. With several panes each keeps its own title — one
 *  workspace name on every tab would hide which pane is which. */
export function userNameOf(w: {
  name: string;
  name_is_user?: boolean;
  layout: LayoutNode | null;
} | null | undefined): string | undefined {
  if (!w?.name_is_user || !w.layout) return undefined;
  return collectPanes(w.layout).length === 1 ? w.name : undefined;
}

// Phase 91: the display-name precedence for a multiplexer session, shared by
// the sessions strip, the active-sessions overview and "Open". `label` is
// the user's own name, `auto_name` the stable identity derived from the
// first prompt, `claude_title` the drifting conversation title.
export function sessionDisplay(s: {
  name: string;
  label?: string;
  auto_name?: string;
  claude_title?: string;
}): string {
  return s.label ?? s.auto_name ?? s.claude_title ?? s.name;
}
