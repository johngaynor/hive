// Starts hive: none
// The comb of the tile Needs you: which cell each card has, and that its picture is that of
// the design's own code, comb-reference.js, light for light. Also how many machines are rented.
import assert from "node:assert/strict";
import { test } from "node:test";
import { COLORS, Comb, filledRows, pictureOf, rentedCount } from "../../herdr/mods/hive/comb.js";
import Reference from "./comb-reference.js";

const STEPS = ["plan", "build", "review", "qa", "pr"];
/** A card in the folder of its name, whose run started at `started`. */
const card = (name: string, started: number | null, more: object = {}) => ({ folder: `/code/${name}`, status: "Working", steps: STEPS, at: 1, started, since: 0, ...more });
/** This many cards, card-1 the first that started, past another number of steps each. */
const cards = (count: number) => Array.from({ length: count }, (_, i) => card(`card-${i + 1}`, i + 1, { at: i % 6 }));

/** The width of a tile whose picture is `gw` lights wide. */
const widthOf = (gw: number) => 3 * gw + 32;
const PLACE = { space: "s1", repo: "/code/api" };
/** Has the comb look at these cards, in a tile whose picture is 245 lights wide unless `gw` says otherwise. */
const look = (comb: any, now: object[], gw = 245, at: object = PLACE) => comb.look({ cards: now, ...at }, now, widthOf(gw));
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

/** What the design's code draws for the cards of `comb`, each on the cell that it has there. */
function referenceOf(comb: any): any {
  const reference: any = new Reference(null, { gw: comb.gw, cards: 0, layout: { minis: 0 } });
  while (reference.rowsN < comb.rowsN) reference.grow();
  for (const { folder, at, steps } of comb.cards) {
    const { cx, cy } = comb.hex[comb.seats.get(folder)];
    const h = reference.hex.findIndex((cell: any) => cell.cx === cx && cell.cy === cy);
    reference.hex[h].state = 1;
    // On its last stage, so that no tests run, and as far through it as gives these filled rows.
    reference.cards.push({ h, s: 4, tot: 1, dwell: 5 * (1 - filledRows(at, steps.length) / 11), hold: 0, t0: 0 });
  }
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
