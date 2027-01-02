// Starts hive: none
// The comb of the tile Needs you: which cell each card and each merge has, and that its
// picture, with the strip of hours under it, is that of the design's own code,
// comb-reference.js, light for light. Also how many machines are rented, and which place
// each of them has at the sides.
import assert from "node:assert/strict";
import { test } from "node:test";
import { NEEDS } from "../../herdr/mods/hive/answers.js";
import { COLORS, Comb, EDGE, FILL, Frames, filledRows, hoursOf, pictureOf, rentedCount } from "../../herdr/mods/hive/comb.js";
import Reference from "./comb-reference.js";

const STEPS = ["plan", "build", "review", "qa", "pr"];
/** A card in the folder of its name, whose run started at `started`. */
const card = (name: string, started: number | null, more: object = {}) => ({ folder: `/code/${name}`, status: "Working", steps: STEPS, at: 1, started, since: 0, ...more });
/** This many cards, card-1 the first that started, past another number of steps each. */
const cards = (count: number) => Array.from({ length: count }, (_, i) => card(`card-${i + 1}`, i + 1, { at: i % 6 }));

/** The width of a tile whose picture is `gw` lights wide. */
const widthOf = (gw: number) => 3 * gw + 32;
const PLACE = { space: "s1", repo: "/code/api" };
/** The time of every look, unless a test says otherwise. */
const NOW = 1_800_000_000_000;
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** The merge of the card of this name, so many milliseconds before NOW, as merges.ts gives it. */
const merge = (name: string, ago: number) => ({ repo: "/code/api", worktree: `/code/${name}`, time: new Date(NOW - ago).toISOString() });
/** What merge-reads.js has after a read that ended with these merges. */
const read = (list: object[] | null, begun = 1, ended = begun) => ({ list, begun, ended });
/** Has the comb look at these cards in this `frame`, in a tile whose picture is 245 lights wide unless `gw` says otherwise. */
const look = (comb: any, now: object[], gw = 245, at: object = PLACE, frame = 0, merges: object = read([], 0, Infinity), time = NOW) => comb.look({ cards: now, ...at }, now, widthOf(gw), frame, merges, time);
/** A comb that has looked at these cards once. */
function combOf(now: object[], gw = 245): any {
  const comb = new Comb();
  look(comb, now, gw);
  return comb;
}
/** The middle of each card's cell, by the card's name. */
const cellsOf = (comb: any): Record<string, string> => Object.fromEntries([...comb.seats].map(([folder, i]: [string, number]) => [folder.slice("/code/".length), `${comb.hex[i].cx},${comb.hex[i].cy}`]));
/** How many rows the lattice has in the window, which are those that no card has to be there for. */
const WINDOW = 5;

/** The number by which the design's code has the machine at each place. */
const SEAT = [2, 5, 0, 7, 3, 4, 1, 6];
/** What the design's code draws beside the cards: the `ages` of the merges that the strip counts, in hours, the frame in which the caps began to `flash`, if they do, the `rings` that run, each as the cell where it began, in which frame, and whether a merge began it, the folders of the cards whose tests run, as `testing`, and whether the machine at each of the 8 places runs tests, as `busy`, which is empty for no machines. */
type More = { ages?: number[]; flash?: number; rings?: [cell: string, from: number, big: boolean][]; testing?: string[]; busy?: boolean[] };
/** What the design's code draws in this `frame` for the cards of `comb` and for its caps at NOW, each on the cell that it has there, scrolled as far as that is. `began` has the frame in which each card that needs you began to, by its folder. */
function referenceOf(comb: any, frame = 0, began = new Map<string, number>(), { ages = [], flash = -99, rings = [], testing = [], busy = [] }: More = {}): any {
  const reference: any = new Reference(null, { gw: comb.gw, cards: 0, layout: { minis: busy.length } });
  busy.forEach((runs, place) => (reference.minis[SEAT[place]!] = runs));
  while (reference.rowsN < comb.rowsN) reference.grow();
  for (const { folder, at, steps } of comb.cards) {
    const { cx, cy } = comb.hex[comb.seats.get(folder)];
    const h = reference.hex.findIndex((cell: any) => cell.cx === cx && cell.cy === cy);
    reference.hex[h].state = 1;
    // On the stage whose tests run, or on its last one, where none do, and as far through it as gives these filled rows.
    const s = testing.includes(folder) ? 2 : 4;
    reference.cards.push({ h, s, tot: 1, dwell: s + 1 - (5 * filledRows(at, steps.length)) / 11, hold: began.has(folder) ? 1 : 0, t0: began.get(folder) ?? 0 });
  }
  reference.T = frame;
  for (const { merge: { time }, cell } of comb.caps.values()) {
    const { cx, cy } = comb.hex[cell];
    const cap = frame - ((NOW - Date.parse(time)) / HOUR) * reference.perHour();
    Object.assign(reference.hex.find((cell: any) => cell.cx === cx && cell.cy === cy), { state: 2, cap, flash });
  }
  for (const age of ages) reference.hours[23 - Math.floor(age)]++;
  reference.rip = rings.filter(([, from]) => frame - from < 16).map(([cell, t, big]) => ({ x: Number(cell.split(",")[0]), y: Number(cell.split(",")[1]), t, big }));
  reference.scrollY = 3 * comb.off;
  reference.compose();
  return reference;
}

/** How many rows of lights the window has. Under it is the strip. */
const HIGH = 48;
/** Each row is how many lights the picture is wide, and how many cells its window has. */
const WINDOWS: [gw: number, cells: number][] = [[245, 82], [89, 20], [43, 2]];
for (const [gw, cells] of WINDOWS) {
  for (const count of new Set([0, 1, Math.min(7, cells), cells, cells + 1])) {
    test(`the comb ${gw} lights wide with ${count} cards is the design's picture, light for light`, () => {
      const comb = combOf(cards(count), gw);
      assert.equal(comb.cards.length, count);
      const grid = comb.compose();
      assert.deepEqual([...grid], [...referenceOf(comb).buf]);
      assert.equal(grid.length, 57 * gw);
      assert.equal(grid.includes(1), gw > 43 || count < cells, "an empty or cut-off cell has a dark edge, and the narrowest comb has none cut off");
      assert.equal(grid.subarray(0, HIGH * gw).includes(9), count > 0, "and a card's a honey one");
    });
  }
  test(`the caps in the comb ${gw} lights wide and the strip under it are the design's, light for light, with the line of the hour now as it blinks`, () => {
    const ages = [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 1.5, 5.2, 5.4, 12.1, 12.2, 12.3, 22.9, 23.5, 23.6]; // Six in the last hour, of which the strip shows five.
    const comb: any = new Comb();
    look(comb, cards(3).map((card) => ({ ...card, started: NOW })), gw, PLACE, 0, read(ages.map((age, i) => merge(`merged-${i}`, age * HOUR))));
    assert.equal(comb.caps.size, ages.length);
    for (const frame of [0, 7, 8, 15, 16]) assert.deepEqual([...comb.compose(frame, NOW)], [...referenceOf(comb, frame, undefined, { ages }).buf], `frame ${frame}`);
    assert.equal(comb.compose(0, NOW).subarray(HIGH * gw).some((color: number) => color > 0), gw > 43, "the narrowest has no room for a strip");
  });
}

/** Each row is how many cards there are, and those of them that come to need you: the middle of the card's cell, how it then stands, and in which frame that begins. */
const ALARMS: [what: string, count: number, needy: [cell: string, status: string, from: number][]][] = [
  ["two beside each other among empty cells", 7, [["118,20", "Asking", 0], ["128,20", "Stuck", 3]]],
  ["two beside each other, one at each side and one on the row under the window, among cards", 83, [["118,20", "Asking", 0], ["128,20", "Approve?", 3], ["23,11", "Stuck", 5], ["223,29", "See PR", 14], ["123,47", "No PR", 1]]],
];
for (const [what, count, needy] of ALARMS) {
  test(`the cards that need you blink and have their rings as the design's do, light for light, in each of 33 frames, with ${what}`, () => {
    const comb = combOf(cards(count));
    const byCell = new Map(Object.entries(cellsOf(comb)).map(([name, cell]) => [cell, name]));
    const begins = new Map(needy.map(([cell, status, from]) => [byCell.get(cell), { status, from }]));
    assert.ok(!begins.has(undefined), "each of the cells has a card");
    const seen = new Set<number>();
    for (let frame = 0; frame <= 32; frame++) {
      const isNeedy = (i: number) => (begins.get(`card-${i + 1}`)?.from ?? Infinity) <= frame;
      const now = cards(count).map((card, i) => (isNeedy(i) ? { ...card, status: begins.get(`card-${i + 1}`)!.status } : card));
      look(comb, now, 245, PLACE, frame);
      const began = new Map(now.flatMap(({ folder }, i) => (isNeedy(i) ? [[folder, begins.get(`card-${i + 1}`)!.from] as const] : [])));
      const grid = comb.compose(frame);
      assert.deepEqual([...grid], [...referenceOf(comb, frame, began).buf], `frame ${frame}`);
      for (const color of grid) seen.add(color);
    }
    assert.ok(seen.has(13) && seen.has(3), "unreachable and grey-3");
  });
}

test("the still picture has the edge and the middle light of a card that needs you in red, whatever the status, and else is that of working cards", () => {
  for (const status of NEEDS) {
    const all = cards(7);
    const comb = combOf([...all.slice(0, 6), { ...all[6]!, status }]);
    const [still, working] = [comb.compose(null), combOf(all).compose(null)];
    const { cx, cy } = comb.hex[comb.seats.get("/code/card-7")];
    const red = [...EDGE, [-1, -1], [0, -1], [-1, 0], [0, 0]].map(([x, y]) => (cy + y!) * 245 + cx + x!).sort((a, b) => a - b);
    assert.deepEqual([...still].flatMap((color, i) => (color === working[i] ? [] : [[i, color]])), red.map((i) => [i, 13]), status);
  }
});

/** Each row is a look at the card a, and the frame since which it needs you then, or undefined. */
const BEGINS: [what: string, frame: number, a: object | null, since: number | undefined, at?: object, gw?: number][] = [
  ["at work", 2, {}, undefined],
  ["it asks", 5, { status: "Asking" }, 5],
  ["it still asks", 9, { status: "Asking" }, 5],
  ["it is stuck instead", 12, { status: "Stuck" }, 5],
  ["a read that fails", 13, null, 5, { ...PLACE, problem: "node ended with 1" }],
  ["a read that misses it", 14, null, 5, { ...PLACE, unread: [{ name: "web", why: "It is broken." }] }],
  ["it is back", 15, { status: "Stuck" }, 5],
  ["another width", 16, { status: "Stuck" }, 5, PLACE, 246],
  ["at work again", 20, {}, undefined, PLACE, 246],
  ["it waits for you again", 31, { status: "See PR" }, 31, PLACE, 246],
  ["it is gone", 40, null, undefined, PLACE, 246],
  ["it is back and has no pull request", 41, { status: "No PR" }, 41, PLACE, 246],
];
test("the ring of a card goes by the frame in which it began to need you, until it no longer does", () => {
  const comb: any = new Comb();
  assert.deepEqual(BEGINS.map(([what, frame, more, , at = PLACE, gw = 245]) => {
    look(comb, more === null ? [] : [card("a", 1, more)], gw, at, frame);
    return [what, comb.needing.get("/code/a")];
  }), BEGINS.map(([what, , , since]) => [what, since]));
});

test("the frame goes by the time gone by, 110 ms each, and never back, also when the clock does", () => {
  const frames = new Frames(1000);
  const TICKS: [now: number, frame: number][] = [[1000, 0], [1109, 0], [1110, 1], [1225, 2], [1329, 2], [1330, 3], [2430, 13], [500, 13], [609, 13], [610, 14], [99_999, 917]];
  assert.deepEqual(TICKS.map(([now]) => {
    frames.tick(now);
    return [now, frames.now];
  }), TICKS);
});

test("the colours of the comb are the design's", () => {
  assert.deepEqual(COLORS, (new Reference(null, { cards: 0 }) as any).P);
  assert.equal(COLORS[1], "#444444", "an empty cell's edge is grey-5");
});

/** Each row is how many steps a card has behind it, out of how many, and how many of its cell's 11 rows are filled. */
const FILLS: [at: number, steps: number, rows: number][] = [[0, 5, 2], [1, 5, 4], [2, 5, 7], [3, 5, 9], [4, 5, 11], [5, 5, 11], [0, 1, 11], [0, 4, 3], [0, 30, 1], [0, 0, 1]];
test("a card's cell is filled as high as its step, full once it is past them all, and never empty", () => {
  assert.deepEqual(FILLS.map(([at, steps]) => [at, steps, filledRows(at, steps)]), FILLS);
});

test("each card has a cell inside the comb's window while that has one free, the first the nearest to its middle", () => {
  for (let count = 1; count <= 82; count++) {
    const comb = combOf(cards(count));
    const its = [...comb.seats.values()].map((i: number) => comb.hex[i]);
    assert.equal(new Set(its).size, count, "no two share one");
    assert.ok(its.every(({ cx, cy }) => cy - 6 >= 0 && cy + 6 <= 46 && cx - 5 >= 14 && cx + 5 <= 230), `${count} cards`);
    assert.equal(comb.rowsN, WINDOW);
    assert.equal(cellsOf(comb)["card-1"], "118,20");
  }
  // The middle of the window is at 122, 24, and a light to the side counts less than one up or down.
  const { hex } = combOf([]);
  const far = ({ cx, cy }: { cx: number; cy: number }) => Math.hypot((cx - 122) / 1.75, cy - 24);
  const nearest = hex.filter(({ ok }: { ok: boolean }) => ok).sort((a: any, b: any) => far(a) - far(b))[0];
  assert.deepEqual([nearest.cx, nearest.cy], [118, 20]);
});

test("one card more than the comb's window has cells adds a row below it, which goes when the card does", () => {
  const all = cards(83);
  const comb = combOf(all.slice(0, 82));
  look(comb, all);
  assert.equal(comb.rowsN, WINDOW + 1);
  assert.equal(cellsOf(comb)["card-83"], "123,47", "the nearest to the middle of that row");
  look(comb, all.slice(1));
  assert.equal(comb.rowsN, WINDOW + 1, "it stays while its card does, though there is room in the window");
  look(comb, all.slice(0, 82));
  assert.equal(comb.rowsN, WINDOW);
  look(comb, all);
  assert.equal(cellsOf(comb)["card-83"], "123,47", "and comes back for the next");
});

/** A comb that has looked once at this many cards, of which those on these `cells` need you, each by its middle. */
function needyComb(count: number, cells: string[]): any {
  const byCell = new Map(Object.entries(cellsOf(combOf(cards(count)))).map(([name, cell]) => [cell, `/code/${name}`]));
  const needy = cells.map((cell) => byCell.get(cell));
  assert.ok(!needy.includes(undefined), "each of the cells has a card");
  return combOf(cards(count).map((card) => (needy.includes(card.folder) ? { ...card, status: "Stuck" } : card)));
}

test("the comb scrolls by one light at a time from its first row to its last, and each picture is the design's, light for light, with nothing under its window", () => {
  const comb = needyComb(120, ["118,20", "23,11", "118,38", "123,47", "133,47", "118,56"]);
  const began = new Map<string, number>([...comb.needing]);
  assert.deepEqual([began.size, comb.rows, comb.most], [6, 65, 17]);
  const pictures = new Set<string>();
  for (let off = 0; off <= 17; off++) {
    assert.equal(comb.off, off);
    for (const frame of [0, 5]) {
      const grid = comb.compose(frame);
      assert.deepEqual([...grid], [...referenceOf(comb, frame, began).buf], `${off} lights down, in frame ${frame}`);
      pictures.add(grid.join());
    }
    assert.equal(comb.scrollBy(1), off < 17, "it says whether it moved");
  }
  assert.equal(pictures.size, 36, "and each is another one");
});

test("the comb scrolls no further than its ends, stays where it is while cards change, and is at its new end once rows go and at its top when it is laid out afresh", () => {
  const comb = combOf(cards(120));
  assert.deepEqual([comb.scrollBy(-1), comb.off, comb.scrollBy(1000), comb.off, comb.scrollBy(1), comb.off], [false, 0, true, 17, false, 17]);
  const LOOKS: [what: string, count: number, off: number, at?: object][] = [
    ["the same cards", 120, 17],
    ["a row less", 90, 8],
    ["the row back", 120, 8],
    ["no row under the window", 82, 0],
    ["both rows back", 120, 0],
  ];
  assert.deepEqual(LOOKS.map(([what, count]) => {
    look(comb, cards(count));
    return [what, count, comb.off];
  }), LOOKS);
  comb.scrollBy(5);
  look(comb, cards(120), 245, { ...PLACE, space: "s2" });
  assert.equal(comb.off, 0, "another space");
  const fits = combOf(cards(82));
  assert.deepEqual([fits.most, fits.scrollBy(9), fits.off], [0, false, 0]);
});

/** Each row is how many cards there are, the cells of those that need you, how far down the comb is, how many of them are above and below its window, which way a press goes, the cell that it brings, or null for none, and how far down the comb then is. */
const BROUGHT: [what: string, count: number, needy: string[], from: number, above: number, below: number, way: string, cell: string | null, off: number][] = [
  ["in the last row, the first under the window, whose middle is in it", 83, ["123,47"], 0, 0, 1, "below", "123,47", 8],
  ["in the last row, further down", 120, ["118,56"], 0, 0, 1, "below", "118,56", 17],
  ["in a row in between, which gets to the middle", 200, ["123,65"], 0, 0, 1, "below", "123,65", 41],
  ["two below", 200, ["118,92", "123,65"], 0, 0, 2, "below", "123,65", 41],
  ["two in the last row", 120, ["118,56", "128,56"], 0, 0, 2, "below", "118,56", 17],
  ["above, which gets to the middle", 200, ["118,56"], 53, 1, 0, "above", "118,56", 32],
  ["two above", 200, ["118,20", "118,56"], 53, 2, 0, "above", "118,56", 32],
  ["in the first row", 200, ["23,11"], 53, 1, 0, "above", "23,11", 0],
  ["one above and one below", 200, ["23,11", "118,92"], 20, 1, 1, "above", "23,11", 0],
  ["one light of whose cell is over the window", 83, ["23,11"], 6, 1, 0, "above", "23,11", 0],
  ["whose cell begins with the window", 83, ["23,11"], 5, 0, 0, "above", null, 5],
  ["whose cell ends with the window", 120, ["118,56"], 15, 0, 0, "below", null, 15],
  ["one light of whose cell is under the window", 120, ["118,56"], 14, 0, 1, "below", "118,56", 17],
];
for (const [what, count, needy, from, above, below, way, cell, off] of BROUGHT) {
  test(`of ${count} cards, those that need you are ${what}: ${above} above and ${below} below, and a press ${cell === null ? "does nothing" : "brings the nearest whole into the window"}`, () => {
    const comb = needyComb(count, needy);
    comb.scrollBy(from);
    assert.deepEqual([comb.off, comb.outOfView], [from, { above, below }]);
    assert.deepEqual([comb.bring(way), comb.off], [cell !== null, off]);
    if (cell === null) return;
    const cy = Number(cell.split(",")[1]);
    assert.ok(cy - 6 >= comb.off && cy + 6 <= comb.off + HIGH - 1, "its whole cell is in the window");
  });
}

/** Each row is how many lights the picture is wide, how many cards there are, the cells that they have, and how many rows the lattice then has. */
const NARROW: [gw: number, count: number, cells: string[], rows: number][] = [
  [43, 2, ["23,11", "23,29"], WINDOW],
  [43, 3, ["23,11", "23,29", "23,47"], WINDOW + 1],
  [43, 4, ["23,11", "23,29", "23,47", "23,65"], WINDOW + 3], // Every second row has no room for a cell.
  [42, 3, [], WINDOW],
  [0, 3, [], WINDOW],
];
for (const [gw, count, cells, rows] of NARROW) {
  test(`${count} cards in a comb ${gw} lights wide have ${cells.length} cells, in ${rows} rows`, () => {
    const comb = combOf(cards(count), gw);
    assert.deepEqual([Object.values(cellsOf(comb)).sort(), comb.rowsN], [cells, rows]);
    assert.equal(comb.compose().length, 57 * gw);
  });
}

/** The first cells that the comb hands out, 245 lights wide, in their order. */
const FIRST = Object.values(cellsOf(combOf(cards(6))));
/** The names of the cards on the first cells, in the order of the cells, with a dash for an empty one. */
const shown = (comb: any) => {
  const on = new Map(Object.entries(cellsOf(comb)).map(([name, cell]) => [cell, name]));
  assert.ok([...on.keys()].every((cell) => FIRST.includes(cell)));
  return FIRST.map((cell) => on.get(cell) ?? "-").join(" ").replace(/( -)+$/, "");
};

const [a, b, c, d] = [card("a", 10), card("b", 20), card("c", 30), card("d", 40)];
/** Each row is a look at the cards after the one in the row before, and the cards on the first cells then. */
const LOOKS: [what: string, now: object[], cells: string, at?: object, gw?: number][] = [
  ["the first look, in the order of their runs", [c, a, b], "a b c"],
  ["the cards in another order, one on another step", [b, { ...c, at: 3 }, a], "a b c"],
  ["one gone", [c, b], "- b c"],
  ["a new one, which takes the first free cell", [d, c, b], "d b c"],
  ["one that has finished", [d, { ...c, status: "Finished" }, b], "d b"],
  ["a read that failed and has no cards", [], "d b", { ...PLACE, problem: "node ended with 1" }],
  ["no read yet", [], "d b", { ...PLACE, cards: undefined }],
  ["a read that failed and has the cards from before", [d, b], "d b", { ...PLACE, problem: "node ended with 1" }],
  ["a read that misses the cards of a repo, with a new card of another", [b, a], "d b a", { ...PLACE, unread: [{ name: "web", why: "It is broken." }] }],
  ["all of the repos read again", [d, b], "d b"],
  ["a worktree that can't be opened, with a new card", [b, a], "d b a", { ...PLACE, closed: ["/code/d"] }],
  ["that worktree opened again", [d, b], "d b"],
  ["another space", [d, b], "b d", { ...PLACE, space: "s2" }],
  ["a card that started before those that are there", [d, a, b], "b d a", { ...PLACE, space: "s2" }],
  ["another repo", [d, a, b], "a b d", { space: "s2", repo: "/code/web" }],
  ["no cards", [], "-", { space: "s2", repo: "/code/web" }],
];
test("a card keeps its cell in the comb while others come and go, and another space or repo lays it out afresh", () => {
  const comb = new Comb();
  assert.deepEqual(LOOKS.map(([what, now, , at]) => {
    look(comb, now, 245, at);
    (comb as any).compose(); // Also with a cell that is kept for a card that isn't there.
    return [what, shown(comb)];
  }), LOOKS.map(([what, , cells]) => [what, cells]));
});

test("a cell that is kept for a card that a read missed has the dark edge of an empty one, and nothing in it", () => {
  // In a comb this narrow no two cells share a light, so an edge that isn't drawn leaves none there.
  const comb = combOf([a, b], 43);
  look(comb, [b], 43, { ...PLACE, closed: ["/code/a"] });
  const { cx, cy } = comb.hex[comb.seats.get("/code/a")];
  const grid = comb.compose(0);
  const colors = (lights: number[][]) => new Set(lights.map(([x, y]) => grid[(cy + y!) * 43 + cx + x!]));
  assert.deepEqual([colors(EDGE), colors(FILL.flatMap(([y, from, to]) => [[from!, y!], [to!, y!]]))], [new Set([1]), new Set([0])]);
});

test("another width lays the comb out afresh, also one with as many lights, and a width that isn't known yet changes nothing", () => {
  const comb: any = new Comb();
  comb.look({ ...PLACE, cards: [a, b] }, [a, b], Infinity);
  assert.deepEqual([comb.seats.size, comb.compose().length], [0, 0]);
  look(comb, [b]);
  look(comb, [a, b]);
  assert.equal(shown(comb), "b a");
  comb.look({ ...PLACE, cards: [a, b] }, [a, b], Infinity);
  assert.equal(shown(comb), "b a");
  comb.look({ ...PLACE, cards: [a, b] }, [a, b], widthOf(245) + 1);
  assert.deepEqual([comb.gw, shown(comb)], [245, "a b"]);
});

test("cards whose start isn't known take their cells last, the one that has stood so longest first", () => {
  assert.equal(shown(combOf([card("new", null, { since: 9 }), card("old", null, { since: 3 }), b, a])), "a b old new");
  assert.equal(shown(combOf([card("z", 10), card("y", 10), card("x", 10, { since: 1 })])), "y z x", "and two that are the same go by their folder");
});

/** Each row is how long ago a merge was, and the colours of its cell's edge and of what fills that, or those of an empty cell. */
const AGES: [what: string, age: number, edge: number, fill: number][] = [
  ["just now", 0, 8, 7],
  ["59 minutes", 59 * MINUTE, 8, 7],
  ["an hour", HOUR, 8, 6],
  ["22 hours and 59 minutes", 23 * HOUR - MINUTE, 8, 6],
  ["23 hours", 23 * HOUR, 3, 2],
  ["23 hours and a minute", 23 * HOUR + MINUTE, 3, 2],
  ["a millisecond under 24 hours", 24 * HOUR - 1, 3, 2],
  ["24 hours", 24 * HOUR, 1, 0],
];
test("a cap is honey-shadow for an hour, then honey-dark, grey in its 24th hour, and gone after 24, also with no look meanwhile", () => {
  const comb: any = new Comb();
  look(comb, [], 245, PLACE, 0, read([merge("a", 0)]));
  assert.deepEqual(AGES.map(([what, age]) => {
    const grid = comb.compose(0, NOW + age);
    return [what, age, grid[14 * 245 + 118], grid[20 * 245 + 118]]; // The top of the edge of the first cell, and its middle.
  }), AGES);
  look(comb, [], 245, PLACE, 0, read([merge("a", 0)]), NOW + 24 * HOUR);
  assert.equal(comb.caps.size, 0, "and its cell is free");
});

test("the strip counts each merge once, by the hours back from now, with one on the edge of an hour in the block before", () => {
  const ages = [0, -5 * MINUTE, HOUR - 1, HOUR, 6 * HOUR - 1, 6 * HOUR, 6 * HOUR + 1, 23 * HOUR - 1, 23 * HOUR, 24 * HOUR - 1, 24 * HOUR];
  const counts = hoursOf(ages.map((age, i) => merge(`m-${i}`, age)), NOW);
  assert.deepEqual(counts, [2, 1, ...Array(14).fill(0), 0, 2, 1, 0, 0, 0, 1, 3]);
});

/** What is on the first cells: a card by its name, a cap by that after a ^, and a dash for an empty one. */
const capped = (comb: any) => {
  const on = new Map<string, string>(Object.entries(cellsOf(comb)).map(([name, cell]) => [cell, name]));
  for (const { merge, cell } of comb.caps.values()) on.set(`${comb.hex[cell].cx},${comb.hex[cell].cy}`, `^${merge.worktree.slice("/code/".length)}`);
  assert.ok([...on.keys()].every((cell) => FIRST.includes(cell)));
  return FIRST.map((cell) => on.get(cell) ?? "-").join(" ").replace(/( -)+$/, "");
};
const [early, next, late, last, unsure] = [card("a", NOW - 5 * HOUR), card("b", NOW - 4 * HOUR), card("c", NOW - 3 * HOUR), card("d", NOW - HOUR), card("e", null)];
const [X, B, C, D, E] = [merge("x", 4.5 * HOUR), merge("b", HOUR), merge("c", MINUTE), merge("d", 2 * HOUR), merge("e", 0.5 * HOUR)];
/** Each row is a look after the one in the row before: the cards, the merges as last read, how many reads have begun and which ended last, and what is on the first cells then. */
const MERGED: [what: string, now: object[], merges: object, cells: string, at?: object][] = [
  ["the cards were read and the merges weren't yet", [early, next, late], read(null, 1, 0), "-"],
  ["both were, and take the cells by when they began and merged", [early, next, late], read([X]), "a ^x b c"],
  ["a merge of a card that is still listed", [early, next, late], read([X, B]), "a ^x ^b c"],
  ["that card is gone", [early, late], read([X, B]), "a ^x ^b c"],
  ["a card is gone, and no read began since", [early], read([X, B]), "a ^x ^b c"],
  ["one did, and hasn't ended", [early], read([X, B], 2, 1), "a ^x ^b c"],
  ["it has ended, with the card's merge", [early], read([X, B, C], 2), "a ^x ^b ^c"],
  ["a card has ended with no merge, before the next read", [{ ...early, status: "Finished" }], read([X, B, C], 2), "a ^x ^b ^c"],
  ["that read has ended", [], read([X, B, C], 3), "- ^x ^b ^c"],
  ["a card, and a merge in its folder from before it started", [last], read([X, B, C, D], 3), "^d ^x ^b ^c d"],
  ["the repo of that card can't be read", [], read([X, B, C, D], 4), "^d ^x ^b ^c d", { ...PLACE, unread: [{ name: "web", why: "It is broken." }] }],
  ["it can, and the card is gone", [], read([X, B, C, D], 4), "^d ^x ^b ^c d"],
  ["the next read has failed, which leaves the merges", [], read([X, B, C, D], 5), "^d ^x ^b ^c"],
  ["a repo left the space with its merges", [], read([X, C], 6), "- ^x - ^c"],
  ["a card whose start isn't known, and a merge in its folder", [unsure], read([X, C, E], 7), "^e ^x e ^c"],
  ["another space, before the merges there are read", [last], read(null, 8, 7), "-", { ...PLACE, space: "s2" }],
  ["that read has failed", [last], read([], 8), "d", { ...PLACE, space: "s2" }],
];
test("a merge caps the cell of its card, which one that is gone keeps until a read of the merges that began after that has ended, and a merge with no such cell takes the next free one", () => {
  const comb: any = new Comb();
  assert.deepEqual(MERGED.map(([what, now, merges, , at]) => {
    look(comb, now, 245, at, 0, merges);
    return [what, capped(comb)];
  }), MERGED.map(([what, , , cells]) => [what, cells]));
});

test("a card that is gone is drawn as it last was until its merge is known, and asks for the read that says so", () => {
  const comb: any = new Comb();
  const asks = { ...early, status: "Stuck" };
  look(comb, [asks, next], 245, PLACE, 0, read([], 4));
  const before = [...comb.compose(3, NOW)];
  assert.equal(comb.awaits, null);
  look(comb, [next], 245, PLACE, 3, read([], 4));
  assert.deepEqual([...comb.compose(3, NOW)], before);
  assert.equal(comb.awaits, 4, "one after the 4 that have begun");
  look(comb, [next], 245, PLACE, 3, read([], 5));
  assert.equal(comb.awaits, null);
  assert.notDeepEqual([...comb.compose(3, NOW)], before);
});

test("a cap on a row below the window holds that row until it is gone", () => {
  const comb: any = new Comb();
  const merges = Array.from({ length: 83 }, (_, i) => merge(`m-${i}`, 20 * HOUR - i * MINUTE));
  look(comb, [], 245, PLACE, 0, read(merges));
  assert.equal(comb.rowsN, WINDOW + 1);
  look(comb, [], 245, PLACE, 0, read(merges.slice(0, 82)));
  assert.equal(comb.rowsN, WINDOW);
});

/** This many cards at work that started long ago, the first the earliest, each on its second step. */
const running = (count: number) => Array.from({ length: count }, (_, i) => card(`card-${i + 1}`, NOW - 9 * HOUR + i));
/** Each row is what begins a ring in frame 5 from the cell of card-7: how the cards then are and what has merged, and whether it is that of a merge. */
const RINGS: [what: string, now: object[], merged: object[], big: boolean][] = [
  ["a merge", running(40).filter((_, i) => i !== 6), [merge("card-7", MINUTE)], true],
  ["a card that goes to its next step", running(40).map((card, i) => (i === 6 ? { ...card, at: 2 } : card)), [], false],
];
for (const [what, now, merged, big] of RINGS) {
  test(`${what} sends a ring over the edges of the cells around it as the design's does, light for light, for 16 frames${big ? ", and its cell flashes for 4" : ""}`, () => {
    const comb: any = new Comb();
    look(comb, running(40), 245, PLACE, 4);
    const cell = cellsOf(comb)["card-7"]!;
    look(comb, now, 245, PLACE, 5, read(merged));
    const pictures = Array.from({ length: 17 }, (_, i) => {
      const frame = 5 + i;
      look(comb, now, 245, PLACE, frame, read(merged)); // Also drawn again meanwhile.
      const grid = [...comb.compose(frame, NOW)];
      assert.deepEqual(grid, [...referenceOf(comb, frame, undefined, { ages: merged.map(() => 0), flash: 5, rings: [[cell, 5, big]] }).buf], `frame ${frame}`);
      return grid.join("");
    });
    assert.ok(new Set(pictures).size > 10, "it moves");
    assert.deepEqual([...comb.compose(null, NOW)], [...comb.compose(32, NOW)], "the still picture has no ring and no flash, and the line of the hour now in honey-shadow");
  });
}

test("with Reduce motion on, the picture right after a merge and a step has no light of a ring or a flash", () => {
  const comb: any = new Comb();
  look(comb, running(7));
  look(comb, running(7).map((card, i) => (i === 1 ? { ...card, at: 2 } : card)), 245, PLACE, 0, read([merge("card-7", 0)]));
  const [still, moving, later] = [null, 2, 16].map((frame) => [...comb.compose(frame, NOW)]) as [number[], number[], number[]];
  assert.ok(moving.includes(12) && moving.includes(4), "the flash, and the ring of the step");
  assert.ok(!still.includes(12) && !still.includes(4));
  assert.deepEqual(still, later, "it is as once both are over");
  const now = still.slice(55 * 245).filter((color) => color > 0).slice(23 * 8, 24 * 8);
  assert.deepEqual(new Set(now), new Set([7]), "the line of the hour now is honey-shadow");
});

/** Each row is a look at the card a, after the one before, with what merged, and how many rings run from the looks so far. */
const RUNS: [what: string, now: object[], merged: object[], runs: number, gw?: number][] = [
  ["the first look, with a merge", [early], [X], 0],
  ["the same", [early], [X], 0],
  ["its next step", [{ ...early, at: 2 }], [X], 1],
  ["the same again", [{ ...early, at: 2 }], [X], 1],
  ["sent back a step", [{ ...early, at: 1 }], [X], 1],
  ["steps that can't be read", [{ ...early, steps: [], at: 0 }], [X], 1],
  ["they can again, on the same step", [{ ...early, at: 1 }], [X], 1],
  ["its last step", [{ ...early, at: 4 }], [X], 2],
  ["past its last step", [{ ...early, at: 5 }], [X], 2],
  ["a merge of a card that had no cell", [{ ...early, at: 5 }], [X, E], 2],
  ["another width, with its merge", [{ ...early, at: 5 }], [X, E, merge("a", 0)], 0, 246],
];
test("only a card that goes to a later step and one that merges in its cell send a ring, and what was there as the comb was laid out sends none", () => {
  const comb: any = new Comb();
  assert.deepEqual(RUNS.map(([what, now, merged, , gw]) => {
    look(comb, now, gw, PLACE, 0, read(merged));
    return [what, comb.runs.length];
  }), RUNS.map(([what, , , runs]) => [what, runs]));
  assert.ok([...comb.caps.values()].every(({ from }: { from: number | null }) => from === null), "nor does one flash");
});

/** Each row is how wide the tile is, how many lights across its picture has, and how far the picture is from the left of the room, which is 26 less than the tile. */
const PLACED: [width: number, gw: number, left: number][] = [[768, 245, 4], [769, 245, 4], [770, 246, 3], [300, 89, 4], [1127, 365, 3], [20, 0, 0]];
test("the comb has as many lights as fit the tile, in the middle of its room, on whole pixels", () => {
  assert.deepEqual(PLACED.map(([width]) => {
    const { gw, left, wide, high } = pictureOf(width);
    assert.deepEqual([wide, high], [3 * gw, 171]);
    return [width, gw, left];
  }), PLACED);
});

/** A machine as tests.js shares it, which is rented unless `isRented` says otherwise. With null, the dispatcher doesn't say. */
const machine = (name: string, state = "idle", isRented: boolean | null = true) => ({ name, state, ...(isRented === null ? {} : { isRented }) });
const OWN = [machine("this Mac", "busy", false), machine("mini", "idle", false)];
/** Each row is the machines, and how many are rented, or null when that isn't known. */
const RENTED: [what: string, machines: object[], count: number | null][] = [
  ["no machine is known", [], null],
  ["only your own machines are there", OWN, 0],
  ["three are rented, of which one can't run tests and one is switched off", [...OWN, machine("rent-1", "unreachable"), machine("rent-2", "busy"), machine("rent-3", "off")], 3],
  ["the dispatcher doesn't say which are rented", [machine("this Mac", "busy", null), machine("rent-1", "busy", null)], null],
];
for (const [what, machines, count] of RENTED) {
  test(`${count ?? "an unknown number"} of the machines count as rented when ${what}`, () => assert.equal(rentedCount(machines), count));
}

test("the cards whose tests run or wait shimmer as the design's do, light for light, in each of 13 frames, and not in the still picture", () => {
  const now = cards(12).map((card, i) => (i === 4 ? { ...card, status: "Stuck" } : card));
  const comb = combOf(now);
  // They are at every step in turn, and card-5 needs you too. One isn't in the comb.
  const testing = [2, 3, 4, 5, 6, 7].map((i) => `/code/card-${i}`);
  const still = comb.compose(null);
  assert.equal(comb.compose(0).includes(12), false);
  comb.atTests([], [...testing, "/code/elsewhere"]);
  const pictures = new Set<string>();
  for (let frame = 0; frame <= 12; frame++) {
    const grid = comb.compose(frame);
    assert.deepEqual([...grid], [...referenceOf(comb, frame, new Map([["/code/card-5", 0]]), { testing }).buf], `frame ${frame}`);
    pictures.add([...grid].map((color, i) => (color === 12 ? i : "")).join(""));
  }
  assert.equal(pictures.size, 3, "every third light, which moves");
  assert.deepEqual(comb.compose(null), still);
});

/** Each row is the cards, the folders whose tests run or wait, and whether a cell of a card shimmers then. */
const SHIMMERS: [what: string, now: object[], testing: string[], shimmers: boolean][] = [
  ["no tests run", [a], [], false],
  ["a card's tests run", [a, b], ["/code/b"], true],
  ["only the tests of what has no cell run", [a, { ...b, status: "Finished" }], ["/code/b", "/code/elsewhere"], false],
];
for (const [what, now, testing, shimmers] of SHIMMERS) {
  test(`${shimmers ? "a cell" : "no cell"} of the comb shimmers when ${what}`, () => {
    const comb = combOf(now);
    comb.atTests([], testing);
    assert.equal(comb.compose(0).includes(12), shimmers);
  });
}

test("8 rented machines at the sides of the comb are the design's picture, light for light", () => {
  const busy = [true, false, false, true, true, false, true, false];
  for (const gw of [245, 89]) {
    const comb = combOf(cards(7), gw);
    comb.atTests([...OWN, ...busy.map((runs, i) => machine(`rent-${i + 1}`, runs ? "busy" : "idle"))], []);
    const grid = comb.compose();
    assert.deepEqual([...grid], [...referenceOf(comb, 0, new Map(), { busy }).buf]);
  }
});

test("while the comb scrolls, the slabs stay where they are and the shimmer goes with its cells, light for light as the design has it", () => {
  const busy = [true, false, false, true, true, false, true, false];
  const comb = combOf(cards(120));
  const testing: string[] = comb.cards.filter((_: object, i: number) => i % 3 === 0).map(({ folder }: { folder: string }) => folder);
  comb.atTests(busy.map((runs, i) => machine(`rent-${i + 1}`, runs ? "busy" : "idle")), testing);
  for (let off = 0; off <= 17; off++) {
    assert.equal(comb.off, off);
    assert.deepEqual([...comb.compose(5)], [...referenceOf(comb, 5, new Map(), { testing, busy }).buf], `${off} lights down`);
    comb.scrollBy(1);
  }
});

/** The colours of the 9 by 4 lights of a slab, row by row: those of its top row, its middle row, its foot row, its feet and its light. */
const slabOf = (top: number, middle: number, foot: number, feet: number, light: number) => [Array(9).fill(top), [...Array(8).fill(middle), light], Array(9).fill(foot), [0, feet, 0, 0, 0, 0, 0, feet, 0]];
const DARK = slabOf(0, 0, 0, 0, 0);
const [AT_WORK, AT_REST, OUT_OF_REACH] = [slabOf(11, 9, 8, 7, 14), slabOf(5, 4, 3, 2, 14), slabOf(2, 2, 1, 1, 13)];
const PRICED = { rented: { price: 0.17, since: null, cost: null } };
/** Each row is a machine, and the lights at the first place then, in a picture 245 lights wide unless it says otherwise. */
const SLABS: [what: string, its: object, slab: number[][], gw?: number][] = [
  ["a rented machine that runs tests", machine("rent-1", "busy"), AT_WORK],
  ["an idle rented machine", machine("rent-1", "idle"), AT_REST],
  ["a rented machine that is switched off", machine("rent-1", "off"), AT_REST],
  ["a rented machine that is connected and can't run tests", machine("rent-1", "unreachable"), OUT_OF_REACH],
  ["a rented machine that is lost", { ...machine("rent-1", "unreachable", false), ...PRICED }, OUT_OF_REACH],
  ["a rented machine that runs tests and hasn't been heard from since the dispatcher started again", { ...machine("rent-1", "busy", false), ...PRICED }, AT_WORK],
  ["a rented machine that is switched off and lost", { ...machine("rent-1", "off", false), ...PRICED }, DARK],
  ["a machine of your own that runs tests", machine("mini", "busy", false), DARK],
  ["a machine of your own that is lost", machine("mini", "unreachable", false), DARK],
  ["a rented machine in the narrowest picture with room for both sides", machine("rent-1", "busy"), AT_WORK, 28],
  ["a rented machine in a picture too narrow for both sides", machine("rent-1", "busy"), DARK, 27],
];
for (const [what, its, slab, gw = 245] of SLABS) {
  test(`${what} ${slab === DARK ? "isn't at the sides of the comb" : "is a slab at the side of the comb, in the colours of how it stands"}`, () => {
    const comb = combOf([], gw);
    comb.atTests([...OWN, its], []);
    const grid = comb.compose(null);
    assert.deepEqual(Array.from({ length: 4 }, (_, y) => [...grid.subarray((3 + y) * gw + 1, (3 + y) * gw + 10)]), slab);
  });
}

/** The name of the machine at each of the 8 places whose slab is lit in the picture, with a dash for a dark one, and a bar between the left side and the right. */
function placed(comb: any): string {
  const grid = comb.compose();
  const names = new Map([...comb.places].map(([name, place]: [string, number]) => [place, name]));
  const at = Array.from({ length: 8 }, (_, i) => (grid[(3 + (i % 4) * 11) * 245 + (i < 4 ? 1 : 235)] === 0 ? "-" : names.get(i)));
  return [at.slice(0, 4), at.slice(4)].map((side) => side.join(" ")).join(" | ");
}
/** Rented machines by their names, those with a * busy and those with a ! lost. */
const rented = (names: string) => names.split(" ").map((name) => {
  const [is, state] = [name.slice(0, 1), name.endsWith("*") ? "busy" : name.endsWith("!") ? "unreachable" : "idle"];
  return { ...machine(is, state, state !== "unreachable"), ...PRICED };
});
/** Each row is a look at the machines after the one in the row before, and the names at the places then. */
const STANDING: [what: string, machines: object[], places: string][] = [
  ["the first look, by their names", rented("c a* b"), "a b c - | - - - -"],
  ["one gone", rented("a* c"), "a - c - | - - - -"],
  ["new ones, which take the free places from the top of the left", rented("a* c e d"), "a d c e | - - - -"],
  ["one busy, one idle and one lost", rented("a c! d* e"), "a d c e | - - - -"],
  ["more of them than there are places", rented("a b c! d e f g h i"), "a d c e | b f g h"],
  ["the one without a place busy, which takes that of the last idle one by name", rented("a b c! d e f g h i*"), "a d c e | b f g i"],
  ["the one without a place idle still", rented("a b c d e f g h i"), "a d c e | b f g i"],
  ["as many busy as there are places", rented("a* b* c* d* e* f* g* h i*"), "a d c e | b f g i"],
  ["one more busy than there are places, which waits", rented("a* b* c* d* e* f* g* h* i*"), "a d c e | b f g i"],
  ["one of the busy ones idle", rented("a* b* c* d* e* f* g h* i*"), "a d c e | b f h i"],
  ["nothing known of the machines", [], "- - - - | - - - -"],
  ["the same again", rented("a* b* c* d* e* f* g h* i*"), "a d c e | b f h i"],
  ["a dispatcher that doesn't say which are rented", [machine("a", "busy", null)], "- - - - | - - - -"],
  ["some of them again", rented("b d i"), "- d - - | b - - i"],
  ["none rented", OWN, "- - - - | - - - -"],
  ["one rented again, which has no place from before", rented("i"), "i - - - | - - - -"],
];
test("a rented machine keeps its place at the sides of the comb while it is drawn, and loses it only to one that runs tests", () => {
  const comb = combOf([]);
  assert.deepEqual(STANDING.map(([what, machines]) => {
    comb.atTests(machines, []);
    return [what, placed(comb)];
  }), STANDING.map(([what, , places]) => [what, places]));
});
