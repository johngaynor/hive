// Starts hive: none
// Which combs and cells of the hive scene show for the cards, how big its strip is
// drawn, and that its shapes are the same pixels once they are joined into paths.
import assert from "node:assert/strict";
import { test } from "node:test";
import { SLOT, combsOf, stripOf } from "../../herdr/mods/hive/combs.js";
import { bubbleShapes, cellShapes, cellsOf, hiveShapes, layersOf, outlineOf } from "../../herdr/mods/hive/hive-art.js";

/** A card in the folder of its name. */
const card = (name: string, status = "Working", more: object = {}) => ({ folder: `/code/${name}`, status, asks: null, resume: null, ...more });
/** This many cards, card-1 the first. */
const cards = (count: number) => Array.from({ length: count }, (_, i) => card(`card-${i + 1}`));
/** Each comb in its order: its place on the floor, and the states of its cells in the order that they fill, with a dash for an empty one. */
const shown = (combs: { at: number[]; cells: (string | null)[] }[]) => combs.map(({ at, cells }) => `${at.join()}: ${SLOT.map((place) => cells[place] ?? "-").join(" ")}`);

/** The places of the design's strip, in its order. */
const PLACES = ["-4,2", "4,-4", "4,2", "-4,-4", "-8,-4", "8,2", "-8,2", "8,-4"];

/** Each row is a card, what was answered, and the state of its cell, or null when it has none. */
const STATES: [what: string, card: object, sent: Record<string, string | null>, state: string | null][] = [
  ["Working", card("a"), {}, "work"],
  ["On PR", card("a", "On PR"), {}, "work"],
  ["Asking", card("a", "Asking", { asks: { key: "q1" } }), {}, "ask"],
  ["Approve?", card("a", "Approve?", { asks: { key: "q1" } }), {}, "ask"],
  ["Stuck", card("a", "Stuck", { resume: { key: "r1" } }), {}, "stuck"],
  ["See PR", card("a", "See PR"), {}, "merge"],
  ["No PR", card("a", "No PR"), {}, "nopr"],
  ["Finished", card("a", "Finished"), {}, null],
  ["Asking, with its answer on its way", card("a", "Asking", { asks: { key: "q1" } }), { q1: "yes" }, "work"],
  ["Stuck, with its resume on its way", card("a", "Stuck", { resume: { key: "r1" } }), { r1: null }, "work"],
];
for (const [what, one, sent, state] of STATES) {
  test(`a card that is ${what} has ${state === null ? "no cell" : `a cell that is ${state}`} in the hive scene`, () => {
    assert.deepEqual(shown(combsOf([one], sent).combs), state === null ? [] : [`${PLACES[0]}: ${state} - - - - -`]);
  });
}

/** Each row is how many cards there are, and how many cells of each comb have one. */
const FILLS: [count: number, filled: number[]][] = [[0, []], [1, [1]], [6, [6]], [7, [6, 1]], [20, [6, 6, 6, 2]], [33, [6, 6, 6, 6, 6, 3]], [47, [6, 6, 6, 6, 6, 6, 6, 5]], [48, Array(8).fill(6)], [49, Array(8).fill(6)]];
for (const [count, filled] of FILLS) {
  test(`${count} cards under way have ${filled.length} combs in the hive scene, 6 to a comb, in the design's order`, () => {
    assert.deepEqual(shown(combsOf(cards(count), {}).combs), filled.map((full, i) => `${PLACES[i]}: ${[...Array(full).fill("work"), ...Array(6 - full).fill("-")].join(" ")}`));
  });
}

test("the cells of a comb fill from the front, as in the design", () => {
  const drawn = cellsOf(Array(7).fill("work"), 0, 0);
  // How far each is to the side of the comb's middle and in front of it, in pixels: the two in front, those beside the core, and the two behind.
  assert.deepEqual(SLOT.map((place) => [drawn[place]!.x, drawn[place]!.y]), [[-11, 9], [11, 9], [-22, 0], [22, 0], [-11, -10], [11, -10]]);
});

test("a card keeps its cell in the hive scene for as long as each look has it under way, and a new one takes the first that is free", () => {
  const all = cards(49);
  let seats = new Map<string, number>();
  const look = (now: object[]) => {
    const found = combsOf(now, {}, seats);
    seats = found.seats;
    return shown(found.combs);
  };
  look(all.slice(0, 8));
  const asks = card("card-8", "Asking", { asks: { key: "q1" } });
  assert.deepEqual(look([asks, ...all.slice(0, 7).reverse()]), ["-4,2: work work work work work work", "4,-4: work ask - - - -"], "in another order");
  assert.deepEqual(look([asks, all[0]!, all[2]!]), ["-4,2: work - work - - -", "4,-4: - ask - - - -"], "with cards gone");
  assert.deepEqual(look([asks, card("new", "Stuck"), all[0]!, all[2]!]), ["-4,2: work stuck work - - -", "4,-4: - ask - - - -"], "with a new one");
  assert.deepEqual(look([asks]), ["4,-4: - ask - - - -"], "a comb with no card isn't there, and the one after it stays");
  assert.deepEqual(look([]), []);

  look(all);
  assert.equal(seats.has("/code/card-49"), false, "there is no cell for a 49th");
  look(all.filter((_, i) => i !== 9));
  assert.equal(seats.get("/code/card-49"), 9, "until one is free");
});

/** Each row is the width of the tile, how big each pixel of the strip is drawn, where its left edge is, and how high the tile is. */
const WIDTHS: [width: number, size: number, left: number, height: number][] = [
  [300, 0.5, -46, 240],
  [393, 0.5, 0, 240],
  [759, 0.5, 183, 240],
  [760, 1, 0, 240],
  [1126, 1, 183, 240],
  [1127, 1.5, 0, 308],
  [1494, 2, 0, 376],
];
for (const [width, size, left, height] of WIDTHS) {
  test(`the strip in a tile ${width} wide has pixels of ${size}, in the middle, and the tile is ${height} high`, () => assert.deepEqual(stripOf(width), { size, left, height }));
}

type Shape = { color: string; top: number; spans: [number, number][] };
/** The pixels of a shape, each as its place. */
const pixelsOf = ({ top, spans }: Shape) => spans.flatMap(([from, to], i) => Array.from({ length: to - from }, (_, x) => `${from + x},${top + i}`));
/** The colour of each pixel, once the shapes are painted in this order. */
const painted = (shapes: Shape[]) => new Map(shapes.flatMap((shape) => pixelsOf(shape).map((pixel): [string, string] => [pixel, shape.color])));
const sorted = (pixels: Map<string, string>) => [...pixels].sort(([a], [b]) => (a < b ? -1 : 1));

/** Each row is a part of the scene, and its shapes. */
const ARTS: [what: string, shapes: Shape[]][] = [
  ...["work", "stuck", "ask", "merge", "nopr"].map((state): [string, Shape[]] => [`a cell that is ${state}`, cellShapes(state) as Shape[]]),
  ["the hive", hiveShapes() as Shape[]],
  ["the bubble of a card that asks", bubbleShapes("ask") as Shape[]],
];
for (const [what, shapes] of ARTS) {
  test(`${what} is the same pixels once its shapes are joined into fewer paths, none of which has two that overlap`, () => {
    const layers: { color: string; shapes: Shape[] }[] = layersOf(shapes);
    assert.ok(layers.length < shapes.length, `${layers.length} paths for ${shapes.length} shapes`);
    assert.deepEqual(sorted(painted(layers.flatMap((layer) => layer.shapes))), sorted(painted(shapes)));
    for (const { color, shapes } of layers) {
      const pixels = shapes.flatMap(pixelsOf);
      assert.equal(new Set(pixels).size, pixels.length, "a path fills no pixel twice, which would leave a hole");
      assert.ok(shapes.every((shape) => shape.color === color));
    }
  });
}

test("the outline of a shape goes round its pixels, along their edges", () => {
  assert.deepEqual(outlineOf({ top: 2, spans: [[1, 3], [1, 3], [0, 4]] }), [[3, 2], [3, 4], [4, 4], [4, 5], [0, 5], [0, 4], [1, 4], [1, 2]]);
  for (const shape of ARTS.flatMap(([, shapes]) => shapes)) {
    const points = outlineOf(shape) as [number, number][];
    const area = points.reduce((sum, [x, y], i) => {
      const [nextX, nextY] = points[(i + 1) % points.length]!;
      return sum + x * nextY - nextX * y;
    }, 0) / 2;
    assert.equal(area, pixelsOf(shape).length);
  }
});
