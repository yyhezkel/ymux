// Run: node --experimental-strip-types --test src/fontFamily.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { cssFamilyName, quoteFamily, terminalFontGroups, MONO_FALLBACK, UI_FALLBACK } from "./fontFamily.ts";

// A tiny CSS font-family validator (CSS Fonts 4: a comma list of <string> or
// of identifier sequences). What the browser's parser does, for the cases
// that matter here: an unquoted name whose word starts with a digit is invalid.
const IDENT = /^-?[A-Za-z_\u0080-\uFFFF][\w\u0080-\uFFFF-]*$/;
function validFontFamily(v: string): boolean {
  const parts: string[] = [];
  let cur = "";
  let quote: string | null = null;
  for (let i = 0; i < v.length; i++) {
    const c = v[i];
    if (quote) {
      cur += c;
      if (c === "\\") { cur += v[++i] ?? ""; continue; }
      if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === "'") { quote = c; cur += c; continue; }
    if (c === ",") { parts.push(cur); cur = ""; continue; }
    cur += c;
  }
  if (quote) return false;
  parts.push(cur);
  return parts.every((p) => {
    const t = p.trim();
    if (t === "") return false;
    if (/^(["']).*\1$/s.test(t)) return true;
    return t.split(/\s+/).every((w) => IDENT.test(w));
  });
}

test("validator sanity: the shipped bug string is invalid CSS", () => {
  // Exactly what xterm received on Yossi's machine before the fix.
  assert.equal(validFontFamily(`Courier 10,12,15 (120), ${MONO_FALLBACK}`), false);
  assert.equal(validFontFamily(MONO_FALLBACK), true);
  assert.equal(validFontFamily(UI_FALLBACK), true);
});

test("a Windows bitmap face with commas and digits is quoted — valid CSS", () => {
  const v = quoteFamily("Courier 10,12,15 (120)");
  assert.equal(v, `"Courier 10,12,15 (120)", ${MONO_FALLBACK}`);
  assert.ok(validFontFamily(v));
});

test("every shape a picker or a hand edit can produce yields valid CSS", () => {
  for (const name of [
    "Cascadia Mono",
    "Consolas",
    "Courier 10,12,15 (120)",
    "Fixedsys",
    "Terminal 8x12",
    "123 Font",
    "Font\"Quote",
    "Back\\slash",
    "Segoe UI",
    "system-ui",
    "monospace",
    "   ",
    "",
    '"Cascadia Code", monospace',
  ]) {
    assert.ok(validFontFamily(quoteFamily(name)), `invalid for ${JSON.stringify(name)}: ${quoteFamily(name)}`);
  }
});

test("mono names get the mono fallback, others the UI fallback", () => {
  assert.ok(quoteFamily("JetBrains Mono").endsWith(MONO_FALLBACK));
  assert.ok(quoteFamily("Courier 10,12,15 (120)").endsWith(MONO_FALLBACK));
  assert.ok(quoteFamily("Segoe UI").endsWith(UI_FALLBACK));
});

test("generic keywords stay bare; empty yields just the fallback", () => {
  assert.equal(cssFamilyName("monospace"), "monospace");
  assert.equal(cssFamilyName("system-ui"), "system-ui");
  assert.equal(quoteFamily("system-ui"), `system-ui, ${UI_FALLBACK}`);
  assert.equal(quoteFamily(""), UI_FALLBACK);
  // The old code produced ", <fallback>" here — a leading comma, invalid.
  assert.ok(!quoteFamily("  ").startsWith(","));
});

test("a value with its own quotes is a hand-written list, kept as is", () => {
  assert.equal(quoteFamily('"Cascadia Code", monospace'), `"Cascadia Code", monospace, ${MONO_FALLBACK}`);
});

test("quotes and backslashes inside a name are escaped", () => {
  assert.equal(cssFamilyName('A"B'), '"A\\"B"');
  assert.equal(cssFamilyName("A\\B"), '"A\\\\B"');
});

test("terminal picker: proportional installed fonts are offered, mono list stays on top", () => {
  const lists = {
    mono: [{ name: "Cascadia Mono", installed: true }, { name: "JetBrains Mono", installed: false }],
    ui: [
      { name: "system-ui", installed: true },
      { name: "Calibri", installed: true },
      { name: "Rubik", installed: false },
      { name: "Noto Sans Hebrew", installed: true },
      { name: "cascadia mono", installed: true },
    ],
  };
  const g = terminalFontGroups(lists, "Calibri");
  assert.equal(g.current, null);
  assert.deepEqual(g.mono.map((f) => f.name), ["Cascadia Mono", "JetBrains Mono"]);
  assert.deepEqual(g.natural.map((f) => f.name), ["Calibri", "Noto Sans Hebrew"]);
});

test("terminal picker: a saved value no list has is still shown, never reset", () => {
  const lists = { mono: [{ name: "Consolas", installed: true }], ui: [] };
  assert.deepEqual(terminalFontGroups(lists, "Calibri").current, { name: "Calibri", installed: true });
  assert.equal(terminalFontGroups(lists, "consolas").current, null);
  assert.equal(terminalFontGroups(lists, "").current, null);
});
