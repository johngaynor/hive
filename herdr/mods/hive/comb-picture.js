// Paints the comb of the tile Needs you, from the lights that comb.js gives.
//
// Herdr has no canvas for a script, and stops a drawing after about 50 ms. Painting a path
// takes long there, by how many lights it has, also one that was built before, while an SVG
// takes next to no time. So the picture is painted piece by piece, in the order that
// paintsAt of comb.js gives, mostly from three SVGs, each in the colour that it is given:
// comb-edge.svg, which has the lights of the edge of a cell, comb-fill.svg, those that fill
// one, and comb-lights.svg, a block of the strip. Each is drawn at its own size, so that its
// lights stay sharp. Where fewer of its lights are wanted, a box cuts it off.
//
// What has few lights is no SVG. The bright lights of a shimmer are a box each. The machines
// at the sides, and the light at the middle and the ring of a card that needs you, are paths,
// one for each colour. The path of each shape is built once and kept, whatever its colour.
//
// The comb is in a box as big as its window, which cuts off what is outside. So a cell at
// the window's edge is painted whole, however far the comb is scrolled.
//
// The strip of the last 24 hours, under that box, is painted block by block, each of which
// is its line and the rows over it. The words under it are text, and no part of the picture.
import { PathBuilder, div, svg } from "gpui-kit";
import { NEEDS } from "./answers.js";
import { ASIDE, COLORS, Comb, LIGHT, PITCH, RING, ROWS, SLAB, STRIP, TILE_HIGH, UP, WINDOW, WORDS, WORDS_GAP, blocksOf, pictureOf, wordsOf } from "./comb.js";

/** Each SVG, and how many lights it is across and down. */
const EDGE_SVG = { file: "mods/hive/comb-edge.svg", across: 2 * ASIDE + 1, down: 2 * UP + 1 };
const FILL_SVG = { file: "mods/hive/comb-fill.svg", across: 2 * ASIDE - 1, down: ROWS };
const BLOCK_SVG = { file: "mods/hive/comb-lights.svg", across: 16, down: STRIP.length };
/** How big the box of a ring or a machine is, in pixels. What is in it is at its top left and is smaller, but in this one each pixel is a whole 2 percent. */
const BOX = 50;
/** The size of the words under the strip. */
const TEXT = 11;
const percent = (px) => `${(100 * px) / BOX}%`;

/** The paths that were built, by where their lights are. */
const built = new Map();

/** The path of these `rows` of lights, each by how many lights it is from the top of its box, and its first and its last from the left. */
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

/** An SVG at its own size, in this colour, whose corner is this many lights from the left and the top of what it is in. */
const svgOf = ({ file, across, down }, x, y, color) => svg(file).absolute().left(x * PITCH).top(y * PITCH).w(across * PITCH - PITCH + LIGHT).h(down * PITCH - PITCH + LIGHT).text_color(COLORS[color]);

/** The part of an SVG that is `across` by `down` lights and begins `from` rows down in it, in a box that cuts off the rest. */
const partOf = (of, x, y, across, down, from, color) => div().absolute().left(x * PITCH).top(y * PITCH).w(across * PITCH).h(down * PITCH).overflow_hidden().child(svgOf(of, 0, -from, color));

/** What paints each kind of piece that paintsAt of comb.js gives, with its `cy` as it is in the window. */
const PAINTERS = {
  edge: ({ cx, cy, color }) => svgOf(EDGE_SVG, cx - ASIDE, cy - UP, color),
  // The rows are counted from the bottom up, and the SVG has the last of them at its top.
  rows: ({ cx, cy, color, from, to }) => partOf(FILL_SVG, cx - ASIDE + 1, cy + UP - to, FILL_SVG.across, to - from, ROWS - to, color),
  shimmer: ({ cx, cy, color, lights }) => lights.map(([x, y]) => div().absolute().left((cx + x) * PITCH).top((cy + y) * PITCH).w(LIGHT).h(LIGHT).bg(COLORS[color])),
  over: ({ cx, cy, color, lights }) => boxOf(cx - RING, cy - RING, [[color, lights.map(([x, y]) => [y + RING, x + RING, x + RING])]]),
};

/** All of a picture, as the first of one part. */
const ALL = [1, 1];

/** Where the stretch of a list of `count` that is in a part begins, and where it ends, which is the first after it. The part is its `number`, from 1 on, and how many parts there are. */
const stretchOf = (count, [number, parts]) => [number - 1, number].map((before) => Math.floor((before * count) / parts));

/** What of `list` is in the `part`. */
const inPart = (list, part) => list.slice(...stretchOf(list.length, part));

/**
 * The picture of `comb` in a tile that is `width` wide, which the comb has looked at, in `frame`, or standing still for null, at
 * the time `now`. What is in it goes by its corner. With a `part`, such as [1, 2] for the first of two, it has only that
 * stretch of the pieces of its cells, of what is over them, of the slabs and of the blocks of the strip, for a check that hasn't the
 * time for all. So a cell can have its fill in one part and its edge in the next.
 */
export function paintComb(comb, width, frame, now = Date.now(), part = ALL) {
  const { gw, wide, high, left } = pictureOf(width);
  const { off } = comb;
  const strip = new Uint8Array(gw * (high / PITCH));
  comb.drawStrip(strip, frame, now);
  const showing = comb.paintsAt(frame, now).filter(({ kind, cy }) => {
    const out = kind === "over" ? RING : UP; // How many lights it goes up and down from the middle at most.
    return cy + out >= off && cy - out < off + WINDOW;
  });
  // A part has its stretch of the pieces of the cells and its stretch of what is over them, in the order of all the pieces.
  const inThis = new Set([false, true].flatMap((over) => inPart(showing.filter(({ kind }) => (kind === "over") === over), part)));
  const cells = showing.filter((piece) => inThis.has(piece)).flatMap((piece) => PAINTERS[piece.kind]({ ...piece, cy: piece.cy - off }));
  const slabs = inPart(comb.slabs, part).map(({ x, y, colors }) => {
    const lights = new Map();
    for (const [right, down, which] of SLAB) add(lights, colors[which], [down, right, right]);
    return boxOf(x, y, [...lights]); // Where it is in the window, however far the comb is scrolled.
  });
  return div().id("needs-comb").relative().left(left).flex_none().w(wide).h(high)
    .child(div().absolute().left(0).top(0).w(wide).h(WINDOW * PITCH).overflow_hidden().children(cells).children(slabs))
    .children(stripOf(strip, gw, part));
}

/** The boxes of the blocks of the strip that are in the `part`, from the lights of the picture: one for the rows beside each other that have one colour. A block that is wider than the SVG has several beside each other. */
function stripOf(lights, gw, part) {
  const { starts, wide } = blocksOf(gw);
  const { across } = BLOCK_SVG;
  const pieces = Array.from({ length: Math.ceil(wide / across) }, (_, i) => i * across);
  return inPart(starts.flatMap((start) => pieces.map((from) => [start, from])), part).flatMap(([start, from]) => {
    const rows = [];
    for (const y of STRIP) {
      const color = lights[y * gw + start];
      if (color === 0) continue;
      if (rows.at(-1)?.color === color) rows.at(-1).down++;
      else rows.push({ color, y, down: 1 });
    }
    return rows.map(({ color, y, down }) => partOf(BLOCK_SVG, start + from, y, Math.min(across, wide - from), down, 0, color));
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
