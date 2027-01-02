// The comb of the tile Needs you: a cell for each card in flight, which is every status
// but Finished, filled from the bottom by how far along the card is, and one for each card
// that merged in the last 24 hours, its cap. Under it is a strip of those 24 hours with the
// merges of each. It says which cell each of them has, and which lights the picture is made
// of. comb-picture.js paints them. It imports nothing of Herdr's, so that the tests can run it.
//
// The cell of a card that needs you blinks in red, with a dotted ring that grows out from
// it. As a card merges, its cell flashes, and a ring of the edges of the cells around it
// runs outward, as a fainter one does when a card goes to its next step. The picture goes
// by the number of the frame, which Frames counts, or is asked for as one that stands
// still, where a cell that needs you is steadily red and there is no ring and no flash. The
// top row that is filled of a card's cell shimmers while tests of its worktree run or wait,
// as far as testing() of tests.js has them, but not in the still picture.
//
// At each side of the cells are up to 4 of the rented machines, each a slab on two feet, in
// the colours of how it stands. A machine keeps its place while it is there.
//
// A card merges in the events file before its worktree goes, and the two are read apart. So
// a card that is gone keeps its cell as it was until a read of the merges that began after
// that has ended, which says whether the cell gets a cap or is empty.
//
// With more rows of cells than the window holds, the comb scrolls by whole lights, and the
// machines and the strip stay where they are. This keeps how far, and says how many cards
// that need you are out of view. comb-scroll.js has what you scroll it with.
//
// The lattice, the order of its cells and the look of all of this are those of the design's
// own code, test/herdr/comb-reference.js, which the tests hold this to, light for light.
// That has no look for a machine that can't be reached. Three things differ: the first card
// gets the cell nearest to the middle of the window, which there depends on chance, a row
// below the window that has no room for a cell, as every second one in a narrow tile, is
// passed over, and a cap is grey from 23 hours on and not just after that, as the merges of
// the strip's oldest block are.
import { NEEDS } from "./answers.js";

/** The colours of the lights, by their number in the picture. 0 is no light, 1 to 5 are the design system's grey-5 to grey-1, 6 to 12 honey-dark, honey-shadow, honey-deep, honey, honey-light, honey-pale and honey-glint, 13 is unreachable and 14 reachable. */
export const COLORS = ["", "#444444", "#585858", "#6c6c6c", "#949494", "#bcbcbc", "#875f00", "#af8700", "#d78700", "#ffaf00", "#ffd75f", "#ffd787", "#ffffd7", "#ff5f5f", "#00d700"];
const EMPTY = 1;
const DIM = 2;
const GREY = 3;
const LIGHTER = 4;
const DARK = 6;
const SHADOW = 7;
const DEEP = 8;
const HONEY = 9;
const PALE = 11;
const GLINT = 12;
const RED = 13;
/** The colours of a slab by how its machine stands: its top row, its middle row, its foot row, its feet and the light at the right end of its middle row. One that is switched off looks as an idle one. */
const IDLE_SLAB = [5, 4, 3, 2, 14];
const SLAB_COLORS = { busy: [PALE, HONEY, DEEP, 7, 14], idle: IDLE_SLAB, off: IDLE_SLAB, unreachable: [2, 2, 1, 1, RED] };

const HOUR = 60 * 60 * 1000;
/** How many hours back a merge shows, which is also how many blocks the strip has. */
const HOURS = 24;

/** How big a light is, and how far each is from the next, in pixels. */
export const LIGHT = 2;
export const PITCH = 3;
/** How many lights the picture is high. Of these, the comb's window has the rows before WINDOW. */
const HIGH = 57;
export const WINDOW = 48;
/** The row of lights that is the line of each hour in the strip, and how many merges of an hour have a row over that at most. */
const LINE = 55;
const MOST = 5;
/** The rows of lights that the strip can have, its line last. */
export const STRIP = Array.from({ length: MOST + 1 }, (_, i) => LINE - MOST + i);
/** How many lights at each side of the picture have no cell. */
const SIDE = 14;
/** The row of lights that the middles of the first row of cells are on, and how far apart those of two rows are. */
const TOP = 2;
export const DOWN = 9;
/** How many rows of a cell can be filled. */
export const ROWS = 11;

/** How high the tile Needs you is in the layout hive-v3 at least. */
const TILE = 240;
/** How much higher than the picture the tile is at least: 22 for the padding of 10 and the border of 1 at its top and its bottom, 20 for a head row on one line, 8 for the gap under that, and 4 to spare. */
const AROUND = 54;
/** How high the words under the strip are, and how far under the picture. */
export const WORDS = 14;
export const WORDS_GAP = 4;
/** How high the tile is asked to be with only the comb. What it lists comes on top of that, as heightOf in needs.js says. */
export const TILE_HIGH = Math.max(TILE, AROUND + HIGH * PITCH + WORDS_GAP + WORDS);
/** What the frame of a tile takes of its width: a padding of 12 and a border of 1 at each side. */
const FRAME = 26;
/** How much of the room inside the frame the picture leaves free at least. */
const SPARE = 6;

/** The picture in a tile that is `width` wide: how many lights it is across, as `gw`, how `wide` and `high` it is in pixels, and how far from the `left` of the room inside the tile's frame it is, which puts it in the middle, on a whole pixel. */
export function pictureOf(width) {
  const gw = Math.max(0, Math.floor((width - FRAME - SPARE) / PITCH));
  const wide = gw * PITCH;
  return { gw, wide, high: HIGH * PITCH, left: Math.max(0, Math.round((width - FRAME - wide) / 2)) };
}

/** Where the blocks of the strip are in a picture that is `gw` lights across: the first light of each, and how many lights `wide` each is, with one free before the next. There are none where a block would have no light. */
export function blocksOf(gw) {
  const apart = Math.floor((gw - 16) / HOURS);
  if (apart < 2) return { starts: [], wide: 0 };
  const first = Math.floor((gw - (HOURS * apart - 1)) / 2);
  return { starts: Array.from({ length: HOURS }, (_, i) => first + i * apart), wide: apart - 1 };
}

/** The words under the strip, and where each is, in pixels from the left of the picture, which is `gw` lights across, or from its right for the last. There are none with no strip. */
export function wordsOf(gw) {
  const { starts, wide } = blocksOf(gw);
  if (starts.length === 0) return [];
  const end = (starts.at(-1) + wide - 1) * PITCH + LIGHT;
  return [...[["-24h", 0], ["-18h", 6], ["-12h", 12], ["-6h", 18]].map(([word, block]) => ({ word, left: starts[block] * PITCH })), { word: "now", right: gw * PITCH - end }];
}

/** How long ago a merge was at `now`, in milliseconds. One that is a little later than that, as by another clock, counts as just now. */
const ageOf = ({ time }, now) => Math.max(0, now - Date.parse(time));
const isOfDay = (merge, now) => ageOf(merge, now) < HOURS * HOUR;

/** How many of `merges` each block of the strip has at `now`, the oldest hour first. The hours are counted back from now. */
export function hoursOf(merges, now) {
  const counts = Array(HOURS).fill(0);
  for (const merge of merges) if (isOfDay(merge, now)) counts[HOURS - 1 - Math.floor(ageOf(merge, now) / HOUR)]++;
  return counts;
}

/** How many rows of its cell a card fills that has `at` of its `steps` behind it. */
export function filledRows(at, steps) {
  if (steps === 0) return 1;
  return Math.max(1, Math.round((ROWS * Math.min(at + 1, steps)) / steps));
}

/** Gives numbers from 0 to 1 that look random, the same ones for each `seed`. */
function numbersFrom(seed) {
  let s = seed;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The lights of a line from one light to another, both of them too. It is the same either way. */
function lineOf([x0, y0], [x1, y1]) {
  if (x1 < x0 || (x1 === x0 && y1 < y0)) [x0, y0, x1, y1] = [x1, y1, x0, y0];
  const lights = [];
  const [across, down, way] = [x1 - x0, Math.abs(y1 - y0), y0 < y1 ? 1 : -1];
  let error = across - down;
  for (let x = x0, y = y0; ;) {
    lights.push([x, y]);
    if (x === x1 && y === y1) return lights;
    const twice = 2 * error;
    if (twice > -down) [error, x] = [error - down, x + 1];
    if (twice < across) [error, y] = [error + across, y + way];
  }
}

/** How far the edge of a cell is from its middle, to each side, and up and down. */
export const ASIDE = 5;
export const UP = 6;
const CORNERS = [[0, -UP], [ASIDE, -3], [ASIDE, 3], [0, UP], [-ASIDE, 3], [-ASIDE, -3]];
/** The lights of the edge of every cell, each once, as how far it is from the cell's middle, to the right and down. */
export const EDGE = CORNERS.flatMap((corner, i) => lineOf(corner, CORNERS[(i + 1) % CORNERS.length]))
  .filter(([x, y], i, all) => all.findIndex((light) => light[0] === x && light[1] === y) === i); // A corner is in two lines.
/** The rows that fill a cell, from the bottom up: how far down from the cell's middle each is, and from where to where it goes, which is how far to the right of the middle. */
export const FILL = Array.from({ length: ROWS }, (_, k) => {
  const y = UP - 1 - k;
  const sides = EDGE.filter((light) => light[1] === y).map(([x]) => x);
  return [y, Math.max(...sides.filter((x) => x < 0)) + 1, Math.min(...sides.filter((x) => x > 0)) - 1];
});

/** The light at the middle of the cell of a card that needs you, as how far each of its lights is from the cell's middle, to the right and down. */
const MIDDLE = [[-1, -1], [0, -1], [-1, 0], [0, 0]];
/** How many frames that light and the edge have each of their two colours. */
const BLINK = 8;
/** A ring starts every this many frames. */
const ROUND = 16;
/** The ring in each frame that it is there for, the first and smallest first, each light once, as how far it is from the cell's middle. */
const RINGS = Array.from({ length: 6 }, (_, i) => {
  const out = 2 + i;
  const along = Array.from({ length: out + 1 }, (_, k) => 2 * k - out - 1);
  return [...along.flatMap((x) => [[x, -1 - out], [x, out]]), ...along.slice(1).map((y) => [-1 - out, y]), ...along.map((y) => [out, y])];
});
/** How far to the left of the cell's middle, and up from it, the biggest ring goes. To the right and down it goes one less. */
export const RING = 8;

/** For how many frames the cell of a card that has just merged flashes. */
const FLASH = 4;
/** For how many frames the edges of a ring run outward, and how many cells further in each. */
const RUN = 16;
const SPEED = 0.9;
/** The colour of the edges that a ring has reached when it has run `far`, in cells. */
const runColor = (isMerge, far) => (isMerge ? (far < 5 ? HONEY : DEEP) : far < 4 ? LIGHTER : far < 9 ? GREY : DIM);
/** How many machines have a place at the sides, the first half of them at the left, from the top down. */
const PLACES = 8;
/** The lights of a slab, each as how far it is from the slab's corner, to the right and down, and which of its colours it has. */
export const SLAB = [
  ...[0, 1, 2].flatMap((y) => Array.from({ length: 9 }, (_, x) => [x, y, x === 8 && y === 1 ? 4 : y])),
  [1, 3, 3],
  [7, 3, 3],
];
/** How many frames the shimmer stands before it moves by a light, and how far apart its bright lights are. */
const SHIMMER = 4;
const APART = 3;

/** Whether the row of cells `row` is whole inside the window. */
const isInside = (row) => row * DOWN + TOP + UP < WINDOW - 1;

/** What puts a card before another as they take their cells: the run that started first, then those whose start isn't known, by how long they have stood as they do. */
const byStart = (a, b) => (a.started ?? Infinity) - (b.started ?? Infinity) || a.since - b.since || (a.folder < b.folder ? -1 : 1);

/** What tells a merge from the others. */
const keyOf = ({ repo, worktree, time }) => JSON.stringify([repo, worktree, time]);

/** Whether `merge` is that of `card`: of its worktree, and not from before its run started, as one of an earlier card in the same folder is. A card whose start isn't known has none. */
const isOf = (merge, card) => card !== undefined && merge.worktree === card.folder && card.started !== null && Date.parse(merge.time) >= card.started;

/** The merges when nobody says any: a read that has ended found none, and nothing is to be waited for. */
const NO_MERGES = { list: [], begun: 0, ended: Infinity };

/** How long a frame of the picture is. */
export const FRAME_MS = 110;

/** Counts the frames since it was made, by the time gone by from one tick to the next. A clock that went back counts as one that stood still. */
export class Frames {
  gone = 0;

  constructor(now = Date.now()) {
    this.last = now;
  }

  tick(now = Date.now()) {
    this.gone += Math.max(0, now - this.last);
    this.last = now;
  }

  /** The number of the frame as of the last tick. */
  get now() {
    return Math.floor(this.gone / FRAME_MS);
  }
}

export class Comb {
  /** How many lights the picture is across. */
  gw = 0;
  /** The cells of the lattice, row by row. Each has its middle as `cx` and `cy`, its `row`, whether it has room in the picture, as `ok` for a card's and `vis` for an empty one, which may be cut off at the top, how `far` from the middle of the window it is, for one inside that, and `d`, which the order that they are taken in goes by. */
  hex = [];
  rowsN = 0;
  /** The cells that a card can have, by their place in `hex`, in the order that they are taken. */
  order = [];
  /** The cell of each card, by its folder. One that merged has a cap instead. */
  seats = new Map();
  /** The card in each of those cells as it was last there, by its folder. */
  known = new Map();
  /** How many reads of the merges had begun when each card that is gone was first missed, by its folder. It keeps its cell until a later one has ended. */
  gone = new Map();
  /** The cards to draw in their cells: those that were there at the last look, and those that are gone and keep theirs for now. */
  cards = [];
  /** The step that each card was last seen on, by its folder. */
  steps = new Map();
  /** The frame in which each card that needs you began to, by its folder. */
  needing = new Map();
  /** The merges that the strip counts, as merges.ts gives them, and the cap of each that has a cell, by keyOf: the `merge`, its `cell`, and the frame `from` which it flashes, or null for one that didn't take the cell of its card. */
  merges = [];
  caps = new Map();
  /** The rings that run: the cell in whose middle each began, the frame `from` which it runs, and whether a merge began it, or else a card that went to its next step. */
  runs = [];
  /** The folders whose tests run or wait, of cards and others. */
  testing = new Set();
  /** The place at the sides of each machine that was drawn when it was last known which are rented, by its name: 0 to 3 at the left from the top down, and 4 to 7 at the right. */
  places = new Map();
  /** The machines that are drawn now, each with its `place` and its `state`. */
  standing = [];
  /** The Herdr space, the repo and the width that this is laid out for. */
  of = null;
  /** How many lights the comb is scrolled down, from 0 to `most`, and the pixels that the wheel turned beyond that, less than a light's pitch. */
  off = 0;
  rest = 0;

  /**
   * Gives each card in flight and each merge of the last 24 hours a cell. `at` is what the panel last read, as `listed` of
   * all-spaces.js gives it, `cards` its cards as they show, as needsOf in needs.js has them, `width` how wide the tile is,
   * and `frame` the number of the frame now. `merges` has as `list` the merges, or null before they are first read, how many
   * reads of them have `begun`, and which of these was the last that `ended`. A card keeps its cell from one look to the next,
   * also through a read that misses it, and its merge caps that cell. In another space or repo, or at another width, the
   * cells are handed out afresh, once the merges there have been read.
   */
  look(at, cards, width, frame = 0, merges = NO_MERGES, time = Date.now()) {
    if (!Number.isFinite(width)) return; // Herdr has yet to say how wide the tile is.
    const of = JSON.stringify([at.space, at.repo, width]);
    if (of !== this.of) this.layOut(of, pictureOf(width).gw);
    if (merges.list === null) return;
    this.merges = merges.list;
    if (at.cards === undefined || (at.problem && at.cards.length === 0)) return; // Not read, so what was there stays.
    const now = new Map(cards.filter(({ status }) => status !== "Finished").map((card) => [card.folder, card]));
    const isRead = new Set(cards.map(({ folder }) => folder));
    // A card may still be under way though it isn't there: any, while a repo's cards are missing, and one whose worktree can't be opened.
    const maybeThere = (folder) => !isRead.has(folder) && (at.unread?.length > 0 || at.closed?.includes(folder));
    const merged = new Map(merges.list.filter((merge) => isOfDay(merge, time)).map((merge) => [keyOf(merge), merge]));
    for (const key of this.caps.keys()) if (!merged.has(key)) this.caps.delete(key);
    for (const [key, merge] of merged) {
      const { worktree } = merge;
      if (this.caps.has(key) || !this.seats.has(worktree) || !isOf(merge, now.get(worktree) ?? this.known.get(worktree))) continue;
      const cell = this.seats.get(worktree);
      this.caps.set(key, { merge, cell, from: frame });
      this.runs.push({ cell, from: frame, isMerge: true });
      this.leave(worktree);
    }
    for (const folder of this.seats.keys()) {
      if (now.has(folder) || maybeThere(folder)) this.gone.delete(folder);
      else if (!this.gone.has(folder)) this.gone.set(folder, merges.begun);
      if (this.gone.has(folder) && merges.ended > this.gone.get(folder)) this.leave(folder);
    }
    const hasMerged = (card) => [...merged.values()].some((merge) => isOf(merge, card));
    const without = [
      ...[...now.values()].filter((card) => !this.seats.has(card.folder) && !hasMerged(card)).map(({ folder, started, since }) => ({ folder, started, since, take: (cell) => this.seats.set(folder, cell) })),
      ...[...merged].filter(([key]) => !this.caps.has(key)).map(([key, merge]) => ({ folder: key, started: Date.parse(merge.time), since: 0, take: (cell) => this.caps.set(key, { merge, cell, from: null }) })),
    ];
    for (const { take } of without.sort(byStart)) {
      const cell = this.pick();
      if (cell === null) break;
      take(cell);
    }
    for (const folder of this.seats.keys()) if (now.has(folder)) this.known.set(folder, now.get(folder));
    this.cards = [...this.seats.keys()].filter((folder) => now.has(folder) || this.gone.has(folder)).map((folder) => this.known.get(folder));
    for (const folder of this.needing.keys()) if (!this.seats.has(folder)) this.needing.delete(folder);
    for (const { folder, status, steps, at } of this.cards) {
      if (!NEEDS.includes(status)) this.needing.delete(folder);
      else if (!this.needing.has(folder)) this.needing.set(folder, frame);
      if (steps.length === 0) continue; // They can't be read now, which says nothing of where it is.
      if (at > this.steps.get(folder) && at < steps.length) this.runs.push({ cell: this.seats.get(folder), from: frame, isMerge: false });
      this.steps.set(folder, at);
    }
    this.runs = this.runs.filter(({ from }) => frame - from < RUN);
    this.trim();
    this.scrollBy(0); // Back to the end, when rows went.
  }

  /** How many lights the whole comb is high, and at least as many as its window. */
  get rows() {
    return Math.max(WINDOW, (this.rowsN - 1) * DOWN + TOP + DOWN);
  }

  /** How many lights the comb can be scrolled down, which is 0 while it fits its window. */
  get most() {
    return this.rows - WINDOW;
  }

  /** Scrolls the comb this many lights down, or up for less than 0, and no further than its ends. It says whether the comb moved. */
  scrollBy(lights) {
    const before = this.off;
    this.off = Math.max(0, Math.min(this.most, before + lights));
    if ((this.off === 0 && this.rest < 0) || (this.off === this.most && this.rest > 0)) this.rest = 0; // It would go on past an end.
    return this.off !== before;
  }

  /** The same by pixels, as the wheel has them: a light for each PITCH, where what is left over counts with the next. */
  scrollPx(px) {
    const all = this.rest + px;
    const lights = Math.trunc(all / PITCH);
    this.rest = all - lights * PITCH;
    return this.scrollBy(lights);
  }

  /** The middles of the cells of the cards that need you and aren't whole in the window, as how many lights down the comb each is, by whether the cell goes over the window's top, as `above`, or under its bottom, as `below`. */
  get hidden() {
    const middles = this.cards.filter(({ folder }) => this.needing.has(folder)).map(({ folder }) => this.hex[this.seats.get(folder)].cy);
    return { above: middles.filter((cy) => cy - UP < this.off), below: middles.filter((cy) => cy + UP >= this.off + WINDOW) };
  }

  /** How many cards that need you are `above` the window, and how many `below` it. */
  get outOfView() {
    const { above, below } = this.hidden;
    return { above: above.length, below: below.length };
  }

  /** Scrolls the nearest card that needs you `way` of the window, "above" or "below", to its middle, or as near to that as the ends let it. It says whether the comb moved. */
  bring(way) {
    const middles = this.hidden[way];
    if (middles.length === 0) return false;
    const cy = way === "above" ? Math.max(...middles) : Math.min(...middles);
    return this.scrollBy(cy - WINDOW / 2 - this.off);
  }

  /** Takes the card in `folder` out of its cell. */
  leave(folder) {
    for (const by of [this.seats, this.known, this.gone, this.steps]) by.delete(folder);
  }

  /**
   * Gives each rented machine of `machines`, as tests.js shares them, a place at the sides, 8 at most, and takes the folders
   * whose tests run or wait, as `testing` there. Those that run tests come first, then those that had a place, which they keep,
   * and then the others by name, which take the free places. While it isn't known which are rented, none is drawn, and each
   * that is still there after that has its place from before.
   */
  atTests(machines, testing) {
    this.testing = new Set(testing);
    this.standing = [];
    if (rentedCount(machines) === null) return;
    const had = this.places;
    const byName = (a, b) => (a.name < b.name ? -1 : 1);
    const drawn = machines.filter(isRentedOrLost)
      .sort((a, b) => (b.state === "busy") - (a.state === "busy") || had.has(b.name) - had.has(a.name) || byName(a, b))
      .slice(0, PLACES);
    this.places = new Map(drawn.filter(({ name }) => had.has(name)).map(({ name }) => [name, had.get(name)]));
    const taken = new Set(this.places.values());
    const free = Array.from({ length: PLACES }, (_, place) => place).filter((place) => !taken.has(place));
    for (const { name } of drawn.filter(({ name }) => !had.has(name)).sort(byName)) this.places.set(name, free.shift());
    this.standing = drawn.map(({ name, state }) => ({ place: this.places.get(name), state }));
  }

  /** The slab of each machine that is drawn: how many lights its corner is from the left and the top of the picture, as `x` and `y`, and its `colors`. None in a picture so narrow that the two sides would meet. */
  get slabs() {
    if (this.gw < 2 * SIDE) return [];
    const half = PLACES / 2;
    return this.standing.map(({ place, state }) => ({ x: place < half ? 1 : this.gw - 10, y: 3 + (place % half) * 11, colors: SLAB_COLORS[state] }));
  }

  /** How many reads of the merges had begun when the last of the cards went that keep their cells for now, for which a later one has to end, or null with none. */
  get awaits() {
    return this.gone.size === 0 ? null : Math.max(...this.gone.values());
  }

  /** Starts a lattice of this width, with no cards and no merges. */
  layOut(of, gw) {
    Object.assign(this, { of, gw, hex: [], rowsN: 0, order: [], cards: [], merges: [], runs: [], jit: numbersFrom(5), off: 0, rest: 0 });
    for (const by of [this.seats, this.known, this.gone, this.steps, this.caps]) by.clear();
    while (isInside(this.rowsN)) this.grow();
  }

  /** The cells that are taken. */
  get taken() {
    return new Set([...this.seats.values(), ...[...this.caps.values()].map(({ cell }) => cell)]);
  }

  /** Adds a row of cells. Those inside the window are taken from the middle out, with some chance in it, and those below it row by row. */
  grow() {
    const { gw, hex } = this;
    const row = this.rowsN++;
    const cy = row * DOWN + TOP;
    const [middleX, middleY] = [Math.round((gw - 1) / 2), Math.round((WINDOW - 1) / 2)];
    for (let i = 0; i * 10 < gw + 14; i++) {
      const cx = i * 10 + (row % 2 ? 5 : 0) - 2;
      const vis = cx - ASIDE >= SIDE && cx + ASIDE <= gw - 1 - SIDE;
      const far = isInside(row) ? Math.hypot((cx - middleX) / 1.75, cy - middleY) : Infinity;
      const d = isInside(row) ? far + this.jit() * 7 : 1000 + cy * 10 + Math.abs(cx - middleX) / 10;
      hex.push({ cx, cy, row, vis, ok: vis && cy - UP >= 2, far, d });
    }
    const order = hex.map((_, i) => i).filter((i) => hex[i].ok);
    const first = order.reduce((best, i) => (best === null || hex[i].far < hex[best].far ? i : best), null);
    this.order = order.sort((a, b) => (a === first ? -1 : b === first ? 1 : hex[a].d - hex[b].d));
  }

  /** The first cell that is free, or null in a tile too narrow for any. The lattice grows until it has one. */
  pick() {
    if (this.order.length === 0) return null; // The window has a row of each of the two kinds, so no row below it has a cell either.
    const { taken } = this;
    for (;;) {
      const free = this.order.find((i) => !taken.has(i));
      if (free !== undefined) return free;
      this.grow();
    }
  }

  /** Takes away the last rows while they are below the window and have no card and no cap. A ring from a cell there goes too. */
  trim() {
    const last = Math.max(-1, ...[...this.taken].map((i) => this.hex[i].row));
    while (!isInside(this.rowsN - 1) && this.rowsN - 1 > last) this.rowsN--;
    this.hex = this.hex.filter(({ row }) => row < this.rowsN);
    this.order = this.order.filter((i) => i < this.hex.length);
    this.runs = this.runs.filter(({ cell }) => cell < this.hex.length);
  }

  /** The colours of the caps that there are at `now`, by their cell: that of the `edge` and of what fills it, as `fill`. */
  capsAt(frame, now) {
    return new Map([...this.caps.values()].filter(({ merge }) => isOfDay(merge, now)).map(({ merge, cell, from }) => {
      const age = ageOf(merge, now);
      const isLast = age >= (HOURS - 1) * HOUR;
      const flashes = frame !== null && from !== null && frame - from < FLASH;
      return [cell, { edge: isLast ? GREY : DEEP, fill: flashes ? GLINT : age < HOUR ? SHADOW : isLast ? DIM : DARK }];
    }));
  }

  /** The rings that there are in `frame`: where the middle of each is, how `far` it has run, and its `color`. */
  runsAt(frame) {
    if (frame === null) return [];
    return this.runs.filter(({ from }) => frame - from < RUN).map(({ cell, from, isMerge }) => {
      const far = (frame - from) * SPEED;
      return { x: this.hex[cell].cx, y: this.hex[cell].cy, far, color: runColor(isMerge, far) };
    });
  }

  /** The picture in `frame`, or the one that stands still for null, at the time `now`, by which the merges age: the colour of each light, as its number in COLORS, row by row. It has the rows of the comb that are in its window, with the machines at their sides, and under them the strip. */
  compose(frame = 0, now = Date.now()) {
    const { gw, off } = this;
    const grid = new Uint8Array(gw * HIGH);
    grid.set(this.composeAll(frame, now).subarray(off * gw, (off + WINDOW) * gw));
    for (const { x, y, colors } of this.slabs) for (const [right, down, part] of SLAB) grid[(y + down) * gw + x + right] = colors[part]; // No cell nor ring goes that far to a side.
    this.drawStrip(grid, frame, now);
    return grid;
  }

  /** Draws the strip of the last 24 hours into a `grid` as high as the picture. */
  drawStrip(grid, frame, now) {
    const { gw } = this;
    const isOdd = frame !== null && Math.floor(frame / BLINK) % 2 === 1;
    const { starts, wide } = blocksOf(gw);
    const counts = hoursOf(this.merges, now);
    starts.forEach((start, i) => {
      const [line, row] = i === HOURS - 1 ? [isOdd ? HONEY : SHADOW, HONEY] : i === 0 ? [DIM, GREY] : [SHADOW, DEEP];
      grid.fill(line, LINE * gw + start, LINE * gw + start + wide);
      for (let k = 1; k <= Math.min(MOST, counts[i]); k++) grid.fill(row, (LINE - k) * gw + start, (LINE - k) * gw + start + wide);
    });
  }

  /**
   * What the whole comb is made of in `frame` at the time `now`, without the machines and the strip, which don't scroll with
   * it, in the order that it is painted in, since a later piece goes over an earlier one. composeAll and the painter of
   * comb-picture.js both go by this, so that the two can't differ. Each has the middle of its cell, as `cx` and `cy`, its
   * `color`, and its `kind`: an "edge", which is all of EDGE, "rows" of FILL, those `from` one and before another, as `to`, a
   * "shimmer" with its `lights`, or what is "over" the cell of a card that needs you, with its `lights`. Each light is how far
   * it is from the middle.
   */
  paintsAt(frame, now) {
    const { hex } = this;
    const isOdd = frame !== null && Math.floor(frame / BLINK) % 2 === 1;
    const alarm = isOdd ? GREY : RED;
    const caps = this.capsAt(frame, now);
    const runs = this.runsAt(frame);
    const drawn = new Set(this.cards.map(({ folder }) => this.seats.get(folder))); // A cell that is only kept for a card has none to draw.
    const edges = [];
    hex.forEach(({ cx, cy, vis }, i) => {
      if (!vis || drawn.has(i)) return; // A card paints its own edge.
      let color = caps.get(i)?.edge ?? EMPTY;
      for (const run of runs) {
        const away = Math.hypot(cx - run.x, cy - run.y) / 10;
        if (run.color > color && away > 0.5 && Math.abs(away - run.far) < 0.6) color = run.color;
      }
      edges.push({ kind: "edge", cx, cy, color });
    });
    const paints = edges.sort((a, b) => a.color - b.color); // A light that two cells share has the brighter colour.
    for (const [i, { fill }] of caps) paints.push({ kind: "rows", cx: hex[i].cx, cy: hex[i].cy, color: fill, from: 0, to: ROWS });
    for (const { folder, at, steps } of this.cards) {
      const { cx, cy } = hex[this.seats.get(folder)];
      const top = filledRows(at, steps.length) - 1;
      const deep = Math.min(top, Math.ceil((top + 1) * 0.45));
      for (const [color, from, to] of [[DEEP, 0, deep], [HONEY, deep, top], [PALE, top, top + 1]]) if (to > from) paints.push({ kind: "rows", cx, cy, color, from, to });
      if (frame !== null && this.testing.has(folder)) {
        const [y, from, to] = FILL[top];
        const lights = [];
        for (let x = from; x <= to; x++) if ((Math.floor(frame / SHIMMER) + cx + x) % APART === 0) lights.push([x, y]);
        paints.push({ kind: "shimmer", cx, cy, color: GLINT, lights });
      }
      const needs = this.needing.has(folder);
      paints.push({ kind: "edge", cx, cy, color: needs ? alarm : HONEY });
      if (!needs) continue;
      paints.push({ kind: "over", cx, cy, color: alarm, lights: MIDDLE });
      const ring = frame === null ? undefined : RINGS[(frame - this.needing.get(folder)) % ROUND];
      if (ring !== undefined) paints.push({ kind: "over", cx, cy, color: RED, lights: ring }); // The cell of a card after this one goes over it, as in the design.
    }
    return paints;
  }

  /** The lights of the whole comb in `frame` at the time `now`, `rows` high, without the machines and the strip. */
  composeAll(frame, now = Date.now()) {
    const { gw, rows } = this;
    const grid = new Uint8Array(gw * rows);
    for (const { kind, cx, cy, color, from, to, lights = EDGE } of this.paintsAt(frame, now)) {
      if (kind === "rows") {
        for (let k = from; k < to; k++) {
          const [y, left, right] = FILL[k];
          if (cy + y >= 0 && cy + y < rows) grid.fill(color, (cy + y) * gw + cx + left, (cy + y) * gw + cx + right + 1); // In one call, which Herdr does far faster than one for each light.
        }
        continue;
      }
      for (const [x, y] of lights) if (cy + y >= 0 && cy + y < rows) grid[(cy + y) * gw + cx + x] = color; // A cell that shows is never cut off at the sides, and nor is a ring, which has room there.
    }
    return grid;
  }
}

/** Whether a machine is a rented one that is connected, or one that has a price and can't be reached or has a run. The dispatcher has such a run, but not yet that the machine is connected, from when it starts again until the machine's worker asks it for something. */
const isRentedOrLost = ({ isRented, rented, state }) => isRented || (rented !== undefined && ["unreachable", "busy"].includes(state));

/** How many of `machines`, as tests.js shares them, are rented and connected, or null when that isn't known: before the first read, when the dispatcher can't say how its machines stand, and when it is of an older hive, which doesn't say which are rented. */
export function rentedCount(machines) {
  if (machines.length === 0 || machines.some(({ isRented }) => isRented === undefined)) return null;
  return machines.filter(({ isRented }) => isRented).length;
}
