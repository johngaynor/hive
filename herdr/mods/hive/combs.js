// Which combs and cells of the hive scene show, and how big it is drawn. It imports
// nothing of Herdr's, so that the tests can run it.
//
// The scene is a hive on a honeycomb floor. A comb rises from the floor for each 6
// cards under way, which is every status but Finished, and each of its cells is one
// card, in the state of that card's status. moving.js has how they rise and sink and
// the bees, hive-art.js the shapes and colours, and hive-scene.js paints them.
import { shownAs } from "./answers.js";

/**
 * The layouts of the design, in its own pixels. `width` and `height` are the size of
 * the picture, and `cy` how far down its middle the hive stands. `rx` and `ry` are how
 * far the floor goes to the sides and up and down. `cols` is how far from the middle
 * each column of cloud banks is, on both sides, from the outer one in, with `rows` of
 * them, the first at `y` and each `dy` under the one before, and every other column
 * `stag` lower. `s` is how big the banks are. `arc` is how high the bees fly between the
 * hive and a comb. `at` is the cells of the floor that the combs rise from, as their
 * column and row, in the order that the combs fill.
 */
export const LAYOUTS = {
  strip: {
    width: 734, height: 136, cy: 84, rx: 212, ry: 62, s: 0.55, arc: 14, cols: [343, 306, 269, 232], rows: 3, y: 38, dy: 37, stag: 9,
    at: [[-4, 2], [4, -4], [4, 2], [-4, -4], [-8, -4], [8, 2], [-8, 2], [8, -4]],
  },
};

/** The order in which the cells of a comb fill, by their place in AROUND of hive-art.js. Those in front fill first. */
export const SLOT = [5, 6, 2, 4, 0, 1];
/** How many places AROUND has: the cells, and the core in the middle, which is no card. */
const PLACES = SLOT.length + 1;

/** The state of a card's cell, by its status. The design has none for On PR. */
const STATES = { Working: "work", "On PR": "work", Asking: "ask", "Approve?": "ask", Stuck: "stuck", "See PR": "merge", "No PR": "nopr" };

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
export function combsOf(cards, sent, seats = new Map(), { at } = LAYOUTS.strip) {
  const answered = new Map(Object.entries(sent));
  const states = new Map(cards.map((card) => [card.folder, STATES[shownAs(card, answered).status]]).filter(([, state]) => state !== undefined));
  const now = new Map([...seats].filter(([folder]) => states.has(folder)));
  const taken = new Set(now.values());
  let free = 0;
  for (const folder of states.keys()) {
    if (now.has(folder)) continue;
    while (taken.has(free)) free++;
    if (free >= at.length * SLOT.length) break;
    now.set(folder, free);
    taken.add(free);
  }
  const combs = at.map((place, index) => ({ index, at: place, cells: Array(PLACES).fill(null), cards: Array(PLACES).fill(null) }));
  for (const [folder, seat] of now) {
    const comb = combs[Math.floor(seat / SLOT.length)];
    const place = SLOT[seat % SLOT.length];
    comb.cells[place] = states.get(folder);
    comb.cards[place] = folder;
  }
  return { seats: now, combs: combs.filter(({ cells }) => cells.some((state) => state !== null)) };
}

/** How high the tile Needs you is in the layout hive-v3, where the strip at its own size leaves room for rows. */
const TILE = 240;
/** What the frame of a tile takes of its width: a padding of 12 and a border of 1 at each side. */
const FRAME = 26;

/**
 * How the strip is drawn in a tile that is `width` wide: the `size` of each of its
 * pixels, the biggest whole or half one that fits, and at least 0.5, and where its
 * `left` edge is in the room inside the frame, which is less than 0 where the strip is
 * cut off at both sides. `height` is how high the tile has to be for its rows to keep
 * their room.
 */
export function stripOf(width) {
  const { strip } = LAYOUTS;
  const room = width - FRAME;
  const size = Math.max(0.5, Math.floor((2 * room) / strip.width) / 2);
  return { size, left: Math.round((room - strip.width * size) / 2), height: TILE + Math.max(0, strip.height * (size - 1)) };
}
