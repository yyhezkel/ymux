// Unit tests for notifSeen.ts. Run:
//   cd app && node --experimental-strip-types --test src/notifSeen.test.ts
// (Excluded from the app tsconfig -- node tests, not browser code.)
import { test } from "node:test";
import assert from "node:assert/strict";
import { notifIdsSeenByPane, type SeenNotif } from "./notifSeen.ts";

const items: SeenNotif[] = [
  { id: 1, workspace_id: "ws-a", pane_id: "p1" }, // hook, this pane
  { id: 2, workspace_id: null, pane_id: "p1" }, // OSC, this pane
  { id: 3, workspace_id: "ws-a", pane_id: "p2" }, // hook, other pane, same ws
  { id: 4, workspace_id: "ws-a", pane_id: null }, // workspace-level
  { id: 5, workspace_id: "ws-b", pane_id: null }, // other workspace
  { id: 6, workspace_id: "ws-b", pane_id: "p9" },
];

test("entering a pane reads its own and its workspace-level notifications", () => {
  assert.deepEqual(notifIdsSeenByPane(items, new Set(), "p1", "ws-a"), [1, 2, 4]);
});

test("another pane of the same workspace stays unread", () => {
  assert.ok(!notifIdsSeenByPane(items, new Set(), "p1", "ws-a").includes(3));
});

test("already-read ids are not returned, so nothing to write", () => {
  assert.deepEqual(notifIdsSeenByPane(items, new Set([1, 2, 4]), "p1", "ws-a"), []);
});

test("no workspace known: only the pane's own notifications", () => {
  assert.deepEqual(notifIdsSeenByPane(items, new Set(), "p1", null), [1, 2]);
});

test("a pane id never matches a notification without one", () => {
  assert.deepEqual(notifIdsSeenByPane(items, new Set(), "p-none", "ws-c"), []);
});
