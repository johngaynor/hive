import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { ROWS, pixelsOf, versionBeside } from "../../herdr/mods/hive/wordmark.js";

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

/** Each row is how high the word is, and where the top of the version beside it then is. */
const BESIDE: [height: number, top: number][] = [[21, 11], [28, 18]];
for (const [height, top] of BESIDE) {
  test(`beside a word ${height} high, the version is in pixels of 2 from ${top} down to the word's bottom, in the colour of each row, with no shadow`, () => {
    const { width, rectangles } = versionBeside(pixelsOf("1.2.3")!, height);
    assert.equal(width, 38);
    const box = Array.from({ length: height }, () => Array<string>(38).fill(""));
    for (const r of rectangles) {
      assert.ok(r.left >= 0 && r.top >= top && r.left + r.width <= 38 && r.top + r.height <= height, "it is inside the version's box");
      for (const row of box.slice(r.top, r.top + r.height)) row.fill(r.color, r.left, r.left + r.width);
    }
    const colors = ["#ffd787", "#ffd75f", "#ffaf00", "#ffaf00", "#d78700"];
    const digits = painted("1.2.3").flatMap((row, y) => {
      const line = [...row].flatMap((pixel) => Array<string>(2).fill(pixel === "#" ? colors[y]! : ""));
      return [line, line];
    });
    assert.deepEqual(box, [...Array.from({ length: top }, () => Array<string>(38).fill("")), ...digits]);
  });
}

test("the bee of the GIF has the design's shapes and colours, with its wings up and flat", () => {
  const read = (name: string) => readFileSync(path.join(import.meta.dirname, `../../herdr/${name}`), "utf8");
  /** The squares of 1 of each colour, in a bee's box of 16 by 16. */
  const squares = (paths: [color: string, d: string][]) => {
    const box = Array.from({ length: 16 }, () => Array<string>(16).fill(""));
    for (const [color, d] of paths) {
      for (const found of d.matchAll(/M(-?\d+) (-?\d+)h(\d+)v(\d+)/g)) {
        const [left, top, width, height] = found.slice(1).map(Number) as [number, number, number, number];
        assert.ok(left >= 0 && top >= 0 && left + width <= 16 && top + height <= 16, "it is inside the box");
        for (const row of box.slice(top, top + height)) row.fill(color, left, left + width);
      }
    }
    return box;
  };
  const drawn = (svg: string) => {
    assert.match(svg, /viewBox="0 0 16 16"/);
    return squares([...svg.matchAll(/<path[^>]*?fill="([^"]+)"[^>]*?d="([^"]+)"/g)].map((found) => [found[1]!, found[2]!]));
  };
  // The card's paths, which are 4 too high for the box, moved 4 down.
  const down = (d: string) => d.replace(/M(-?\d+) (-?\d+)/g, (_, x, y) => `M${x} ${Number(y) + 4}`);
  const body: [string, string][] = [["#ffaf00", down("M2 4h2v4h-2zM0 8h4v4h-4zM8 4h4v8h-4z")], ["#875f00", down("M4 4h4v8h-4zM12 4h2v4h-2zM12 8h4v4h-4z")]];
  const up = read("bee-up.svg");
  assert.deepEqual(drawn(up), squares([...body, ["#e9e4dc", down("M6 0h4v4h-4z")], ["#e9e4dc", down("M4 -4h2v4h-2zM10 -4h2v4h-2z")]]));
  assert.match(up, /class="h-wing"[^>]*d="M4 0h2v4h-2zM10 0h2v4h-2z"/, "the wings are marked");
  assert.deepEqual(drawn(read("bee-flat.svg")), squares([...body, ["#e9e4dc", down("M4 0h8v4h-8z")]]));
});

test("a subagent's bee is a GIF that beats its wings for ever, twice as big as the bee with a clear edge, in the bee's colours", () => {
  const gif = readFileSync(path.join(import.meta.dirname, "../../herdr/mods/hive/bee-beat.gif"));
  assert.equal(gif.toString("latin1", 0, 6), "GIF89a");
  // Twice the bee's 16, with a clear pixel of the bee on each side, which is cut off where it is drawn.
  assert.deepEqual([gif.readUInt16LE(6), gif.readUInt16LE(8)], [36, 36]);
  const flags = gif[10]!;
  assert.ok(flags & 0x80, "it has a colour table");
  const size = 2 << (flags & 7);
  const table = Array.from({ length: size }, (_, i) => gif.toString("hex", 13 + 3 * i, 16 + 3 * i));
  assert.deepEqual(table.slice(1, 4), ["ffaf00", "875f00", "e9e4dc"], "the bee's colours, after the clear one");
  assert.ok(table.slice(4).every((color) => color === "000000"), "no other colour");
  // The blocks after the colour table: the loop, then each frame with the time it shows for.
  let at = 13 + 3 * size;
  let loops: number | undefined;
  const frames: { delay: number; clear: number | null }[] = [];
  const skip = () => {
    while (gif[at]! !== 0) at += gif[at]! + 1;
    at++;
  };
  while (gif[at] !== 0x3b) {
    if (gif[at] === 0x21 && gif[at + 1] === 0xff) {
      assert.equal(gif.toString("latin1", at + 3, at + 14), "NETSCAPE2.0");
      loops = gif.readUInt16LE(at + 16);
      at += 2;
      skip();
    } else if (gif[at] === 0x21 && gif[at + 1] === 0xf9) {
      frames.push({ delay: gif.readUInt16LE(at + 4), clear: gif[at + 3]! & 1 ? gif[at + 6]! : null });
      at += 2;
      skip();
    } else {
      assert.equal(gif[at], 0x2c, `a frame at byte ${at}`);
      at += 10;
      if (gif[at - 1]! & 0x80) at += 3 * (2 << (gif[at - 1]! & 7));
      at++; // The size of its codes.
      skip();
    }
    assert.ok(at < gif.length, "it ends");
  }
  assert.equal(loops, 0, "it goes round for ever");
  assert.deepEqual(frames, [{ delay: 22, clear: 0 }, { delay: 22, clear: 0 }], "two frames of 22 hundredths of a second, with 0 clear");
});