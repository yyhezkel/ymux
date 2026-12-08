// v0.4.4 (RTL Approach C) unit tests for detectDirection.
// v0.4.4-beta.3 (Approach C+) tests for classifyRow + detectRowDirections.
// Run: node --experimental-strip-types --test src/textDirection.test.ts
// (Excluded from the app tsconfig -- it is a node test, not browser code.)
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  detectDirection,
  detectRowDirections,
  classifyRow,
  strongCounts,
  RTL_DOMINANCE,
  stripPaneFrame,
  rowDirections,
  gridCells,
  splitSpansAtCells,
} from "./textDirection.ts";

const LTR = "ltr";
const RTL = "rtl";

const cases: Array<[string, "ltr" | "rtl", string]> = [
  // Yossi's core five
  ["1. Hello world", LTR, "pure Latin list item"],
  ["1. שלום עולם", RTL, "pure Hebrew list item"],
  ["1. שלום world", RTL, "mixed -> RTL"],
  ["/opt/wa/.shared.env", LTR, "pure ASCII path"],
  ["שרת רץ על port 4200", RTL, "mixed Hebrew + latin/digits -> RTL"],
  // Edge cases from the brief
  ["", LTR, "empty -> LTR default"],
  ["12345", LTR, "digits only -> LTR"],
  ["-> <- up down", LTR, "arrows/symbols only -> LTR"],
  // More coverage
  ["   ", LTR, "whitespace only -> LTR"],
  ["!@#$%^&*()", LTR, "punctuation only -> LTR"],
  ["שלום", RTL, "single Hebrew word"],
  ["a", LTR, "single Latin char"],
  ["ש", RTL, "single Hebrew char"],
  ["مرحبا بالعالم", RTL, "pure Arabic"],
  ["run مرحبا now", RTL, "mixed Arabic + Latin -> RTL"],
  ["4200", LTR, "port number"],
  ["$ ls -la /home", LTR, "shell prompt + command"],
  ["הפורט 4200 פתוח", RTL, "Hebrew wrapping a number"],
  ["ERROR: קובץ לא נמצא", RTL, "Latin word then Hebrew -> RTL"],
  ["git commit -m 'תיקון'", RTL, "Latin command with Hebrew arg -> RTL"],
  ["100% done", LTR, "digits + symbol + Latin -> LTR"],
  ["שלום\tworld", RTL, "tab-separated mixed -> RTL"],
  ["cafe", LTR, "Latin -> LTR"],
];

for (const [input, expected, label] of cases) {
  test(`detectDirection(${JSON.stringify(input)}) -> ${expected} -- ${label}`, () => {
    assert.equal(detectDirection(input), expected);
  });
}

// -- RTL_DOMINANCE (2026-08-19): a TUI status bar must not flip -------------
//
// The row that motivated the rule. Claude Code paints its footer as ONE
// terminal row: an update banner, the cwd, the model, and a context gauge.
// Under the old "any Hebrew wins" rule the three letters of `צבר` turned the
// whole row RTL and UAX #9 L2 mirrored every Latin run in it.
const CLAUDE_STATUS_ROW =
  "Update available! Run winget upgrade Anthropic.ClaudeCode" +
  "   ~ צבר·full · claude-fable-5[1m]  0k/1M 0% [░░░░░░░░]";

test("dominance: Claude's status row stays LTR (layout is positional)", () => {
  const { rtl, ltr } = strongCounts(CLAUDE_STATUS_ROW);
  assert.equal(rtl, 3); // צבר
  assert.ok(ltr > rtl * RTL_DOMINANCE, `expected ${ltr} > ${rtl * RTL_DOMINANCE}`);
  assert.equal(detectDirection(CLAUDE_STATUS_ROW, true), LTR);
});

test("dominance: the same row's Hebrew alone is still RTL", () => {
  // Proof the rule is about the ROW, not about צבר losing its direction.
  assert.equal(detectDirection("צבר", true), RTL);
  assert.equal(detectDirection("צבר", false), RTL);
});

test("dominance: a Hebrew note on a long path still wins", () => {
  // 4 Hebrew vs 14 Latin -- the near miss the factor is calibrated against.
  assert.equal(detectDirection("2. /opt/wa/.shared.env - הערה", true), RTL);
});

test("dominance: neutrals count for neither side", () => {
  // A progress bar, a box border and a pile of digits must not outvote
  // Hebrew, or every framed Hebrew message would flip to LTR.
  const { rtl, ltr } = strongCounts("│ שלום │ [███░░] 12345 │");
  assert.equal(ltr, 0);
  assert.equal(rtl, 4);
  assert.equal(detectDirection("│ שלום │ [███░░] 12345 │", true), RTL);
});

test("dominance: exactly at the threshold, Hebrew wins", () => {
  // 2 Hebrew, 8 Latin -> 2*4 >= 8. The tie goes to RTL on purpose.
  assert.equal(detectDirection("abcdefgh של", true), RTL);
  // One more Latin char and it tips.
  assert.equal(detectDirection("abcdefghi של", true), LTR);
});

// -- A PANE FRAME IS NOT A TABLE ---------------------------------------------
//
// Reproduced offline from Yossi's screenshot before the fix was written:
// zellij frames every pane, so every row carries a bar at both edges, the
// block rule merged the whole screen into one block, and three Hebrew letters
// in Claude's status line painted 13 of 15 rows RTL. The English banner came
// out mirrored run by run with the frame bars on the wrong side.
const BAR = "\u2502";
const framedRow = (inner: string) => BAR + " " + inner.padEnd(75) + BAR;
const ZELLIJ_SCREEN = [
  "Zellij (ymux-p_18cd12af41ae2570_0)  Tab #1",
  framedRow("Claude Code v2.1.121"),
  framedRow("Welcome back Yossi!"),
  framedRow("Tips for getting started"),
  framedRow("Run /init to create a CLAUDE.md file with instructions for Claude"),
  framedRow("What's new"),
  framedRow("Claude in Chrome is now generally available"),
  framedRow("/release-notes for more"),
  framedRow("C:\\Users\\mlastudent371"),
  framedRow(""),
  framedRow("Using claude-fable-5[1m] (from .claude/settings.json)"),
  framedRow("Update available! Run: winget upgrade Anthropic.ClaudeCode  ~ \u05e6\u05d1\u05e8\u00b7full"),
  framedRow(""),
  "Ctrl + <g> LOCK  <p> PANE  <t> TAB",
];

test("frame: one Hebrew word must not flip a whole framed pane", () => {
  const dirs = detectRowDirections(ZELLIJ_SCREEN);
  const rtlRows = dirs.filter((d) => d === RTL).length;
  // Exactly one: the status row, which really does hold Hebrew. Everything
  // else is English and stays put. Before the fix this was 13.
  assert.equal(rtlRows, 1, `expected 1 rtl row, got ${rtlRows}: ${dirs.join(",")}`);
  assert.equal(dirs[2], LTR, '"Welcome back Yossi!" is English');
  assert.equal(dirs[11], RTL, "the row holding \u05e6\u05d1\u05e8 is the one that flips");
});

test("frame: stripping removes only the outer bars, keeping columns", () => {
  const out = stripPaneFrame(ZELLIJ_SCREEN);
  assert.equal(out.length, ZELLIJ_SCREEN.length);
  // Same width, so anything indexing by column still lines up.
  for (let i = 0; i < out.length; i++) {
    assert.equal(out[i].length, ZELLIJ_SCREEN[i].length, `row ${i} width`);
  }
  assert.ok(!out[2].includes(BAR), "the frame bars are gone from a content row");
  assert.ok(out[2].includes("Welcome back Yossi!"), "the content survives");
  assert.equal(out[0], ZELLIJ_SCREEN[0], "rows outside the frame are untouched");
});

test("frame: a real table inside a frame still groups as a table", () => {
  // The block rule exists for this. Stripping the OUTER bars must not cost it:
  // the table's own inner bars are what group it, and the whole table stays
  // LTR (2026-12-07) so its columns stay a grid.
  const screen = [
    "Zellij  Tab #1",
    framedRow("| Name | \u05e2\u05e8\u05da |"),
    framedRow("|------|-----|"),
    framedRow("| a    | 1   |"),
    framedRow("plain english line"),
    framedRow("another english line"),
    framedRow("a third english line"),
    "Ctrl + <g> LOCK",
  ];
  const dirs = detectRowDirections(screen);
  assert.deepEqual(dirs.slice(1, 4), [LTR, LTR, LTR], "the table stays a grid");
  assert.deepEqual(dirs.slice(4, 7), [LTR, LTR, LTR], "the prose below does not");
});

test("frame: a short screen is left alone", () => {
  // Under the row floor a "frame" cannot be told from a small bordered table,
  // and mistaking one for the other costs more than the frame does.
  const rows = ["| a |", "| b |", "| c |"];
  assert.deepEqual(stripPaneFrame(rows), rows);
});

test("frame: an unframed screen is returned untouched", () => {
  // The common case — an SSH pane under tmux has no per-pane frame. One scan,
  // same array back.
  const rows = [
    "$ ls -la",
    "total 48",
    "drwxr-xr-x  1 user user  4096 Aug 19 06:00 .",
    "-rw-r--r--  1 user user   220 Aug 19 06:00 .bashrc",
    "$ echo \u05e9\u05dc\u05d5\u05dd",
    "\u05e9\u05dc\u05d5\u05dd",
    "$ ",
  ];
  assert.deepEqual(stripPaneFrame(rows), rows);
});


// -- REMOTE PARITY WITH main -------------------------------------------------
//
// Remote panes render Hebrew correctly on origin/main and must keep doing so.
// `git diff origin/main...HEAD -- src/textDirection.ts` says the entire delta
// in this module is the `dominance` flag, so "remote behaves like main" is
// exactly "the default path is main's rule". These tests are the guard.
//
// The rule below is main's detectDirection, copied verbatim from
// origin/main:app/src/textDirection.ts. It is a REFERENCE IMPLEMENTATION --
// do not "fix" it to match a change made to the real one; if the two disagree,
// the real one moved and remote panes moved with it.
const MAIN_HEBREW = /[\u0590-\u05ff]/;
const MAIN_ARABIC = /[\u0600-\u06ff\u0750-\u077f]/;
const MAIN_LATIN = /[A-Za-z]/;
function mainRule(text: string): "ltr" | "rtl" {
  if (MAIN_HEBREW.test(text) || MAIN_ARABIC.test(text)) return RTL;
  if (MAIN_LATIN.test(text)) return LTR;
  return LTR;
}

test("remote parity: the default path IS main's rule, for every table case", () => {
  for (const [input, , label] of cases) {
    assert.equal(detectDirection(input), mainRule(input), label);
  }
});

test("remote parity: main's rule also holds for the rows that started this", () => {
  // The two lines the dominance vote was written for. On the remote profile
  // both must resolve the way main resolves them -- RTL -- regardless of how
  // badly the status bar reads that way. Remote correctness outranks it.
  for (const line of [
    CLAUDE_STATUS_ROW,
    "2. /opt/wa/.shared.env - \u05d4\u05e2\u05e8\u05d4",
    "git commit -m '\u05ea\u05d9\u05e7\u05d5\u05df'",
  ]) {
    assert.equal(detectDirection(line), mainRule(line));
  }
});

test("remote parity: whole-screen row pass matches main's, block rules included", () => {
  // detectRowDirections has block grouping on top of detectDirection, so the
  // per-row check above is not enough on its own. A table, a fence and a box.
  const screen = [
    "$ ls -la /home",
    "| Name | \u05e2\u05e8\u05da |",
    "|------|-----|",
    "| a    | 1   |",
    "",
    "```",
    "const x = 5;   // \u05d4\u05e2\u05e8\u05d4",
    "```",
    "\u05e9\u05e8\u05ea \u05e8\u05e5 \u05e2\u05dc port 4200",
    CLAUDE_STATUS_ROW,
  ];
  const mine = detectRowDirections(screen);
  // main had no per-row block override beyond "any RTL in the block", which
  // for these rows collapses to the per-row answer everywhere except the
  // pure-ASCII rows inside an RTL block -- covered by the block tests above.
  assert.equal(mine.length, screen.length);
  assert.equal(mine[0], LTR, "pure-Latin shell line");
  // 2026-12-07: a deliberate break from main — Yossi chose the grid over the
  // mirrored table, because an rtl table row cannot keep its column bars.
  assert.deepEqual(mine.slice(1, 4), [LTR, LTR, LTR], "Hebrew table stays a grid");
  assert.deepEqual(mine.slice(5, 8), [RTL, RTL, RTL], "fence with a Hebrew comment");
  assert.equal(mine[8], RTL, "Hebrew prose with a port number");
  assert.equal(mine[9], RTL, "status row: main's answer, and remote gets main's");
});


test("gate: off a TUI screen the status row keeps the old rule", () => {
  // The regression Yossi caught within one build: shipped ungated, the vote
  // reached ordinary shell output too, and SSH panes that had been fine went
  // left-aligned. A shell line is text, not a layout.
  assert.equal(detectDirection(CLAUDE_STATUS_ROW), RTL);
  assert.equal(detectDirection(CLAUDE_STATUS_ROW, false), RTL);
});

test("gate: a Hebrew note on a long shell path stays RTL, both ways", () => {
  // Ratio 4:14 -- close enough to the threshold that the gate is what keeps
  // it safe rather than the constant.
  const line = "2. /opt/wa/.shared.env - הערה";
  assert.equal(detectDirection(line, false), RTL);
  assert.equal(detectDirection(line, true), RTL);
});

test("gate: default argument matches the pre-2026-08-19 behaviour", () => {
  // Every case in the table above runs through the 1-arg form, so this is
  // really a statement about all 24 of them: the gate defaults to off.
  for (const [input, , label] of cases) {
    assert.equal(detectDirection(input), detectDirection(input, false), label);
  }
});

test("dominance: block vote uses the whole block, not one row", () => {
  // Claude's bordered input box sitting under a long Latin help line: the
  // block holds Hebrew, but nowhere near enough of it to mirror the border.
  const rows = [
    "┌" + "─".repeat(60) + "┐",
    "│ Using claude-fable-5 (from .claude/settings.json) - /model to change │",
    "│ של                                                                 │",
    "└" + "─".repeat(60) + "┘",
  ];
  assert.deepEqual(detectRowDirections(rows, true), [LTR, LTR, LTR, LTR]);
});

test("dominance: a Hebrew box stays a grid too", () => {
  const rows = [
    "┌──────┐",
    "│ שלום │",
    "└──────┘",
  ];
  assert.deepEqual(detectRowDirections(rows, true), [LTR, LTR, LTR]);
});


// -- Approach C+ (block-aware) tests -----------------------------------------

// classifyRow sanity checks
test("classifyRow: ASCII markdown separator is border", () => {
  assert.equal(classifyRow("|----|-----|"), "border");
  assert.equal(classifyRow("|------|-------|"), "border");
  assert.equal(classifyRow("+------+------+"), "border");
});

test("classifyRow: Unicode box-drawing line is border", () => {
  assert.equal(classifyRow("┌──────┐"), "border");
  assert.equal(classifyRow("│ code │"), "border");
  assert.equal(classifyRow("└──────┘"), "border");
});

test("classifyRow: fence opener/closer", () => {
  assert.equal(classifyRow("```"), "fence");
  assert.equal(classifyRow("```ts"), "fence");
  assert.equal(classifyRow("  ```javascript"), "fence");
});

test("classifyRow: table body row with letters is content, not border", () => {
  assert.equal(classifyRow("| Name | Value |"), "content");
  assert.equal(classifyRow("| שם | ערך |"), "content");
});

test("classifyRow: pure text is content", () => {
  assert.equal(classifyRow("שלום עולם"), "content");
  assert.equal(classifyRow("hello world"), "content");
});

// The 6 mandated block-aware cases from the brief.

test("Test 1: pure Hebrew table -> all rows LTR (a grid, 2026-12-07)", () => {
  const rows = [
    "| שם | ערך |",
    "|----|-----|",
    "| א  | 1   |",
  ];
  assert.deepEqual(detectRowDirections(rows), ["ltr", "ltr", "ltr"]);
});

test("Test 2: pure ASCII table -> all rows LTR", () => {
  const rows = [
    "| Name | Value |",
    "|------|-------|",
    "| a    | 1     |",
  ];
  assert.deepEqual(detectRowDirections(rows), ["ltr", "ltr", "ltr"]);
});

test("Test 3: mixed table (Hebrew in one cell) -> all rows LTR", () => {
  const rows = [
    "| Name | ערך |",
    "|------|-----|",
    "| a    | 1   |",
  ];
  assert.deepEqual(detectRowDirections(rows), ["ltr", "ltr", "ltr"]);
});

test("Test 4: Hebrew paragraph -> ASCII box -> Hebrew paragraph: the box stays LTR (Phase 94)", () => {
  // Until 2026-09-15 the pure-ASCII box inherited the rtl of the paragraph
  // above it. That inheritance is what mirrored Claude Code's split-screen
  // diff view under a Hebrew prompt (xterm paints style runs as inline-block
  // spans; in an rtl paragraph those neutrals lay out right-to-left). A box
  // with no RTL text is LTR no matter what surrounds it.
  const rows = [
    "שלום זה טקסט",
    "┌──────┐",
    "│ code │",
    "└──────┘",
    "שלום עולם",
  ];
  assert.deepEqual(detectRowDirections(rows), ["rtl", "ltr", "ltr", "ltr", "rtl"]);
});

test("Test 5: pure ASCII code fence -> all rows LTR", () => {
  const rows = [
    "```",
    "const x = 5;",
    "```",
  ];
  assert.deepEqual(detectRowDirections(rows), ["ltr", "ltr", "ltr"]);
});

test("Test 6: mixed code fence with Hebrew comment -> all rows RTL", () => {
  const rows = [
    "```",
    "// הערה בעברית",
    "const x = 5;",
    "```",
  ];
  assert.deepEqual(detectRowDirections(rows), ["rtl", "rtl", "rtl", "rtl"]);
});

// Extra sanity: ASCII box between two LTR paragraphs stays LTR.
test("bonus: ASCII box between LTR paragraphs -> all LTR", () => {
  const rows = [
    "some english prose",
    "┌──────┐",
    "│ code │",
    "└──────┘",
    "more english prose",
  ];
  assert.deepEqual(detectRowDirections(rows), ["ltr", "ltr", "ltr", "ltr", "ltr"]);
});

// Extra sanity: empty input.
test("bonus: empty rows array", () => {
  assert.deepEqual(detectRowDirections([]), []);
});

// Extra sanity: single Hebrew standalone line still works.
test("bonus: single standalone Hebrew line -> RTL", () => {
  assert.deepEqual(detectRowDirections(["שלום עולם"]), ["rtl"]);
});

// -- rowDirections: the whole-pane decision ----------------------------------
//
// `force_rtl` (2026-08-23) exists because Yossi wanted the per-line decision
// GONE on remote panes: "RTL מלא, ולא שורה שורה". The contract these tests pin
// is that none of the auto_per_line heuristics (the dominance vote, block
// grouping, stripPaneFrame, the auto/suppress knobs) can reach this mode.
//
// Phase 94 (2026-09-15) narrowed what "full RTL" paints: a row with ANY
// Hebrew/Arabic is rtl, a row with none is LTR — `ltr-end` (reading order,
// packed right) in a shell, plain `ltr` while Claude Code holds the pane. The
// reason is mechanical: xterm's DOM renderer paints style runs as
// inline-block spans, atomic inlines are neutrals to UAX #9, and a
// multi-run Latin row under dir="rtl" is laid out with its runs REVERSED —
// which is how Claude's split-screen diff view came out scrambled on every
// Windows install running this mode.

const ALL_KNOBS = { auto: true, suppress: false, dominance: false };
const END = "ltr-end" as const;

test("force_rtl: Hebrew/Arabic rows are rtl, everything else is ltr-end", () => {
  const rows = [
    "ls -la /opt/wa",             // pure Latin
    "שלום עולם",                  // pure Hebrew
    "2. /opt/wa/.shared.env - הערה", // mixed, Latin-first — still rtl
    "|-------|-------|",          // ASCII table border
    "─────────────",              // box drawing
    "```ts",                      // code fence
    "   ",                        // whitespace only
    "",                           // empty
    "12345 !!! ???",              // digits + neutrals
    "مرحبا",                      // Arabic
  ];
  assert.deepEqual(
    rowDirections("force_rtl", rows, ALL_KNOBS),
    [END, RTL, RTL, END, END, END, END, END, END, RTL],
  );
});

test("force_rtl: while a TUI holds the pane a Latin row is plain ltr", () => {
  // Claude Code's split-screen diff: the left half's Latin must stay in the
  // left half, so nothing may pack it right. Hebrew rows are unchanged.
  const rows = ["95 +**How to apply:** unit test   │ 1 file changed +10", "שאלה בעברית", ""];
  assert.deepEqual(
    rowDirections("force_rtl", rows, { ...ALL_KNOBS, tui: true }),
    [LTR, RTL, LTR],
  );
  assert.deepEqual(
    rowDirections("force_rtl", rows, { ...ALL_KNOBS, tui: false }),
    [END, RTL, END],
  );
});

test("force_rtl: ignores auto_direction, suppress and dominance", () => {
  // A row that auto_per_line resolves to LTR under every one of these knobs
  // (dominance: 1 Hebrew word vs a wall of Latin), so if any of them were
  // still consulted the assertion would catch it.
  const rows = ["Update available! Run winget upgrade to get 0.5.0 — צבר"];
  for (const auto of [true, false]) {
    for (const suppress of [true, false]) {
      for (const dominance of [true, false]) {
        assert.deepEqual(
          rowDirections("force_rtl", rows, { auto, suppress, dominance }),
          [RTL],
          `auto=${auto} suppress=${suppress} dominance=${dominance}`,
        );
      }
    }
  }
});

test("auto_per_line: a pure-Latin block under a Hebrew row stays ltr (Phase 94)", () => {
  // Claude's bordered diff view right below the user's Hebrew prompt. Before
  // Phase 94 the block inherited the prompt's rtl and rendered mirrored.
  const rows = [
    "מה השתנה בקובץ?",
    "┌──────────────────────────────┬──────────────┐",
    "│ 94 +one                      │ 1 file       │",
    "│ 95 +two                      │ schema.md    │",
    "└──────────────────────────────┴──────────────┘",
  ];
  for (const dominance of [true, false]) {
    assert.deepEqual(
      detectRowDirections(rows, dominance),
      [RTL, LTR, LTR, LTR, LTR],
      `dominance=${dominance}`,
    );
  }
});

test("force_rtl: an empty viewport stays empty", () => {
  assert.deepEqual(rowDirections("force_rtl", [], ALL_KNOBS), []);
});

test("auto_per_line: delegates to detectRowDirections, a Hebrew table row is ltr-grid", () => {
  // 2026-12-08: the one difference is `ltr-grid` — still dir="ltr", plus a
  // bidi isolate per Hebrew cell (gridCells).
  const rows = ["ls -la", "שלום", "| שם | ערך |", "|-----|-----|"];
  for (const dominance of [true, false]) {
    const want = detectRowDirections(rows, dominance).map((d, i) => (i === 2 ? "ltr-grid" : d));
    assert.deepEqual(
      rowDirections("auto_per_line", rows, { ...ALL_KNOBS, dominance }),
      want,
      `dominance=${dominance}`,
    );
  }
});

test("auto_per_line: auto off or suppress on forces every row ltr", () => {
  const rows = ["שלום עולם", "ls -la", "| שם |"];
  const allLtr = rows.map(() => LTR);
  assert.deepEqual(rowDirections("auto_per_line", rows, { ...ALL_KNOBS, auto: false }), allLtr);
  assert.deepEqual(rowDirections("auto_per_line", rows, { ...ALL_KNOBS, suppress: true }), allLtr);
});

test("force_rtl outranks the suppress path that would blank auto_per_line", () => {
  // Same input, same knobs, opposite answers — this is the whole point of the
  // mode being a separate branch rather than a flag on the existing one.
  const rows = ["שלום עולם"];
  const knobs = { auto: false, suppress: true, dominance: true };
  assert.deepEqual(rowDirections("auto_per_line", rows, knobs), [LTR]);
  assert.deepEqual(rowDirections("force_rtl", rows, knobs), [RTL]);
});

test("Claude's box table with Hebrew cells stays a grid; the prose around it stays RTL", () => {
  // Yossi's screenshot, 2026-12-06: under rtl the border rows mirrored and
  // the column bars floated to a different x on every row.
  const rows = [
    "שינוי השם עדיין מחכה לאישור של מטא.",
    "┌──────────────┬──────────────────────────────────────┐",
    "│ מספר         │ +972 55-285-6004 (999322499941167)   │",
    "├──────────────┼──────────────────────────────────────┤",
    "│ מצב המספר    │ CONNECTED, איכות GREEN, LIVE         │",
    "└──────────────┴──────────────────────────────────────┘",
    "לבדוק שוב מחר?",
  ];
  assert.deepEqual(detectRowDirections(rows), [RTL, LTR, LTR, LTR, LTR, LTR, RTL]);
  assert.deepEqual(detectRowDirections(rows, true), [RTL, LTR, LTR, LTR, LTR, LTR, RTL]);
});

// -- Table cells: each Hebrew cell is its own bidi isolate (2026-12-08) -------
//
// Yossi's 7-column tmux table on main d9c9a9f6: bars drifted, "פעילות אחרונה"
// read "אחרונה פעילות", rows with ✅ / "(אני זה)" shifted. Cause: xterm's DOM
// renderer puts each Hebrew word in its own inline-block span (the fallback
// font's width differs), and an inline-block is atomic, so the browser never
// reorders the words; with a font that has Hebrew at cell width the row is one
// span and the bars between Hebrew cells join the RTL run. ✅ is in
// unicodeIsolates.test.ts. These pin the pure half; the DOM half is
// terminalInstance.isolateGridCells.

const TMUX_TABLE = [
  "הנה הסשנים הפעילים:",
  "┌───┬──────────────┬───────────────┬────────┬───────┬───────────────┬───────┐",
  "│ # │ tmux session │ פרויקט        │ תהליך  │ נוצר  │ פעילות אחרונה │ מחובר │",
  "├───┼──────────────┼───────────────┼────────┼───────┼───────────────┼───────┤",
  "│ 1 │ ymux-main    │ ymux (אני זה) │ claude │ 10:02 │ לפני 5 דקות   │ ✅    │",
  "│ 2 │ scratch      │ (ריק)         │ bash   │ 09:11 │ לפני שעה      │       │",
  "└───┴──────────────┴───────────────┴────────┴───────┴───────────────┴───────┘",
];
const cellText = (row: string) => gridCells(row).map((c) => [row.slice(c.start, c.end), c.dir]);

test("grid: the Hebrew rows of a Claude table are ltr-grid, borders and prose are not", () => {
  const GRID = "ltr-grid";
  assert.deepEqual(rowDirections("auto_per_line", TMUX_TABLE, ALL_KNOBS), [
    RTL, LTR, GRID, LTR, GRID, GRID, LTR,
  ]);
  // Same under the TUI dominance vote — a table is a grid either way.
  assert.deepEqual(
    rowDirections("auto_per_line", TMUX_TABLE, { ...ALL_KNOBS, dominance: true }),
    [RTL, LTR, GRID, LTR, GRID, GRID, LTR],
  );
});

test("grid: a pure-Latin table row stays plain ltr (nothing to isolate)", () => {
  const rows = ["┌────┬────┐", "│ ab │ cd │", "│ שם │ x  │", "└────┴────┘"];
  assert.deepEqual(rowDirections("auto_per_line", rows, ALL_KNOBS), [LTR, LTR, "ltr-grid", LTR]);
});

test("grid: force_rtl and the suppress path never produce ltr-grid", () => {
  for (const d of rowDirections("force_rtl", TMUX_TABLE, ALL_KNOBS)) assert.notEqual(d, "ltr-grid");
  for (const d of rowDirections("auto_per_line", TMUX_TABLE, { ...ALL_KNOBS, suppress: true })) {
    assert.equal(d, LTR);
  }
});

test("grid cells: one isolate per Hebrew cell — words stay in logical order", () => {
  // Defect 3: "פעילות אחרונה" is ONE cell, so both words sit in one rtl
  // isolate and the browser orders them — never two separate pieces.
  const header = TMUX_TABLE[2];
  assert.deepEqual(
    cellText(header).map(([t, d]) => [String(t).trim(), d]),
    [["פרויקט", RTL], ["תהליך", RTL], ["נוצר", RTL], ["פעילות אחרונה", RTL], ["מחובר", RTL]],
  );
});

test("grid cells: an rtl cell takes its padding, so Hebrew sits on the cell's right", () => {
  // Yossi, 2026-12-08: "שהעברית בתוך התא - יהיה מיושר לימין". The isolate
  // spans the whole cell minus one margin space at each bar; padding inside
  // an rtl isolate lands on its left.
  const row = TMUX_TABLE[4];
  for (const c of gridCells(row).filter((x) => x.dir === RTL)) {
    assert.equal(row.slice(c.start - 2, c.start), "│ ", "one margin space after the left bar");
    assert.equal(row.slice(c.end, c.end + 2), " │", "one margin space before the right bar");
  }
  const busy = gridCells(row).map((c) => row.slice(c.start, c.end))[1];
  assert.equal(busy, "לפני 5 דקות  ");
});

test("grid cells: a Latin-first cell is an ltr isolate, trimmed to its text", () => {
  // "ymux (אני זה)": the Latin keeps the cell LTR, the Hebrew run inside is
  // still ordered by the browser — "(אני זה)" no longer reads "(זה אני)".
  // Its padding stays outside, so it keeps Claude's left alignment.
  assert.deepEqual(cellText(TMUX_TABLE[4]).slice(0, 1), [["ymux (אני זה)", LTR]]);
  // "(ריק)": first strong char is Hebrew, so rtl — parentheses included.
  assert.equal(String(cellText(TMUX_TABLE[5])[0][0]).trim(), "(ריק)");
  assert.equal(cellText(TMUX_TABLE[5])[0][1], RTL);
});

test("grid cells: cells without Hebrew, empty cells and borders yield nothing", () => {
  assert.deepEqual(gridCells(TMUX_TABLE[1]), []);
  assert.deepEqual(gridCells("│ 1 │ ymux │       │"), []);
  assert.deepEqual(gridCells(""), []);
  // A bar is never inside a cell: the bars are what keep the grid.
  for (const row of TMUX_TABLE) {
    for (const c of gridCells(row)) assert.ok(!/[│|]/.test(row.slice(c.start, c.end)));
  }
});

test("grid cells: ASCII markdown bars split cells too", () => {
  assert.deepEqual(cellText("| שם | ערך |").map(([t]) => String(t).trim()), ["שם", "ערך"]);
});

test("splitSpansAtCells: pieces never straddle a cell edge, and cover every char", () => {
  const row = TMUX_TABLE[2];
  const cells = gridCells(row);
  // xterm's span shapes: (a) one span per Hebrew word (fallback font) and
  // (b) one span for the whole row (a font with Hebrew at cell width).
  const words = row.split(/([֐-׿]+)/).filter((x) => x.length > 0);
  for (const spans of [words, [row]]) {
    const plan = splitSpansAtCells(spans, cells);
    let off = 0;
    let rebuilt = "";
    for (let i = 0; i < spans.length; i++) {
      let pos = 0;
      for (const p of plan[i]) {
        assert.equal(p.from, pos, "pieces are contiguous");
        const a = off + p.from;
        const b = off + p.to;
        rebuilt += row.slice(a, b);
        const inCell = cells.findIndex((c) => a >= c.start && a < c.end);
        assert.equal(p.cell, inCell);
        if (p.cell >= 0) assert.ok(b <= cells[p.cell].end, "piece ends inside its cell");
        else assert.ok(!cells.some((c) => a < c.start && b > c.start), "outside piece stops at a cell");
        pos = p.to;
      }
      assert.equal(pos, spans[i].length, "every char of the span is covered");
      off += spans[i].length;
    }
    assert.equal(rebuilt, row);
  }
  // The header's two-word cell is one cell id across the word spans.
  const plan = splitSpansAtCells(words, cells);
  const ids = new Set<number>();
  words.forEach((w, i) => {
    if (w === "פעילות" || w === "אחרונה") for (const p of plan[i]) ids.add(p.cell);
  });
  assert.equal(ids.size, 1, "both words of 'פעילות אחרונה' share one isolate");
});

test("splitSpansAtCells: an empty span yields no pieces", () => {
  assert.deepEqual(splitSpansAtCells(["", "ab"], []), [[], [{ from: 0, to: 2, cell: -1 }]]);
});
