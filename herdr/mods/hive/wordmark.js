// The word hive and the version of hive beside it in the head row, which views.js
// draws. The version is drawn as pixels, since Herdr has no font like the word's. It
// imports nothing of Herdr's, so that the tests can run it.

/** The size of hive.svg. */
export const WORD = { width: 288, height: 112 };
/** How many rows of pixels the version has. */
export const ROWS = 5;

/** The colour of each row of the version's pixels, which is the one that hive.svg has at that height. */
const COLORS = ["#ffd787", "#ffd75f", "#ffaf00", "#ffaf00", "#d78700"];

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
  const letters = [...`v${numbers}`];
  const rows = Array.from({ length: ROWS }, (_, row) => letters.map((letter) => GLYPHS[letter][row]).join("."));
  const runs = rows.flatMap((row, top) => [...row.matchAll(/#+/g)].map((run) => ({ left: run.index, top, width: run[0].length })));
  return { width: rows[0].length, runs };
}

/** How big each pixel of the version is. */
const SMALL = 2;

/**
 * What to draw of `pixels`, as `pixelsOf` gives them, beside a word of this height,
 * each with its colour, and how wide all of it is. The tops are from the top of the
 * word, and the lowest row ends where the word does.
 */
export function versionBeside(pixels, height) {
  const top = height - ROWS * SMALL;
  const rectangles = pixels.runs.map((run) => ({ left: run.left * SMALL, top: top + run.top * SMALL, width: run.width * SMALL, height: SMALL, color: COLORS[run.top] }));
  return { width: pixels.width * SMALL, rectangles };
}
