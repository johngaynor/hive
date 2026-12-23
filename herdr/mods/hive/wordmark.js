// The top of the sidebar: its sizes, the version of hive under the word, as
// pixels, since Herdr has no font like the word's, and the line beside it with a
// bee for each test run, which main.js draws. Also the version beside the word in
// the top row of hive-v3, which views.js draws. It imports nothing of Herdr's, so
// that the tests can run it.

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
/** How high the row under the word is. The version's digits end at its bottom, and their shadow reaches into what is free below it. */
const ROW = 16;
/** How far the version's shadow reaches to the right of the digits and below them. Its line is 1 thick. */
const SHADOW = 2;
/** How high all of it is, which the layout has too. */
export const HEIGHT = TOP + WORD.height + GAP + ROW + BOTTOM;

/** The colour of each row of the version's pixels, which is the one that hive.svg has at that height, and of its shadow. */
const COLORS = ["#ffd787", "#ffd75f", "#ffaf00", "#ffaf00", "#d78700"];
const SHADE = "#af8700";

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
 * The line of shadow that a glyph has, as rectangles in the measures of the word
 * at its full size, from the glyph's own top left. It is the outline, 1 thick, of
 * the glyph with its closed holes filled, moved to the right and down, without
 * what the glyph covers.
 */
function shadowOf(glyph) {
  // The pixels around the glyph that can be reached from its top left corner, so not those in a closed hole.
  const outside = new Set();
  const isOutside = (x, y) => x < 0 || y < 0 || x >= glyph[0].length || y >= ROWS || outside.has(`${x},${y}`);
  const reached = [[-1, -1]];
  for (const [x, y] of reached) {
    if (x < -1 || y < -1 || x > glyph[0].length || y > ROWS || glyph[y]?.[x] === "#" || outside.has(`${x},${y}`)) continue;
    outside.add(`${x},${y}`);
    reached.push([x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]);
  }
  const isShape = (x, y) => !isOutside(Math.floor((x - SHADOW) / PIXEL), Math.floor((y - SHADOW) / PIXEL));
  // Corners count too, so that the line has no gap where it turns into a notch.
  const isEdge = (x, y) => [-1, 0, 1].some((across) => [-1, 0, 1].some((down) => !isShape(x + across, y + down)));
  const isLine = (x, y) => isShape(x, y) && isEdge(x, y) && glyph[Math.floor(y / PIXEL)]?.[Math.floor(x / PIXEL)] !== "#";

  const lines = [];
  for (let top = 0; top < ROWS * PIXEL + SHADOW; top++) {
    const row = Array.from({ length: glyph[0].length * PIXEL + SHADOW }, (_, x) => (isLine(x, top) ? "#" : ".")).join("");
    for (const { index: left, 0: { length: width } } of row.matchAll(/#+/g)) {
      // One that goes on from the row above is made higher, so that there are fewer to draw.
      const above = lines.find((line) => line.left === left && line.width === width && line.top + line.height === top);
      if (above) above.height++;
      else lines.push({ left, top, width, height: 1 });
    }
  }
  return lines;
}

/** The shadow of each glyph, worked out once. None reaches the next glyph, which is a pixel away. */
const SHADOWS = Object.fromEntries(Object.entries(GLYPHS).map(([letter, glyph]) => [letter, shadowOf(glyph)]));

/**
 * The runs of pixels that write `version` after a v, each with its left, top and
 * width, and how wide all of it is, in pixels of its own, and the lines of its
 * shadow, in the measures of the word at its full size. What comes after the
 * three numbers, such as -beta.1, is left out. Null when it isn't known.
 */
export function pixelsOf(version) {
  const numbers = /^\d+\.\d+\.\d+/.exec(version ?? "")?.[0];
  if (numbers === undefined) return null;
  const letters = [...`v${numbers}`];
  const rows = Array.from({ length: ROWS }, (_, row) => letters.map((letter) => GLYPHS[letter][row]).join("."));
  const runs = rows.flatMap((row, top) => [...row.matchAll(/#+/g)].map((run) => ({ left: run.index, top, width: run[0].length })));
  let start = 0;
  const shadows = letters.flatMap((letter) => {
    const from = start * PIXEL;
    start += GLYPHS[letter][0].length + 1;
    return SHADOWS[letter].map((line) => ({ ...line, left: from + line.left }));
  });
  return { width: rows[0].length, runs, shadows };
}

/**
 * What to draw of `pixels`, as `pixelsOf` gives them, under a word of this width,
 * each with its colour. The shadow ends where the word does, as the word's own
 * does, and comes first, so that it is never over a digit.
 */
export function rectanglesOf(pixels, width) {
  const scale = width / WORD.width;
  const [start, top] = [WORD.width - SHADOW - pixels.width * PIXEL, ROW - ROWS * PIXEL];
  const scaled = (r, color) => ({ left: (start + r.left) * scale, top: (top + r.top) * scale, width: r.width * scale, height: r.height * scale, color });
  const shadows = pixels.shadows.map((line) => scaled(line, SHADE));
  const digits = pixels.runs.map((run) => scaled({ left: run.left * PIXEL, top: run.top * PIXEL, width: run.width * PIXEL, height: PIXEL }, COLORS[run.top]));
  return { rectangles: [...shadows, ...digits] };
}

/** How big each pixel of the version is in the top row of hive-v3. */
const SMALL = 2;

/**
 * What to draw of `pixels`, as `pixelsOf` gives them, beside a word of this height
 * in the top row of hive-v3, each with its colour, and how wide all of it is. It has
 * no shadow. The tops are from the top of the word, and the lowest row ends where the
 * word does.
 */
export function versionBeside(pixels, height) {
  const top = height - ROWS * SMALL;
  const rectangles = pixels.runs.map((run) => ({ left: run.left * SMALL, top: top + run.top * SMALL, width: run.width * SMALL, height: SMALL, color: COLORS[run.top] }));
  return { width: pixels.width * SMALL, rectangles };
}

/** How high the line is, at the bottom of the row. */
const LINE = 4;
/** How big a bee on the line is, where the first one is, and how far each next one is from it. */
const BEE = 16;
const FIRST = 4;
const STEP = 20;
/** The picture of a bee with its wings up, which beat, or flat, which stay still. */
const PICTURES = { up: "bee-beat.gif", flat: "bee-flat.svg" };

/**
 * The line under a word of this width, which ends GAP before the version that
 * `pixelsOf` gives, or where the word does when there is none, and the bees that
 * stand on it, from its left: wings up for each of the runs that `running` counts,
 * then wings flat for each that is `waiting`, as many whole ones as fit. The tops
 * are from the top of the row, so a bee's top is above it, in GAP. The height is
 * the row's, with the version's shadow below it.
 *
 * Each bee has the picture to draw it from: a running one's is bee-beat.gif,
 * whose wings beat by themselves, as Herdr plays it, with no redraw. It is twice
 * as big as the bee, with a clear pixel of the bee on each side to cut off, as
 * the pictures of the hive scene are. A waiting one's is bee-flat.svg, which is still.
 */
export function lineOf(pixels, width, running, waiting) {
  const scale = width / WORD.width;
  const length = pixels === null ? WORD.width : WORD.width - SHADOW - pixels.width * PIXEL - GAP;
  const room = Math.max(0, Math.floor((length - FIRST - BEE) / STEP) + 1);
  const wings = [...Array(running).fill("up"), ...Array(waiting).fill("flat")].slice(0, room);
  return {
    height: (ROW + SHADOW) * scale, // As high as the version, with its shadow, so that the row is as high with no version.
    line: { left: 0, top: (ROW - LINE) * scale, width: length * scale, height: LINE * scale, color: SHADE },
    bees: wings.map((wing, i) => ({ left: (FIRST + STEP * i) * scale, top: (ROW - LINE - BEE) * scale, size: BEE * scale, picture: PICTURES[wing] })),
  };
}
