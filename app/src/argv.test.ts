// Unit tests for the browser's claude-args tokenizer. Run:
//   cd app && node --experimental-strip-types --test src/argv.test.ts
// (Excluded from the app tsconfig -- node tests, not browser code.)
import { test } from "node:test";
import assert from "node:assert/strict";
import { CHIEF_SESSION_CMD, sessionProgram, splitArgs } from "./backend/web/argv.ts";

test("whitespace separates, runs collapse", () => {
  assert.deepEqual(splitArgs("  --model   opus  "), ["--model", "opus"]);
  assert.deepEqual(splitArgs(""), []);
});

test("quotes group and are dropped; empty quotes are an argument", () => {
  assert.deepEqual(splitArgs(`--append-system-prompt "be brief" ''`), ["--append-system-prompt", "be brief", ""]);
  assert.deepEqual(splitArgs(`a'b c'd`), ["ab cd"]);
});

test("chief is a fixed argv and never claude args", () => {
  assert.equal(CHIEF_SESSION_CMD, "ymux session chief");
  assert.deepEqual(sessionProgram("cmd", CHIEF_SESSION_CMD, "--resume x"), ["ymux", "session", "chief"]);
  assert.equal(sessionProgram("cmd", "ymux session chief --extra", ""), undefined);
  assert.equal(sessionProgram("cmd", "echo hi", ""), undefined);
  assert.deepEqual(sessionProgram("claude", "", "--resume x"), ["claude", "--resume", "x"]);
});

test("nothing is evaluated", () => {
  // These reach claude literally: the daemon runs an argv, not a shell.
  assert.deepEqual(splitArgs("$(id) `x` ~ *; rm -rf /"), ["$(id)", "`x`", "~", "*;", "rm", "-rf", "/"]);
});
