// Natural-width terminal fonts (2026-12-08). Pure, zero imports, unit-tested
// (naturalGrid.test.ts); the DOM half is `pinNaturalRow` in terminalInstance.ts.
//
// Why this exists. A character grid needs every glyph to be one cell wide.
// xterm gets there by MEASURING the font and padding each glyph with
// letter-spacing up to the widest one. For a monospace font that padding is
// zero. For a proportional font (Calibri, Rubik, Assistant, Alef, Noto Sans
// Hebrew…) it is huge: the cell becomes as wide as "W" and every "i" floats in
// it, so the terminal reads "B a c k g r o u n d". Yossi's terminal looked the
// way he liked before #139 only by accident: an invalid font-family made xterm
// measure Consolas while the rows painted Calibri, so the text kept its own
// widths — and every table bar drifted.
//
// Natural mode makes that look deliberate and keeps the tables:
//   - xterm measures and lays out its grid in the monospace stack;
//   - the rows paint in the chosen proportional font with letter-spacing 0,
//     so prose keeps the font's own widths (it does not sit on the grid);
//   - TABLE rows are pinned back onto the grid: border rows paint in the
//     monospace stack (they are all box-drawing), and on a content row every
//     bar is a one-cell box and every cell a box exactly as wide as the
//     columns the program gave it, its text at natural width inside —
//     Hebrew right-aligned, Latin left-aligned, clipped with an ellipsis
//     when the natural text is wider than the cell.
// A proportional font cannot be both natural-width and on a character grid;
// only the table cells are pinned. Prose rows do not line up with the
// grid, so the selection highlight and a TUI's column addressing do not
// line up with their text.

/** True when the widths of the same number of "i" and "W" differ by more
 *  than 5% — a proportional font. Monospace fonts measure them equal. */
export function isProportionalWidths(narrow: number, wide: number): boolean {
  if (!(narrow > 0) || !(wide > 0)) return false;
  return Math.abs(wide - narrow) > Math.max(wide, narrow) * 0.05;
}

/** One buffer cell, as xterm's IBufferCell reports it. */
export interface BufferCell {
  chars: string;
  width: number;
}

/**
 * The text xterm's DOM renderer paints for a buffer line, and the grid column
 * of every UTF-16 unit of it. `col` has one entry more than `text`: the
 * column just past the end. A wide character's second cell (width 0) has no
 * text and is skipped, as the renderer skips it; an empty cell paints a space.
 * This is what tells a ✅ (one UTF-16 unit, two columns) from a letter.
 */
export function rowColumns(cells: BufferCell[]): { text: string; col: number[] } {
  let text = "";
  const col: number[] = [];
  let x = 0;
  for (const c of cells) {
    if (c.width === 0) continue;
    const ch = c.chars === "" ? " " : c.chars;
    for (let k = 0; k < ch.length; k++) col.push(x);
    text += ch;
    x += c.width;
  }
  col.push(x);
  return { text, col };
}

const BAR = /[│┃║|]/;
const BOX = /[─-╿]/;
const LETTER_OR_DIGIT = /[\p{L}\p{N}]/u;
const ASCII_BORDER = /[-+=:|]/;
const SPACE = /\s/;
const STRONG_RTL = /[֐-׿؀-ۿݐ-ݿ]/;
const STRONG_LTR = /[A-Za-zÀ-ɏ]/;

export type PinKind = "border" | "cells";

/**
 * Which table rows natural mode pins, by shape alone:
 *   - "border": no letters or digits, and at least two box-drawing / ASCII
 *     table characters (`├──┼──┤`, `|---|:--|`) — or two box-drawing
 *     characters with fewer than two bars (`╭─── Claude Code ───╮`, a frame
 *     title). The whole row paints in the monospace stack.
 *   - "cells": at least two bars (`│ a │ b │`, `| a | b |`).
 *   - null: prose. Natural width, not pinned.
 */
export function pinKind(text: string): PinKind | null {
  let bars = 0;
  let box = 0;
  let ascii = 0;
  let other = false;
  for (const ch of text) {
    if (BAR.test(ch)) bars++;
    if (BOX.test(ch)) box++;
    else if (ASCII_BORDER.test(ch)) ascii++;
    else if (!SPACE.test(ch)) other = true;
  }
  if (!other && box + ascii >= 2 && !LETTER_OR_DIGIT.test(text)) return "border";
  if (bars >= 2) return "cells";
  if (box >= 2) return "border";
  return null;
}

/**
 * One slot of a pinned row: a bar, a cell, or the tail after the last bar
 * (left as it is). `[from, to)` is the slot in UTF-16 units of the row text,
 * `[cStart, cEnd)` the cell's text without its padding, `col`/`cols` where
 * it sits on the grid.
 */
export interface PinSlot {
  kind: "bar" | "cell" | "tail";
  from: number;
  to: number;
  cStart: number;
  cEnd: number;
  col: number;
  cols: number;
  dir: "ltr" | "rtl";
}

/** First strong character decides: a Hebrew/Arabic-first cell is rtl. */
function cellDir(seg: string): "ltr" | "rtl" {
  for (const ch of seg) {
    if (STRONG_RTL.test(ch)) return "rtl";
    if (STRONG_LTR.test(ch)) return "ltr";
  }
  return "ltr";
}

/**
 * Cut a "cells" row into slots. `col` comes from {@link rowColumns} and must
 * cover `text` (length `text.length + 1`). Returns null for a row with fewer
 * than two bars or a column map that does not fit the text.
 */
export function pinSlots(text: string, col: number[]): PinSlot[] | null {
  if (col.length < text.length + 1) return null;
  const bars: number[] = [];
  for (let i = 0; i < text.length; i++) if (BAR.test(text[i])) bars.push(i);
  if (bars.length < 2) return null;
  const out: PinSlot[] = [];
  const cell = (from: number, to: number): void => {
    if (from >= to) return;
    let s = from;
    let e = to;
    while (s < e && SPACE.test(text[s])) s++;
    while (e > s && SPACE.test(text[e - 1])) e--;
    out.push({
      kind: "cell",
      from,
      to,
      cStart: s,
      cEnd: e,
      col: col[from],
      cols: col[to] - col[from],
      dir: cellDir(text.slice(s, e)),
    });
  };
  let prev = 0;
  for (const b of bars) {
    cell(prev, b);
    out.push({
      kind: "bar",
      from: b,
      to: b + 1,
      cStart: b,
      cEnd: b + 1,
      col: col[b],
      cols: col[b + 1] - col[b],
      dir: "ltr",
    });
    prev = b + 1;
  }
  if (prev < text.length) {
    out.push({
      kind: "tail",
      from: prev,
      to: text.length,
      cStart: prev,
      cEnd: text.length,
      col: col[prev],
      cols: col[text.length] - col[prev],
      dir: "ltr",
    });
  }
  return out;
}

/** What the Settings font picker shows next to a family. */
export interface FontTraits {
  /** Every glyph one advance wide: the normal grid path. False = natural
   *  width (see the top of this file). */
  mono: boolean;
  /** The family itself draws Hebrew (no fallback face does it for it). */
  hebrew: boolean;
}

/**
 * The picker's two badges from canvas widths (fontProbe.fontTraits measures
 * them). `narrow` / `wide`: ten "i" / ten "W" in the family. `heb[k]`: a
 * Hebrew sample in `"<family>", <generic k>`; `base[k]`: the same sample in
 * `<generic k>` alone.
 *
 * Hebrew is the family's own when the sample measures the same whichever
 * generic stands behind it (no fallback was reached) AND differs from at
 * least one generic alone (it is not simply that generic's face — which is
 * also what a missing family measures when every generic falls back to the
 * same Hebrew face).
 */
export function fontTraitsFromWidths(w: {
  narrow: number;
  wide: number;
  heb: number[];
  base: number[];
}): FontTraits {
  const EPS = 0.01;
  const same = w.heb.length > 0 && Math.max(...w.heb) - Math.min(...w.heb) <= EPS;
  const own = w.heb.some((h, k) => Math.abs(h - (w.base[k] ?? h)) > EPS);
  return { mono: !isProportionalWidths(w.narrow, w.wide), hebrew: same && own };
}
