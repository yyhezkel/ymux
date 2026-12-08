// Unit tests for the Active sessions "This folder" rule. Run:
//   cd app && node --experimental-strip-types --test src/sessionScope.test.ts
// (Excluded from the app tsconfig -- node tests, not browser code.)
import { test } from "node:test";
import assert from "node:assert/strict";
import { inFolderScope, isWithin, sessionFolder, type ScopeRow } from "./sessionScope.ts";

const ROOT = "/home/runner/club";
const row = (over: Partial<ScopeRow>): ScopeRow => ({ name: "s", owned: false, in_cwd: false, ...over });

test("no folder means every row is in scope", () => {
  assert.equal(inFolderScope(row({ cwd: "/elsewhere" }), undefined, []), true);
});

test("club repro: session_path is ~, the pane runs in the project", () => {
  assert.equal(inFolderScope(row({ cwd: "/home/runner", pane_cwd: "/home/runner/club/web" }), ROOT, []), true);
});

test("Claude's cwd from session-meta places the row", () => {
  assert.equal(inFolderScope(row({ cwd: "/home/runner", claude_cwd: ROOT }), ROOT, []), true);
});

test("session_path itself is used (projectPath null leaves in_cwd false)", () => {
  assert.equal(inFolderScope(row({ cwd: `${ROOT}/sub` }), ROOT, []), true);
});

test("backend flags and child-screen names still count", () => {
  assert.equal(inFolderScope(row({ owned: true, cwd: "/tmp" }), ROOT, []), true);
  assert.equal(inFolderScope(row({ in_cwd: true }), ROOT, []), true);
  assert.equal(inFolderScope(row({ name: "dev-5-3", cwd: "/home/runner" }), ROOT, ["dev-5-3"]), true);
});

test("a row with every path outside the folder stays out", () => {
  assert.equal(
    inFolderScope(row({ cwd: "/home/runner", pane_cwd: "/home/runner/other", claude_cwd: "/home/runner" }), ROOT, []),
    false,
  );
});

test("no name-only fuzz: a session named like the folder is not enough", () => {
  assert.equal(inFolderScope(row({ name: "club", cwd: "/home/runner" }), ROOT, []), false);
});

test("sibling prefix is not inside", () => {
  assert.equal(isWithin("/home/runner/club2", ROOT), false);
  assert.equal(isWithin(ROOT, `${ROOT}/`), true);
});

test("owner_cwd only when there is no live cwd", () => {
  assert.equal(inFolderScope(row({ owner_cwd: ROOT }), ROOT, []), true);
  assert.equal(inFolderScope(row({ cwd: "/home/runner", owner_cwd: ROOT }), ROOT, []), false);
});

test("sessionFolder prefers where the session runs now", () => {
  assert.equal(sessionFolder(row({ cwd: "/home/runner", pane_cwd: ROOT, claude_cwd: "/x" })), ROOT);
  assert.equal(sessionFolder(row({ cwd: "/home/runner", claude_cwd: ROOT })), ROOT);
  assert.equal(sessionFolder(row({ owner_cwd: "/o" })), "/o");
  assert.equal(sessionFolder(row({})), null);
});
