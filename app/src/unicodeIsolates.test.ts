// Unit tests for the isolate-aware V6 provider.
// Run: node --experimental-strip-types --test src/unicodeIsolates.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  BMP_COMBINING,
  BMP_EMOJI_WIDE,
  HIGH_EMOJI_WIDE,
  HIGH_COMBINING,
  ISOLATE_AWARE_UNICODE_VERSION,
  isBidiIsolate,
  isolateAwareV6,
} from "./unicodeIsolates.ts";

const props = (width: number, join: boolean) => (width << 1) | (join ? 1 : 0);

test("isBidiIsolate: exactly U+2066..2069", () => {
  // Range edges pin the override to the four isolates; widening it would change other glyphs.
  assert.equal(isBidiIsolate(0x2065), false);
  for (const cp of [0x2066, 0x2067, 0x2068, 0x2069]) assert.equal(isBidiIsolate(cp), true);
  assert.equal(isBidiIsolate(0x206a), false);
});

test("version key is the isolate-aware one", () => {
  // activeVersion lookup depends on this exact key.
  assert.equal(ISOLATE_AWARE_UNICODE_VERSION, "6-isolates");
  assert.equal(isolateAwareV6.version, "6-isolates");
});

test("wcwidth: isolates are 0, V6 spot checks unchanged", () => {
  // Isolate width 0 is the fix; neighbours must keep V6 widths.
  for (const cp of [0x2066, 0x2067, 0x2068, 0x2069]) assert.equal(isolateAwareV6.wcwidth(cp), 0);
  assert.equal(isolateAwareV6.wcwidth(0x41), 1);
  assert.equal(isolateAwareV6.wcwidth(0x05d0), 1);
  assert.equal(isolateAwareV6.wcwidth(0x4e00), 2);
  assert.equal(isolateAwareV6.wcwidth(0x1f), 0);
  assert.equal(isolateAwareV6.wcwidth(0x2065), 1);
  assert.equal(isolateAwareV6.wcwidth(0x2060), 0);
  assert.equal(isolateAwareV6.wcwidth(0x20000), 2);
  assert.equal(isolateAwareV6.wcwidth(0xe0001), 0);
  assert.equal(isolateAwareV6.wcwidth(0x1f600), 2); // emoji: wide since 2026-12-08
  assert.equal(isolateAwareV6.wcwidth(0x0591), 0); // Hebrew accent, combining
  assert.equal(isolateAwareV6.wcwidth(0x1100), 2); // Hangul Jamo, wide
  assert.equal(isolateAwareV6.wcwidth(0x206a), 0); // first code point past the override range
  assert.equal(isolateAwareV6.wcwidth(0xac00), 2); // Hangul syllable, wide
});

// Mirror of xterm UnicodeService.getStringCellWidth over the provider's charProperties.
const getStringCellWidth = (s: string): number => {
  let result = 0;
  let precedingInfo = 0;
  for (const ch of s) {
    const cp = ch.codePointAt(0) as number;
    const info = isolateAwareV6.charProperties(cp, precedingInfo);
    const w = (info >> 1) & 3;
    if (info & 1) result -= (precedingInfo >> 1) & 3;
    result += w;
    precedingInfo = info;
  }
  return result;
};

test("fold: FSI/PDI add no cells to a mixed Hebrew/Latin line", () => {
  // Core fix: isolates must not shift columns; a regression re-introduces the 1-cell-per-isolate drift.
  assert.equal(
    getStringCellWidth("שלום ⁨ABC⁩ 6:00 PM"),
    getStringCellWidth("שלום ABC 6:00 PM"),
  );
});

test("fold: leading combining mark is not joined", () => {
  // Failure path: nothing to join onto, so the mark keeps its own (zero) width and A is 1.
  assert.equal(getStringCellWidth("̀A"), 1);
});

test("charProperties: isolate joins preceding cell, keeps its width", () => {
  // Join even when preceding=0 (state reset after SGR) so the isolate takes no cell.
  assert.equal(isolateAwareV6.charProperties(0x2068, 0), props(0, true));
  assert.equal(isolateAwareV6.charProperties(0x2068, props(1, false)), props(1, true));
  assert.equal(isolateAwareV6.charProperties(0x2069, props(2, false)), props(2, true));
});

test("charProperties: ordinary chars follow V6", () => {
  // Non-isolates must be byte-identical to V6 behaviour.
  assert.equal(isolateAwareV6.charProperties(0x41, 0), props(1, false));
  assert.equal(isolateAwareV6.charProperties(0x4e00, props(1, false)), props(2, false));
  assert.equal(isolateAwareV6.charProperties(0x0300, props(1, false)), props(1, true));
  assert.equal(isolateAwareV6.charProperties(0x0300, props(2, false)), props(2, true));
});

test("charProperties: combining with preceding 0 does not join", () => {
  // Failure path: V6 only joins onto a real cell; the isolate override must not leak to combining marks.
  assert.equal(isolateAwareV6.charProperties(0x0300, 0), props(0, false));
  assert.equal(isolateAwareV6.charProperties(0x0300, props(0, true)), props(0, false));
});

test("drift: tables and non-isolate widths match xterm UnicodeV6.ts", () => {
  // Vendored copy must track the installed xterm; a bump that changes UnicodeV6.ts fails here.
  let src: string;
  try {
    src = readFileSync(new URL("../node_modules/@xterm/xterm/src/common/input/UnicodeV6.ts", import.meta.url), "utf8");
  } catch {
    return; // xterm source absent (no node_modules)
  }
  const parse = (name: string): number[][] => {
    const m = src.match(new RegExp(`const ${name} = (\\[[\\s\\S]*?\\n\\]);`));
    assert.ok(m, `${name} found in UnicodeV6.ts`);
    return JSON.parse(m[1].replace(/0x[0-9A-Fa-f]+/g, (h) => String(parseInt(h, 16))));
  };
  assert.deepEqual(BMP_COMBINING, parse("BMP_COMBINING"));
  assert.deepEqual(HIGH_COMBINING, parse("HIGH_COMBINING"));
});

test("emoji: ✅ and friends are two cells, like Claude Code and tmux count them", () => {
  // Yossi's tmux table, 2026-12-08: with ✅ at width 1 every bar after it
  // drifted a column left and stray marks appeared past the last column.
  assert.equal(isolateAwareV6.wcwidth(0x2705), 2); // ✅
  assert.equal(isolateAwareV6.wcwidth(0x274c), 2); // ❌
  assert.equal(isolateAwareV6.wcwidth(0x2b50), 2); // ⭐
  assert.equal(isolateAwareV6.wcwidth(0x1f680), 2); // 🚀
  assert.equal(isolateAwareV6.wcwidth(0x1f7e2), 2); // 🟢
  // A Claude table row: the emoji cell is padded for 2 cells, so the row
  // width must equal the border row's.
  assert.equal(getStringCellWidth("│ ✅    │"), getStringCellWidth("┌───────┐"));
});

test("emoji: text-presentation symbols and neighbours keep the V6 width", () => {
  // East Asian Width keeps these narrow; widening them would break shells.
  assert.equal(isolateAwareV6.wcwidth(0x2600), 1); // ☀
  assert.equal(isolateAwareV6.wcwidth(0x26a0), 1); // ⚠
  assert.equal(isolateAwareV6.wcwidth(0x2714), 1); // ✔
  assert.equal(isolateAwareV6.wcwidth(0x2502), 1); // │
  assert.equal(isolateAwareV6.wcwidth(0x2704), 1); // just below ✅
  assert.equal(isolateAwareV6.wcwidth(0x2706), 1); // just above ✅
  assert.equal(isolateAwareV6.wcwidth(0x1f321), 1); // 🌡 text default
});

test("emoji tables are sorted, non-overlapping ranges (bisearch needs it)", () => {
  for (const t of [BMP_EMOJI_WIDE, HIGH_EMOJI_WIDE]) {
    for (let i = 0; i < t.length; i++) {
      assert.ok(t[i][0] <= t[i][1], `range ${i} ordered`);
      if (i > 0) assert.ok(t[i - 1][1] < t[i][0], `range ${i} after ${i - 1}`);
    }
  }
});
