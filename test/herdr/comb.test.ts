// Starts hive: none
// The comb of the tile Needs you: which cell each card has, and that its picture is that of
// the design's own code, comb-reference.js, light for light. Also how many machines are rented,
// and which place each of them has at the sides.
import assert from "node:assert/strict";
import { test } from "node:test";
import { NEEDS } from "../../herdr/mods/hive/answers.js";
import { COLORS, Comb, EDGE, Frames, filledRows, pictureOf, rentedCount } from "../../herdr/mods/hive/comb.js";
import Reference from "./comb-reference.js";

const STEPS = ["plan", "build", "review", "qa", "pr"];
/** A card in the folder of its name, whose run started at `started`. */
const card = (name: string, started: number | null, more: object = {}) => ({ folder: `/code/${name}`, status: "Working", steps: STEPS, at: 1, started, since: 0, ...more });
/** This many cards, card-1 the first that started, past another number of steps each. */
const cards = (count: number) => Array.from({ length: count }, (_, i) => card(`card-${i + 1}`, i + 1, { at: i % 6 }));

/** The width of a tile whose picture is `gw` lights wide. */
const widthOf = (gw: number) => 3 * gw + 32;
const PLACE = { space: "s1", repo: "/code/api" };
/** Has the comb look at these cards in this `frame`, in a tile whose picture is 245 lights wide unless `gw` says otherwise. */
const look = (comb: any, now: object[], gw = 245, at: object = PLACE, frame = 0) => comb.look({ cards: now, ...at }, now, widthOf(gw), frame);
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
/** What the design's code draws in this `frame` for the cards of `comb`, each on the cell that it has there, scrolled as far as that is. `began` has the frame in which each card that needs you began to, by its folder, `testing` the folders of the cards whose tests run, and `busy` whether the machine at each of the 8 places runs tests, or is empty for no machines. */
function referenceOf(comb: any, frame = 0, began = new Map<string, number>(), testing: string[] = [], busy: boolean[] = []): any {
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
  reference.scrollY = 3 * comb.off;
  reference.compose();
  return reference;
}

/** How many rows of lights the window has. Under it is the place of the strip. */
const HIGH = 48;
/** Each row is how many lights the picture is wide, and how many cells its window has. */
const WINDOWS: [gw: number, cells: number][] = [[245, 82], [89, 20], [43, 2]];
for (const [gw, cells] of WINDOWS) {
  for (const count of new Set([0, 1, Math.min(7, cells), cells, cells + 1])) {
    test(`the comb ${gw} lights wide with ${count} cards is the design's picture, light for light, with nothing under its window`, () => {
      const comb = combOf(cards(count), gw);
      assert.equal(comb.cards.length, count);
      const grid = comb.compose();
      const reference = referenceOf(comb);
      assert.deepEqual([...grid.subarray(0, HIGH * gw)], [...reference.buf.subarray(0, HIGH * gw)]);
      assert.deepEqual(new Set(grid.subarray(HIGH * gw)), new Set([0]));
      assert.equal(grid.length, 57 * gw);
      assert.equal(grid.includes(1), gw > 43 || count < cells, "an empty or cut-off cell has a dark edge, and the narrowest comb has none cut off");
      assert.equal(grid.includes(9), count > 0, "and a card's a honey one");
    });
  }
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
      assert.deepEqual([...grid.subarray(0, HIGH * 245)], [...referenceOf(comb, frame, began).buf.subarray(0, HIGH * 245)], `frame ${frame}`);
      assert.deepEqual(new Set(grid.subarray(HIGH * 245)), new Set([0]), "nothing is under the window");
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
      assert.deepEqual([...grid.subarray(0, HIGH * 245)], [...referenceOf(comb, frame, began).buf.subarray(0, HIGH * 245)], `${off} lights down, in frame ${frame}`);
      assert.deepEqual([grid.length, new Set(grid.subarray(HIGH * 245))], [57 * 245, new Set([0])]);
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
    assert.deepEqual([...grid.subarray(0, HIGH * 245)], [...referenceOf(comb, frame, new Map([["/code/card-5", 0]]), testing).buf.subarray(0, HIGH * 245)], `frame ${frame}`);
    pictures.add([...grid].map((color, i) => (color === 12 ? i : "")).join(""));
  }
  assert.equal(pictures.size, 3, "every third light, which moves");
  assert.deepEqual(comb.compose(null), still);
});

/** Each row is the cards, and the folders whose tests run or wait, and whether the comb moves then. */
const MOVES: [what: string, now: object[], testing: string[], moves: boolean][] = [
  ["no tests run", [a], [], false],
  ["a card's tests run", [a, b], ["/code/b"], true],
  ["only the tests of what has no cell run", [a, { ...b, status: "Finished" }], ["/code/b", "/code/elsewhere"], false],
];
for (const [what, now, testing, moves] of MOVES) {
  test(`the comb ${moves ? "moves" : "stands still"} when ${what}`, () => {
    const comb = combOf(now);
    comb.atTests([], testing);
    assert.equal(comb.moves, moves);
  });
}

test("8 rented machines at the sides of the comb are the design's picture, light for light", () => {
  const busy = [true, false, false, true, true, false, true, false];
  for (const gw of [245, 89]) {
    const comb = combOf(cards(7), gw);
    comb.atTests([...OWN, ...busy.map((runs, i) => machine(`rent-${i + 1}`, runs ? "busy" : "idle"))], []);
    const grid = comb.compose();
    assert.deepEqual([...grid.subarray(0, HIGH * gw)], [...referenceOf(comb, 0, new Map(), [], busy).buf.subarray(0, HIGH * gw)]);
    assert.deepEqual(new Set(grid.subarray(HIGH * gw)), new Set([0]));
  }
});

test("while the comb scrolls, the slabs stay where they are and the shimmer goes with its cells, light for light as the design has it", () => {
  const busy = [true, false, false, true, true, false, true, false];
  const comb = combOf(cards(120));
  const testing: string[] = comb.cards.filter((_: object, i: number) => i % 3 === 0).map(({ folder }: { folder: string }) => folder);
  comb.atTests(busy.map((runs, i) => machine(`rent-${i + 1}`, runs ? "busy" : "idle")), testing);
  for (let off = 0; off <= 17; off++) {
    assert.equal(comb.off, off);
    assert.deepEqual([...comb.compose(5).subarray(0, HIGH * 245)], [...referenceOf(comb, 5, new Map(), testing, busy).buf.subarray(0, HIGH * 245)], `${off} lights down`);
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
