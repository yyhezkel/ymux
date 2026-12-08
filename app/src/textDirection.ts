// v0.4.4 (RTL Approach C): per-line text direction for the terminal.
//
// xterm.js's DOM renderer, given `dir="auto"` on a row, uses the Unicode
// "first strong directional character wins" rule. That mis-renders a mixed
// Hebrew+Latin line that HAPPENS to start with Latin -- e.g. a numbered list
// item "2. /opt/wa/.shared.env - הערה" got laid out LTR because the first
// strong char is Latin, even though the line is mostly Hebrew.
//
// Yossi's rule instead (per-line, Approach C):
//   - line contains ANY Hebrew/Arabic char  -> RTL   (mixed OR pure RTL)
//   - line is pure Latin                     -> LTR
//   - digits / symbols / whitespace only     -> LTR   (safe default)
//
// 2026-08-19 amendment: "ANY Hebrew" is now "Hebrew unless massively
// outnumbered" -- see RTL_DOMINANCE. A TUI status bar is a positional row,
// and flipping its paragraph direction mirrors layout the TUI already placed.
//
// v0.4.4-beta.3 (Approach C+): pure per-line detection breaks TABLES and BOXES.
// Claude Code drawing a Hebrew table produces:
//     | שם | ערך |     <- Hebrew content, per-line rule -> RTL
//     |----|-----|      <- pure ASCII border, per-line rule -> LTR
//     | א  | 1   |     <- Hebrew content, per-line rule -> RTL
// The middle row's LTR direction visually mirrors the border columns
// relative to the RTL data rows, so the table looks column-flipped.
//
// Fix: group consecutive rows into "blocks" (tables, code fences, boxed text)
// and give the WHOLE block a single direction. Any Hebrew/Arabic in a block
// -> RTL; pure-ASCII blocks inherit from the previous content row's direction
// (default LTR). See `detectRowDirections`.
//
// Embedded Latin runs inside an RTL line (paths, "port 4200") still get their
// natural LTR ordering from the browser's BiDi algorithm once the row's
// paragraph direction is RTL -- which is exactly what we want.
//
// This module is intentionally dependency-free and pure so it can be unit
// tested under `node --test` without a bundler or the DOM.

const HEBREW = /[֐-׿]/; // Hebrew block
const ARABIC = /[؀-ۿݐ-ݿ]/; // Arabic + Arabic Supplement
// Global twins of the above, for COUNTING rather than testing.
const HEBREW_G = /[֐-׿]/g;
const ARABIC_G = /[؀-ۿݐ-ݿ]/g;
const LATIN_G = /[A-Za-z]/g;

/**
 * 2026-08-19: how much Latin it takes to OUTVOTE the Hebrew on one row.
 *
 * The rule used to be "any Hebrew char anywhere -> the whole row is RTL",
 * which is right for prose and catastrophic for a TUI status bar. Claude
 * Code's footer is a single terminal row carrying ~60 Latin characters of
 * layout plus the cwd -- and when that cwd is `צבר`, three Hebrew letters
 * flipped the row's paragraph direction and UAX #9 rule L2 mirrored every
 * Latin run inside it. From Yossi's screenshot, "Update available! Run winget
 * upgrade ..." came out as "winget upgrade ... :Update available! Run" -- with
 * the Hebrew itself rendering perfectly. Such a row is POSITIONAL: the TUI
 * already chose the column of every glyph, and bidi has no way to reconstruct
 * a layout it just mirrored.
 *
 * So Hebrew still wins by default, and loses only when the row is
 * overwhelmingly Latin -- the signature of TUI chrome, not of a sentence.
 *
 * SCOPE, and this part was learned the hard way. Shipped unconditionally, the
 * rule reached ordinary shell output too: `ls` with one Hebrew filename, a
 * long path with a short Hebrew note. Yossi's report was immediate and
 * covered both panes -- "עכשוו זה מיושר לשמאל - וגם במרוחקים זה מיושר לשמאל" --
 * and the SSH side had been working. So the vote is gated: it applies only
 * while a full-screen TUI owns the pane (the Claude hook signal, which is
 * how we already know Claude Code is in front). A shell line is text, and
 * text keeps the pre-2026-08-19 rule: any Hebrew takes the row.
 *
 * The discriminator was never the ratio -- it is whether something PLACED the
 * glyphs. The ratio is just how a placed row is recognised once we know we
 * are looking at one.
 *
 * This moves the PARAGRAPH direction only. An LTR row still has its RTL runs
 * reversed by the browser, so `צבר` reads correctly either way; what changes
 * is the alignment and which end the neutrals land on.
 *
 * 4 is calibrated, not derived. It has to keep `2. /opt/wa/.shared.env -
 * הערה` (4 Hebrew, 14 Latin) RTL while letting the status bar (3 Hebrew,
 * ~64 Latin) go LTR; anything from ~3.6 to ~20 separates those two, and 4
 * leaves the margin on the Hebrew side, which is the side users notice.
 */
export const RTL_DOMINANCE = 4;

/**
 * Count strong directional characters. Neutrals -- digits, punctuation,
 * box-drawing, whitespace -- deliberately count for neither side, so a
 * progress bar or a table border cannot outvote a Hebrew word.
 */
export function strongCounts(text: string): { rtl: number; ltr: number } {
  const heb = text.match(HEBREW_G)?.length ?? 0;
  const ara = text.match(ARABIC_G)?.length ?? 0;
  return { rtl: heb + ara, ltr: text.match(LATIN_G)?.length ?? 0 };
}

export function detectDirection(text: string, dominance = false): "ltr" | "rtl" {
  const { rtl, ltr } = strongCounts(text);
  if (rtl === 0) return "ltr"; // pure Latin / digits / symbols / empty
  // Off a TUI-painted screen, ANY Hebrew still takes the row -- see the
  // `dominance` note on detectRowDirections for why the two differ.
  if (!dominance) return "rtl";
  return rtl * RTL_DOMINANCE >= ltr ? "rtl" : "ltr";
}

// -- Approach C+ (block-aware direction) -------------------------------------

export type BlockRole = "content" | "border" | "fence";

// Unicode box-drawing glyphs used by TUIs and Claude Code for tables/frames.
// Two-or-more of these in a row => it's a border row.
const BOX_CHARS = /[─-╿]/g;
// ASCII "markdown/ASCII table" border characters. Only treated as a border
// row when the row has NO letters -- so "|-------|" is border but
// "|-- Value |" (which contains letters) stays content.
const ASCII_BORDER_CHARS = /[\-|+=]/g;
// Any letter (Latin / Hebrew / Arabic). If present, a row is not a pure
// ASCII-border separator.
const HAS_LETTER = /[A-Za-z֐-׿؀-ۿݐ-ݿ]/;
// A code-fence opener/closer, possibly with a language tag: ``` or ```ts
const FENCE_START = /^\s*```/;
// A content row that "belongs" to an adjacent table block -- it has a column
// separator (Unicode U+2502 or ASCII |).
const HAS_TABLE_BAR = /[│|]/;

/**
 * A pane frame is not a table. Strip it before anything classifies rows.
 *
 * 2026-08-19, reproduced offline before this was written: zellij draws a frame
 * around every pane, so EVERY row carries a vertical bar at both edges —
 * including Claude Code's status line, the row that holds the cwd. classifyRow
 * then calls every row a border, detectRowDirections merges the whole pane
 * into ONE block, and three Hebrew letters in the cwd paint the entire screen
 * RTL. 13 of 15 rows flipped in the repro, which is exactly what Yossi's
 * screenshot showed: English banner text mirrored run by run, the frame bars
 * landing on the wrong side.
 *
 * It is NOT a local-vs-remote problem and it is not new. An SSH pane under
 * tmux has no per-pane frame, which is why remote never showed it, and the
 * behaviour is the same on main — zellij going in front of local panes is only
 * what made it visible.
 *
 * The block rule exists so a Hebrew TABLE keeps its columns. A frame wraps the
 * whole viewport, which is how the two are told apart here: when most rows are
 * bar-delimited at BOTH edges, those outer bars are a frame. Removing just
 * them leaves any real table inside the frame still grouped by its inner bars.
 *
 * Returns the rows unchanged when no frame is detected, so the common case
 * costs one scan and nothing else.
 */
const FRAME_BAR = /[\u2502|]/;
export function stripPaneFrame(rows: string[]): string[] {
  const n = rows.length;
  // Below this a "frame" cannot be told from a short table with an outer
  // border, and getting it wrong there costs more than the frame does.
  if (n < 6) return rows;
  const framed: boolean[] = rows.map((r) => {
    const t = r.trim();
    return t.length >= 2 && FRAME_BAR.test(t[0]) && FRAME_BAR.test(t[t.length - 1]);
  });
  let count = 0;
  for (const f of framed) if (f) count++;
  // A frame surrounds the pane, so the only rows outside it are chrome the
  // terminal draws around the pane (zellij's tab bar and status bar).
  if (count < Math.max(5, Math.ceil(n * 0.7))) return rows;
  return rows.map((r, i) => {
    if (!framed[i]) return r;
    const lead = r.length - r.trimStart().length;
    const trail = r.length - r.trimEnd().length;
    const body = r.slice(lead, r.length - trail);
    // Keep the original padding: column positions still matter to classifyRow
    // (a border row is recognised by how many box glyphs it holds) and to
    // anything downstream that indexes by column.
    return (
      r.slice(0, lead) + " " + body.slice(1, -1) + " " + r.slice(r.length - trail)
    );
  });
}

/**
 * Classify a single row by shape (not by direction). See detectRowDirections
 * for how these roles are grouped into blocks.
 */
export function classifyRow(text: string): BlockRole {
  if (FENCE_START.test(text)) return "fence";
  const boxCount = (text.match(BOX_CHARS) || []).length;
  if (boxCount >= 2) return "border";
  // ASCII "markdown/table" separator row: no letters, plenty of |/-/+/=.
  if (!HAS_LETTER.test(text)) {
    const asciiBorderCount = (text.match(ASCII_BORDER_CHARS) || []).length;
    if (asciiBorderCount >= 3) return "border";
  }
  return "content";
}

/**
 * Approach C+: compute a direction PER ROW using block-aware grouping.
 *
 * Blocks:
 *   - Fence block: from a ```-opener row to the next ```-closer row (inclusive).
 *   - Table/box block: a run of "border" rows, extended on either side to
 *     include adjacent "content" rows that carry a column separator.
 *   - Standalone rows: everything else, resolved per-row via detectDirection.
 *
 * `dominance` is passed straight through to detectDirection: true only while
 * a full-screen TUI owns the pane, where rows are positional. See
 * RTL_DOMINANCE.
 *
 * Direction for a block:
 *   - Table/box block            -> LTR, always (2026-12-07)
 *   - Fence holding Hebrew/Arabic -> detectDirection over the block's joined
 *     text, so the RTL_DOMINANCE rule sees the whole block at once
 *   - No RTL at all              -> LTR (Phase 94; no inheritance)
 *
 * The block heuristic keeps tables coherent: a table or box is ALWAYS LTR
 * (2026-12-07 — an RTL paragraph cannot hold a grid; Hebrew inside a cell is
 * still reversed correctly by the browser); a code fence follows its text, so
 * one with a Hebrew comment is RTL and a pure-ASCII one is LTR.
 */
export function detectRowDirections(
  rows: string[],
  dominance = false,
): ("ltr" | "rtl")[] {
  return detectRowLayout(rows, dominance).dirs;
}

/**
 * {@link detectRowDirections} plus which rows belong to a table/box block
 * that holds Hebrew/Arabic. `rowDirections` turns those rows into
 * `ltr-grid` (2026-12-08): the row stays LTR, and each cell's text is laid
 * out as its own bidi isolate — see {@link gridCells}.
 */
export function detectRowLayout(
  rows: string[],
  dominance = false,
): { dirs: ("ltr" | "rtl")[]; table: boolean[] } {
  const n = rows.length;
  const table = new Array<boolean>(n).fill(false);
  if (n === 0) return { dirs: [], table };
  const result: (("ltr" | "rtl") | null)[] = new Array(n).fill(null);

  // A pane frame would otherwise make every row a "border" and merge the whole
  // screen into one block — see stripPaneFrame. Everything below reads `rows`,
  // which from here on is the framed content without its outer bars.
  rows = stripPaneFrame(rows);

  const roles: BlockRole[] = rows.map(classifyRow);
  const hasRtl: boolean[] = rows.map((t) => HEBREW.test(t) || ARABIC.test(t));

  // 1. Identify block ranges.
  const blocks: Array<{ start: number; end: number; table: boolean }> = [];
  const inBlock = new Array<boolean>(n).fill(false);
  let i = 0;
  while (i < n) {
    if (inBlock[i]) { i++; continue; }
    if (roles[i] === "fence") {
      // Fence: opener .. next fence row (inclusive), or clamp to EOF.
      let j = i + 1;
      while (j < n && roles[j] !== "fence") j++;
      const end = j < n ? j : n - 1; // unterminated fence: run to end
      blocks.push({ start: i, end, table: false });
      for (let k = i; k <= end; k++) inBlock[k] = true;
      i = end + 1;
      continue;
    }
    if (roles[i] === "border") {
      // Table/box: extend backward through table-like content, and forward
      // through consecutive border rows or table-like content rows.
      let start = i;
      while (
        start > 0 &&
        !inBlock[start - 1] &&
        roles[start - 1] === "content" &&
        HAS_TABLE_BAR.test(rows[start - 1])
      ) {
        start--;
      }
      let end = i;
      while (end + 1 < n) {
        const nextRole = roles[end + 1];
        if (nextRole === "border") { end++; continue; }
        if (nextRole === "content" && HAS_TABLE_BAR.test(rows[end + 1])) {
          end++;
          continue;
        }
        break;
      }
      blocks.push({ start, end, table: true });
      for (let k = start; k <= end; k++) inBlock[k] = true;
      i = end + 1;
      continue;
    }
    i++;
  }

  // 2. Blocks that contain ANY Hebrew/Arabic -> whole block RTL. Blocks with
  //    zero RTL content are "unresolved" until step 4 (they need to see the
  //    surrounding standalone rows first).
  const unresolved: Array<{ start: number; end: number }> = [];
  for (const b of blocks) {
    let anyRtl = false;
    for (let k = b.start; k <= b.end; k++) {
      if (hasRtl[k]) { anyRtl = true; break; }
    }
    if (!anyRtl) {
      unresolved.push(b);
      continue;
    }
    // 2026-12-07: a TABLE/BOX is a grid, even with Hebrew in it. Under
    // dir="rtl" the browser lays each row out as a bidi paragraph, not as
    // cells: border rows mirror (├ lands on the right) and the padding
    // spaces in each cell drift onto the Latin/number runs, so the column
    // bars float to a different x on every row (Claude's "| שדה | ערך |"
    // tables, Yossi's screenshot). Under dir="ltr" the grid stays where the
    // program drew it and the browser still reverses each Hebrew run inside
    // its cell. Cost: columns keep the program's order — label column on the
    // left. Fences are untouched: a code block with a Hebrew comment is text.
    if (b.table) {
      for (let k = b.start; k <= b.end; k++) {
        result[k] = "ltr";
        table[k] = true;
      }
      continue;
    }
    // 2026-08-19: the dominance rule (see RTL_DOMINANCE) is applied to the
    // block AS A WHOLE, not per row -- so one Hebrew word inside a wall of
    // Latin (Claude's bordered input box under its status bar) no longer
    // mirrors the box's columns, while a Hebrew table still flips entire.
    const dir = detectDirection(rows.slice(b.start, b.end + 1).join(" "), dominance);
    for (let k = b.start; k <= b.end; k++) result[k] = dir;
  }

  // 3. Standalone (non-block) rows: classic per-row detection.
  for (let k = 0; k < n; k++) {
    if (!inBlock[k] && result[k] === null) {
      result[k] = detectDirection(rows[k], dominance);
    }
  }

  // 4. Blocks with zero Hebrew/Arabic are LTR, full stop.
  //
  //    Phase 94 (2026-09-15): this used to inherit the direction of the
  //    nearest resolved row ABOVE the block, so Claude Code's split-screen
  //    diff view — a bordered, pure-Latin block sitting under the user's
  //    Hebrew prompt — came out dir="rtl" without a single RTL character in
  //    it. xterm's DOM renderer paints every style run as an inline-block
  //    span, an atomic inline is a neutral to UAX #9, and a row of neutrals
  //    in an RTL paragraph is laid out right-to-left: the diff's columns,
  //    gutters and line numbers landed in mirrored order. A block that holds
  //    no RTL text has nothing to gain from an RTL paragraph and everything
  //    to lose, so it no longer asks its neighbours.
  for (const b of unresolved) {
    for (let k = b.start; k <= b.end; k++) result[k] = "ltr";
  }

  return { dirs: result as ("ltr" | "rtl")[], table };
}

// -- Table cells (2026-12-08) --------------------------------------------------

// What separates two cells on a table row: the box-drawing verticals Claude
// Code and TUIs draw, and the ASCII bar of a raw markdown table.
const CELL_BAR = /[│┃║|]/;
const SPACE = /\s/;
// First strong character, for a cell's own paragraph direction (what an FSI
// would pick).
const STRONG_RTL = /[֐-׿؀-ۿݐ-ݿ]/;
const STRONG_LTR = /[A-Za-zÀ-ɏ]/;

/** One table cell whose text needs its own bidi isolate: `[start, end)` in
 *  UTF-16 offsets of the row text, padding excluded. */
export interface GridCell {
  start: number;
  end: number;
  dir: "ltr" | "rtl";
}

/**
 * The cells of a table row that hold Hebrew/Arabic, trimmed of the padding
 * the program put around them.
 *
 * Why a row direction is not enough (Yossi's 7-column tmux table,
 * 2026-12-08): xterm's DOM renderer splits a row into inline-block spans
 * wherever the font's advance width changes, and Hebrew drawn from a
 * fallback font has a different width from the Latin, so every Hebrew WORD
 * ends up in its own span. An inline-block is atomic — a neutral to UAX #9 —
 * so the browser reverses the letters inside each span but never the order
 * of the spans: "פעילות אחרונה" painted as "אחרונה פעילות". And where the
 * font does carry Hebrew at cell width, the whole row is ONE span, and the
 * bars between two Hebrew cells resolve to R and get pulled into the RTL
 * run, which swaps whole cells and moves the bars. Isolating each cell's
 * text fixes both: inside the isolate the words take their logical order,
 * and outside it the row is bars, spaces and isolates — neutrals — so it
 * stays exactly the grid the program drew.
 *
 * `dir` is the cell's first strong character, so "ymux (אני זה)" stays an
 * LTR cell with an RTL run in it and "פעילות אחרונה" is an RTL cell.
 */
export function gridCells(text: string): GridCell[] {
  const out: GridCell[] = [];
  let segStart = 0;
  for (let i = 0; i <= text.length; i++) {
    if (i < text.length && !CELL_BAR.test(text[i])) continue;
    const cellStart = segStart;
    let s = cellStart;
    let e = i;
    while (s < e && SPACE.test(text[s])) s++;
    while (e > s && SPACE.test(text[e - 1])) e--;
    segStart = i + 1;
    if (s === e) continue;
    const seg = text.slice(s, e);
    if (!HEBREW.test(seg) && !ARABIC.test(seg)) continue;
    let dir: "ltr" | "rtl" = "rtl";
    for (const ch of seg) {
      if (STRONG_RTL.test(ch)) break;
      if (STRONG_LTR.test(ch)) { dir = "ltr"; break; }
    }
    if (dir === "rtl") {
      // Yossi, 2026-12-08: Hebrew in a cell sits against the cell's RIGHT
      // side. The program padded it on the left-aligned side, so an RTL cell
      // takes its padding into the isolate — whitespace before the end of an
      // isolate resolves to the isolate's level (UAX #9 L1), and in an RTL
      // isolate that is the left. One space of margin stays on each side,
      // next to the bars. Width is unchanged: same characters, same cells.
      if (s > cellStart) s = Math.min(s, cellStart + 1);
      if (e < i) e = Math.max(e, i - 1);
    }
    out.push({ start: s, end: e, dir });
  }
  return out;
}

/** A slice `[from, to)` of one span's text, and the index into the
 *  `gridCells` result it belongs to (`-1`: outside every cell). */
export interface GridPiece {
  from: number;
  to: number;
  cell: number;
}

/**
 * Cut a row's spans at the cell boundaries, so every piece lies wholly
 * inside one cell or wholly outside all of them. Pure, so the DOM step in
 * `terminalInstance.isolateGridCells` only clones spans and wraps runs.
 * An empty span yields no pieces (the caller keeps it as it is).
 */
export function splitSpansAtCells(spanTexts: string[], cells: GridCell[]): GridPiece[][] {
  const cuts = new Set<number>();
  for (const c of cells) {
    cuts.add(c.start);
    cuts.add(c.end);
  }
  const cellAt = (pos: number): number => {
    for (let k = 0; k < cells.length; k++) {
      if (pos >= cells[k].start && pos < cells[k].end) return k;
    }
    return -1;
  };
  let off = 0;
  return spanTexts.map((t) => {
    const pieces: GridPiece[] = [];
    let from = 0;
    for (let k = 1; k <= t.length; k++) {
      if (k === t.length || cuts.has(off + k)) {
        pieces.push({ from, to: k, cell: cellAt(off + from) });
        from = k;
      }
    }
    off += t.length;
    return pieces;
  });
}

// -- The whole-pane direction decision (all DOM-renderer modes) ---------------

/**
 * Modes that render on xterm's DOM renderer and therefore carry a real `dir`
 * attribute per row. WebGL paints to a canvas and has no per-cell DOM for the
 * browser's bidi engine to hook into, so `bidi_reorder` / `off` are excluded.
 *
 * Kept here rather than in terminalInstance.ts so the row-direction decision
 * and the renderer gate that enables it read from one place. Six separate
 * `=== "auto_per_line"` gates is what let a pane land in a combination that
 * was none of the modes — see the note on `applyRenderer`.
 */
export type RowDirMode = "auto_per_line" | "force_rtl";

/**
 * What a row-dir pass wants painted on one row. `ltr` / `rtl` become the
 * row's `dir` attribute. `ltr-end` (Phase 94) is `dir="ltr"` PLUS
 * `text-align: right`: the run order is left-to-right, the whole run sits
 * against the right edge — "לטינית נשארת בימין, בלי היפוך".
 */
export type RowDir = "ltr" | "rtl" | "ltr-end" | "ltr-grid";

/**
 * Decide the `dir` of every visible row.
 *
 * Extracted from `TerminalInstance.applyRowDirections` on 2026-08-23 so the
 * decision is testable: the method itself is bound to the DOM and never ran
 * under `node --test`, and in these modules the tests are the specification
 * (see `docs/vault/INDEX.md`).
 *
 * `force_rtl` is deliberately the FIRST branch and reads none of the
 * auto_per_line knobs (`auto`, `suppress`, `dominance`). The mode exists
 * because Yossi wanted the per-line decision gone on remote panes — "RTL
 * מלא, ולא שורה שורה" — so the dominance vote, the block-aware table
 * grouping, `stripPaneFrame` and the `auto_direction` escape hatch are all
 * bypassed rather than tuned. textDirection.test.ts pins that.
 *
 * Phase 94 (2026-09-15) narrowed WHAT "full RTL" paints, after Claude Code's
 * split-screen diff view came out scrambled on every Windows install running
 * this mode. A row with Hebrew/Arabic is `rtl`, exactly as before. A row
 * with NO RTL text gets nothing from an RTL paragraph — xterm's DOM renderer
 * paints each style run as an inline-block, a neutral to UAX #9, so under
 * `dir="rtl"` a multi-run Latin row is laid out with its runs in REVERSE
 * order (the diff's columns, gutters and line numbers mirrored). So:
 *
 *   - `o.tui` (Claude Code holds the pane — the Claude hook signal, session-start
 *     to session-end): a Latin row is plain `ltr`, painted
 *     exactly where the TUI put it, so a two-column layout keeps both halves.
 *   - otherwise (a shell): `ltr-end` — Latin in reading order, packed against
 *     the right edge, which is what the unconditional-RTL shell looked like
 *     for a single-run row and never for a coloured one.
 *
 * `o.tui` is a DETECTED state and is deliberately not the profile's
 * `tui_owns_bidi` switch — that switch means "the TUI emits visual order",
 * a different question, and it is off for remote panes on purpose.
 */
export function rowDirections(
  mode: RowDirMode,
  texts: string[],
  o: { auto: boolean; suppress: boolean; dominance: boolean; tui?: boolean },
): RowDir[] {
  if (mode === "force_rtl") {
    return texts.map((t) =>
      HEBREW.test(t) || ARABIC.test(t) ? "rtl" : o.tui ? "ltr" : "ltr-end",
    );
  }
  // `suppress` = a self-bidi TUI already emitted visual order; `auto` off is
  // the classic-terminal escape hatch. Both mean "no bidi from us".
  if (!o.auto || o.suppress) return texts.map(() => "ltr");
  const { dirs, table } = detectRowLayout(texts, o.dominance);
  // 2026-12-08: a table row with Hebrew/Arabic in a cell is `ltr-grid` — LTR
  // like the rest of its table, plus one bidi isolate per cell (gridCells).
  return dirs.map((d, i) =>
    table[i] && d === "ltr" && gridCells(texts[i]).length > 0 ? "ltr-grid" : d,
  );
}

