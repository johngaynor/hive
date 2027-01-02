// Paints the comb of the tile Needs you, from the lights that comb.js gives.
//
// Herdr has no canvas for a script, so the lights are painted as paths. Building a path is
// slow in Herdr, which stops a drawing after about 50 ms. So the picture is painted cell by
// cell, the lights of a cell's edge apart from those that fill it, with a path for each
// colour. The path of each shape is built once and kept, whatever its colour. There are few
// shapes, since those that fill a cell differ only by how high they go, and in the 3 places
// that the shimmer of its top row can have, and so a drawing with many cards mostly places
// the same ones. The machines at the sides are painted the same way, a box for each.
//
// What a card that needs you has over its cell, which is the light at its middle and its
// ring, is painted over all the cells, in a box of its own. Painted with the cells, each
// size of the ring would give the cells that it crosses new shapes.
//
// The comb is in a box as big as its window, which cuts off what is outside. So a cell at
// the window's edge is painted whole, and needs no shape of its own for each light that the
// comb is scrolled.
//
// The strip of the last 24 hours, under that box, is painted block by block, each of which
// is its line and the rows over it. The words under it are text, and no part of the picture.
import { PathBuilder, div } from "gpui-kit";
import { NEEDS } from "./answers.js";
import { ASIDE, COLORS, Comb, EDGE, FILL, LIGHT, PITCH, RING, SLAB, STRIP, TILE_HIGH, UP, WINDOW, WORDS, WORDS_GAP, blocksOf, pictureOf, wordsOf } from "./comb.js";

/** How big the box of a cell, a ring or a machine is, in pixels. What is in it is at its top left and is smaller, but in this one each pixel is a whole 2 percent. */
const BOX = 50;
/** How many lights beside each other fit in it. */
const ACROSS = 16;
/** The size of the words under the strip. */
const TEXT = 11;
const percent = (px) => `${(100 * px) / BOX}%`;

/** The paths that were built, by where their lights are. */
const built = new Map();

/** The path of these `rows` of lights, each by how many lights it is from the top of its box, and its first and its last from the left. Rows and not lights, since this is called for each colour of each cell in every drawing, and the key of a full cell's lights takes long to make. */
function pathOf(rows) {
  const key = rows.join(" ");
  if (!built.has(key)) {
    const lights = rows.flatMap(([y, from, to]) => Array.from({ length: to - from + 1 }, (_, i) => [from + i, y]));
    const path = lights.reduce((path, [x, y]) => {
      const [left, right, top, bottom] = [x * PITCH, x * PITCH + LIGHT, y * PITCH, y * PITCH + LIGHT].map(percent);
      return path.add_polygon([[left, top], [right, top], [right, bottom], [left, bottom]], true);
    }, PathBuilder.fill());
    built.set(key, path.build());
  }
  return built.get(key);
}

/** A box whose corner is this many lights from the left and the top of the picture, with these rows of lights of each colour, as pathOf takes them. */
function boxOf(x, y, colors) {
  return div().absolute().left(x * PITCH).top(y * PITCH).w(BOX).h(BOX)
    .children(colors.map(([color, rows]) => div().absolute().left(0).top(0).size_full().child(globalThis.window.paint_path(pathOf(rows), COLORS[color]).size_full())));
}

/** All of a picture, as the first of one part. */
const ALL = [1, 1];

/** Where the stretch of a list of `count` that is in a part begins, and where it ends, which is the first after it. The part is its `number`, from 1 on, and how many parts there are. */
const stretchOf = (count, [number, parts]) => [number - 1, number].map((before) => Math.floor((before * count) / parts));

/** What of `list` is in the `part`. */
const inPart = (list, part) => list.slice(...stretchOf(list.length, part));

/**
 * The picture of `comb` in a tile that is `width` wide, which the comb has looked at, in `frame`, or standing still for null, at
 * the time `now`. What is in it goes by its corner. With a `part`, such as [1, 2] for the first of two, it has only that
 * stretch of its cells, of what is over them, of the slabs and of the blocks of the strip, for a check that hasn't the time for all.
 */
export function paintComb(comb, width, frame, now = Date.now(), part = ALL) {
  const { gw, wide, high, left } = pictureOf(width);
  const { off } = comb;
  const whole = comb.composeAll(frame, true, now);
  const grid = comb.alarms(frame).length > 0 ? comb.composeAll(frame, false, now) : whole;
  const strip = new Uint8Array(gw * (high / PITCH));
  comb.drawStrip(strip, frame, now);
  /** Whether what goes this many lights up and down from `cy` is in the window, at least in part. */
  const shows = (cy, out) => cy + out >= off && cy - out < off + WINDOW;
  const painted = new Set(); // The lights of the edges so far, since cells beside each other share some.
  const showing = comb.hex.filter(({ vis, cy }) => vis && shows(cy, UP));
  const [first, end] = stretchOf(showing.length, part);
  // The cells of the parts before this one aren't painted, but keep the lights that they share with those that are.
  for (const { cx, cy } of showing.slice(0, first)) for (const [x, y] of EDGE) painted.add((cy + y) * gw + cx + x);
  const cells = showing.slice(first, end).map(({ cx, cy }) => {
    const edges = new Map();
    for (const [x, y] of EDGE) {
      const at = (cy + y) * gw + cx + x;
      const color = grid[at] ?? 0; // None for a light over the first row of the comb.
      if (color === 0 || painted.has(at)) continue;
      painted.add(at);
      add(edges, color, [y + UP, x + ASIDE, x + ASIDE]);
    }
    const fills = new Map();
    for (const [y, from, to] of FILL) {
      // The lights of a row that are beside each other in one colour go together, which is all of a row but for one that shimmers.
      const at = (cy + y) * gw + cx;
      for (let x = from, start = from; x <= to; x++) {
        const color = grid[at + x] ?? 0;
        if (x < to && (grid[at + x + 1] ?? 0) === color) continue;
        if (color !== 0) add(fills, color, [y + UP, start + ASIDE, x + ASIDE]);
        start = x + 1;
      }
    }
    return boxOf(cx - ASIDE, cy - UP - off, [...edges, ...fills]);
  });
  const alarms = inPart(comb.alarms(frame).filter(({ cy }) => shows(cy, RING)), part).map(({ cx, cy, middle, ring }) => {
    const over = new Map();
    for (const [x, y] of [...middle, ...ring]) {
      const at = (cy + y) * gw + cx + x;
      if (whole[at] !== grid[at]) add(over, whole[at], [y + RING, x + RING, x + RING]); // Else a card after it is over it.
    }
    return boxOf(cx - RING, cy - RING - off, [...over]);
  });
  const slabs = inPart(comb.slabs, part).map(({ x, y, colors }) => {
    const lights = new Map();
    for (const [right, down, which] of SLAB) add(lights, colors[which], [down, right, right]);
    return boxOf(x, y, [...lights]); // Where it is in the window, however far the comb is scrolled.
  });
  return div().id("needs-comb").relative().left(left).flex_none().w(wide).h(high)
    .child(div().absolute().left(0).top(0).w(wide).h(WINDOW * PITCH).overflow_hidden().children(cells).children(alarms).children(slabs))
    .children(stripOf(strip, gw, part));
}

/** The boxes of the blocks of the strip that are in the `part`, from the lights of the picture. A block that is wider than a box has several. */
function stripOf(lights, gw, part) {
  const { starts, wide } = blocksOf(gw);
  const pieces = Array.from({ length: Math.ceil(wide / ACROSS) }, (_, i) => i * ACROSS);
  return inPart(starts.flatMap((start) => pieces.map((from) => [start, from])), part).map(([start, from]) => {
    const colors = new Map();
    for (const y of STRIP) {
      const color = lights[y * gw + start];
      if (color !== 0) add(colors, color, [y - STRIP[0], 0, Math.min(ACROSS, wide - from) - 1]);
    }
    return boxOf(start + from, STRIP[0], [...colors]);
  });
}

/** The words under the strip of a tile that is `width` wide, which say how long ago the blocks over them were. With no strip, the room for them is empty. */
export function paintWords(t, width) {
  const { gw, wide, left } = pictureOf(width);
  return div().id("needs-hours").relative().left(left).flex_none().w(wide).h(WORDS_GAP + WORDS).text_size(TEXT).line_height(WORDS / TEXT).text_color(t.dim)
    .children(wordsOf(gw).map(({ word, ...at }) => {
      const box = div().id(`needs-hour${word}`).absolute().top(WORDS_GAP).h(WORDS);
      return ("right" in at ? box.right(at.right) : box.left(at.left)).child(word);
    }));
}

/** Adds a row of lights to those of its colour. */
function add(rows, color, row) {
  if (!rows.has(color)) rows.set(color, []);
  rows.get(color).push(row);
}

/** A comb in a tile 768 wide with this many cards, which have got to every step in turn. Those whose number `needs` says so of need you, each status in turn. */
export function sampleComb(count, needs) {
  const steps = ["plan", "build", "review", "qa", "pr"];
  const cards = Array.from({ length: count }, (_, i) => ({ folder: `/code/${i}`, status: needs(i) ? NEEDS[i % NEEDS.length] : "Working", steps, at: i % (steps.length + 1), started: i, since: 0 }));
  const comb = new Comb();
  comb.look({ cards }, cards, 768);
  return comb;
}

/** What `herdr-app check` draws, so that a mistake in the picture fails it: the whole picture of such a comb, whose first `needy` cards need you. There is a picture for each of the `frames`, where null is the one that stands still. With `atWork`, the tests of every second card run, and 8 rented machines are at the sides, of each look. With a `part`, it is only that part of each picture, as paintComb takes it. */
export function combSamples(count, needy = 0, frames = [0], atWork = false, part = undefined) {
  const comb = sampleComb(count, (i) => i < needy);
  if (atWork) {
    const machines = Array.from({ length: 8 }, (_, i) => ({ name: `rent-${i + 1}`, state: ["busy", "idle", "unreachable"][i % 3], isRented: true }));
    comb.atTests(machines, comb.cards.filter((_, i) => i % 2 === 0).map(({ folder }) => folder));
  }
  return frames.map((frame) => div().id(`comb-sample-${count}-${needy}-${frame}${atWork ? "-work" : ""}${part ? `-${part[0]}` : ""}`).flex_none().w(768).h(TILE_HIGH).child(paintComb(comb, 768, frame, undefined, part)));
}

/** The same with 40 cards, of which 20 then merge and one goes to its next step, beside a merge of each of the last 24 hours, in `frame`, or standing still for null. Both begin in the frame 0. */
export function mergedSamples(t, frame) {
  const steps = ["plan", "build", "review", "qa", "pr"];
  const now = Date.now();
  const cards = Array.from({ length: 40 }, (_, i) => ({ folder: `/code/${i}`, status: "Working", steps, at: i % 4, started: 0, since: i }));
  const merge = (worktree, hours) => ({ repo: "/code", worktree, time: new Date(now - hours * 3_600_000).toISOString() });
  const before = Array.from({ length: 24 }, (_, i) => merge(`/gone/${i}`, i + 0.5));
  const comb = new Comb();
  const look = (cards, list) => comb.look({ cards }, cards, 768, 0, { list, begun: 1, ended: 1 }, now);
  look(cards, before);
  look(cards.map((card, i) => (i === 39 ? { ...card, at: card.at + 1 } : card)), [...before, ...cards.slice(0, 20).map(({ folder }) => merge(folder, 0))]);
  return [div().id(`comb-merged-${frame}`).flex_none().w(768).h(TILE_HIGH).child(paintComb(comb, 768, frame, now)).child(paintWords(t, 768))];
}
