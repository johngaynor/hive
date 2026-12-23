// What the tiles Space and Factory of V3's view Settings share: which space to read,
// what the tile Space, which space.js fills, last read of it, and which factory was
// clicked there, for the tile Factory, which factory-tile.js draws, to draw it.
// Only the tile Space reads. It is a file of its own so that the tile Factory needs
// nothing of how the space is read and changed.
//
// Herdr keeps shared values over a restart and while Vibe shows, when an old read
// would pass for the one now, so the tile Space forgets both each time it is made
// anew: as Herdr starts, and as you come back from Vibe.
import { setShared, shared, spaces } from "herdr";
import { here as chatHere } from "./chat.js";
import { seen } from "./seen.js";
import { current } from "./space-chat.js";

const READ = "hive-space-read";
const CLICKED = "hive-space-factory";
/** Why the space can't be read in a Herdr space on another computer. */
export const ELSEWHERE = "it is on another computer";
/** What both tiles say in no hive space, before the first read, and when a read failed, as `problem` says. */
export const NO_SPACE = "This folder is in no hive space.";
export const LOOKING = "Looking…";
export const unreadLine = (problem) => `Couldn't read the space: ${problem}`;

/** The id of the Herdr space you are in, and what space.ts is to be given there, as `ask`. That is null when it can't be asked, with why as `problem`, or with none when main.js hasn't looked at this Herdr space yet. */
export function where() {
  const id = spaces().find((space) => space.active)?.id ?? null;
  const { folder, away } = chatHere();
  if (away) return { id, ask: null, problem: ELSEWHERE };
  const { space = null, cards, problem } = seen();
  if (cards === undefined || space !== id) return { id, ask: null };
  const name = current();
  if (name === null && problem) return { id, ask: null, problem };
  return { id, ask: [name ?? "", folder ?? ""] };
}

/** What the tile Space last knew: the `space` as space.ts prints it, null in none, or undefined before it was read, why the last read failed, as `problem`, if it did, and the id of the Herdr space that both are of, as `of`. Null before the first read. */
export function spaceRead() {
  return shared(READ) ?? null;
}

export function tellSpaceRead(known) {
  if (JSON.stringify(known) !== JSON.stringify(spaceRead())) setShared(READ, known); // It has every part of Herdr drawn again.
}

/** What there is to draw of `known`, as spaceRead gives it, where you are, as `where` gives it: nothing that is of another Herdr space, and why the space can't be read here, when it can't. */
export function knownHere(known, { id, problem }) {
  const here = known?.of === id ? known : {};
  return problem === undefined ? here : { ...here, problem };
}

/** The factory that was clicked last, by its `folder`, the name of the hive `space` that listed it and the id of the Herdr space, as `of`, or null. */
export function clicked() {
  return shared(CLICKED) ?? null;
}

export function click(factory) {
  if (JSON.stringify(factory) !== JSON.stringify(clicked())) setShared(CLICKED, factory); // It has every part of Herdr drawn again.
}

/** The factory that `at`, as `clicked` gives it, is of in what is `known`, or null when it is of another space, or the space no longer lists it. */
export function clickedIn({ of, space }, at) {
  if (!space || at === null || at.of !== of || at.space !== space.name) return null;
  return space.factories.find(({ folder }) => folder === at.folder) ?? null;
}

/** The factory to draw of the space that is `known`: the one clicked, or else the one in use, or null with neither. */
export function factoryDrawn(known, at) {
  return clickedIn(known, at) ?? known.space?.factories.find(({ used }) => used) ?? null;
}
