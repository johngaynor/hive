// The comb of the tile Needs you: a cell for each card in flight, which is every status
// but Finished, filled from the bottom by how far along the card is. It says which cell
// each card has, and which lights the picture is made of. comb-picture.js paints them. It
// imports nothing of Herdr's, so that the tests can run it.
//
// The cell of a card that needs you blinks in red, with a dotted ring that grows out from
// it. The picture goes by the number of the frame, which Frames counts, or is asked for
// as one that stands still, where such a cell is steadily red and has no ring. The top row
// that is filled of a card's cell shimmers while tests of its worktree run or wait, as far
// as testing() of tests.js has them, but not in the still picture.
//
// At each side of the cells are up to 4 of the rented machines, each a slab on two feet, in
// the colours of how it stands. A machine keeps its place while it is there.
//
// With more rows of cells than the window holds, the comb scrolls by whole lights, and the
// machines stay where they are. This keeps how far, and says how many cards that need you
// are out of view. comb-scroll.js has what you scroll it with.
//
// The lattice, the order of its cells and the look of an empty cell, of a card in flight, of
// one whose tests run, of one that needs you and of a machine are those of the design's own
// code, test/herdr/comb-reference.js, which the tests hold this to, light for light. That
// has no look for a machine that can't be reached. Two things differ in how cells are handed
// out: the first card gets the cell nearest to the middle of the window, which there depends
// on chance, and a row below the window that has no room for a cell, as every second one in
// a narrow tile, is passed over. What else the design has isn't here: the rings as a card
// merges or goes to its next step, cards that were merged and the strip of hours.
import { NEEDS } from "./answers.js";

/** The colours of the lights, by their number in the picture. 0 is no light, 1 to 5 are the design system's grey-5 to grey-1, 6 to 12 honey-dark, honey-shadow, honey-deep, honey, honey-light, honey-pale and honey-glint, 13 is unreachable and 14 reachable. */
export const COLORS = ["", "#444444", "#585858", "#6c6c6c", "#949494", "#bcbcbc", "#875f00", "#af8700", "#d78700", "#ffaf00", "#ffd75f", "#ffd787", "#ffffd7", "#ff5f5f", "#00d700"];
const EMPTY = 1;
const GREY = 3;
const DEEP = 8;
const HONEY = 9;
const PALE = 11;
const GLINT = 12;
const RED = 13;
/** The colours of a slab by how its machine stands: its top row, its middle row, its foot row, its feet and the light at the right end of its middle row. One that is switched off looks as an idle one. */
const IDLE_SLAB = [5, 4, 3, 2, 14];
const SLAB_COLORS = { busy: [PALE, HONEY, DEEP, 7, 14], idle: IDLE_SLAB, off: IDLE_SLAB, unreachable: [2, 2, 1, 1, RED] };

/** How big a light is, and how far each is from the next, in pixels. */
export const LIGHT = 2;
export const PITCH = 3;
/** How many lights the picture is high. Of these, the comb's window has the rows before WINDOW. Under it is room that stays dark. */
const HIGH = 57;
export const WINDOW = 48;
/** How many lights at each side of the picture have no cell. */
const SIDE = 14;
/** The row of lights that the middles of the first row of cells are on, and how far apart those of two rows are. */
const TOP = 2;
export const DOWN = 9;
/** How many rows of a cell can be filled. */
const ROWS = 11;

/** How high the tile Needs you is in the layout hive-v3 at least. */
const TILE = 240;
/** How much higher than the picture the tile is at least: 22 for the padding of 10 and the border of 1 at its top and its bottom, 20 for a head row on one line, 8 for the gap under that, and 4 to spare. */
const AROUND = 54;
/** How high the tile is asked to be with only the comb. What it lists comes on top of that, as heightOf in needs.js says. */
export const TILE_HIGH = Math.max(TILE, AROUND + HIGH * PITCH);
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
  /** The cell of each card, by its folder. */
  seats = new Map();
  /** The cards that have a cell and were there at the last look. */
  cards = [];
  /** The frame in which each card that needs you began to, by its folder. */
  needing = new Map();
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
   * Gives each card in flight a cell. `at` is what the panel last read, as `listed` of all-spaces.js gives it, `cards` its
   * cards as they show, as needsOf in needs.js has them, `width` how wide the tile is, and `frame` the number of the frame now. A card keeps its
   * cell from one look to the next, also through a read that misses it. In another space or repo, or at another width, the
   * cells are handed out afresh.
   */
  look(at, cards, width, frame = 0) {
    if (!Number.isFinite(width)) return; // Herdr has yet to say how wide the tile is.
    const of = JSON.stringify([at.space, at.repo, width]);
    if (of !== this.of) this.layOut(of, pictureOf(width).gw);
    if (at.cards === undefined || (at.problem && at.cards.length === 0)) return; // Not read, so what was there stays.
    const now = new Map(cards.filter(({ status }) => status !== "Finished").map((card) => [card.folder, card]));
    const isRead = new Set(cards.map(({ folder }) => folder));
    // A card may still be under way though it isn't there: any, while a repo's cards are missing, and one whose worktree can't be opened.
    const maybeThere = (folder) => !isRead.has(folder) && (at.unread?.length > 0 || at.closed?.includes(folder));
    for (const folder of this.seats.keys()) if (!now.has(folder) && !maybeThere(folder)) this.seats.delete(folder);
    for (const { folder } of [...now.values()].filter(({ folder }) => !this.seats.has(folder)).sort(byStart)) {
      const cell = this.pick();
      if (cell === null) break;
      this.seats.set(folder, cell);
    }
    this.cards = [...this.seats.keys()].filter((folder) => now.has(folder)).map((folder) => now.get(folder));
    for (const folder of this.needing.keys()) if (!this.seats.has(folder)) this.needing.delete(folder);
    for (const { folder, status } of this.cards) {
      if (!NEEDS.includes(status)) this.needing.delete(folder);
      else if (!this.needing.has(folder)) this.needing.set(folder, frame);
    }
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

  /** Whether a card needs you or has tests that run or wait, without which the picture is the same in every frame. */
  get moves() {
    return this.cards.some(({ folder }) => this.needing.has(folder) || this.testing.has(folder));
  }

  /** Starts a lattice of this width, with no cards. */
  layOut(of, gw) {
    Object.assign(this, { of, gw, hex: [], rowsN: 0, order: [], seats: new Map(), cards: [], jit: numbersFrom(5), off: 0, rest: 0 });
    while (isInside(this.rowsN)) this.grow();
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
    const taken = new Set(this.seats.values());
    for (;;) {
      const free = this.order.find((i) => !taken.has(i));
      if (free !== undefined) return free;
      this.grow();
    }
  }

  /** Takes away the last rows while they are below the window and have no card. */
  trim() {
    const last = Math.max(-1, ...[...this.seats.values()].map((i) => this.hex[i].row));
    while (!isInside(this.rowsN - 1) && this.rowsN - 1 > last) this.rowsN--;
    this.hex = this.hex.filter(({ row }) => row < this.rowsN);
    this.order = this.order.filter((i) => i < this.hex.length);
  }

  /** What each card that needs you has over its cell in `frame`, or in the still picture for null: the cell's middle, as `cx` and `cy`, the `middle` lights and those of the `ring`, which is empty while there is none, by how far each is from it. */
  alarms(frame) {
    return this.cards.filter(({ folder }) => this.needing.has(folder)).map(({ folder }) => this.alarmOf(folder, frame));
  }

  alarmOf(folder, frame) {
    const { cx, cy } = this.hex[this.seats.get(folder)];
    return { cx, cy, middle: MIDDLE, ring: frame === null ? [] : (RINGS[(frame - this.needing.get(folder)) % ROUND] ?? []) };
  }

  /** The picture in `frame`, or the one that stands still for null: the colour of each light, as its number in COLORS, row by row. It has the rows of the comb that are in its window, with the machines at their sides, and under them dark ones. */
  compose(frame = 0) {
    const { gw, off } = this;
    const grid = new Uint8Array(gw * HIGH);
    grid.set(this.composeAll(frame).subarray(off * gw, (off + WINDOW) * gw));
    for (const { x, y, colors } of this.slabs) for (const [right, down, part] of SLAB) grid[(y + down) * gw + x + right] = colors[part]; // No cell nor ring goes that far to a side.
    return grid;
  }

  /** The cells of the whole comb, `rows` high, without the machines, which don't scroll with it. Without `withAlarms`, it has neither the rings nor the lights at the middle of the cards that need you, but still the colour of their edges. */
  composeAll(frame, withAlarms = true) {
    const { gw, hex, rows } = this;
    const grid = new Uint8Array(gw * rows);
    const set = (x, y, color) => {
      if (y >= 0 && y < rows) grid[y * gw + x] = color; // A cell that shows is never cut off at the sides, and nor is a ring, which has room there.
    };
    const alarm = frame === null || Math.floor(frame / BLINK) % 2 === 0 ? RED : GREY;
    for (const { cx, cy, vis } of hex) if (vis) for (const [x, y] of EDGE) set(cx + x, cy + y, EMPTY);
    for (const { folder, at, steps } of this.cards) {
      const { cx, cy } = hex[this.seats.get(folder)];
      const filled = filledRows(at, steps.length);
      const shimmers = frame !== null && this.testing.has(folder);
      FILL.slice(0, filled).forEach(([y, from, to], k) => {
        const isTop = k === filled - 1;
        const color = isTop ? PALE : k < filled * 0.45 ? DEEP : HONEY;
        for (let x = from; x <= to; x++) set(cx + x, cy + y, isTop && shimmers && (Math.floor(frame / SHIMMER) + cx + x) % APART === 0 ? GLINT : color);
      });
      const needs = this.needing.has(folder);
      for (const [x, y] of EDGE) set(cx + x, cy + y, needs ? alarm : HONEY);
      if (!needs || !withAlarms) continue;
      const { middle, ring } = this.alarmOf(folder, frame);
      for (const [x, y] of middle) set(cx + x, cy + y, alarm);
      for (const [x, y] of ring) set(cx + x, cy + y, RED); // The cell of a card after this one goes over it, as in the design.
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
