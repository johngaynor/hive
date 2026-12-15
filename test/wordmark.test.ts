import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { HEIGHT, ROWS, pixelsOf } from "../herdr/mods/hive/wordmark.js";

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

test("the layout gives the wordmark and the version just the height they need", () => {
  const find = (node: any): any => (node.id === "hive" ? node : (node.children ?? []).map(find).find(Boolean));
  const layout = JSON.parse(readFileSync(path.join(import.meta.dirname, "../herdr/layouts/hive.json"), "utf8"));
  assert.equal(find(layout).size.px, HEIGHT);
});
