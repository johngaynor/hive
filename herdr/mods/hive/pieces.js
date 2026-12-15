// The pieces of the pixel hive, and which of them show. It imports nothing of
// Herdr's, so that the tests can run it.
//
// Herdr can't draw a scene like this one, but it plays GIFs. So the scene is a
// still picture, with a GIF over it for each thing that moves, see-through but
// for that thing. Any mix of what the minis do is then a choice of pieces.
//
// A bee around the hive is a card that is working, one bee for each, up to
// BEES. They are bee-1 to bee-8, each a loop of its own, so that the first N of
// them show N bees. herdr/bees.ts makes them, and a bee drawn by hand may
// replace any of them. A bee to a mini, bees-1 to bees-3, is a test run that
// went to that mini.
import { shownAs } from "./answers.js";

/** The size of the whole picture, in its own big pixels. */
export const PICTURE = { width: 420, height: 236 };
/** The part of it that has something in it, with a little room to the sides. */
const ISLAND = { width: 412, height: 230 };
/** How many minis the picture has. */
const MINIS = 3;
/** How many bees fly around the hive, which is as many working cards as it shows. */
const BEES = 8;

/**
 * Where each piece goes in the picture, as its left, top, width and height there.
 *
 * Its GIF is twice as big, so that it stays sharp, and has a clear pixel of the
 * picture more on each side, which is to be cut off. Herdr blends the edge of an
 * image with whatever it keeps beside that, which can show as a thin line.
 */
export const PIECES = {
  asleep: [0, 0, 420, 236],
  awake: [0, 0, 420, 236],
  glow: [100, 90, 180, 82],
  ...Object.fromEntries(Array.from({ length: BEES }, (_, i) => [`bee-${i + 1}`, [85, 0, 214, 169]])),
  "path-1": [44, 148, 101, 54],
  "path-2": [269, 92, 113, 60],
  "path-3": [44, 36, 94, 67],
  "down-1": [76, 148, 42, 30],
  "down-2": [320, 92, 42, 30],
  "down-3": [76, 36, 42, 30],
  "bees-1": [85, 112, 91, 73],
  "bees-2": [136, 72, 221, 85],
  "bees-3": [84, 30, 95, 123],
};

/**
 * The pieces that show, the lowest first.
 *
 * The hive is this computer, and the first of `rows` is how it stands. The minis
 * are the next three. `working` is how many cards are working, and a bee flies
 * around the hive for each of them. The hive sleeps while none of the machines
 * runs tests and no card is working.
 */
export function piecesOf(rows, working) {
  const minis = rows.slice(1, 1 + MINIS);
  const each = (state, piece) => minis.flatMap((mini, i) => (mini.state === state ? [`${piece}-${i + 1}`] : []));
  const around = Array.from({ length: Math.min(working, BEES) }, (_, i) => `bee-${i + 1}`);
  if (around.length === 0 && !rows.some(({ state }) => state === "busy")) return ["asleep", ...each("unreachable", "down")];
  return ["awake", "glow", ...each("busy", "path"), ...each("unreachable", "down"), ...around, ...each("busy", "bees")];
}

/** How many of `cards` are working, with the cards whose answer or resume is on its way, as they show in the Agents section. `sent` is what seen.js's `sent` gives. */
export function workingCount(cards, sent) {
  const answered = new Map(Object.entries(sent));
  return cards.filter((card) => shownAs(card, answered).status === "Working").length;
}

/** How big to draw each pixel of the picture for the island to fit. Only whole and half sizes keep them even. */
export function scaleFor(width, height) {
  return Math.max(1, Math.floor(2 * Math.min(width / ISLAND.width, height / ISLAND.height)) / 2);
}
