// How the hive scene moves: how high each comb and its cells are at a time, what
// blinks, and which bees there are and where they fly. It imports nothing of Herdr's,
// so that the tests can run it. combs.js says which combs and cells show, and
// hive-scene.js paints what this gives.
//
// The times, in seconds, and the ways are those of the design's script. The design
// knows beforehand when a comb goes. hive doesn't, so here a comb's sinking runs from
// when its last card or its machine left, and a cloud swells from when its machine came,
// with the comb only after that. All times are given, so a test can choose them, but in
// Scene, which keeps the time for a place that shows the scene.
import { LAYOUTS, SLOT, cloudsOf, combsOf, rentedCount } from "./combs.js";
import { CLOUD_HIGH, CORE, HIGH, cellsOf, floorAt, hash, hiveAt, slotsOf } from "./hive-art.js";

/** How long a card's part of its cell takes to rise and to sink. */
const CARD_UP = 0.9;
const CARD_DOWN = 0.8;
/** How long after its comb starts to rise the first card's part does, and each next one after that. */
const CARD_WAIT = 1.3;
const CARD_NEXT = 0.4;
/** How long after its last card left a comb counts as down, and when the last of its cells is. */
const COMB_DOWN = 1.7;
const COMB_GONE = 1.725;

/** From 0 to 1 as `v` goes from 0 to 1, slowly at both ends. */
function ease(v) {
  const share = Math.min(1, Math.max(0, v));
  return share * share * (3 - 2 * share);
}

/** How much later than the core a place of a comb rises: the core first, and then the cells in the order that they fill. */
const waitOf = (place) => (place === CORE ? 0 : 0.15 + SLOT.indexOf(place) * 0.12);

/** How far up the comb of `spell` has its `place`, from 0 to 1. */
function placeUp({ on, left }, place, now) {
  const wait = waitOf(place);
  return Math.min(ease(now - on - wait), ease((left + COMB_DOWN - now - (0.7 - wait) * 0.5) / 0.9));
}

/** How far up the comb of `spell` is as a whole, which its bees go by. */
const combUp = ({ on, left }, now) => Math.min(ease((now - on) / 1.6), ease((left + COMB_DOWN - now) / 1.2));

/** How far up the part of a cell that its card adds is. */
const cardUp = ({ on, left }, now) => Math.min(ease((now - on) / CARD_UP), ease((left + CARD_DOWN - now) / CARD_DOWN));

/** The biggest of what `up` gives for each of `spells`, so that a place that is taken again while it sinks doesn't jump. */
const highest = (spells, up) => Math.max(0, ...spells.map(up));

/** The two kinds of combs, those on the floor and those on clouds: how high they get, and how long it is until they rise, while the cloud under one swells. */
const FLOOR = { high: HIGH, swell: 0 };
export const CLOUDS = { high: CLOUD_HIGH, swell: 1.2 };
/** How big a cloud is once it has swelled, as a share of its full size, which it gets as its comb rises. */
const SWELLED = 0.4;

/** How big the cloud of a comb with this `spell` is, as a share of its full size. */
function cloudSize(spell, now) {
  if (now >= spell.left + COMB_DOWN) return 0;
  if (now < spell.on) return SWELLED * (1 - (spell.on - now) / CLOUDS.swell);
  return SWELLED + (1 - SWELLED) * combUp(spell, now);
}

/**
 * The combs over time. A comb and a cell each have a spell for each time that they were
 * taken: from when they rise, as `on`, to when they lost their card, as `left`, which
 * is Infinity until then. A spell is kept until it has sunk, and that of a cell with
 * its card's last state. For a comb on a cloud, which has its machine as `of`, a run of
 * the tests is the card. When another machine takes its cloud, that is another spell.
 */
export class Moving {
  /** The spells of each comb, and of each of its cells by its place, by the comb's index in the layout. */
  combs = new Map();
  /** Whether nothing was looked at yet. What is there at the first look stands already. */
  first = true;

  constructor(kind = FLOOR) {
    this.kind = kind;
  }

  /** Takes the combs that show from `now` on, as combsOf gives them, or cloudsOf for those on clouds. */
  look(combs, now) {
    const on = this.first ? -Infinity : now;
    this.first = false;
    const there = new Map(combs.map((comb) => [comb.index, comb]));
    for (const index of there.keys()) if (!this.combs.has(index)) this.combs.set(index, { spells: [], cells: SLOT.map(() => []) });
    for (const [index, kept] of this.combs) {
      const comb = there.get(index);
      let spell = kept.spells.find(({ left }) => left === Infinity);
      if (spell && spell.of !== comb?.of) [spell.left, spell] = [now, undefined];
      if (comb && !spell) kept.spells.push((spell = { of: comb.of, on: on + this.kind.swell, left: Infinity }));
      if (!comb && spell) spell.left = now;
      SLOT.forEach((place, i) => {
        const card = comb?.cards[place] ?? null;
        const was = kept.cells[i].find(({ left }) => left === Infinity);
        if (was && was.card === card) was.state = comb.cells[place];
        else {
          if (was) was.left = now;
          if (card !== null) kept.cells[i].push({ card, state: comb.cells[place], on: Math.max(on, spell.on + CARD_WAIT + i * CARD_NEXT), left: Infinity });
        }
        kept.cells[i] = kept.cells[i].filter(({ left }) => now < left + CARD_DOWN);
      });
      kept.spells = kept.spells.filter(({ left }) => now < left + COMB_GONE);
      if (kept.spells.length === 0) this.combs.delete(index);
    }
  }

  /**
   * The combs as they stand at `now`, in the picture of `layout`. Each has its place on
   * the floor or its slot as `at`, how big its `cloud` is, as a share of its full size,
   * or null for one on the floor, how far `up` it is, from 0 to 1, and its `cells`, from
   * back to front: the `kind`, as cellsOf has it, the pixel that it stands on, how `high`
   * it is, how far up its card's part is, as `card`, and its `id`, which its blinking and
   * its bee go by.
   */
  at(now, layout = LAYOUTS.strip) {
    const onCloud = this.kind === CLOUDS;
    const { high: full } = this.kind;
    const places = onCloud ? slotsOf(layout) : layout.at;
    return [...this.combs].filter(([, { spells }]) => spells.some(({ left }) => now < left + COMB_GONE)).map(([index, { spells, cells }]) => {
      const at = places[index];
      const [x, y] = onCloud ? at : floorAt(layout, at);
      const number = onCloud ? index + layout.at.length : index; // The design counts the combs on clouds on from those on the floor.
      const states = Array(SLOT.length + 1).fill(null);
      const cards = Array(SLOT.length + 1).fill(0);
      SLOT.forEach((place, i) => {
        for (const spell of cells[i]) {
          const card = cardUp(spell, now);
          if (card > cards[place]) [cards[place], states[place]] = [card, spell.state];
        }
      });
      return {
        index, at, cloud: onCloud ? highest(spells, (spell) => cloudSize(spell, now)) : null, up: highest(spells, (spell) => combUp(spell, now)),
        cells: cellsOf(states, x, y, onCloud ? layout.s : 1).map((cell, place) => {
          const up = highest(spells, (spell) => placeUp(spell, place, now));
          const high = place === CORE ? full.core * up : full.empty * up + (full.card - full.empty) * cards[place];
          return { ...cell, high, card: cards[place], id: place === CORE ? number : number * 10 + SLOT.indexOf(place) };
        }),
      };
    });
  }
}

/** The combs that combsOf gives, or with CLOUDS those of cloudsOf, all of them risen, in the picture of `layout`. */
export function risen(combs, kind = FLOOR, layout = LAYOUTS.strip) {
  const moving = new Moving(kind);
  moving.look(combs, 0);
  return moving.at(0, layout);
}

/** The scene over time, for a place that shows it: the tile Needs you, and the Hive view of Vibe. A place made anew has all that is there stand at once. */
export class Scene {
  /** The cell of each card, as combsOf gives them, so that a card keeps its own from one look to the next. They are given out afresh when you go to another space or repo. */
  seats = new Map();
  /** How the combs rise and sink. It starts afresh with the seats, so that what is there then stands already. */
  moving = new Moving();
  /** The Herdr space and the repo that these two are of. */
  of = null;
  /** The slot of each rented machine, as cloudsOf gives them, and how the combs on clouds come and go. The machines are the same in every space and repo, so these go on when you go to another. */
  slots = new Map();
  clouds = new Moving(CLOUDS);
  /** The time in the scene, in seconds, and the computer's at the last look. It never goes back, as the computer's can, which would sink the combs that rose since. */
  now = 0;
  last = Date.now();

  /** Lets the time go on to now, and has the combs rise and sink for the cards of `at`, what the panel last read, with what was `sent`, both as seen.js has them, and for the `machines`, as tests.js shares them. */
  look(at, sent, machines) {
    const now = Date.now();
    this.now += Math.max(0, now - this.last) / 1000;
    this.last = now;
    this.lookAtMachines(machines);
    const of = `${at.space} ${at.repo}`;
    if (of !== this.of) Object.assign(this, { of, seats: new Map(), moving: new Moving() });
    if (at.cards === undefined || (at.problem && at.cards.length === 0)) return; // Not read yet, so the first cards that are stand already.
    const { seats, combs } = combsOf(at.cards, sent, this.seats);
    this.seats = seats;
    this.moving.look(combs, this.now);
  }

  /** Has the clouds come and go for the rented machines. While it isn't known which are rented, none shows, since old ones would pass for the ones now, but each keeps its slot. The first that are known stand already. */
  lookAtMachines(machines) {
    if (rentedCount(machines) !== null) {
      const { seats, combs } = cloudsOf(machines, this.slots);
      this.slots = seats;
      this.clouds.look(combs, this.now);
    } else if (!this.clouds.first) this.clouds.look([], this.now);
  }

  /** The combs as they stand at the last look, on the floor and on clouds, in the picture of `layout`, as `at` of Moving gives them. */
  combs(layout = LAYOUTS.strip) {
    return [...this.moving.at(this.now, layout), ...this.clouds.at(this.now, layout)];
  }
}

/** What blinks on the top of a cell of this kind at `now`, by its name in blinkShapes of hive-art.js, or null when nothing does. */
export function blinkOf({ kind, id }, now) {
  if (kind === "work") return Math.sin(now * 3 + id * 1.7) > 0.2 ? "pulse" : null;
  if (kind === "stuck") return Math.sin(now * 6) > 0 ? "bright" : "dim";
  if (kind === "core") return Math.sin(now * 4 + id) > -0.6 ? "on" : "off";
  return null;
}

/** How much higher than usual the hive's door is at `now`, in whole pixels. */
export const doorAt = (now) => Math.round(Math.sin(now * 3)) + 0; // Never -0.

/** How much higher than usual the bubbles are at `now`. */
export const bobAt = (now) => (Math.sin(now * 4) > 0 ? 1 : 0);

/** How many whole pixels the outer puffs of a cloud on the column `x`, which is drawn at `scale`, are from their places at `now`. */
export const driftAt = (x, scale, now) => Math.round(Math.sin(now * 0.5 + x) * 1.2 * scale) + 0; // Never -0.

/** How many bees of a comb fly between the hive and its working cells. */
const COMMUTERS = 2;
/** How high over the middle of a comb on a cloud its bee flies to. */
const OVER_CLOUD = 10;

/**
 * The bees that there are for these combs, as `at` of Moving gives them, on the floor and
 * on clouds. Each has what it does as `does`: it `commutes` between the hive and a working
 * cell, `circles` a card that needs you, `sits` on a stuck one, or flies around the hive,
 * which is its `home`. All but the last have the `cell` that they are for. A cell has none
 * while it rises or sinks. The bee of a comb on a cloud flies to the middle of that, and
 * has that as its `cell`, and the comb's number, which its way goes by, as `machine`.
 */
export function beesOf(combs) {
  const bees = [];
  for (const { index, at, cloud, up, cells } of combs) {
    if (up < 0.9) continue;
    if (cloud !== null) {
      const machine = cells[CORE].id;
      if (cells.some(({ card }) => card > 0)) bees.push({ id: `cloud-${index}`, does: "commutes", machine, cell: { x: at[0], y: at[1], high: OVER_CLOUD, id: machine * 7 } });
      continue;
    }
    let working = 0;
    for (const place of SLOT) {
      const cell = cells[place];
      if (cell.card < 0.9) continue;
      const does = cell.kind === "work" ? "commutes" : cell.kind === "stuck" ? "sits" : "circles";
      if (does === "commutes" && ++working > COMMUTERS) continue;
      bees.push({ id: `${cell.id}`, does, cell });
    }
  }
  return [...bees, ...[0, 1].map((i) => ({ id: `home-${i}`, does: "home", i }))];
}

/** Where a bee of beesOf is at `now`, as the pixel of its middle, whether it faces left, as `flip`, and whether it carries `honey`, or null while it is in the hive. */
export function flyingAt(bee, now, layout = LAYOUTS.strip) {
  const hive = hiveAt(layout);
  const place = (x, y, flip, honey = false) => ({ x: Math.round(x), y: Math.round(y), flip, honey });
  if (bee.does === "home") {
    const way = now * (0.5 + bee.i * 0.13) + bee.i * 2.1;
    return place(hive.x + Math.cos(way) * 54, layout.cy - 44 + Math.sin(way * 1.6) * 18, Math.sin(way) > 0);
  }
  const { x, id } = bee.cell;
  const y = bee.cell.y - bee.cell.high;
  if (bee.does === "sits") return place(x + 1, y - 2, false);
  if (bee.does === "circles") {
    const way = now * 2 + id;
    return place(x + Math.cos(way) * 13, y - 6 + Math.sin(way * 1.3) * 4, Math.sin(way) > 0);
  }
  // Out along an arc, a pause on the cell, then home with a drop of honey.
  const [fromX, fromY] = [hive.x - 22, hive.y];
  const { machine } = bee;
  const [seconds, arc] = machine === undefined ? [6 + (id % 4), layout.arc * 0.7 + (id % 4) * 3] : [8 + (machine % 5), layout.arc + (machine % 4) * 5];
  const trip = (now / seconds + hash(id, 3)) % 1;
  if (trip >= 0.94) return null;
  const back = trip > 0.5;
  const share = trip < 0.43 ? ease(trip / 0.43) : back ? 1 - ease((trip - 0.5) / 0.44) : 1;
  return place(
    fromX + (x - fromX) * share + Math.sin(now * 5 + id) * 1.5,
    Math.max(5, fromY + (y - 3 - fromY) * share - Math.sin(share * Math.PI) * arc + Math.sin(now * 7 + id) * 1.5),
    x < fromX !== back, back,
  );
}
