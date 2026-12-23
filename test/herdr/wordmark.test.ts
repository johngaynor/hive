import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { GAP, HEIGHT, ROWS, TOP, WORD, lineOf, pixelsOf, rectanglesOf, versionBeside } from "../../herdr/mods/hive/wordmark.js";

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
    const { rectangles } = rectanglesOf(pixels, width);
    const near = (actual: number, expected: number, what: string) => assert.ok(Math.abs(actual - expected) < 1e-9, `${what} is ${actual}, not ${expected}`);
    const scale = width / WORD.width;
    const full = rectanglesOf(pixels, WORD.width).rectangles;
    assert.equal(rectangles.length, full.length);
    rectangles.forEach((rectangle, i) => {
      for (const side of ["left", "top", "width", "height"] as const) near(rectangle[side], full[i]![side] * scale, `the ${side} of rectangle ${i}`);
    });
    near(Math.min(...rectangles.map(({ left }) => left)), width - 59 * scale, "the left edge");
    near(Math.max(...rectangles.map(({ left, width }) => left + width)), width, "the shadow's right edge");
    near(Math.max(...rectangles.map(({ top, height }) => top + height)), 18 * scale, "the shadow's bottom edge");
    assert.ok(TOP + WORD.height * scale + GAP + 18 * scale <= HEIGHT, "it fits in the header");
  });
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

// At a word 288 wide: the line's width, and the wings of the bees on it, given how many runs and how many wait.
const LINES: [version: string | null, running: number, waiting: number, line: number, wings: string[]][] = [
  ["0.0.0", 1, 1, 221, ["up", "flat"]],
  ["0.0.0", 0, 0, 221, []],
  ["0.0.0", 20, 5, 221, Array(11).fill("up")],
  ["0.0.0", 3, 20, 221, [...Array(3).fill("up"), ...Array(8).fill("flat")]],
  [null, 20, 0, 288, Array(14).fill("up")],
];
for (const [version, running, waiting, length, wings] of LINES) {
  for (const width of [WORD.width, 200]) {
    test(`beside the version ${version}, under a word ${width} wide, ${running} running and ${waiting} in the queue stand as ${wings.length} bees on a line ${length} wide`, () => {
      const scale = width / WORD.width;
      const near = (actual: number, expected: number, what: string) => assert.ok(Math.abs(actual - expected) < 1e-9, `${what} is ${actual}, not ${expected}`);
      const pixels = version === null ? null : pixelsOf(version)!;
      const { height, line, bees } = lineOf(pixels, width, running, waiting);
      near(height, 18 * scale, "the row's height, which is the version's");
      assert.equal(line.color, SHADE);
      for (const [side, expected] of [["left", 0], ["top", 12], ["width", length], ["height", 4]] as const) near(line[side], expected * scale, `the line's ${side}`);
      if (pixels !== null) {
        const start = Math.min(...rectanglesOf(pixels, width).rectangles.map(({ left }) => left));
        near(line.left + line.width + 8 * scale, start, "the end of the line and the gap");
      }
      // A running test's bee beats its wings, as the GIF does, and a queued one's is still.
      assert.deepEqual(bees.map(({ picture }) => picture), wings.map((wing) => (wing === "up" ? "bee-beat.gif" : "bee-flat.svg")));
      bees.forEach((bee, i) => {
        near(bee.left, (4 + 20 * i) * scale, `the left of bee ${i}`);
        near(bee.top, -4 * scale, `the top of bee ${i}`);
        near(bee.size, 16 * scale, `the size of bee ${i}`);
        assert.ok(bee.left + bee.size <= line.left + line.width + 1e-9, `bee ${i} is whole on the line`);
      });
    });
  }
}

test("the bees on the line have the design's shapes and colours, with their wings up or flat", () => {
  const read = (name: string) => readFileSync(path.join(import.meta.dirname, `../../herdr/mods/hive/${name}`), "utf8");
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

test("a running test's bee is a GIF that beats its wings for ever, twice as big as the bee with a clear edge, in the bee's colours", () => {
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

test("the layout gives the wordmark and the version just the height they need", () => {
  const find = (node: any): any => (node.id === "hive" ? node : (node.children ?? []).map(find).find(Boolean));
  const layout = JSON.parse(readFileSync(path.join(import.meta.dirname, "../../herdr/layouts/hive.json"), "utf8"));
  assert.equal(find(layout).size.px, HEIGHT);
  assert.equal(HEIGHT, 152);
});
