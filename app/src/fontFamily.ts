// CSS font-family values built from the user's font settings.
//
// Pure, zero imports, so `node --test` can load it (settings.ts imports the
// backend and cannot be loaded there).
//
// 2026-12-08: the value MUST be valid CSS, and that is not cosmetic. Yossi's
// terminal font is the Windows bitmap face `Courier 10,12,15 (120)`. The old
// quoteFamily left any name containing a comma unquoted, so xterm got
// `Courier 10,12,15 (120), "Cascadia Mono", …`, and `Courier 10` is not a
// valid family (an unquoted name must be identifiers, and `10` is a number).
// An invalid font-family drops the WHOLE declaration:
//   - xterm's injected `.xterm-rows { font-family: … }` rule loses it, so the
//     rows inherit the UI font (Segoe UI, proportional);
//   - xterm's WidthCache sets its measuring font with `style.fontFamily = …`,
//     and the CSSOM ignores an invalid value, so it KEEPS the last valid one
//     — the Consolas "unsticker" remeasureFont applies just before.
// Measured in Consolas, painted in Segoe UI: xterm's letter-spacing
// compensation is computed for the wrong font, the spaces come out narrow,
// and every table bar lands where the proportional text pushes it — a
// different x on every row, border lines running past the table.

const GENERIC =
  /^(serif|sans-serif|monospace|cursive|fantasy|math|emoji|fangsong|system-ui|ui-serif|ui-sans-serif|ui-monospace|ui-rounded|-apple-system)$/i;

const MONO_HINT =
  /mono|consolas|cascadia|courier|menlo|fira|jetbrains|iosevka|hack|source code|lucida console/i;

export const MONO_FALLBACK =
  '"Cascadia Mono", "JetBrains Mono", Consolas, "YMUX Mono", ui-monospace, monospace';
export const UI_FALLBACK =
  '-apple-system, "Segoe UI Variable", "Segoe UI", system-ui, sans-serif';

/** One family name as a CSS token: generic keywords stay bare (quoting
 *  `monospace` would make it a family called "monospace"); every other name
 *  becomes a CSS string, which is valid whatever characters it holds. */
export function cssFamilyName(name: string): string {
  const n = name.trim();
  if (GENERIC.test(n)) return n;
  return `"${n.replace(/["\\]/g, "\\$&")}"`;
}

/**
 * 2026-12-08: a family WebView2 cannot draw, mapped to the TrueType face it
 * stands for. Chromium renders no Windows bitmap (.fon) fonts, and their
 * registry names carry pixel sizes and DPI: `Courier 10,12,15 (120)`. Once
 * that name was quoted correctly, the browser skipped it and the terminal
 * landed on Cascadia; Courier's TrueType face is Courier New, which is what
 * the user meant. Other bitmap faces have no TrueType twin and pass through.
 * Mirrors `migrate_terminal_family` in settings.rs, which persists the same
 * rewrite on load; this side covers a value that has not been through it.
 */
export function migrateFamily(family: string): string {
  const m = /^(.*?\S)\s+\d+(?:,\d+)*(?:\s*\(\d+\))?$/.exec(family.trim());
  if (m && m[1].toLowerCase() === "courier") return "Courier New";
  return family;
}

/**
 * The settings value → a font-family list with safe fallbacks. The value is
 * ONE family name (the picker stores a single name, and Windows names may
 * hold commas, digits and parentheses). Only a value that STARTS with a
 * quote is taken as a hand-written CSS list and kept as it is.
 */
export function quoteFamily(family: string): string {
  const trimmed = migrateFamily(family).trim();
  const fallback = MONO_HINT.test(trimmed) ? MONO_FALLBACK : UI_FALLBACK;
  if (trimmed === "") return fallback;
  const head = /^["']/.test(trimmed) ? trimmed : cssFamilyName(trimmed);
  return `${head}, ${fallback}`;
}
