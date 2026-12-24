// Which combs and cells of the hive scene show, where they are, and how big it is
// drawn. It imports nothing of Herdr's, so that the tests can run it.
//
// The scene is a hive on a honeycomb floor. A comb rises from the floor for each 6
// cards under way, which is every status but Finished, and each of its cells is one
// card, in the state of that card's status. At the left and the right, a smaller comb
// stands on a cloud for each rented machine that is connected, with one working cell
// while it runs tests. moving.js has how they rise and sink and the bees, hive-art.js
// the shapes and colours, and hive-scene.js paints them.
import { shownAs } from "./answers.js";
import { slotsOf } from "./hive-art.js";

/**
 * The layout of the scene, by the name of the picture of its floor, which
 * herdr/bees.ts makes: the panel of the design, in its own pixels. `width` and `height`
 * are the size of the picture, and `cy` how far down its middle the hive stands. `rx` and
 * `ry` are how far the floor goes to the sides and up and down. `cols` is how far from
 * the middle each column of cloud banks is, on both sides, from the outer one in, with
 * `rows` of them, the first at `y` and each `dy` under the one before, and every other
 * column `stag` lower. The clouds of the rented machines are there. `s` is how big the
 * banks, the clouds and the combs on them are. `arc` is how high the bees fly between the
 * hive and a comb. `at` is the cells of the floor that the combs rise from, as their
 * column and row, in the order that the combs fill.
 */
export const LAYOUTS = {
  panel: {
    width: 734, height: 210, cy: 116, rx: 222, ry: 92, s: 0.65, arc: 30, cols: [340, 293, 246], rows: 4, y: 44, dy: 43, stag: 14,
    at: [[-4, 4], [4, -6], [4, 4], [-4, -6], [-8, -2], [8, -2], [-8, 6], [8, 6]],
  },
};

/** The order in which the cells of a comb fill, by their place in AROUND of hive-art.js. Those in front fill first. */
export const SLOT = [5, 6, 2, 4, 0, 1];
/** How many places AROUND has: the cells, and the core in the middle, which is no card. */
const PLACES = SLOT.length + 1;

/** The state of a card's cell, by its status. The design has none for On PR. */
const STATES = { Working: "work", "On PR": "work", Asking: "ask", "Approve?": "ask", Stuck: "stuck", "See PR": "merge", "No PR": "nopr" };

/** The seat of each key of `there`, out of `count`: the one that it has in `seats`, or else the first that is free. It has none while all are taken. */
function seated(there, seats, count) {
  const now = new Map([...seats].filter(([key]) => there.has(key)));
  const taken = new Set(now.values());
  let free = 0;
  for (const key of there.keys()) {
    if (now.has(key)) continue;
    while (taken.has(free)) free++;
    if (free >= count) break;
    now.set(key, free);
    taken.add(free);
  }
  return now;
}

/**
 * The combs that show for `cards`. `sent` is what seen.js's `sent` gives. `seats` has
 * the cell of each card that had one at the last look, by its folder, counted through
 * all the combs, and this gives the ones now. cards.ts sorts the cards by status, so
 * without them a card would go to another cell with each change. A card that isn't in
 * `cards`, as when its repo couldn't be read, loses its cell. One with no cell takes
 * the first that is free, and has none while all are taken.
 *
 * Each comb has its `index` in the layout, the place on the floor that it rises from,
 * as `at`, `cells`, the state of each place of AROUND, or null for one with no card, and
 * `cards`, the folder of the card in each.
 */
export function combsOf(cards, sent, seats = new Map(), { at } = LAYOUTS.panel) {
  const answered = new Map(Object.entries(sent));
  const states = new Map(cards.map((card) => [card.folder, STATES[shownAs(card, answered).status]]).filter(([, state]) => state !== undefined));
  const now = seated(states, seats, at.length * SLOT.length);
  const combs = at.map((place, index) => ({ index, at: place, cells: Array(PLACES).fill(null), cards: Array(PLACES).fill(null) }));
  for (const [folder, seat] of now) {
    const comb = combs[Math.floor(seat / SLOT.length)];
    const place = SLOT[seat % SLOT.length];
    comb.cells[place] = states.get(folder);
    comb.cards[place] = folder;
  }
  return { seats: now, combs: combs.filter(({ cells }) => cells.some((state) => state !== null)) };
}

/** How many of `machines`, as tests.js shares them, are rented and connected, or null when that isn't known: before the first read, when the dispatcher can't say how its machines stand, and when it is of an older hive, which doesn't say which are rented. */
export function rentedCount(machines) {
  if (machines.length === 0 || machines.some(({ isRented }) => isRented === undefined)) return null;
  return machines.filter(({ isRented }) => isRented).length;
}

/**
 * The combs on clouds that show for `machines`, as tests.js shares them: one for each
 * that is rented and connected, on a slot of `layout`, with a working cell while it runs
 * tests. `seats` has the slot of each one that had one at the last look, by its name, and
 * this gives the ones now. One with no slot takes the first that is free, and has none
 * while all are taken.
 *
 * Each comb is as combsOf has it, with its slot as `at`, and the name of its machine as
 * `of` and in the place of its working cell.
 */
export function cloudsOf(machines, seats = new Map(), layout = LAYOUTS.panel) {
  const slots = slotsOf(layout);
  const rented = new Map(machines.filter(({ isRented }) => isRented).map(({ name, state }) => [name, state]));
  const now = seated(rented, seats, slots.length);
  const combs = [...now].sort(([, a], [, b]) => a - b).map(([name, index]) => {
    const only = (value) => Array.from({ length: PLACES }, (_, place) => (place === SLOT[0] && rented.get(name) === "busy" ? value : null));
    return { index, at: slots[index], of: name, cells: only("work"), cards: only(name) };
  });
  return { seats: now, combs };
}

/** How high the tile Needs you is in the layout hive-v3, which is its height while its rows show, and the least that it has while the scene does. */
export const TILE = 240;
/** What the frame of a tile takes of its width: a padding of 12 and a border of 1 at each side. */
const FRAME = 26;
/** How much higher than the scene the tile is asked to be at least: 22 for the padding of 10 and the border of 1 at its top and its bottom, 20 for a head row on one line, 8 for the gap under that, and 4 to spare. */
const AROUND_SCENE = 54;

/**
 * How the scene is drawn in a tile that is `width` wide: the `size` of each of its
 * pixels, the biggest whole or half one that fits, and at least 0.5, and where its
 * `left` edge is in the room inside the frame, which is less than 0 where the scene is
 * cut off at both sides. `height` is how high the tile is asked to be, which
 * has room for all of the scene's height under a head row on one line.
 */
export function sceneOf(width, layout = LAYOUTS.panel) {
  const room = width - FRAME;
  const size = Math.max(0.5, Math.floor((2 * room) / layout.width) / 2);
  return { size, left: Math.round((room - layout.width * size) / 2), height: Math.max(TILE, AROUND_SCENE + layout.height * size) };
}