import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { HEIGHT, ROWS, WORD, pixelsOf, rectanglesOf } from "../herdr/mods/hive/wordmark.js";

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

for (const width of [WORD.width, 200]) {
  test(`under a word ${width} wide, each pixel of the version has a shadow that isn't cut off`, () => {
    const pixels = pixelsOf("0.0.0")!;
    const { height, rectangles } = rectanglesOf(pixels, width);
    // Herdr draws them in this order, so a shadow after a digit could cover it.
    const count = pixels.runs.length;
    assert.deepEqual(rectangles.map(({ shadow }) => shadow), [...Array(count).fill(true), ...Array(count).fill(false)]);
    const [shadows, digits] = [rectangles.slice(0, count), rectangles.slice(count)];
    const near = (actual: number, expected: number, what: string) => assert.ok(Math.abs(actual - expected) < 1e-9, `${what} is ${actual}, not ${expected}`);
    const size = 3 * width / 288;
    digits.forEach((digit, i) => {
      near(digit.width, pixels.runs[i]!.width * size, "a digit's width");
      near(digit.height, size, "a digit's height");
      near(shadows[i]!.left - digit.left, size / 3, "how far a shadow is to the right");
      near(shadows[i]!.top - digit.top, size / 3, "how far a shadow is down");
      near(shadows[i]!.width, digit.width, "a shadow's width");
      near(shadows[i]!.height, digit.height, "a shadow's height");
    });
    near(Math.max(...shadows.map(({ left, width }) => left + width)), width, "the shadow's right edge");
    near(Math.max(...shadows.map(({ top, height }) => top + height)), height, "the shadow's bottom edge");
  });
}

test("the layout gives the wordmark and the version just the height they need", () => {
  const find = (node: any): any => (node.id === "hive" ? node : (node.children ?? []).map(find).find(Boolean));
  const layout = JSON.parse(readFileSync(path.join(import.meta.dirname, "../herdr/layouts/hive.json"), "utf8"));
  assert.equal(find(layout).size.px, HEIGHT);
});
