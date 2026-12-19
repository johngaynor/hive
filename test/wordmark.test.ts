import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { GAP, HEIGHT, ROWS, TOP, WORD,pixelsOf, rectanglesOf } from "../herdr/mods/hive/wordmark.js";

/** What the runs of pixels look like, a line of text for each row. */
function painted(version: string): string[] {
  const { width, runs } = pixelsOf(version)!;
  const rows = Array.from({ length: ROWS }, () => Array<string>(width).fill("."));
  for (const run of runs) rows[run.top]!.fill("#", run.left, run.left + run.width);
  return rows.map((row) => row.join(""));
}

const VERSIONS: [version: string, rows: string[]][] = [
  ["0.0.0", [
    "....###...###...###",
    "....#.#...#.#...#.#",
    "#.#.#.#...#.#...#.#",
    "#.#.#.#...#.#...#.#",
    ".#..###.#.###.#.###",
  ]],
  ["10.23.456789", [
    ".....#..###...###.###...#.#.###.###.###.###.###",
    "....##..#.#.....#...#...#.#.#...#.....#.#.#.#.#",
    "#.#..#..#.#...###.###...###.###.###...#.###.###",
    "#.#..#..#.#...#.....#.....#...#.#.#...#.#.#...#",
    ".#..###.###.#.###.###.#...#.###.###...#.###.###",
  ]],
  ["1.2.3-beta.1", [
    ".....#....###...###",
    "....##......#.....#",
    "#.#..#....###...###",
    "#.#..#....#.......#",
    ".#..###.#.###.#.###",
  ]],
];
for (const [version, rows] of VERSIONS) {
  test(`the version ${version} is drawn in pixel letters, up to the right edge`, () => {
    assert.deepEqual(painted(version), rows);
    assert.ok(rows.some((row) => row.endsWith("#")), "no gap is left at the right edge");
  });
}

for (const version of [null, undefined, "unknown"]) {
  test(`with ${version} for a version, there is nothing to draw`, () => assert.equal(pixelsOf(version), null));
}

const SHADE = "#af8700";
type Rectangle = { left: number; top: number; width: number; height: number };

/** The colour of each square of 1 that these cover, the last one on top, in a box of 59 by 17. */
function colours(rectangles: (Rectangle & { color: string })[]): string[][] {
  const box = Array.from({ length: 17 }, () => Array<string>(59).fill(""));
  for (const { left, top, width, height, color } of rectangles) {
    assert.ok(left >= 0 && top >= 0 && left + width <= 59 && top + height <= 17, "it is inside the box");
    for (const row of box.slice(top, top + height)) row.fill(color, left, left + width);
  }
  return box;
}

/** What is drawn of a version that is 59 wide, under a word of full size. The box starts where the digits do, 1 below the top of their row. */
function drawn(version: string) {
  return rectanglesOf(pixelsOf(version)!, WORD.width).rectangles.map((r) => ({ ...r, left: r.left - (WORD.width - 59), top: r.top - 1 }));
}

test("the version 0.0.0 has the colours and the shadow that the design has", () => {
  const rectangles = drawn("0.0.0");
  // The shadow of the design's svg with the label "Version 0.0.0".
  const design = "M21 2h2v1h-2zM39 2h2v1h-2zM57 2h2v1h-2zM22 3h1v13h-1zM40 3h1v13h-1zM58 3h1v13h-1zM3 8h2v1h-2zM9 8h2v1h-2zM4 9h1v3h-1zM10 9h1v4h-1zM2 12h1v2h-1zM8 12h1v1h-1zM8 13h3v1h-3zM6 14h2v1h-2zM27 14h2v1h-2zM45 14h2v1h-2zM5 15h1v1h-1zM7 15h1v1h-1zM14 15h1v1h-1zM26 15h1v1h-1zM28 15h1v1h-1zM32 15h1v1h-1zM44 15h1v1h-1zM46 15h1v1h-1zM50 15h1v1h-1zM5 16h3v1h-3zM14 16h9v1h-9zM26 16h3v1h-3zM32 16h9v1h-9zM44 16h3v1h-3zM50 16h9v1h-9z";
  const lines = [...design.matchAll(/M(\d+) (\d+)h(\d+)v(\d+)/g)].map((found) => {
    const [left, top, width, height] = found.slice(1).map(Number) as [number, number, number, number];
    return { left, top, width, height, color: SHADE };
  });
  const shadows = rectangles.filter(({ color }) => color === SHADE);
  // By themselves, so that a solid copy under the digits is seen too.
  assert.deepEqual(colours(shadows), colours(lines));
  // Herdr draws them in this order, so a shadow after a digit could cover it.
  assert.deepEqual(rectangles.slice(0, shadows.length), shadows, "the shadows come first");

  const expected = colours(lines);
  const rows = ["#ffd787", "#ffd75f", "#ffaf00", "#ffaf00", "#d78700"];
  painted("0.0.0").forEach((row, y) => [...row].forEach((pixel, x) => {
    if (pixel === "#") for (const line of expected.slice(y * 3, y * 3 + 3)) line.fill(rows[y]!, x * 3, x * 3 + 3);
  }));
  assert.deepEqual(colours(rectangles), expected);
});

test("the shadow follows a digit into its notches, with no gap at a corner, and leaves its closed hole empty", () => {
  const picture = colours(drawn("9.6.2")).map((row) => row.map((color) => (color === "" ? "." : color === SHADE ? "+" : "#")).join(""));
  assert.deepEqual(picture, [
    "............#########.........#########.........#########..",
    "............#########.........#########.........#########..",
    "............#########++.......#########++.......#########++",
    "............###...###.+.......###.......+.........+...###.+",
    "............###...###.+.......###.+++++++.........++++###.+",
    "............###...###.+.......###.+...................###.+",
    "###...###...#########.+.......#########.........#########.+",
    "###...###...#########.+.......#########.........#########.+",
    "###++.###++.#########.+.......#########++.......#########.+",
    "###.+.###.+...+...###.+.......###...###.+.......###.......+",
    "###.+.###.+...++++###.+.......###...###.+.......###.+++++++",
    "###.+.###.+.......###.+.......###...###.+.......###.+......",
    "..+###..+.+.#########.+.###...#########.+.###...#########..",
    "..+###..+++.#########.+.###...#########.+.###...#########..",
    "...###++....#########.+.###++.#########.+.###++.#########++",
    ".....+.+......+.......+...+.+...+.......+...+.+...+.......+",
    ".....+++......+++++++++...+++...+++++++++...+++...+++++++++",
  ]);
});

for (const width of [WORD.width, 200]) {
  test(`under a word ${width} wide, the version ends where the word does, with none of its shadow cut off`, () => {
    const pixels = pixelsOf("0.0.0")!;
    const { height, rectangles } = rectanglesOf(pixels, width);
    const near = (actual: number, expected: number, what: string) => assert.ok(Math.abs(actual - expected) < 1e-9, `${what} is ${actual}, not ${expected}`);
    const scale = width / WORD.width;
    const full = rectanglesOf(pixels, WORD.width).rectangles;
    assert.equal(rectangles.length, full.length);
    rectangles.forEach((rectangle, i) => {
      for (const side of ["left", "top", "width", "height"] as const) near(rectangle[side], full[i]![side] * scale, `the ${side} of rectangle ${i}`);
    });
    near(Math.min(...rectangles.map(({ left }) => left)), width - 59 * scale, "the left edge");
    near(Math.max(...rectangles.map(({ left, width }) => left + width)), width, "the shadow's right edge");
    near(Math.max(...rectangles.map(({ top, height }) => top + height)), height, "the shadow's bottom edge");
    near(height, 18 * scale, "the height");
    assert.ok(TOP + WORD.height * scale + GAP + height <= HEIGHT, "it fits in the header");
  });
}

test("the layout gives the wordmark and the version just the height they need", () => {
  const find = (node: any): any => (node.id === "hive" ? node : (node.children ?? []).map(find).find(Boolean));
  const layout = JSON.parse(readFileSync(path.join(import.meta.dirname, "../herdr/layouts/hive.json"), "utf8"));
  assert.equal(find(layout).size.px, HEIGHT);
  assert.equal(HEIGHT, 152);
});
