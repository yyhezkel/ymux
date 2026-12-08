// Unit tests for the Context Rail model (Phase 105). Run:
//   cd app && node --experimental-strip-types --test src/contextModel.test.ts
// (Excluded from the app tsconfig -- node tests, not browser code.)
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  briefBadge,
  clampRailWidth,
  doneEntries,
  isClosed,
  isLongText,
  lastActivityMs,
  lastTurn,
  logIcon,
  needsYou,
  olderEntries,
  sentPrompt,
  sessionsForPane,
  PROMPT_PREVIEW_CHARS,
  RAIL_DEFAULT_W,
  RAIL_MAX_W,
  RAIL_MIN_W,
  type LogEntry,
  type SessionContext,
} from "./contextModel.ts";

const entry = (over: Partial<LogEntry> = {}): LogEntry => ({
  ts_ms: 1,
  kind: "turn",
  status: "working",
  task: null,
  delta: null,
  next: null,
  ask: null,
  rec: null,
  degraded: false,
  ...over,
});

const session = (over: Partial<SessionContext> = {}): SessionContext => ({
  schema: 1,
  session_id: "0b6e3a1c-4f2d",
  ws_id: "ws1",
  pane_id: "p1",
  cwd: null,
  first_prompt: null,
  first_prompt_ms: null,
  goal: null,
  done_when: null,
  log: [],
  version: 1,
  ...over,
});

test("clampRailWidth bounds and falls back", () => {
  assert.equal(clampRailWidth(10), RAIL_MIN_W);
  assert.equal(clampRailWidth(9999), RAIL_MAX_W);
  assert.equal(clampRailWidth(Number.NaN), RAIL_DEFAULT_W);
  assert.equal(clampRailWidth(300.4), 300);
});

test("lastTurn follows the latest turn, also after close", () => {
  const asked = session({
    log: [entry({ task: "a" }), entry({ task: "b", ask: "Ship?", rec: "Yes" })],
  });
  assert.equal(lastTurn(asked)?.task, "b");
  const closed = session({ log: [...asked.log, entry({ kind: "closed" })] });
  assert.equal(lastTurn(closed)?.task, "b");
});

test("needsYou: waiting / stuck / an ask, only while open", () => {
  assert.equal(needsYou(session({ log: [entry({ status: "waiting-for-you" })] })), true);
  assert.equal(needsYou(session({ log: [entry({ status: "stuck" })] })), true);
  assert.equal(needsYou(session({ log: [entry({ status: "done", ask: "Q" })] })), true);
  assert.equal(needsYou(session({ log: [entry({ status: "working" })] })), false);
  assert.equal(needsYou(session()), false);
  const closed = session({ log: [entry({ status: "stuck" }), entry({ kind: "closed" })] });
  assert.equal(needsYou(closed), false);
});

test("briefBadge: closed outranks the turn's status", () => {
  assert.equal(briefBadge(session()), null);
  assert.equal(briefBadge(session({ log: [entry({ status: "stuck" })] })), "stuck");
  assert.equal(briefBadge(session({ log: [entry({ status: "stuck" }), entry({ kind: "closed" })] })), "closed");
});

test("sentPrompt: persisted last prompt, else the Queue copy, else the first", () => {
  const s = session({ first_prompt: "build it", first_prompt_ms: 1, last_prompt: "ship it", last_prompt_ms: 9 });
  assert.deepEqual(sentPrompt(s, "x", 5), { text: "ship it", ms: 9, partial: false, original: "build it" });
  // An old record (no last_prompt): the Queue's clipped copy.
  const old = session({ first_prompt: "build it", first_prompt_ms: 1 });
  assert.deepEqual(sentPrompt(old, "fix the tests…", 5), {
    text: "fix the tests…",
    ms: 5,
    partial: true,
    original: "build it",
  });
  // The Queue copy is the start of the first prompt: show the first, whole.
  const long = "ש".repeat(300);
  assert.deepEqual(sentPrompt(session({ first_prompt: long }), `${"ש".repeat(160)}…`, 5), {
    text: long,
    ms: 5,
    partial: false,
    original: null,
  });
  assert.deepEqual(sentPrompt(old, null, null), { text: "build it", ms: 1, partial: false, original: null });
  assert.equal(sentPrompt(null, "  ", null), null);
  assert.equal(sentPrompt(null, "hi", 3)?.text, "hi");
});

test("isLongText: by code points or by lines", () => {
  assert.equal(isLongText("ש".repeat(PROMPT_PREVIEW_CHARS)), false);
  assert.equal(isLongText("ש".repeat(PROMPT_PREVIEW_CHARS + 1)), true);
  assert.equal(isLongText("a\nb\nc\nd\ne\nf"), true);
});

test("doneEntries: deltas + closed lines, newest first, degraded included", () => {
  const s = session({
    log: [
      entry({ ts_ms: 1, delta: "one" }),
      entry({ ts_ms: 2, delta: null }),
      entry({ ts_ms: 3, delta: "three", degraded: true }),
      entry({ ts_ms: 4, delta: "four" }),
      entry({ ts_ms: 5, kind: "closed" }),
    ],
  });
  assert.deepEqual(doneEntries(s, 3).map((e) => e.ts_ms), [5, 4, 3]);
  assert.deepEqual(doneEntries(s, null).map((e) => e.ts_ms), [5, 4, 3, 1]);
  assert.equal(s.log[0].ts_ms, 1, "input untouched");
});

test("olderEntries: the log minus the newest turn the card already shows", () => {
  const s = session({ log: [entry({ ts_ms: 1, delta: "one" }), entry({ ts_ms: 2, delta: "two" })] });
  assert.deepEqual(olderEntries(s).map((e) => e.ts_ms), [1]);
  // Closed: the closed line is newest, so every delta stays.
  const c = session({ log: [...s.log, entry({ ts_ms: 3, kind: "closed" })] });
  assert.deepEqual(olderEntries(c).map((e) => e.ts_ms), [3, 2, 1]);
  // Newest turn has no delta: nothing is hidden.
  const n = session({ log: [...s.log, entry({ ts_ms: 3, delta: null })] });
  assert.deepEqual(olderEntries(n).map((e) => e.ts_ms), [2, 1]);
});

test("logIcon: closed wins over status", () => {
  assert.equal(logIcon(entry({ status: "stuck" })), "⚠️");
  assert.equal(logIcon(entry({ kind: "closed", status: "stuck" })), "✅");
});

test("isClosed / lastActivityMs", () => {
  const s = session({ first_prompt_ms: 5, log: [entry({ ts_ms: 9, kind: "closed" })] });
  assert.equal(isClosed(s), true);
  assert.equal(lastActivityMs(s), 9);
  assert.equal(lastActivityMs(session({ first_prompt_ms: 5 })), 5);
  assert.equal(lastActivityMs(session({ first_prompt_ms: 5, last_prompt_ms: 12 })), 12);
});

test("sessionsForPane: only that pane, newest first", () => {
  const sessions = [
    session({ session_id: "old", pane_id: "p1", first_prompt_ms: 1 }),
    session({ session_id: "other", pane_id: "p2", first_prompt_ms: 9 }),
    session({ session_id: "new", pane_id: "p1", log: [entry({ ts_ms: 5 })] }),
  ];
  assert.deepEqual(sessionsForPane(sessions, "p1").map((s) => s.session_id), ["new", "old"]);
  assert.deepEqual(sessionsForPane(sessions, null), []);
  assert.deepEqual(sessionsForPane(sessions, "p9"), []);
  assert.equal(sessions[0].session_id, "old", "input untouched");
});
