// Starts hive: none
// Which combs and cells of the hive scene show for the cards and the rented machines, how
// they rise and sink, which bees there are, how big it is drawn in a tile, and
// that its shapes are the same pixels once they are joined into paths.
import assert from "node:assert/strict";
import { test } from "node:test";
import { SLOT, cloudsOf, combsOf, rentedCount, sceneOf } from "../../herdr/mods/hive/combs.js";
import { beeShapes, bubbleShapes, cellShapes, cellsOf, cloudShapes, combShapes, hiveShapes, layersOf, outlineOf } from "../../herdr/mods/hive/hive-art.js";
import { CLOUDS, Moving, beesOf, blinkOf, flyingAt, risen } from "../../herdr/mods/hive/moving.js";

/** A card in the folder of its name. */
const card = (name: string, status = "Working", more: object = {}) => ({ folder: `/code/${name}`, status, asks: null, resume: null, ...more });
/** This many cards, card-1 the first. */
const cards = (count: number) => Array.from({ length: count }, (_, i) => card(`card-${i + 1}`));
/** Each comb in its order: its place on the floor, and the states of its cells in the order that they fill, with a dash for an empty one. */
const shown = (combs: { at: number[]; cells: (string | null)[] }[]) => combs.map(({ at, cells }) => `${at.join()}: ${SLOT.map((place) => cells[place] ?? "-").join(" ")}`);

/** The places of the design's layout panel, in its order. */
const PLACES = ["-4,4", "4,-6", "4,4", "-4,-6", "-8,-2", "8,-2", "-8,6", "8,6"];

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
  assert.deepEqual(look([asks, ...all.slice(0, 7).reverse()]), ["-4,4: work work work work work work", "4,-6: work ask - - - -"], "in another order");
  assert.deepEqual(look([asks, all[0]!, all[2]!]), ["-4,4: work - work - - -", "4,-6: - ask - - - -"], "with cards gone");
  assert.deepEqual(look([asks, card("new", "Stuck"), all[0]!, all[2]!]), ["-4,4: work stuck work - - -", "4,-6: - ask - - - -"], "with a new one");
  assert.deepEqual(look([asks]), ["4,-6: - ask - - - -"], "a comb with no card isn't there, and the one after it stays");
  assert.deepEqual(look([]), []);

  look(all);
  assert.equal(seats.has("/code/card-49"), false, "there is no cell for a 49th");
  look(all.filter((_, i) => i !== 9));
  assert.equal(seats.get("/code/card-49"), 9, "until one is free");
});

/** A machine as tests.js shares it, which is rented unless `isRented` says otherwise. With null, the dispatcher doesn't say. */
const machine = (name: string, state = "idle", isRented: boolean | null = true) => ({ name, state, ...(isRented === null ? {} : { isRented }) });
/** This many idle rented machines, rent-1 the first. */
const rented = (count: number) => Array.from({ length: count }, (_, i) => machine(`rent-${i + 1}`));
const OWN = [machine("this Mac", "busy", false), machine("mini", "idle", false)];

/** The places of the clouds in the design's layout panel, in its order: the outer column first, in each the rows in the middle first, and the left before the right. */
const SLOTS = [
  "27,87", "707,87", "27,130", "707,130", "27,44", "707,44", "27,173", "707,173",
  "74,101", "660,101", "74,144", "660,144", "74,58", "660,58", "74,187", "660,187",
  "121,87", "613,87", "121,130", "613,130", "121,44", "613,44", "121,173", "613,173",
];
const [IDLE, BUSY] = ["- - - - - -", "work - - - - -"];

/** Each row is the machines, the cells of each cloud comb that shows, in the design's order of places, and how many are rented, or null when that isn't known. */
const CLOUDED: [what: string, machines: object[], cells: string[], count: number | null][] = [
  ["no machine is known", [], [], null],
  ["only your own machines are there", OWN, [], 0],
  ["one is rented and idle", [...OWN, ...rented(1)], [IDLE], 1],
  ["one is rented and runs tests", [...OWN, machine("rent-1", "busy")], [BUSY], 1],
  ["one of three rented ones runs tests, one can't, and one is switched off", [...OWN, machine("rent-1", "unreachable"), machine("rent-2", "busy"), machine("rent-3", "off")], [IDLE, BUSY, IDLE], 3],
  ["24 are rented", rented(24), Array(24).fill(IDLE), 24],
  ["25 are rented", rented(25), Array(24).fill(IDLE), 25],
  ["the dispatcher doesn't say which are rented", [machine("this Mac", "busy", null), machine("rent-1", "busy", null)], [], null],
];
for (const [what, machines, cells, count] of CLOUDED) {
  test(`the hive scene has ${cells.length} combs on clouds when ${what}, and ${count ?? "an unknown number"} count as rented`, () => {
    assert.deepEqual(shown(cloudsOf(machines).combs), cells.map((its, i) => `${SLOTS[i]}: ${its}`));
    assert.equal(rentedCount(machines), count);
  });
}

test("a rented machine keeps its cloud in the hive scene by its name, and a new one takes the first that is free", () => {
  const all = rented(25);
  let seats = new Map<string, number>();
  const look = (now: object[]) => {
    const found = cloudsOf(now, seats);
    seats = found.seats;
    return shown(found.combs);
  };
  look(all.slice(0, 3));
  assert.deepEqual(look([machine("rent-3", "busy"), all[1]!]), [`${SLOTS[1]}: ${IDLE}`, `${SLOTS[2]}: ${BUSY}`]);
  assert.deepEqual(look([machine("a-new-one", "busy"), all[1]!, all[2]!]), [`${SLOTS[0]}: ${BUSY}`, `${SLOTS[1]}: ${IDLE}`, `${SLOTS[2]}: ${IDLE}`]);
  seats = new Map();
  look(all);
  assert.equal(seats.has("rent-25"), false, "there is no cloud for a 25th");
  look(all.filter((_, i) => i !== 9));
  assert.equal(seats.get("rent-25"), 9, "until one is free");
});

/** The scene after these looks at the cards, each with its time in seconds. */
function after(...looks: [at: number, cards: object[]][]) {
  const moving = new Moving();
  let seats = new Map<string, number>();
  for (const [at, now] of looks) {
    const found = combsOf(now, {}, seats);
    seats = found.seats;
    moving.look(found.combs, at);
  }
  return moving;
}

const [one, two] = [card("one"), card("two")];
const asks = card("one", "Asking", { asks: { key: "q1" } });
const asksToo = card("two", "Asking", { asks: { key: "q2" } });
const NEW: [number, object[]][] = [[0, []], [10, [one]]];
const LEFT: [number, object[]][] = [[0, [asks]], [10, []]];
/**
 * Each row is the looks at the cards, when the scene is drawn, and how high the first comb
 * then is, in the design's pixels, or null when it is gone: its core, and its cells in the
 * order that they fill, each with its state while it has some of a card. The heights are
 * worked out by hand from the design's times: a place of the comb takes 1 second to rise,
 * the core at once and the cells from 0.15 seconds on, each 0.12 after the one before. A
 * card then adds 12 to its cell in 0.9 seconds, the first from 1.3 seconds on.
 */
const HEIGHTS: [what: string, looks: [number, object[]][], at: number, core: string | null, cells: string][] = [
  ["what is there at the first look stands", [[10, [one]]], 10, "21.0", "work 18.0, 6.0, 6.0, 6.0, 6.0, 6.0"],
  ["a new comb isn't up at once", NEW, 10, "0.0", "0.0, 0.0, 0.0, 0.0, 0.0, 0.0"],
  ["a new comb is half up, the core first", NEW, 10.5, "10.5", "1.7, 0.8, 0.2, 0.0, 0.0, 0.0"],
  ["a new comb is up, and its card half", NEW, 11.75, "21.0", "work 12.0, 6.0, 6.0, 6.0, 6.0, 6.0"],
  ["a new comb and its card are up", NEW, 12.2, "21.0", "work 18.0, 6.0, 6.0, 6.0, 6.0, 6.0"],
  ["the second card of a new comb comes up 0.4 seconds after the first", [[0, []], [10, [one, two]]], 12.15, "21.0", "work 17.9, work 12.0, 6.0, 6.0, 6.0, 6.0"],
  ["a card joins a comb that stands", [[0, [one]], [10, [one, two]]], 10.45, "21.0", "work 18.0, work 12.0, 6.0, 6.0, 6.0, 6.0"],
  ["one of two cards leaves", [[0, [one, two]], [10, [one]]], 10.4, "21.0", "work 18.0, work 12.0, 6.0, 6.0, 6.0, 6.0"],
  ["one of two cards has left", [[0, [one, two]], [10, [one]]], 10.8, "21.0", "work 18.0, 6.0, 6.0, 6.0, 6.0, 6.0"],
  ["a card leaves as another takes its cell, and still sinks", [[0, [one]], [10, [asksToo]]], 10.2, "21.0", "work 16.1, 6.0, 6.0, 6.0, 6.0, 6.0"],
  ["the card that took the cell of another rises in it", [[0, [one]], [10, [asksToo]]], 10.7, "21.0", "ask 16.5, 6.0, 6.0, 6.0, 6.0, 6.0"],
  ["the last card leaves, and sinks as it last looked", LEFT, 10.4, "21.0", "ask 12.0, 6.0, 6.0, 6.0, 6.0, 6.0"],
  ["the last card has sunk, and the comb follows, the core first", LEFT, 10.8, "13.9", "4.7, 5.1, 5.5, 5.8, 6.0, 6.0"],
  ["a comb is there until all of it has sunk", LEFT, 11.72, "0.0", "0.0, 0.0, 0.0, 0.0, 0.0, 0.0"],
  ["a comb that has sunk is gone", LEFT, 11.73, null, ""],
  ["a card that comes back to a sinking comb doesn't make it jump", [...LEFT, [10.8, [one]]], 10.8, "13.9", "4.7, 5.1, 5.5, 5.8, 6.0, 6.0"],
  ["a comb rises again from where it is", [...LEFT, [10.8, [one]]], 11.3, "10.5", "1.7, 0.8, 1.1, 1.6, 2.2, 2.8"],
  ["a comb that came back stands", [...LEFT, [10.8, [one]]], 13, "21.0", "work 18.0, 6.0, 6.0, 6.0, 6.0, 6.0"],
];
for (const [what, looks, at, core, cells] of HEIGHTS) {
  test(`in the hive scene, ${what}`, () => {
    const [comb, ...others] = after(...looks).at(at);
    assert.deepEqual(others, []);
    if (core === null) return assert.equal(comb, undefined);
    assert.equal(comb!.cells[3]!.high.toFixed(1), core);
    assert.equal(SLOT.map((place) => comb!.cells[place]!).map(({ kind, high }) => `${kind === "empty" ? "" : `${kind} `}${high.toFixed(1)}`).join(", "), cells);
  });
}

const [idles, runs] = [machine("rent-1"), machine("rent-1", "busy")];
const CAME: [number, object[]][] = [[0, []], [10, [runs]]];
const WENT: [number, object[]][] = [[0, [runs]], [20, []]];
const SWAPPED: [number, object[]][] = [[0, [idles]], [20, [machine("rent-2")]]];
/**
 * Each row is the looks at the machines, when the scene is drawn, and the first cloud comb
 * then, or null when it is gone: how big its cloud is, as a share of its full size, and how
 * high its core and its cells are, as in HEIGHTS. They are worked out by hand from the
 * design's times too: the cloud swells to 0.4 in 1.2 seconds, and then the comb rises as
 * one on the floor does, to 12 for the core, 5 for a cell and 11 for one with a run, while
 * the cloud grows to its full size in 1.6 seconds. As the machine goes, the cell of its run
 * sinks first, and 1.7 seconds after that the cloud is gone.
 */
const CLOUD_HEIGHTS: [what: string, looks: [number, object[]][], at: number, cloud: string | null, core: string, cells: string][] = [
  ["a machine that is there at the first look stands", [[10, [runs]]], 10, "1.00", "12.0", "work 11.0, 5.0, 5.0, 5.0, 5.0, 5.0"],
  ["a new machine has no cloud yet", CAME, 10, "0.00", "0.0", "0.0, 0.0, 0.0, 0.0, 0.0, 0.0"],
  ["the cloud of a new machine swells before its comb rises", CAME, 10.6, "0.20", "0.0", "0.0, 0.0, 0.0, 0.0, 0.0, 0.0"],
  ["the comb of a new machine is half up, the core first", CAME, 11.7, "0.54", "6.0", "1.4, 0.7, 0.2, 0.0, 0.0, 0.0"],
  ["the comb of a new machine is up, and the cell of its run half", CAME, 12.95, "1.00", "12.0", "work 8.0, 5.0, 5.0, 5.0, 5.0, 5.0"],
  ["the comb of a new machine and the cell of its run are up", CAME, 13.4, "1.00", "12.0", "work 11.0, 5.0, 5.0, 5.0, 5.0, 5.0"],
  ["the cell of a run that begins on an idle machine rises", [[0, [idles]], [20, [runs]]], 20.45, "1.00", "12.0", "work 8.0, 5.0, 5.0, 5.0, 5.0, 5.0"],
  ["the cell of a run that has ended sinks", [[0, [runs]], [20, [idles]]], 20.4, "1.00", "12.0", "work 8.0, 5.0, 5.0, 5.0, 5.0, 5.0"],
  ["a machine that goes has the cell of its run sink first", WENT, 20.4, "1.00", "12.0", "work 8.0, 5.0, 5.0, 5.0, 5.0, 5.0"],
  ["the comb of a machine that goes sinks, the core first, as its cloud shrinks", WENT, 21.1, "0.70", "2.3", "1.5, 2.0, 2.5, 3.0, 3.4, 3.9"],
  ["the cloud of a machine that went is gone", WENT, 21.73, null, "", ""],
  ["a machine that takes the cloud of one that went at the same look has that one's comb sink", SWAPPED, 21.1, "0.70", "2.3", "1.5, 2.0, 2.5, 3.0, 3.4, 3.9"],
  ["a machine that runs tests and takes the cloud of another that did has the cell of that one's run sink", [[0, [runs]], [20, [machine("rent-2", "busy")]]], 20.4, "1.00", "12.0", "work 8.0, 5.0, 5.0, 5.0, 5.0, 5.0"],
  ["a machine that took the cloud of another has its own comb rise", SWAPPED, 21.7, "0.54", "6.0", "1.4, 0.7, 0.2, 0.0, 0.0, 0.0"],
];
for (const [what, looks, at, cloud, core, cells] of CLOUD_HEIGHTS) {
  test(`in the hive scene, ${what}`, () => {
    const moving = new Moving(CLOUDS);
    let seats = new Map<string, number>();
    for (const [at, now] of looks) {
      const found = cloudsOf(now, seats);
      seats = found.seats;
      moving.look(found.combs, at);
    }
    const [comb, ...others] = moving.at(at);
    assert.deepEqual(others, []);
    if (cloud === null) return assert.equal(comb, undefined);
    assert.deepEqual([comb!.at, comb!.cloud!.toFixed(2), comb!.cells[3]!.high.toFixed(1)], [[27, 87], cloud, core]);
    assert.equal(SLOT.map((place) => comb!.cells[place]!).map(({ kind, high }) => `${kind === "empty" ? "" : `${kind} `}${high.toFixed(1)}`).join(", "), cells);
  });
}

test("the cells of a comb on a cloud are closer together, by the scale of the layout", () => {
  const [comb] = risen(cloudsOf(rented(1)).combs, CLOUDS);
  assert.deepEqual(SLOT.map((place) => comb!.cells[place]!).map(({ x, y }) => [x - 27, y - 87]), [[-7, 6], [7, 6], [-14, 0], [14, 0], [-7, -7], [7, -7]]);
});

/** This many cards of a status. */
const some = (count: number, status: string) => Array.from({ length: count }, (_, i) => card(`${status}-${i}`, status));
/** Each row is the cards, and the bees beside the two around the hive: what each does, and the comb and the cell in it that it is for, counted from 0. */
const BEES: [what: string, cards: object[], bees: string[]][] = [
  ["no card", [], []],
  ["a working card", some(1, "Working"), ["commutes 0/0"]],
  ["a card with a pull request on its way", some(1, "On PR"), ["commutes 0/0"]],
  ["three working cards in a comb", some(3, "Working"), ["commutes 0/0", "commutes 0/1"]],
  ["two combs of working cards", some(9, "Working"), ["commutes 0/0", "commutes 0/1", "commutes 1/0", "commutes 1/1"]],
  ["a card that asks", some(1, "Asking"), ["circles 0/0"]],
  ["a card to approve", some(1, "Approve?"), ["circles 0/0"]],
  ["a card with a pull request to see", some(1, "See PR"), ["circles 0/0"]],
  ["a card with no pull request", some(1, "No PR"), ["circles 0/0"]],
  ["a stuck card", some(1, "Stuck"), ["sits 0/0"]],
  ["three cards that ask and two stuck ones", [...some(3, "Asking"), ...some(2, "Stuck")], ["circles 0/0", "circles 0/1", "circles 0/2", "sits 0/3", "sits 0/4"]],
];
const beesIn = (combs: any[]) => beesOf(combs).map((bee: any) => (bee.does === "home" ? "home" : `${bee.does} ${combs.findIndex(({ cells }) => cells.includes(bee.cell))}/${bee.cell.id % 10}`));
for (const [what, cards, bees] of BEES) {
  test(`the hive scene with ${what} has ${bees.length} bees for the cards, and two around the hive`, () => {
    assert.deepEqual(beesIn(risen(combsOf(cards, {}).combs)), [...bees, "home", "home"]);
  });
}

test("a card has no bee in the hive scene while its cell rises or sinks", () => {
  const moving = after(...NEW);
  assert.deepEqual([11.9, 12.1].map((at) => beesIn(moving.at(at))), [["home", "home"], ["commutes 0/0", "home", "home"]]);
  assert.deepEqual(beesIn(after(...LEFT).at(10.4)), ["home", "home"]);
});

test("a bee flies in the hive scene for each rented machine that runs tests, and none for an idle one or one that is still coming", () => {
  const machines = [...OWN, machine("rent-1", "busy"), machine("rent-2"), machine("rent-3", "busy")];
  const { combs } = cloudsOf(machines);
  assert.deepEqual(beesOf(risen(combs, CLOUDS)).map(({ id, does }) => `${does} ${id}`), ["commutes cloud-0", "commutes cloud-2", "home home-0", "home home-1"]);
  const moving = new Moving(CLOUDS);
  moving.look([], 0);
  moving.look(combs, 10);
  // The comb starts 1.2 seconds after the machine came, and the cell of its run 1.3 seconds after that.
  assert.deepEqual([12.4, 12.6].map((at) => beesOf(moving.at(at)).length), [2, 4]);
});

/** Where the bee with this id is over 60 seconds, 50 times in each, in the scene with these combs, or null while it is in the hive. */
function waysIn(id: string, combs: any[]) {
  const bee = beesOf(combs).find((bee) => bee.id === id);
  return Array.from({ length: 3000 }, (_, i) => flyingAt(bee as any, i / 50));
}
/** The same with this many cards of a status. */
const ways = (id: string, count: number, status: string) => waysIn(id, risen(combsOf(some(count, status), {}).combs));
/** The least and the most of what `ways` has of `x` or `y`. */
const spread = (all: ReturnType<typeof ways>, of: "x" | "y") => [Math.min(...all.map((way) => way![of])), Math.max(...all.map((way) => way![of]))];
/** The top of the first cell of the first comb, in the scene's picture, and the hive's door, where a bee starts. */
const TOP = [268, 164 - 18] as const;
const DOOR = [345, 118] as const;

/** Two rented machines that run tests, which are at the left and the right of the scene. */
const RUN = ["rent-1", "rent-2"].map((name) => machine(name, "busy"));
/** Checks that a bee on these ways is `arc` over the straight line from the door to 3 over `top` when it is midway, on average, since it also sways by up to 1.5. */
function fliesOver(all: ReturnType<typeof waysIn>, [doorX, doorY]: readonly [number, number], [topX, topY]: readonly [number, number], arc: number) {
  const midway = all.filter((way) => way !== null && Math.abs(way.x - (doorX + topX) / 2) <= 3);
  assert.ok(midway.length > 0, "it gets midway");
  const over = (doorY + topY - 3) / 2 - midway.reduce((sum, way) => sum + way!.y, 0) / midway.length;
  assert.ok(Math.abs(over - arc) <= 1, `it is ${over.toFixed(1)} over the line midway, not ${arc}`);
}

/** Each row is what a bee flies to and on which side of the hive, its ways, the top of what it flies to, whether it faces left on the way out, and how high its arc is. For a machine the top is 10 over the middle of its comb. The arc is the layout's 30 for a machine and 0.7 of that for a cell, and more for some, by their number, so that they don't all fly the same way. */
const SIDES: [to: string, all: () => ReturnType<typeof waysIn>, top: readonly [number, number], left: boolean, arc: number][] = [
  ["a working cell at its left", () => ways("0", 1, "Working"), TOP, true, 21],
  ["a working cell at its right", () => ways("10", 7, "Working"), [444, 68 - 18], false, 21 + 6],
  ["a rented machine at its left", () => waysIn("cloud-0", risen(cloudsOf(RUN).combs, CLOUDS)), [27, 87 - 10], true, 30],
  ["a rented machine at its right", () => waysIn("cloud-1", risen(cloudsOf(RUN).combs, CLOUDS)), [707, 87 - 10], false, 30 + 5],
];
for (const [to, waysOf, [topX, topY], left, arc] of SIDES) {
  test(`a bee flies between the hive's door and ${to} in the hive scene, and comes back with honey`, () => {
    const all = waysOf();
    const out = all.filter((way) => way !== null);
    assert.ok(out.length < all.length, "it is in the hive for a time");
    const near = (honey: boolean, [x, y]: readonly [number, number]) => out.some((way) => way.honey === honey && Math.hypot(way.x - x, way.y - y) <= 3);
    assert.deepEqual([near(false, DOOR), near(false, [topX, topY - 3]), near(true, [topX, topY - 3]), near(true, DOOR)], [true, true, true, true]);
    assert.ok(out.every(({ x }) => x >= Math.min(topX, DOOR[0]) - 2 && x <= Math.max(topX, DOOR[0]) + 2), "and nowhere past either");
    assert.ok(out.every(({ flip, honey }) => flip === (honey ? !left : left)), "it faces the way that it flies");
    fliesOver(all, DOOR, [topX, topY], arc);
  });
}

test("a bee circles over a card that needs you in the hive scene, and one sits still on a stuck card", () => {
  const circles = ways("0", 1, "Asking");
  assert.deepEqual([spread(circles, "x"), spread(circles, "y")], [[TOP[0] - 13, TOP[0] + 13], [TOP[1] - 10, TOP[1] - 2]]);
  assert.deepEqual([...new Set(ways("0", 1, "Stuck").map((way) => `${way!.x},${way!.y}`))], [`${TOP[0] + 1},${TOP[1] - 2}`]);
});

test("the two bees around the hive fly round its top in the hive scene, each on its own way, and face the way that they fly", () => {
  const both = ["home-0", "home-1"].map((id) => ways(id, 0, "Working"));
  // The hive's middle is at 367, and the middle of their way 72 down.
  for (const way of both) assert.deepEqual([spread(way, "x"), spread(way, "y")], [[367 - 54, 367 + 54], [72 - 18, 72 + 18]]);
  assert.deepEqual(both.map(([start]) => start), [{ x: 421, y: 72, flip: false, honey: false }, { x: 340, y: 68, flip: true, honey: false }]);
  for (const way of both) {
    // A change of one pixel, just as it turns, can still be of the way before.
    const turns = way.slice(10).filter((at, i) => Math.abs(at!.x - way[i]!.x) > 1 && at!.flip === way[i]!.flip && at!.flip !== at!.x < way[i]!.x);
    assert.deepEqual(turns, []);
  }
});

/** Each row is a cell's kind, and what blinks on it over 6 seconds. */
const BLINKS: [kind: string, blinks: (string | null)[]][] = [["work", [null, "pulse"]], ["stuck", ["bright", "dim"]], ["core", ["off", "on"]], ["ask", [null]], ["merge", [null]], ["nopr", [null]], ["empty", [null]]];
test("the working and the stuck cells and the light of a core blink in the hive scene, and no other cell does", () => {
  const over = (kind: string) => [...new Set(Array.from({ length: 300 }, (_, i) => blinkOf({ kind, id: 0 } as any, i / 50)))].sort((a, b) => String(a).localeCompare(String(b)));
  assert.deepEqual(BLINKS.map(([kind]) => [kind, over(kind)]), BLINKS);
});

/** Each row is the width of the tile, how big each pixel of the hive scene is drawn, where its left edge is, and how high the tile is while the scene shows. */
const WIDTHS: [width: number, size: number, left: number, height: number][] = [
  [300, 0.5, -46, 240],
  [393, 0.5, 0, 240],
  [759, 0.5, 183, 240],
  [760, 1, 0, 264],
  [1126, 1, 183, 264],
  [1127, 1.5, 0, 369],
  [1494, 2, 0, 474],
];
for (const [width, size, left, height] of WIDTHS) {
  test(`the hive scene in a tile ${width} wide has pixels of ${size}, in the middle, and the tile is ${height} high`, () => assert.deepEqual(sceneOf(width), { size, left, height }));
}

type Shape = { color: string; top: number; spans: [number, number][] };
/** The pixels of a shape, each as its place. */
const pixelsOf = ({ top, spans }: Shape) => spans.flatMap(([from, to], i) => Array.from({ length: to - from }, (_, x) => `${from + x},${top + i}`));
/** The colour of each pixel, once the shapes are painted in this order. */
const painted = (shapes: Shape[]) => new Map(shapes.flatMap((shape) => pixelsOf(shape).map((pixel): [string, string] => [pixel, shape.color])));
const sorted = (pixels: Map<string, string>) => [...pixels].sort(([a], [b]) => (a < b ? -1 : 1));

/** Each row is a part of the scene, and its shapes. */
const ARTS: [what: string, shapes: Shape[]][] = [
  ...["work", "stuck", "ask", "merge", "nopr"].map((state): [string, Shape[]] => [`a cell that is ${state}`, cellShapes(state, 18) as Shape[]]),
  ["a cell that is still rising", cellShapes("work", 12) as Shape[]],
  ["a whole comb on a cloud", combShapes(cellsOf([null, null, null, null, null, "work", null], 0, 0, 0.65).map((cell) => ({ ...cell, high: cell.kind === "core" ? 12 : cell.kind === "work" ? 11 : 5 })), 0.65) as Shape[]],
  ["a cloud behind its comb", cloudShapes("behind", 0.65, 0) as Shape[]],
  ["a cloud in front of its comb", cloudShapes("before", 0.65, 1) as Shape[]],
  ["the hive", hiveShapes() as Shape[]],
  ["a bee", beeShapes(false, false) as Shape[]],
  ["a bee that flies back with honey", beeShapes(true, true) as Shape[]],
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
