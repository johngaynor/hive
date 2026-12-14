// The pieces of the pixel hive, and which of them show. It imports nothing of
// Herdr's, so that the tests can run it.
//
// Herdr can't draw a scene like this one, but it plays GIFs. So the scene is a
// still picture, with a GIF over it for each thing that moves, see-through but
// for that thing. Any mix of what the minis do is then a choice of pieces.

/** The size of the whole picture, in its own big pixels. */
export const PICTURE = { width: 420, height: 236 };
/** The part of it that has something in it, with a little room to the sides. */
const ISLAND = { width: 412, height: 230 };
/** How many minis the picture has. */
const MINIS = 3;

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
  around: [85, 0, 214, 169],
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
 * are the next three. The hive sleeps while none of the machines runs tests.
 */
export function piecesOf(rows) {
  const minis = rows.slice(1, 1 + MINIS);
  const each = (state, piece) => minis.flatMap((mini, i) => (mini.state === state ? [`${piece}-${i + 1}`] : []));
  if (!rows.some(({ state }) => state === "busy")) return ["asleep", ...each("unreachable", "down")];
  return ["awake", "glow", ...each("busy", "path"), ...each("unreachable", "down"), "around", ...each("busy", "bees")];
}

/** How big to draw each pixel of the picture for the island to fit. Only whole and half sizes keep them even. */
export function scaleFor(width, height) {
  return Math.max(1, Math.floor(2 * Math.min(width / ISLAND.width, height / ISLAND.height)) / 2);
}
