// The pieces of the pixel hive, and which of them show. It imports nothing of
// Herdr's, so that the tests can run it.
//
// Herdr can't draw a scene like this one, but it plays GIFs. So the scene is a
// still picture, with a GIF over it for each thing that moves, see-through but
// for that thing. Any mix of what the minis do is then a choice of pieces.
//
// A bee around the hive is a card, one bee for each, up to BEES. One that is
// working has a calm bee, bee-1 to bee-16, one that asks you an agitated bee,
// agitated-1 to agitated-16, and one that is stuck a furious bee, furious-1 to
// furious-16. The number is the bee's place. Each place has a loop of its own,
// whatever the bee's mood, so that the first N places show N bees. herdr/bees.ts
// makes them, and a bee drawn by hand may replace any of them. A bee to a mini,
// bees-1 to bees-3, is a test run that went to that mini.
//
// A calm bee has a small bee behind it for each subagent that its card has open,
// up to MOST_SMALL. Those are in the bee's own GIF, so that they keep up with it:
// bee-1-with-1 to bee-16-with-3, the place and then how many small bees.
import { shownAs } from "./answers.js";

/** The size of the whole picture, in its own big pixels. */
export const PICTURE = { width: 420, height: 236 };
/** The part of it that has something in it, with a little room to the sides. */
const ISLAND = { width: 412, height: 230 };
/** How many minis the picture has. */
const MINIS = 3;
/** How many places there are for bees around the hive, which those of every mood share. */
const BEES = 16;
/** The most small bees that a working card has, one for each open subagent: behind its bee here, and before its line in Agents. */
export const MOST_SMALL = 3;
/** The moods of the bees around the hive, with the pieces of each. Those of the first mood get their places first. */
const MOODS = [
  { mood: "furious", piece: "furious" },
  { mood: "agitated", piece: "agitated" },
  { mood: "working", piece: "bee" },
];
/** Where every bee around the hive goes, whose GIF has its whole loop. */
const AROUND = [85, 0, 214, 169];

/** The piece of a working card's bee in the place `n`, with as many small bees behind it as the card has subagents open, up to MOST_SMALL. */
const beeWith = (n, open) => (open > 0 ? `bee-${n}-with-${Math.min(open, MOST_SMALL)}` : `bee-${n}`);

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
  ...Object.fromEntries(MOODS.flatMap(({ piece }) => Array.from({ length: BEES }, (_, i) => [`${piece}-${i + 1}`, AROUND]))),
  ...Object.fromEntries(Array.from({ length: BEES * MOST_SMALL }, (_, i) => [beeWith(Math.floor(i / MOST_SMALL) + 1, (i % MOST_SMALL) + 1), AROUND])),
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
 * are the next three. `counts` is how many cards have a bee of each mood, and
 * how many subagents each working card has open, as moodCounts gives them. With
 * more cards than places, the furious bees show first, then the agitated ones,
 * then the working ones. The hive sleeps while none of the machines runs tests
 * and no bee flies around it.
 */
export function piecesOf(rows, counts) {
  const minis = rows.slice(1, 1 + MINIS);
  const each = (state, piece) => minis.flatMap((mini, i) => (mini.state === state ? [`${piece}-${i + 1}`] : []));
  const bees = MOODS.flatMap(({ mood, piece }) => Array.from({ length: counts[mood] }, (_, i) => ({ piece, open: mood === "working" ? counts.subagents?.[i] : 0 })));
  const around = bees.slice(0, BEES).map(({ piece, open }, i) => (open > 0 ? beeWith(i + 1, open) : `${piece}-${i + 1}`));
  if (around.length === 0 && !rows.some(({ state }) => state === "busy")) return ["asleep", ...each("unreachable", "down")];
  return ["awake", "glow", ...each("busy", "path"), ...each("unreachable", "down"), ...around, ...each("busy", "bees")];
}

/** How many of `cards` are working, with the cards whose answer or resume is on its way, as they show in the Agents section. `sent` is what seen.js's `sent` gives. */
export function workingCount(cards, sent) {
  const answered = new Map(Object.entries(sent));
  return cards.filter((card) => shownAs(card, answered).status === "Working").length;
}

/** How many of `cards` have a bee of each mood: a furious one for each that is stuck, an agitated one for each that asks you something or waits for your approval, and a working one for each that workingCount counts. So a card whose answer or resume is on its way has a working bee. `subagents` is how many each working card has open, in the order of the cards. */
export function moodCounts(cards, sent) {
  const answered = new Map(Object.entries(sent));
  const having = (...statuses) => cards.filter((card) => statuses.includes(shownAs(card, answered).status));
  const subagents = having("Working").map((card) => card.subagents ?? 0); // Just after an update of the panel, a card can still have no number.
  return { furious: having("Stuck").length, agitated: having("Asking", "Approve?").length, working: workingCount(cards, sent), subagents };
}

/** How big to draw each pixel of the picture for the island to fit. Only whole and half sizes keep them even. */
export function scaleFor(width, height) {
  return Math.max(1, Math.floor(2 * Math.min(width / ISLAND.width, height / ISLAND.height)) / 2);
}
