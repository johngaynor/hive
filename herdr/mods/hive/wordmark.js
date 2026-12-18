// The top of the sidebar: its sizes, and the version of hive under the word, as
// pixels, since Herdr has no font like the word's. It imports nothing of
// Herdr's, so that the tests can run it. main.js draws it.

/** The size of hive.svg, which fills the sidebar's own width of 320, with SIDE free on each side. */
export const WORD = { width: 288, height: 112 };
export const SIDE = 16;
/** What is free above the word, between it and the version, and below that. */
export const TOP = 8;
export const GAP = 8;
const BOTTOM = 8;
/** How big each pixel of the version is while the word has its full size, and how many rows of them there are. */
const PIXEL = 3;
export const ROWS = 5;
/** How far the version's shadow is to the right and down, which is about as much of a pixel as the word's own. */
const SHADOW = PIXEL / 3;
/** How high all of it is, which the layout has too. */
export const HEIGHT = TOP + WORD.height + GAP + ROWS * PIXEL + SHADOW + BOTTOM;

const GLYPHS = {
  v: ["...", "...", "#.#", "#.#", ".#."],
  ".": [".", ".", ".", ".", "#"],
  0: ["###", "#.#", "#.#", "#.#", "###"],
  1: [".#.", "##.", ".#.", ".#.", "###"],
  2: ["###", "..#", "###", "#..", "###"],
  3: ["###", "..#", "###", "..#", "###"],
  4: ["#.#", "#.#", "###", "..#", "..#"],
  5: ["###", "#..", "###", "..#", "###"],
  6: ["###", "#..", "###", "#.#", "###"],
  7: ["###", "..#", "..#", "..#", "..#"],
  8: ["###", "#.#", "###", "#.#", "###"],
  9: ["###", "#.#", "###", "..#", "###"],
};

/**
 * The runs of pixels that write `version` after a v, each with its left, top and
 * width, and how wide all of it is, in pixels of its own. What comes after the
 * three numbers, such as -beta.1, is left out. Null when it isn't known.
 */
export function pixelsOf(version) {
  const numbers = /^\d+\.\d+\.\d+/.exec(version ?? "")?.[0];
  if (numbers === undefined) return null;
  const glyphs = [...`v${numbers}`].map((letter) => GLYPHS[letter]);
  const rows = Array.from({ length: ROWS }, (_, row) => glyphs.map((glyph) => glyph[row]).join("."));
  const runs = rows.flatMap((row, top) => [...row.matchAll(/#+/g)].map((run) => ({ left: run.index, top, width: run[0].length })));
  return { width: rows[0].length, runs };
}

/**
 * What to draw of `pixels`, as `pixelsOf` gives them, under a word of this width,
 * and how high that is. The shadow ends where the word does, as the word's own
 * does, and comes first, so that it is never over a digit.
 */
export function rectanglesOf(pixels, width) {
  const scale = width / WORD.width;
  const [size, offset] = [PIXEL * scale, SHADOW * scale];
  const start = width - offset - pixels.width * size;
  const digits = pixels.runs.map((run) => ({ left: start + run.left * size, top: run.top * size, width: run.width * size, height: size, shadow: false }));
  const shadows = digits.map((digit) => ({ ...digit, left: digit.left + offset, top: digit.top + offset, shadow: true }));
  return { height: ROWS * size + offset, rectangles: [...shadows, ...digits] };
}
