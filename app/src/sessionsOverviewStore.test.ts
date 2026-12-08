// Unit tests for sessionsOverviewStore (Active sessions summaries kept per machine).
// Run: node --experimental-strip-types --test src/sessionsOverviewStore.test.ts
// (Excluded from the app tsconfig -- this is a node test, not browser code.)
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";

let store: Record<string, string> = {};
let failWrites = false;
(globalThis as unknown as { localStorage: unknown }).localStorage = {
  getItem: (k: string) => (k in store ? store[k] : null),
  setItem: (k: string, v: string) => {
    if (failWrites) throw new Error("QuotaExceededError");
    store[k] = v;
  },
  removeItem: (k: string) => {
    delete store[k];
  },
};

const { loadHostSummaries, saveHostSummaries, SUMMARY_TTL_MS } = await import("./sessionsOverviewStore.ts");

const KEY = "ymux.sessions-overview.host-a";
const sum = (name: string, at: number) => ({
  summary: { name, status: "working" as const, summary: `doing ${name}` },
  at,
});

beforeEach(() => {
  store = {};
  failWrites = false;
});

test("save then load round-trips per host", () => {
  const now = Date.now();
  saveHostSummaries("host-a", { s1: sum("s1", now) });
  assert.deepEqual(loadHostSummaries("host-a", now), { s1: sum("s1", now) });
  assert.deepEqual(loadHostSummaries("host-b", now), {});
});

test("entries older than the TTL are dropped on read", () => {
  const now = Date.now();
  saveHostSummaries("host-a", { old: sum("old", now - SUMMARY_TTL_MS - 1), fresh: sum("fresh", now) });
  assert.deepEqual(Object.keys(loadHostSummaries("host-a", now)), ["fresh"]);
});

test("malformed storage yields nothing, not a throw", () => {
  store[KEY] = "{not json";
  assert.deepEqual(loadHostSummaries("host-a"), {});
  store[KEY] = JSON.stringify({ x: { summary: { name: "x", status: "bogus", summary: "" }, at: Date.now() } });
  assert.deepEqual(loadHostSummaries("host-a"), {});
  store[KEY] = JSON.stringify([1, 2]);
  assert.deepEqual(loadHostSummaries("host-a"), {});
});

test("saving an empty map removes the key", () => {
  saveHostSummaries("host-a", { s1: sum("s1", Date.now()) });
  saveHostSummaries("host-a", {});
  assert.equal(KEY in store, false);
});

test("a failing write is swallowed", () => {
  failWrites = true;
  assert.doesNotThrow(() => saveHostSummaries("host-a", { s1: sum("s1", Date.now()) }));
});
