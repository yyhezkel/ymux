// Run: node --experimental-strip-types --test src/naturalGrid.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { fontTraitsFromWidths, isProportionalWidths, pinKind, pinSlots, rowColumns, type BufferCell } from "./naturalGrid.ts";

/** Buffer cells for a string, one cell per code point, width 2 for the
 *  characters listed in `wide` (followed by xterm's empty width-0 cell). */
function cells(s: string, wide = ""): BufferCell[] {
  const out: BufferCell[] = [];
  for (const ch of s) {
    if (wide.includes(ch)) {
      out.push({ chars: ch, width: 2 }, { chars: "", width: 0 });
    } else {
      out.push({ chars: ch, width: 1 });
    }
  }
  return out;
}

test("proportional detection: equal advances are mono, Calibri-like are not", () => {
  // Consolas at 19px: every glyph ~10.45px.
  assert.equal(isProportionalWidths(104.5, 104.5), false);
  // Calibri at 19px: "iiiiiiiiii" ~43px, "WWWWWWWWWW" ~176px.
  assert.equal(isProportionalWidths(43, 176), true);
  // Sub-pixel noise on a mono font stays mono.
  assert.equal(isProportionalWidths(104.5, 104.9), false);
  // Nothing measured (no canvas, font not resolved): not proportional.
  assert.equal(isProportionalWidths(0, 0), false);
});

test("rowColumns: a wide emoji takes two columns and one text unit", () => {
  const { text, col } = rowColumns(cells("│✅ ok│", "✅"));
  assert.equal(text, "│✅ ok│");
  assert.deepEqual(col, [0, 1, 3, 4, 5, 6, 7]);
});

test("rowColumns: an empty cell paints a space", () => {
  const { text, col } = rowColumns([{ chars: "a", width: 1 }, { chars: "", width: 1 }, { chars: "b", width: 1 }]);
  assert.equal(text, "a b");
  assert.deepEqual(col, [0, 1, 2, 3]);
});

test("pinKind: borders, cells and prose", () => {
  assert.equal(pinKind("┌─────┬──────┐"), "border");
  assert.equal(pinKind("├─────┼──────┤"), "border");
  assert.equal(pinKind("|-----|:----:|"), "border");
  assert.equal(pinKind("╭─── Claude Code ───╮"), "border");
  assert.equal(pinKind("│ 1   │ dev-5-5 │"), "cells");
  assert.equal(pinKind("| a | b |"), "cells");
  assert.equal(pinKind("│ פרויקט │ מצב │"), "cells");
  assert.equal(pinKind("Plain prose: the quick brown fox — שלום עולם"), null);
  assert.equal(pinKind("a | b"), null);
  assert.equal(pinKind("   "), null);
  assert.equal(pinKind(""), null);
});

test("pinSlots: bars, cells with their padding trimmed, and the tail", () => {
  const row = "  │ 1   │ dev │ x";
  const { text, col } = rowColumns(cells(row));
  const slots = pinSlots(text, col);
  assert.ok(slots);
  assert.deepEqual(
    slots.map((s) => [s.kind, text.slice(s.from, s.to), text.slice(s.cStart, s.cEnd), s.col, s.cols]),
    [
      ["cell", "  ", "", 0, 2],
      ["bar", "│", "│", 2, 1],
      ["cell", " 1   ", "1", 3, 5],
      ["bar", "│", "│", 8, 1],
      ["cell", " dev ", "dev", 9, 5],
      ["bar", "│", "│", 14, 1],
      ["tail", " x", " x", 15, 2],
    ],
  );
});

test("pinSlots: a cell's width is its columns, not its text length", () => {
  const { text, col } = rowColumns(cells("│ ✅ done │ x │", "✅"));
  const slots = pinSlots(text, col);
  assert.ok(slots);
  const first = slots.find((s) => s.kind === "cell");
  assert.ok(first);
  assert.equal(first.to - first.from, 8); // " ✅ done " — 8 UTF-16 units
  assert.equal(first.cols, 9); // …and 9 columns: the ✅ is two
});

test("pinSlots: Hebrew-first cells are rtl, Latin-first ltr", () => {
  const { text, col } = rowColumns(cells("│ פרויקט │ ymux (אני) │ 42 │"));
  const slots = pinSlots(text, col);
  assert.ok(slots);
  const dirs = slots.filter((s) => s.kind === "cell").map((s) => s.dir);
  assert.deepEqual(dirs, ["rtl", "ltr", "ltr"]);
});

test("pinSlots: the columns tile the row with no gap", () => {
  const { text, col } = rowColumns(cells("│ סשן tmux │ ✅ │ idle │", "✅"));
  const slots = pinSlots(text, col);
  assert.ok(slots);
  let x = 0;
  for (const s of slots) {
    assert.equal(s.col, x);
    x += s.cols;
  }
  assert.equal(x, col[text.length]);
});

test("pinSlots: fewer than two bars, or a short column map, is not a table row", () => {
  assert.equal(pinSlots("a │ b", [0, 1, 2, 3, 4, 5]), null);
  assert.equal(pinSlots("│ a │", [0, 1]), null);
});

test("fontTraitsFromWidths: mono vs natural", () => {
  const heb = [300, 300, 300];
  const base = [280, 320, 310];
  assert.equal(fontTraitsFromWidths({ narrow: 104.5, wide: 104.5, heb, base }).mono, true);
  assert.equal(fontTraitsFromWidths({ narrow: 43, wide: 176, heb, base }).mono, false);
});

test("fontTraitsFromWidths: Hebrew is the family's own only when no fallback shows", () => {
  // Calibri-like: the same Hebrew width behind every generic, unlike them all.
  assert.equal(fontTraitsFromWidths({ narrow: 43, wide: 176, heb: [300, 300, 300], base: [280, 320, 310] }).hebrew, true);
  // Courier New: IS the monospace generic, still its own Hebrew (differs from serif).
  assert.equal(fontTraitsFromWidths({ narrow: 1, wide: 1, heb: [280, 280, 280], base: [280, 320, 310] }).hebrew, true);
  // No Hebrew: each generic's own face shows through.
  assert.equal(fontTraitsFromWidths({ narrow: 1, wide: 1, heb: [280, 320, 310], base: [280, 320, 310] }).hebrew, false);
  // Every generic falls back to one Hebrew face: indistinguishable, so no claim.
  assert.equal(fontTraitsFromWidths({ narrow: 1, wide: 1, heb: [290, 290, 290], base: [290, 290, 290] }).hebrew, false);
  // Nothing measured.
  assert.equal(fontTraitsFromWidths({ narrow: 0, wide: 0, heb: [], base: [] }).hebrew, false);
});
