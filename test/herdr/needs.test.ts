// Starts hive: none
// The tile Needs you of the layout hive-v3, drawn from what the panel last read.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { mock, test } from "node:test";
import { COLORS, Comb, EDGE } from "../../herdr/mods/hive/comb.js";
import { THEME, context, fakeHerdr, newWorld, read, world } from "../fake-herdr.ts";
import { API, endReads, lookOf } from "./chat-icon.ts";

// The time stands still, so that how long a card has stood so is what a test says.
mock.timers.enable({ apis: ["Date"], now: 1_000_000_000_000 });

const MINUTE = 60_000;
const DAY = 24 * 60;
const STEPS = ["plan", "build", "review", "pr"];
/** A card in the folder of its name, as cards.ts gives it, that has stood so for `minutes`. */
const card = (name: string, status: string, minutes = 0, more: object = {}) => ({ id: null, title: `About ${name}`, name, folder: `/code/${name}`, status, text: "", since: Date.now() - minutes * MINUTE, started: null, steps: STEPS, at: 1, asks: null, resume: null, answer: null, stop: null, ...more });

/** Cards that don't need you, another number of each status, so that none can be taken for another: three are under way. */
const IDLE = ["Working", "On PR", "On PR", "Finished", "Finished", "Finished"].map((status, i) => card(`idle-${i}`, status));

/** How wide the tile is, where the comb is as many lights across as in its design, 245. */
const WIDE = 768;

type Corner = [x: number, y: number];
/** What shows of something, from its left to its right and from its top to its bottom, in pixels. */
type Shows = { left: number; right: number; top: number; bottom: number };
/** Lights that are painted together, each by its corner, and the path that they are, if they are one. */
type Placed = { painted: string; lights: Corner[]; path?: object; shows: Shows };
const ALL: Shows = { left: -Infinity, right: Infinity, top: -Infinity, bottom: Infinity };

/** The corners of the lights of a path whose box is here and this big. Each light is 2 by 2 pixels. */
function lightsOfPath(path: { polygons: [string, string][][] }, left: number, top: number, wide: number, high: number): Corner[] {
  return path.polygons.map((points) => {
    // Rounded, since a share in percent is off by less than a millionth of a pixel.
    const corners = points.map(([x, y]) => [left + (parseFloat(x) / 100) * wide, top + (parseFloat(y) / 100) * high].map((at) => Math.round(at * 1e6) / 1e6) as Corner);
    const [x, y] = corners[0]!;
    assert.deepEqual(corners, [[x, y], [x + 2, y], [x + 2, y + 2], [x, y + 2]]);
    return [x, y];
  });
}

/** How big the picture in an SVG of the mod is, and the corners of its lights, each of which it has as 2 by 2 pixels. */
function readSvg(file: string): { size: [wide: number, high: number]; lights: Corner[] } {
  const svg = readFileSync(new URL(`../../herdr/${file}`, import.meta.url), "utf8");
  const [, wide, high, lights] = /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 (\d+) (\d+)" width="\1" height="\2" shape-rendering="crispEdges">\s*<path fill="#000" d="((?:M\d+ \d+h2v2h-2z)+)"\/>\s*<\/svg>\s*$/.exec(svg) ?? assert.fail(`${file} isn't a picture of lights`);
  return { size: [Number(wide), Number(high)], lights: [...lights!.matchAll(/M(\d+) (\d+)/g)].map(([, x, y]) => [Number(x), Number(y)]) };
}

/** All that is painted in `el`, in that order: paths, whose box is as big as what it is in, SVGs, each as big as its file says, so that nothing of it is scaled, and lights that are boxes. `shows` is what the boxes around `el` that cut off leave of it. */
function paintedIn(el: any, left = 0, top = 0, wide = el.wide, high = el.high, shows: Shows = ALL): Placed[] {
  const cut: Shows = "clips" in el ? { left: Math.max(shows.left, left), right: Math.min(shows.right, left + wide), top: Math.max(shows.top, top), bottom: Math.min(shows.bottom, top + high) } : shows;
  return el.kids.flatMap((kid: any): Placed[] => {
    if ("painted" in kid) return [{ painted: kid.painted, path: kid.path, lights: lightsOfPath(kid.path, left, top, wide, high), shows: cut }];
    const [x, y] = [left + kid.atLeft, top + kid.atTop];
    if ("file" in kid) {
      const { size, lights } = readSvg(kid.file);
      assert.deepEqual([kid.wide, kid.high], size, `${kid.file} is drawn at its own size`);
      return [{ painted: kid.color, lights: lights.map(([right, down]) => [x + right, y + down]), shows: cut }];
    }
    if ("fill" in kid) {
      assert.deepEqual([kid.wide, kid.high, kid.kids], [2, 2, []], "a box with a colour is one light");
      return [{ painted: kid.fill, lights: [[x, y]], shows: cut }];
    }
    return paintedIn(kid, x, y, "whole" in kid ? wide : kid.wide, "whole" in kid ? high : kid.high, cut);
  });
}
/** That of the comb, without its scrollbar and buttons, or nothing while it isn't there. */
const combIn = (ids: Map<string, any>): Placed[] => (ids.has("needs-comb") ? paintedIn(ids.get("needs-comb")) : []);
/** The paths of the comb. */
const pathsIn = (ids: Map<string, any>): object[] => combIn(ids).flatMap(({ path }) => (path === undefined ? [] : [path]));

/** The colour of each light of the comb, by how many lights it is from the left and the top: the one painted last, where a ring is over a cell. It fails for one whose corner isn't on a pitch of 3. */
function lightsIn(ids: Map<string, any>): Map<string, string> {
  const found = new Map<string, string>();
  for (const { painted, lights, shows } of combIn(ids)) {
    for (const [x, y] of lights) {
      assert.deepEqual([Math.abs(x % 3), Math.abs(y % 3)], [0, 0]);
      if (x + 2 <= shows.left || x >= shows.right || y + 2 <= shows.top || y >= shows.bottom) continue;
      assert.ok(x >= shows.left && x + 2 <= shows.right && y >= shows.top && y + 2 <= shows.bottom, "no light is cut in two");
      found.set(`${x / 3},${y / 3}`, painted);
    }
  }
  return found;
}

/** How many rows are filled of each cell of the comb that has a card, by the cell's middle. Those of an empty cell are dark. */
function cellsIn(ids: Map<string, any>): Record<string, number> {
  const lights = lightsIn(ids);
  const cells: Record<string, number> = {};
  for (let row = 0; row < 5; row++) {
    for (let x = row % 2 ? 3 : 8; x < 245; x += 10) {
      const y = 9 * row + 2;
      const filled = Array.from({ length: 11 }, (_, i) => y - 5 + i).filter((at) => lights.has(`${x},${at}`)).length;
      if (filled > 0) cells[`${x},${y}`] = filled;
    }
  }
  return cells;
}
/** The middles of the first three cells that the comb fills in a tile this wide: the one nearest to the middle, and two that its chance picks. */
const [NEAREST, SECOND, THIRD] = ["118,20", "128,20", "113,29"];

/** A machine as tests.js shares it. `isRented` is left out by a dispatcher of an older hive. */
const machine = (name: string, state: string, isRented?: boolean) => ({ name, state, ...(isRented === undefined ? {} : { isRented }) });
/** This many rented machines in this state, rent-1 the first. */
const rented = (count: number, state = "idle") => Array.from({ length: count }, (_, i) => machine(`rent-${i + 1}`, state, true));
const MAC = machine("this Mac", "busy", false);

/** How often `paint_path` was called since the test started afresh. */
let pathsPainted = 0;
/** Has a test start with nothing kept, and with the stand-ins of all that the tile draws with. */
function startAfresh() {
  newWorld();
  fakeHerdr();
  pathsPainted = 0;
  (globalThis as any).window = { paint_path: (path: object, color: string) => (pathsPainted++, { size_full: () => ({ kids: [], painted: color, path }) }) }; // Herdr's own.
}

/** Has what was started before end. */
const settle = () => new Promise(setImmediate);

/** The tile, this wide, with this read of the cards, what was answered, by its key, and the machines as they were last read, once it has read what merged and Reduce motion. `more` is what else of the world differs. */
async function tile(seen: object | undefined, answers: object = {}, width: number = WIDE, machines?: object[], more: object = {}) {
  startAfresh();
  Object.assign(world, more);
  const { NeedsSection }: any = await import("../../herdr/mods/hive/needs.js");
  world.kept = { "hive-seen": seen, "hive-answers": answers, "hive-machines": machines };
  const cx = context();
  const section = new NeedsSection(cx);
  await settle();
  const { texts, ids } = read(section.draw(THEME, false, width));
  const words = (id: string) => read(ids.get(id)).texts;
  return {
    cx,
    /** The lights that the comb composes now, as lightsIn gives those that are painted. */
    composed: () => lightsBy(section.comb, section.frame),
    /** Every element by its id, when it is drawn once more, this wide. */
    again: (now: number = width) => read(section.draw(THEME, false, now)).ids,
    /** Has the timer that goes off every `ms` do so, once that time has gone by, and gives how often it asks for a drawing. */
    tick: (ms: number) => {
      mock.timers.tick(ms);
      const later = context();
      for (const timer of cx.timers) if (timer.ms === ms) timer.tick(later);
      return later.notified as number;
    },
    /** How many lights the comb is scrolled. */
    off: () => section.comb.off as number,
    ids,
    texts,
    words,
    /** The count of each word of the head row, and its colour. */
    counts: ["asking", "stuck", "to merge", "no PR"].map((word) => {
      const [count, said] = words(`needs-count-${word}`);
      assert.deepEqual(said, { text: word, color: "muted" });
      return [count!.text, count!.color];
    }),
    figures: words("needs-figures"),
    cells: cellsIn(ids),
    /** The names of the cards that have a row, in their order. */
    rows: [...ids.keys()].filter((id) => typeof id === "string" && id.startsWith("needs-card-")).map((id) => id.slice("needs-card-/code/".length)),
  };
}

test("the tile Needs you has the cards under way and those that need you, each reason's count, and a row for each, by status and then the longest first", async () => {
  // Each reason has another count of cards, and none has 0, so that no two can be taken for each other.
  const { ids, words, counts, figures, rows, cx, tick, again } = await tile({
    repo: "/code/api",
    cards: [
      card("no-pr-3", "No PR", 1),
      card("no-pr-1", "No PR", 3 * DAY),
      card("stuck-new", "Stuck", 41, { id: "LAB-131", title: "Sort the orders by date" }),
      card("see-pr", "See PR", 185, { id: "LAB-126", at: 4 }),
      ...IDLE,
      card("approve-new", "Approve?", 2, { asks: { key: "q3" } }),
      card("approve-old", "Approve?", 9, { asks: { key: "q2" } }),
      card("no-pr-4", "No PR"),
      card("stuck-old", "Stuck", 90, { steps: [], at: 0 }),
      card("no-pr-2", "No PR", 2),
      card("asks", "Asking", 8, { id: "LAB-1234", at: 0, asks: { key: "q1" } }),
    ],
  });
  assert.deepEqual(figures, [{ text: "13", color: "dim" }, { text: "/", color: "dim" }, { text: "10", color: "blocked" }, { text: "need you", color: "muted" }]);
  assert.equal(ids.get("needs-figures").tip, "13 cards under way, 10 of them need you");
  assert.deepEqual(counts, [["3", "blocked"], ["2", "ansi1"], ["1", "foreground"], ["4", "foreground"]]);
  assert.deepEqual(rows, ["asks", "approve-old", "approve-new", "stuck-old", "stuck-new", "see-pr", "no-pr-1", "no-pr-2", "no-pr-3", "no-pr-4"]);
  assert.equal(ids.get("needs-rows").scrollsY, true);
  assert.equal(ids.get("needs-head").wraps, true, "no count is cut off in a narrow tile");

  const said = (status: string, color: string, name: string, title: string, time: string) => [{ text: status, color }, { text: name, color: "dim" }, { text: title, color: "foreground" }, { text: time, color: "muted" }];
  assert.deepEqual(words("needs-card-/code/asks"), said("Asking", "blocked", "LAB-1234", "About asks", "8m"));
  assert.deepEqual(words("needs-card-/code/approve-old"), said("Approve?", "blocked", "approve-old", "About approve-old", "9m"), "a card with no issue has its own name");
  assert.deepEqual(words("needs-card-/code/stuck-new"), said("Stuck", "ansi1", "LAB-131", "Sort the orders by date", "41m"));
  assert.deepEqual(words("needs-card-/code/see-pr"), said("See PR", "blocked", "LAB-126", "About see-pr", "3h"));
  assert.deepEqual(words("needs-card-/code/no-pr-1"), said("No PR", "blocked", "no-pr-1", "About no-pr-1", "3d"));

  const light = ids.get("needs-light-/code/stuck-new");
  assert.deepEqual([light.side, light.round, light.fill], [7, true, "ansi1"]);
  const title = ids.get("needs-title-/code/stuck-new");
  assert.deepEqual([title.cut, title.tip], [true, "Sort the orders by date"]);
  const steps = ids.get("needs-steps-/code/stuck-new");
  assert.deepEqual([steps.tip, steps.kids.map(({ fill }: { fill: string }) => fill)], ["On build, step 2 of 4", ["dim", "ansi1", "border", "border"]]);
  assert.equal(ids.get("needs-steps-/code/see-pr").tip, "Past all 4 steps");
  assert.ok(!ids.has("needs-steps-/code/stuck-old"), "a card with no steps has no bar");
  const asking = ["asks", "approve-old", "approve-new"];
  for (const name of rows) {
    const row = ids.get(`needs-card-/code/${name}`);
    assert.deepEqual(["click" in row, "hovered" in row], [true, true], `${name}: every row takes a click, and says so`);
    row.click({}, context());
  }
  assert.deepEqual(world.overlays, rows.map((name) => {
    const [part, height] = asking.includes(name) ? ["ask", 480] : name.startsWith("stuck") ? ["stuck", 480] : ["stands", 260];
    return { mod: "hive", props: { part, folder: `/code/${name}` }, kind: "dialog", width: 540, height };
  }), "it opens the dialog of its card, where you answer it, get it going or see how it stands");

  assert.deepEqual(cx.timers.map(({ ms }: { ms: number }) => ms), [5000, 30_000, 300, 110], "what merged, the times and Reduce motion, the answers of the dialog, and the frames of the comb");
  assert.deepEqual([tick(30_000), tick(30_000)], [0, 1], "the times are drawn again once one has changed");
  again();
  assert.equal(tick(30_000), 0);
  world.visible = false;
  assert.equal(tick(30_000), 0, "but not while the window is hidden");
  world.visible = true;
  assert.equal(tick(30_000), 1);
});

const LONG = "a-card-with-a-name-that-goes-on-and-on";
/** Each row is the cards of a tile, as the issue, or null, and the name of each, and how wide their column of names is: as wide as the longest issue can be in the panel's own font, and at most 110 for a card's own name. */
const WIDTHS: [what: string, cards: [id: string | null, name: string][], wide: number][] = [
  ["an issue and a long name", [["LAB-1234", "issue"], [null, LONG]], 110],
  ["an issue longer than a card's own name may be", [["LONGTEAM-1234567", "issue"], [null, LONG]], 144],
  ["an issue of wide letters", [["WWW-1", "issue"]], 55],
  ["only a long name", [[null, LONG]], 110],
  ["only a short name", [[null, "fix-it"]], 51],
  ["only a short name of wide letters", [[null, "warm-swim"]], 91],
];
for (const [what, cards, wide] of WIDTHS) {
  test(`the names in the tile Needs you, with ${what}, are in one column, in the panel's own font`, async () => {
    const { ids } = await tile({ repo: "/code/api", cards: cards.map(([id, name]) => card(name, "Stuck", 0, { id })) });
    for (const [id, name] of cards) {
      const drawn = ids.get(`needs-name-/code/${name}`);
      assert.deepEqual([drawn.wide, drawn.cut, drawn.tip], [wide, true, id ?? name]);
      assert.ok(!("font" in drawn), "the design has a card's name in Inter, as the rest of the row");
    }
  });
}

test("a card whose answer or resume is on its way is under way in the tile Needs you, but in no count and no row", async () => {
  const cards = [card("asks", "Asking", 1, { asks: { key: "q1" } }), card("stuck", "Stuck", 1, { resume: { key: "r1" } })];
  const { figures, counts, rows, cells } = await tile({ repo: "/code/api", cards }, { q1: "Yes", r1: null });
  assert.deepEqual(figures.slice(0, 3), [{ text: "2", color: "dim" }, { text: "/", color: "dim" }, { text: "0", color: "muted" }]);
  assert.deepEqual(counts, Array(4).fill(["0", "muted"]), "a count of 0 is there, muted");
  assert.deepEqual(rows, []);
  assert.deepEqual(cells, { [NEAREST]: 6, [SECOND]: 6 }, "and each has a cell in the comb");
  assert.deepEqual(world.sets, [], "and what was answered is kept");
});

/** The parts of the tile that are there, in their order. */
const partsOf = (ids: Map<string, any>) => [...ids.keys()].filter((id) => ["needs-head", "needs-hive", "needs-rows"].includes(id));

test("the tile Needs you has the comb under its head row, with a cell for each card under way, and the rows under that while a card needs you", async () => {
  const works = card("works", "Working", 0, { started: 2 });
  const done = card("done", "Finished");
  const needed = await tile({ repo: "/code/api", cards: [card("asks", "Asking", 1, { asks: { key: "q1" }, started: 1 }), works, done] });
  assert.deepEqual([partsOf(needed.ids), needed.rows], [["needs-head", "needs-hive", "needs-rows"], ["asks"]]);
  assert.deepEqual(needed.cells, { [NEAREST]: 7, [SECOND]: 6 }, "the light at the middle of the one that asks goes a row over what is filled");
  const lights = lightsIn(needed.ids);
  assert.deepEqual([lights.get("118,14"), lights.get("118,20"), lights.get("128,14"), lights.get("128,20")], ["#ff5f5f", "#ff5f5f", "#ffaf00", "#ffd787"], "the top of the edge and the middle of each");
  const alone = await tile({ repo: "/code/api", cards: [works, done] });
  assert.deepEqual([partsOf(alone.ids), alone.cells], [["needs-head", "needs-hive"], { [NEAREST]: 6 }]);
  const none = await tile({ repo: "/code/api", cards: [] });
  assert.deepEqual([partsOf(none.ids), none.cells, new Set(lightsIn(none.ids).values())], [["needs-head", "needs-hive"], {}, new Set(["#444444", "#585858", "#af8700"])], "with no card, there are only the dark edges of the cells, and the lines of the strip");
});

/** This many cards that are working, each on another step and started after the one before it, so that how high its cell is filled says whose it is. */
const working = (count: number) => Array.from({ length: count }, (_, at) => card(`works-${at}`, "Working", 0, { at, started: 1000 + at }));
/** How many rows of its cell each of those fills. */
const [FIRST_ROWS, SECOND_ROWS, THIRD_ROWS, LAST_ROWS] = [3, 6, 8, 11] as const;

test("a card keeps its cell in the comb of the tile Needs you while others come and go, also with rows under it, and a tile made anew lays them out by the start of their runs", async () => {
  const [one, two, three, four] = working(4);
  const seen = (...cards: unknown[]) => ({ repo: "/code/api", cards });
  const { again, tick, cells } = await tile(seen(three, two));
  /** Has all cards but these go, and the read of what merged that then says that they ended without a merge. */
  const only = async (...cards: unknown[]) => {
    world.kept["hive-seen"] = seen(...cards);
    again();
    tick(110);
    await settle();
  };
  assert.deepEqual(cells, { [NEAREST]: SECOND_ROWS, [SECOND]: THIRD_ROWS }, "by the start of their runs");
  await only(three);
  world.kept["hive-seen"] = seen(one, three);
  assert.deepEqual(cellsIn(again()), { [NEAREST]: FIRST_ROWS, [SECOND]: THIRD_ROWS }, "one went, and a new one has its cell");
  await only(three);
  world.kept["hive-seen"] = seen(card("asks", "Asking"), four, three);
  assert.deepEqual(partsOf(again()), ["needs-head", "needs-hive", "needs-rows"]);
  await only(three, four);
  const last = seen(two, three, four);
  world.kept["hive-seen"] = last;
  assert.deepEqual(cellsIn(again()), { [NEAREST]: LAST_ROWS, [SECOND]: THIRD_ROWS, [THIRD]: SECOND_ROWS }, "the one that came beside one that asked has the cell that it got then");
  assert.deepEqual((await tile(last)).cells, { [NEAREST]: SECOND_ROWS, [SECOND]: THIRD_ROWS, [THIRD]: LAST_ROWS }, "in a new tile");
});

test("a card that goes to its next step has more of its cell filled in the comb of the tile Needs you", async () => {
  const [one, two] = working(2);
  const { again, cells } = await tile({ repo: "/code/api", cards: [one, two] });
  assert.deepEqual(cells, { [NEAREST]: FIRST_ROWS, [SECOND]: SECOND_ROWS });
  world.kept["hive-seen"] = { repo: "/code/api", cards: [{ ...one, at: 2 }, two] };
  assert.deepEqual(cellsIn(again()), { [NEAREST]: THIRD_ROWS, [SECOND]: SECOND_ROWS });
});

test("a comb whose window is full of cards, with merges in its strip, paints no path, which takes Herdr long, while no card needs you and no machine is rented", async () => {
  const cards = Array.from({ length: 82 }, (_, i) => card(`works-${i}`, "Working", 0, { at: i % 5, started: i }));
  const { ids, cells } = await tile({ space: "s1", repo: "/code/api", cards }, {}, WIDE, undefined, { merges: mergedBy(["one", 5], ["two", 65], ["three", 125]) });
  assert.deepEqual([Object.keys(cells).length, mergedIn(ids)[1]], [82, 1]);
  assert.equal(pathsPainted, 0);
});

test("each frame of a comb with cards that need you builds at most one path more, and the frames after the first 16 build none", async () => {
  const cards = Array.from({ length: 82 }, (_, i) => card(`card-${i}`, [0, 40, 81].includes(i) ? "Stuck" : "Working", 0, { at: i % 5, started: i }));
  const { again, tick, ids } = await tile({ repo: "/code/api", cards });
  const known = new Set(pathsIn(ids));
  assert.equal(known.size, 2, "the light at the middle of a cell, and the smallest ring");
  for (let frame = 1; frame < 32; frame++) {
    tick(110);
    const before = known.size;
    for (const path of pathsIn(again())) known.add(path);
    assert.ok(known.size - before <= (frame < 16 ? 1 : 0), `frame ${frame} builds ${known.size - before}`);
  }
});

/** The lights of the comb that these cards have in this frame, or standing still for null, as lightsIn gives them, when they have been there since the first. `testing` has the folders whose tests run or wait. */
function lightsOf(seen: { cards: object[] }, frame: number | null, testing: string[] = []): Map<string, string> {
  const comb: any = new Comb();
  comb.look(seen, seen.cards, WIDE, 0);
  comb.atTests([], testing);
  return lightsBy(comb, frame);
}
/** The lights that `comb` composes in this frame. */
function lightsBy(comb: any, frame: number | null): Map<string, string> {
  return new Map([...comb.compose(frame)].flatMap((color: number, i) => (color === 0 ? [] : [[`${i % comb.gw},${Math.floor(i / comb.gw)}`, COLORS[color]!] as const])));
}
const same = (one: Map<string, string>, other: Map<string, string>) => one.size === other.size && [...one].every(([at, color]) => other.get(at) === color);
/** A card that asks beside one at work, whose cells are beside each other. */
const askingBeside = () => ({ repo: "/code/api", cards: [card("asks", "Asking", 8, { started: 1, asks: { key: "q1" } }), card("works", "Working", 0, { started: 2 })] });

test("the comb of the tile Needs you moves every 110 ms, and is drawn again only when a light of it changes, which with no card that needs you is as the line of the hour now blinks, and the window can be seen", async () => {
  const seen = askingBeside();
  const { again, tick, ids } = await tile(seen);
  assert.deepEqual(lightsIn(ids), lightsOf(seen, 0));
  const drawn: number[] = [];
  const colors = new Set<string>();
  for (let frame = 1; frame <= 32; frame++) {
    const asked = tick(110);
    assert.equal(asked, same(lightsOf(seen, frame), lightsOf(seen, frame - 1)) ? 0 : 1, `frame ${frame}`);
    if (asked === 0) continue;
    drawn.push(frame);
    const lights = lightsIn(again());
    assert.deepEqual(lights, lightsOf(seen, frame), `frame ${frame}`);
    colors.add(lights.get("118,14")!);
  }
  assert.deepEqual(drawn, [1, 2, 3, 4, 5, 6, 8, 16, 17, 18, 19, 20, 21, 22, 24, 32], "as the ring grows and goes, and at each blink");
  assert.deepEqual(colors, new Set(["#ff5f5f", "#6c6c6c"]));

  world.visible = false;
  assert.deepEqual(Array.from({ length: 10 }, () => tick(110)), Array(10).fill(0), "while the window is hidden");
  world.visible = true;
  assert.equal(tick(110), 1);
  assert.deepEqual(lightsIn(again()), lightsOf(seen, 43), "and then it is as far as if it had been seen");

  world.kept["hive-answers"] = { q1: "Yes" };
  again();
  const blinks = Array.from({ length: 20 }, (_, i) => 44 + i).filter(() => {
    const asked = tick(110);
    if (asked > 0) again();
    return asked > 0;
  });
  assert.deepEqual(blinks, [48, 56], "a card whose answer is on its way doesn't need you, and only the strip blinks");
});

/** This many cards, the first the one that started first, of which those with these numbers are stuck. */
const crowd = (count: number, stuck: number[] = []) => ({ repo: "/code/api", cards: Array.from({ length: count }, (_, i) => card(`card-${i}`, stuck.includes(i) ? "Stuck" : "Working", 0, { at: i % 5, started: i })) });
/** The lights of the comb that these cards have at first, this many lights down. */
function lightsDown(seen: { cards: object[] }, off: number): Map<string, string> {
  const comb: any = new Comb();
  comb.look(seen, seen.cards, WIDE, 0);
  comb.scrollBy(off);
  return new Map([...comb.compose(0)].flatMap((color: number, i) => (color === 0 ? [] : [[`${i % comb.gw},${Math.floor(i / comb.gw)}`, COLORS[color]!] as const])));
}
/** Turns the wheel over the comb by this many pixels, down for more than 0, and gives the call's cx. */
function turn(ids: Map<string, any>, px: number): any {
  const cx = context();
  ids.get("needs-hive").wheel({ delta: { x: 0, y: -px } }, cx);
  return cx;
}
/** The parts of the scrollbar that are there: how far each is from the left and the top of the room of the comb, and how wide and high it is. */
const barOf = (ids: Map<string, any>) => Object.fromEntries(["over", "thumb", "under"].filter((part) => ids.has(`needs-scroll-${part}`)).map((part) => {
  const { atLeft, atTop, wide, high } = ids.get(`needs-scroll-${part}`);
  return [part, [atLeft, atTop, wide, high]];
}));

test("with more cards than its window has cells, the comb of the tile Needs you scrolls by whole lights while the rest of the tile stays, with a thin scrollbar that says where it is", async () => {
  const seen = crowd(120, [0, 82, 119]);
  const { again, ids } = await tile(seen);
  const rest = (ids: Map<string, any>) => ["needs-head", "needs-rows"].map((id) => read(ids.get(id)).texts);
  const bars = Array.from({ length: 18 }, (_, off) => {
    const now = again();
    assert.deepEqual(lightsIn(now), lightsDown(seen, off), `${off} lights down`);
    assert.deepEqual(rest(now), rest(ids));
    assert.equal(now.get("needs-scroll-thumb").fill, "input");
    turn(now, 3);
    return barOf(now);
  });
  assert.deepEqual([bars[0], bars[8], bars[17]], [
    { thumb: [739, 0, 3, 106], under: [739, 106, 3, 38] },
    { over: [739, 0, 3, 18], thumb: [739, 18, 3, 106], under: [739, 124, 3, 20] },
    { over: [739, 0, 3, 38], thumb: [739, 38, 3, 106] },
  ], "right beside the picture, and as high as the window");
  assert.deepEqual(barOf((await tile(crowd(40), {}, 161)).ids).thumb, [132, 0, 3, 12], "it never gets too small to see");
});

test("with no more cards than its window has cells, the comb of the tile Needs you has no scrollbar and no button, and takes no wheel, key or click", async () => {
  for (const count of [82, 83]) {
    const { ids } = await tile(crowd(count, [0, count - 1]));
    const room = ids.get("needs-hive");
    assert.deepEqual([...["wheel", "keyDown", "press", "tracks"].map((key) => key in room), ids.has("needs-scroll-thumb"), ids.has("needs-below")], Array(6).fill(count === 83), `${count} cards`);
  }
});

const key = (name: string) => (ids: Map<string, any>) => {
  const cx = context();
  ids.get("needs-hive").keyDown({ key: name }, cx);
  return cx;
};
const wheel = (px: number) => (ids: Map<string, any>) => turn(ids, px);
const noWheel = (event: object) => (ids: Map<string, any>) => {
  const cx = context();
  ids.get("needs-hive").wheel(event, cx);
  return cx;
};
const clickOn = (part: string) => (ids: Map<string, any>) => {
  const cx = context();
  ids.get(`needs-scroll-${part}`).click({}, cx);
  return cx;
};
/** Each row is what is done to a comb of 200 cards, which has 53 lights more than its window, after the row before it, how many lights down it then is, and whether the event is kept from what is around the comb. */
const SCROLLS: [what: string, does: (ids: Map<string, any>) => any, off: number, kept: boolean][] = [
  ["the wheel, 3px down", wheel(3), 1, true],
  ["2px down", wheel(2), 1, true],
  ["2px down again, which makes 4", wheel(2), 2, true],
  ["3px up, of which the 1px left over takes one", wheel(-3), 2, true],
  ["1px up, which makes 3", wheel(-1), 1, true],
  ["a wheel event with no number", noWheel({ delta: { x: 0, y: NaN } }), 1, false],
  ["a wheel event with no distance", noWheel({}), 1, false],
  ["far up", wheel(-1000), 0, true],
  ["2px up at the top", wheel(-2), 0, true],
  ["3px down from there, with nothing left over", wheel(3), 1, true],
  ["Up, by less than a row", key("up"), 0, true],
  ["Up at the top", key("up"), 0, true],
  ["Down", key("down"), 9, true],
  ["Down again", key("down"), 18, true],
  ["Up by a row", key("up"), 9, true],
  ["Home", key("home"), 0, true],
  ["Page Down", key("pagedown"), 48, true],
  ["Page Down to the end", key("pagedown"), 53, true],
  ["Page Down at the end", key("pagedown"), 53, true],
  ["Page Up", key("pageup"), 5, true],
  ["another key", key("a"), 5, false],
  ["End", key("end"), 53, true],
  ["a click over the thumb", clickOn("over"), 5, false],
  ["a click over it again", clickOn("over"), 0, false],
  ["a click under it", clickOn("under"), 48, false],
  ["a click under it again", clickOn("under"), 53, false],
];
test("the wheel, the keys and a click on the scrollbar each scroll the comb of the tile Needs you, which is drawn again only when it moved", async () => {
  const { again, off, ids } = await tile(crowd(200));
  let before = 0;
  assert.deepEqual(SCROLLS.map(([what, does]) => {
    const cx = does(again());
    assert.equal(cx.notified, off() === before ? 0 : 1, what);
    before = off();
    return [what, does, before, cx.stopped === true];
  }), SCROLLS);
  const room = ids.get("needs-hive");
  assert.deepEqual([room.pressButton, room.tracks.focused], ["left", 0]);
  room.press({}, context());
  assert.equal(room.tracks.focused, 1, "a press gives the comb the keys");
  assert.equal(again().get("needs-hive").tracks, room.tracks, "and each drawing has the same focus");
});

test("a button at the edge of the comb's window in the tile Needs you counts the cards that need you above or below it, and a press brings the nearest into view", async () => {
  const seen = crowd(200, [0, 129, 189]);
  const { again, off } = await tile(seen);
  const words = (ids: Map<string, any>) => ["above", "below"].map((way) => (ids.has(`needs-${way}`) ? read(ids.get(`needs-${way}`)).texts : null));
  const red = (text: string) => [{ text, color: "ansi1" }];
  const press = (way: string) => {
    const cx = context();
    again().get(`needs-${way}`).click({}, cx);
    return [cx.notified, off()];
  };
  assert.deepEqual(words(again()), [null, red("2 below")]);
  assert.deepEqual(press("below"), [1, 41]);
  const now = again();
  assert.deepEqual(words(now), [red("1 above"), red("1 below")]);
  const lights = lightsIn(now);
  assert.deepEqual(lights, lightsDown(seen, 41));
  const { cx: x, cy: y } = (() => {
    const comb: any = new Comb();
    comb.look(seen, seen.cards, WIDE, 0);
    return comb.hex[comb.seats.get("/code/card-129")];
  })();
  assert.deepEqual([y - 41, lights.get(`${x},${y - 41}`)], [24, "#ff5f5f"], "its light is in the middle of the window");
  assert.ok(EDGE.every(([dx, dy]) => lights.has(`${x + dx!},${y - 41 + dy!}`)), "its whole cell shows");

  for (const [way, top] of [["above", 0], ["below", 120]] as const) {
    const button = now.get(`needs-${way}`);
    assert.deepEqual([button.high, button.fill, button.edge, button.edgeWide, button.corner, button.textSize, button.medium, button.pointer], [24, "raised", "input", 1, 6, 12, true, true]);
    const [face] = button.kids;
    assert.deepEqual([face.kids[0].side, face.kids[0].fill, "hovered" in face], [6, "ansi1", true]);
    const line = now.get("needs-hive").kids.find((kid: any) => kid.kids.includes(button));
    assert.deepEqual([line.apartFromFlow, line.atLeft, line.atTop, line.wide, line.centred, line.stacked], [true, 4, top, 735, true, "across"], "in the middle of its edge");
  }
  assert.deepEqual(press("below"), [1, 53]);
  assert.deepEqual(words(again()), [red("1 above"), null], "the cell of the one in between is still whole in the window");
  assert.deepEqual(press("above"), [1, 0]);
  assert.deepEqual(words(again()), [null, red("2 below")]);
});

test("scrolling the comb from end to end builds no path but the two that the cards that need you share", async () => {
  const { again } = await tile(crowd(120, [0, 40, 82, 119]));
  const known = new Set<object>();
  for (const px of [3, -3]) {
    for (let i = 0; i < 18; i++) {
      const ids = again();
      for (const path of pathsIn(ids)) known.add(path);
      turn(ids, px);
    }
    assert.equal(known.size, 2, "the light at the middle of a cell, and the smallest ring");
  }
});

/** What `defaults` ends with. */
const says = (stdout: string, code = 0) => ({ code, stdout, stderr: "" });

test("the cell of a card whose tests run or wait shimmers in the tile Needs you, which is drawn again at every 4th frame, and not with Reduce motion on or once they have ended", async () => {
  const seen = { repo: "/code/api", cards: working(3) };
  const testing = ["/code/works-1", "/code/works-2"];
  const { again, tick } = await tile(seen);
  /** In which of the next 12 frames, from `first` on, the tile is drawn again. */
  const drawn = (first: number) => Array.from({ length: 12 }, (_, i) => first + i).filter(() => {
    const asked = tick(110);
    if (asked > 0) again();
    return asked > 0;
  });
  assert.deepEqual(drawn(1), [8], "no tests run, and only the strip's line blinks");
  world.kept["hive-testing"] = testing;
  assert.deepEqual(lightsIn(again()), lightsOf(seen, 12, testing));
  assert.ok([...lightsOf(seen, 12, testing).values()].includes("#ffffd7"));
  for (let frame = 13; frame <= 36; frame++) {
    assert.equal(tick(110), frame % 4 === 0 ? 1 : 0, `frame ${frame}`);
    assert.deepEqual(lightsIn(again()), lightsOf(seen, frame, testing), `frame ${frame}`);
  }
  world.kept["hive-testing"] = [];
  assert.deepEqual(lightsIn(again()), lightsOf(seen, null));
  assert.deepEqual(drawn(37), [40, 48], "they have ended");

  const still = await tile(seen, {}, WIDE, undefined, { motion: says("1\n") });
  world.kept["hive-testing"] = testing;
  await new Promise(setImmediate);
  assert.deepEqual(lightsIn(still.again()), lightsOf(seen, null));
  assert.deepEqual(Array.from({ length: 12 }, () => still.tick(110)), Array(12).fill(0), "Reduce motion is on");
});
/** Each row is how the read of Reduce motion ends, on which platform, how often it is read, and whether the comb then moves. */
const MOTION: [what: string, motion: object, platform: string, reads: number, moves: boolean][] = [
  ["that is on", says("1\n"), "macos", 1, false],
  ["that is off", says("0\n"), "macos", 1, true],
  ["that was never set", says("", 1), "macos", 1, true],
  ["that fails though it prints 1", says("1\n", 1), "macos", 1, true],
  ["that can't be read", new Error("no such file"), "macos", 1, true],
  ["on another system", says("1\n"), "linux", 0, true],
];
for (const [what, motion, platform, reads, moves] of MOTION) {
  test(`with a Reduce motion ${what}, the comb of the tile Needs you ${moves ? "moves" : "stands still, with the card that needs you in red"}`, async () => {
    const seen = askingBeside();
    const { again, tick } = await tile(seen, {}, WIDE, undefined, { motion, platform });
    assert.deepEqual(world.motionAsked, Array(reads).fill(["defaults", ["read", "com.apple.universalaccess", "reduceMotion"]]));
    assert.equal(tick(110), moves ? 1 : 0);
    assert.deepEqual(lightsIn(again()), lightsOf(seen, moves ? 1 : null));
    const asked = Array.from({ length: 32 }, () => {
      const now = tick(110);
      again();
      return now;
    });
    assert.equal(asked.includes(1), moves);
  });
}

test("Reduce motion is read again every 30 seconds while the window can be seen, and with it on the tile Needs you is drawn again only when what it shows changes", async () => {
  const seen = askingBeside();
  const { again, tick } = await tile(seen, {}, WIDE, undefined, { motion: says("1\n") });
  await new Promise(setImmediate);
  tick(110);
  again();
  assert.deepEqual([tick(30_000), tick(110), world.motionAsked.length], [0, 0, 2], "the card still stands so for 8m");
  await new Promise(setImmediate);
  assert.deepEqual([tick(30_000), world.motionAsked.length], [1, 3], "it is 9m now");
  again();
  await new Promise(setImmediate);
  world.visible = false;
  assert.deepEqual([tick(30_000), world.motionAsked.length], [0, 3], "the window is hidden");
  world.visible = true;
  world.motion = says("0\n");
  tick(30_000);
  again();
  await new Promise(setImmediate);
  assert.deepEqual(Array.from({ length: 16 }, () => tick(110)).includes(1), true, "it was switched off, and the comb moves");
  world.kept["hive-seen"] = { repo: "/code/api", cards: [] };
  again();
  assert.deepEqual([tick(30_000), tick(30_000)], [0, 0], "with no row there is no time to draw again");
});

/** How merges.ts ends when these cards merged so many minutes ago. */
const mergedBy = (...merged: [name: string, minutes: number][]) => says(JSON.stringify(merged.map(([name, minutes]) => ({ repo: "/code/api", worktree: `/code/${name}`, time: new Date(Date.now() - minutes * MINUTE).toISOString() }))));
/** The colours at the middle of the first three cells, and how many merges the strip has in its last hour, by the lights over its last block. */
function mergedIn(ids: Map<string, any>): [(string | undefined)[], number] {
  const lights = lightsIn(ids);
  return [[NEAREST, SECOND, THIRD].map((cell) => lights.get(cell)), [50, 51, 52, 53, 54].filter((y) => lights.has(`222,${y}`)).length];
}
const [SHADOW, DARK, GLINT, PALE] = ["#af8700", "#875f00", "#ffffd7", "#ffd787"];

test("the tile Needs you has the merges of the last 24 hours in its comb and its strip as it is made anew, by the time of each, beside the cards under way", async () => {
  const works = card("works", "Working", 0, { started: Date.now() - 90 * MINUTE });
  const { ids } = await tile({ space: "s1", repo: "/code/api", cards: [works] }, {}, WIDE, undefined, { merges: mergedBy(["new", 5], ["old", 180]) });
  assert.deepEqual(mergedIn(ids), [[DARK, PALE, SHADOW], 1]);
  assert.deepEqual(world.mergesAsked, [["/code/api"]]);
});

test("with ALL chosen, the comb of the tile Needs you waits for the repos of every space and for what merged in them, and then lays out both together", async () => {
  const { again, tick } = await tile({});
  world.merges = mergedBy(["old", 180]);
  const all = (read: object | null) => (world.kept = { "hive-all-spaces": { space: "s1", choice: 1 }, "hive-seen-all": read });
  all(null);
  again();
  tick(110);
  assert.deepEqual(world.mergesAsked, [], "there is no repo yet");
  const at = { herdrSpace: "s1", spaceName: "one" };
  const repos = ["/code/api", "/code/web"].map((folder) => ({ repo: path.basename(folder), folder, links: null, ...at }));
  all({ names: { s1: "one" }, groups: [], reads: [], repos, cards: [{ ...card("works", "Working", 0, { started: Date.now() - 90 * MINUTE }), repo: "api", ...at }] });
  assert.deepEqual(mergedIn(again())[0], [undefined, undefined, undefined], "what merged isn't read yet");
  tick(110);
  assert.deepEqual(world.mergesAsked, [["/code/api", "/code/web"]], "the next frame has it read");
  await settle();
  assert.deepEqual(mergedIn(again())[0], [DARK, PALE, undefined]);
});

test("a card that merges keeps its cell in the comb of the tile Needs you, which is filled as it was until what merged has been read, flashes, and is then a cap", async () => {
  const works = card("works", "Working", 0, { started: Date.now() - 90 * MINUTE });
  const seen = (...cards: object[]) => ({ space: "s1", repo: "/code/api", cards });
  const { again, tick } = await tile(seen(works));
  tick(110);
  assert.equal(world.mergesAsked.length, 1, "no frame has it read again while the card is there");
  let end = (_said: object) => {};
  world.merges = new Promise((resolve) => (end = resolve));
  tick(5000);
  assert.equal(world.mergesAsked.length, 2);
  world.kept["hive-seen"] = seen();
  assert.deepEqual(mergedIn(again()), [[PALE, undefined, undefined], 0], "it is gone, and the read that goes on began before that");
  tick(110);
  end(says("[]"));
  await settle();
  assert.deepEqual([mergedIn(again())[0][0], world.mergesAsked.length], [PALE, 2]);
  world.merges = mergedBy(["works", 0]);
  tick(110);
  assert.equal(world.mergesAsked.length, 3, "so another one begins as that ends");
  await settle();
  assert.deepEqual(mergedIn(again()), [[GLINT, undefined, undefined], 1]);
  for (let frame = 0; frame < 4; frame++) tick(110);
  assert.deepEqual(mergedIn(again()), [[SHADOW, undefined, undefined], 1]);
});

test("the tile Needs you reads what merged every 5 seconds while the window can be seen, and keeps what it read, which goes on aging, when a read fails", async () => {
  const { again, tick } = await tile({ space: "s1", repo: "/code/api", cards: [] }, {}, WIDE, undefined, { merges: mergedBy(["old", 50]) });
  world.visible = false;
  tick(5000);
  assert.equal(world.mergesAsked.length, 1);
  world.visible = true;
  world.merges = says("", 1);
  tick(5000);
  await settle();
  assert.deepEqual([world.mergesAsked.length, mergedIn(again())], [2, [[SHADOW, undefined, undefined], 1]]);
  mock.timers.tick(10 * MINUTE);
  assert.deepEqual(mergedIn(again()), [[DARK, undefined, undefined], 0]);
  world.kept["hive-seen"] = { space: "s2", repo: "/code/web", cards: [card("works", "Working")] };
  again();
  tick(110);
  await settle();
  assert.deepEqual([world.mergesAsked.at(-1), mergedIn(again())], [["/code/web"], [[PALE, undefined, undefined], 0]], "in another space, whose first read fails, the card gets its cell, and the merges of the one before are gone");
});

test("with Reduce motion on, the tile Needs you with a merge is drawn again only once that is an hour old", async () => {
  const { again, tick } = await tile({ space: "s1", repo: "/code/api", cards: [card("works", "Working")] }, {}, WIDE, undefined, { motion: says("1\n"), merges: mergedBy(["new", 59]) });
  assert.deepEqual(Array.from({ length: 32 }, () => tick(110)), Array(32).fill(0));
  mock.timers.tick(MINUTE);
  assert.equal(tick(110), 1);
  again();
  assert.equal(tick(110), 0);
});

test("a full comb with a merge, a card at its next step and a full strip is painted light for light, and no frame of its rings builds more than one path", async () => {
  const cards = Array.from({ length: 80 }, (_, i) => card(`card-${i}`, i === 70 ? "Stuck" : "Working", 0, { at: i % 3, started: Date.now() - 90 * MINUTE + i }));
  const before = Array.from({ length: 5 }, (_, i) => [`old-${i}`, 600 + i] as [string, number]);
  const seen = (now: object[]) => ({ space: "s1", repo: "/code/api", cards: now });
  const { again, tick, composed } = await tile(seen(cards), {}, WIDE, undefined, { merges: mergedBy(...before) });
  const known = new Set(pathsIn(again()));
  world.merges = mergedBy(...before, ["card-0", 0]);
  world.kept["hive-seen"] = seen(cards.slice(1).map((card, i) => (i === 40 ? { ...card, at: 3 } : card)));
  tick(5000);
  await settle();
  const built: number[] = [];
  for (let frame = 0; frame < 18; frame++) {
    const ids = again();
    assert.deepEqual(lightsIn(ids), composed(), `frame ${frame}`);
    const size = known.size;
    for (const path of pathsIn(ids)) known.add(path);
    built.push(known.size - size);
    tick(110);
  }
  assert.ok(Math.max(...built) <= 1, `they build ${built.join(", ")}`);
});

/** Each row is how wide the tile is, and how many lights each block of its strip then is, of which one SVG has 16. */
const BLOCKS: [width: number, lights: number][] = [[1371, 16], [2043, 26]];
for (const [width, wide] of BLOCKS) {
  test(`the comb of the tile Needs you, ${width} wide and with merges in every hour of its strip, is painted light for light`, async () => {
    const merged = Array.from({ length: 24 }, (_, hour) => Array.from({ length: (hour % 5) + 1 }, (_, i) => [`old-${hour}-${i}`, hour * 60 + 30] as [string, number])).flat();
    const { ids, composed } = await tile({ space: "s1", repo: "/code/api", cards: [...working(4), card("stuck", "Stuck")] }, {}, width, [MAC, ...rented(8)], { merges: mergedBy(...merged) });
    const lights = lightsIn(ids);
    assert.deepEqual(lights, composed());
    const across = (y: number) => [...lights.keys()].filter((at) => at.endsWith(`,${y}`)).length;
    assert.deepEqual([54, 50].map(across), [24 * wide, 4 * wide], "each hour has a merge, and four have 5");
  });
}

/** Each row is the machines as they were last read, or undefined before that, and what the head row says of them. */
const COUNTED: [what: string, machines: object[] | undefined, count: string][] = [
  ["some rented machines", [MAC, ...rented(3)], "3"],
  ["no rented machine", [MAC, machine("mini", "idle", false)], "0"],
  ["many rented machines", [MAC, ...rented(26)], "26"],
  ["no dispatcher, and so only this computer", [MAC], "0"],
  ["nothing read of the machines yet", undefined, "–"],
  ["a dispatcher that can't say how its machines stand", [], "–"],
  ["a dispatcher of an older hive", [machine("this Mac", "busy"), machine("rent-1", "busy")], "–"],
];
for (const [what, machines, count] of COUNTED) {
  test(`the head row of the tile Needs you, with ${what}, ends in ${count} of 32 machines rented`, async () => {
    const { ids, words } = await tile({ repo: "/code/api", cards: [] }, {}, WIDE, machines);
    assert.deepEqual(words("needs-rented"), [{ text: `${count} of 32 machines rented`, color: "muted" }]);
    const head = ids.get("needs-head");
    const [room, last] = head.kids.slice(-2);
    assert.deepEqual([head.wraps, room.grows, room.kids.length, last.elementId, last.fixed], [true, true, 0, "needs-rented", true], "it is at the right end, after the room that is left, and wraps whole");
    for (const seen of [undefined, { repo: null, cards: [], problem: "node ended with 1" }]) {
      const unread = await tile(seen, {}, WIDE, machines);
      assert.equal(unread.words("needs-rented")[0]!.text, `${count} of 32 machines rented`, "it doesn't go by the cards, which weren't read");
    }
  });
}

/** Each row is how wide the tile is, and where the comb is in its room: how far to the right, and how wide, which is 3 for each light across. */
const PLACED: [width: number, left: number, wide: number][] = [[300, 4, 267], [WIDE, 4, 735], [1127, 3, 1095]];
/** The words under the strip of a tile so wide, and how far each is from the left of the picture, or the last from its right: at the first light of the blocks 0, 6, 12 and 18, and where the last light of the last block ends. */
const WORDS: Record<number, [word: string, left: number | null, right: number | null][]> = {
  300: [["-24h", 27, null], ["-18h", 81, null], ["-12h", 135, null], ["-6h", 189, null], ["now", null, 28]],
  [WIDE]: [["-24h", 45, null], ["-18h", 207, null], ["-12h", 369, null], ["-6h", 531, null], ["now", null, 46]],
  1127: [["-24h", 45, null], ["-18h", 297, null], ["-12h", 549, null], ["-6h", 801, null], ["now", null, 46]],
};
/** The heights that Herdr was asked to give the tile. */
const asked = () => world.runs.map(([what, { id, px }]: [string, any]) => {
  assert.deepEqual([what, id], ["layout.resize", "v3-needs"]);
  return px;
});

test("the comb is at the top of the room under the head row of the tile Needs you, in its middle from side to side, and every light of it is painted in its colour and place", async () => {
  const seen = { repo: "/code/api", cards: working(4) };
  const machines = [MAC, ...["busy", "idle", "unreachable", "busy", "idle"].map((state, i) => machine(`rent-${i + 1}`, state, true))];
  const testing = ["/code/works-1"];
  const { again } = await tile(seen, {}, 300, machines);
  world.kept["hive-testing"] = testing;
  for (const [width, left, wide] of PLACED) {
    const ids = again(width);
    const room = ids.get("needs-hive");
    assert.deepEqual([room.spans, room.grows, room.leastHigh, room.stacked, room.clips, ...["fill", "centred", "high"].map((key) => key in room)], [true, true, 0, "down", true, false, false, false], "it has all the room that is left, with the tile's own ground");
    const [picture, hours, ...others] = room.kids;
    assert.deepEqual([hours.holds, hours.fixed, hours.atLeft, hours.wide, hours.high, hours.textSize, hours.color], [true, true, left, wide, 18, 11, "dim"]);
    const places = hours.kids.map((kid: any) => [read(kid).texts[0]!.text, "atLeft" in kid ? kid.atLeft : null, "atRight" in kid ? kid.atRight : null, kid.atTop, kid.high]);
    assert.deepEqual(places, WORDS[width]!.map(([word, atLeft, atRight]) => [word, atLeft, atRight, 4, 14]), `the words in a tile ${width} wide`);
    assert.deepEqual([picture.holds, picture.fixed, "atTop" in picture, picture.atLeft, picture.wide, picture.high, others], [true, true, false, left, wide, 171, []], `${width} wide`);
    const comb: any = new Comb();
    comb.look(seen, seen.cards, width);
    comb.atTests(machines, testing);
    const lights = [...comb.compose()].flatMap((color: number, i) => (color === 0 ? [] : [[`${i % comb.gw},${Math.floor(i / comb.gw)}`, COLORS[color]!] as const]));
    assert.ok(new Set(lights.map(([, color]) => color)).size === 12, "the edges, the four colours of a card whose tests run, and seven more of the machines at the sides, among which are the two of the strip's lines");
    assert.deepEqual(lightsIn(ids), new Map(lights), `${width} wide`);
  }
});

/** This many cards that need you, beside one at work. */
const needy = (count: number, more: object = {}) => ({ repo: "/code/api", cards: [...working(1), ...Array.from({ length: count }, (_, i) => card(`stuck-${i}`, "Stuck"))], ...more });
const LOST = { q1: { title: "About asks", place: "/code/api", text: "Yes", why: "It is gone." } };
/** Each row is what there is to list, as what was read and the answers that weren't sent, how high Herdr is asked to make the tile, and how high the box of the rows is, or null with none. */
const HEIGHTS: [what: string, seen: object, lost: object, tile: number, rows: number | null][] = [
  ["nothing", needy(0), {}, 243, null],
  ["a row", needy(1), {}, 277, 26],
  ["4 rows", needy(4), {}, 355, 104],
  ["nothing again", needy(0), {}, 243, null],
  ["5 rows", needy(5), {}, 355, 104],
  ["a row again", needy(1), {}, 277, 26],
  ["a note", needy(0, { problem: "node ended with 1" }), {}, 355, 104],
  ["2 rows", needy(2), {}, 303, 52],
  ["a note and a row", needy(1, { problem: "node ended with 1" }), {}, 355, 104],
  ["a last row", needy(1), {}, 277, 26],
  ["an answer that wasn't sent", needy(0), LOST, 355, 104],
  ["nothing at last", needy(0), {}, 243, null],
];
test("the tile Needs you asks for the height of the comb, and for 8 and that of up to 4 rows more when it lists something, once for each change of it", async () => {
  const { again } = await tile(needy(0), {}, 300);
  const { tellUnsent }: any = await import("../../herdr/mods/hive/seen.js");
  assert.deepEqual(HEIGHTS.map(([what, seen, lost]) => {
    world.kept["hive-seen"] = seen;
    tellUnsent(lost);
    for (const width of [300, WIDE, 1494]) again(width);
    const box = again(300).get("needs-rows");
    if (box !== undefined) assert.deepEqual([box.fixed, box.scrollsY, "grows" in box], [true, true, false], "what doesn't fit scrolls");
    return [what, seen, lost, asked().at(-1), box?.high ?? null];
  }), HEIGHTS);
  assert.deepEqual(asked(), HEIGHTS.map(([, , , high]) => high), "also as it starts, since Herdr may have kept another");

  world.kept["hive-seen"] = needy(1);
  again();
  world.spaces = [API];
  world.hcEnds = { code: 1, stdout: "", stderr: "no room\n" };
  const from = world.asked.length;
  again().get("needs-chat-/code/stuck-0").click({}, context());
  await endReads(from);
  assert.deepEqual([again().get("needs-rows").high, asked().slice(-2)], [104, [277, 355]], "a chat that couldn't start");
});

/** Each row is how high the head row gets, in Herdr's pixels at this zoom, whether the tile is drawn again for that, and how high Herdr was last asked to make it. */
const HEADS: [what: string, high: number, zoom: number, drawn: number, tile: number][] = [
  ["one line", 20, 1, 0, 243],
  ["as many as leave the comb's window whole", 66, 1, 0, 243],
  ["more than that", 97.5, 1, 1, 272],
  ["the same", 97.5, 1, 0, 272],
  ["the same at another zoom", 195, 2, 0, 272],
  ["less again", 70, 1, 1, 244],
  ["one line again", 20, 1, 1, 243],
];
test("the tile Needs you is higher by what its head row takes of the comb's window where it wraps, so that the window always shows whole", async () => {
  const { again } = await tile(needy(0), {}, 161);
  assert.deepEqual(HEADS.map(([what, high, zoom]) => {
    world.zoom = zoom;
    const cx = context();
    again().get("needs-head").sized({ width: 135 * zoom, height: high }, cx);
    again();
    return [what, high, zoom, cx.notified, asked().at(-1)];
  }), HEADS);
  again().get("needs-head").sized({ width: 135, height: 97.5 }, context());
  world.kept["hive-seen"] = needy(1);
  again();
  assert.equal(asked().at(-1), 272 + 34, "and by its rows");
});

test("the tile Needs you has no comb, and asks for no height, before Herdr has said how wide it is", async () => {
  const { ids, again } = await tile({ repo: "/code/api", cards: [card("works", "Working")] }, {}, Infinity);
  assert.deepEqual([ids.get("needs-hive").kids, world.runs], [[], []]);
  assert.deepEqual([cellsIn(again(WIDE)), asked()], [{ [NEAREST]: 6 }, [243]], "and has both once it has");
});

test("the tile Needs you has an answer that wasn't sent under the comb, also with no row", async () => {
  const { again } = await tile({ repo: "/code/api", cards: [] });
  const { tellUnsent }: any = await import("../../herdr/mods/hive/seen.js");
  tellUnsent(LOST);
  const now = again();
  assert.deepEqual([partsOf(now), read(now.get("needs-rows")).ids.has("needs-unsent-q1")], [["needs-head", "needs-hive", "needs-rows"], true]);
});

/** Each row is how many minutes a card has stood so, and how the tile says it. A card can have a `since` that is a little later than now. */
const TIMES: [minutes: number, said: string][] = [[-5, "0m"], [0, "0m"], [0.9, "0m"], [8, "8m"], [59.9, "59m"], [60, "1h"], [119, "1h"], [185, "3h"], [DAY - 1, "23h"], [DAY, "1d"], [47 * 60, "1d"], [2 * DAY, "2d"]];
test("the time in the tile Needs you is in minutes under an hour, in hours under a day, and else in days", async () => {
  fakeHerdr();
  const { stoodFor }: any = await import("../../herdr/mods/hive/needs.js");
  const now = 10 * DAY * MINUTE;
  assert.deepEqual(TIMES.map(([minutes]) => [minutes, stoodFor(now - minutes * MINUTE, now)]), TIMES);
});

const NO_REPO = "The space /s has more than one repo.";
const REPOS = ["api", "web"].map((name) => ({ name, folder: `/code/${name}` }));
const UNREAD = [{ name: "web", why: "It is broken." }];
const STUCK = [card("stuck", "Stuck")];
const FAILED = { text: "Couldn't read the cards: node ended with 1", color: "ansi1" };
const WEB = { text: "Couldn't read the cards of web: It is broken.", color: "ansi1" };
/** What the head row says: its two figures and its four counts, and the tooltip of the figures. */
type Head = [figures: string, tip: string];
const NONE: Head = ["0 / 0, 0 0 0 0", "0 cards under way, 0 of them need you"];
const ONE: Head = ["1 / 1, 0 1 0 0", "1 card under way, 1 of them need you"];
const SOME: Head = ["1 / 1, – 1 – –", "Of the cards that were read: 1 card under way, 1 of them need you"];
const SOME_IDLE: Head = ["3 / –, – – – –", "Of the cards that were read: 3 cards under way, 0 of them need you"];
const UNKNOWN: Head = ["– / –, – – – –", "Not known, since no cards were read"];
/** Each row is what was read, what the head row says, what the tile says above its rows, and whether the stuck card has its row under that. */
const NOTES: [what: string, seen: object | undefined, head: Head, said: object[], row: boolean][] = [
  ["no cards", { repo: "/code/api", cards: [] }, NONE, [], false],
  ["only cards that don't need you", { repo: "/code/api", cards: IDLE }, ["3 / 0, 0 0 0 0", "3 cards under way, 0 of them need you"], [], false],
  ["a read that failed after one of only cards that don't need you", { repo: "/code/api", cards: IDLE, problem: "node ended with 1" }, SOME_IDLE, [FAILED], false],
  ["a repo that can't be read beside one with only cards that don't need you", { repo: null, repos: REPOS, cards: IDLE, noRepo: NO_REPO, unread: UNREAD }, SOME_IDLE, [WEB], false],
  ["a card that needs you", { repo: "/code/api", cards: STUCK }, ONE, [], true],
  ["a read that failed after one that worked", { repo: "/code/api", cards: STUCK, problem: "node ended with 1" }, SOME, [FAILED], true],
  ["a first read that failed", { repo: null, cards: [], problem: "node ended with 1" }, UNKNOWN, [FAILED], false],
  ["nothing read yet", undefined, UNKNOWN, [{ text: "Looking for cards.", color: "muted" }], false],
  ["a space that can't be used", { repo: null, cards: [], noRepo: NO_REPO }, UNKNOWN, [{ text: NO_REPO, color: "muted" }], false],
  ["no repo", { repo: null, cards: [], noRepo: null }, UNKNOWN, [{ text: "Open a terminal in a repo to see its cards.", color: "muted" }], false],
  ["a space with several repos", { repo: null, repos: REPOS, cards: [], noRepo: NO_REPO }, NONE, [], false],
  ["a repo that can't be read beside one with a card", { repo: null, repos: REPOS, cards: STUCK, noRepo: NO_REPO, unread: UNREAD }, SOME, [WEB], true],
  ["a repo that can't be read beside one with no card", { repo: null, repos: REPOS, cards: [], noRepo: NO_REPO, unread: UNREAD }, UNKNOWN, [WEB], false],
];
for (const [what, seen, head, said, row] of NOTES) {
  test(`the tile Needs you, with ${what}, says ${said.length > 0 ? "so" : "nothing"}, ${row ? "over the card's row" : "with no row"}, has the comb over that, and has no 0 for what it doesn't know`, async () => {
    const { ids, rows, words, figures, counts, texts } = await tile(seen);
    assert.deepEqual(partsOf(ids), ["needs-head", "needs-hive", ...(said.length > 0 || row ? ["needs-rows"] : [])]);
    assert.equal(texts.length, words("needs-head").length + words("needs-hours").length + words("needs-rows").length, "no text is anywhere else");
    assert.deepEqual(words("needs-rows").slice(0, said.length), said);
    assert.deepEqual(rows, row ? ["stuck"] : []);
    const all = words("needs-rows").length;
    assert.equal(all, said.length + (row ? words("needs-card-/code/stuck").length : 0), "and nothing else");

    const [under, slash, need] = figures.map(({ text }) => text);
    assert.deepEqual([`${under} ${slash} ${need}, ${counts.map(([count]) => count).join(" ")}`, ids.get("needs-figures").tip], head);
    assert.equal(figures[2]!.color, row ? "blocked" : "muted");
    assert.deepEqual(counts.map(([, color]) => color), ["muted", row ? "ansi1" : "muted", "muted", "muted"]);
  });
}

/** What the chat icon of a row says when a click on it starts a chat. */
const LOOK = "Look into this card in a chat";

test("each row of the tile Needs you has a chat icon just before how long its card has stood so", async () => {
  const { ids, rows } = await tile({
    repo: "/code/api",
    cards: [
      card("asks", "Asking", 8, { asks: { key: "q1" } }),
      card("approve", "Approve?", 9, { asks: { key: "q2" } }),
      card("stuck", "Stuck", 41, { steps: [], at: 0 }),
      card("see-pr", "See PR", 185, { at: 4 }),
      card("no-pr", "No PR", 3 * DAY, { at: 4 }),
    ],
  });
  const ends = rows.map((name) => {
    const [icon, time] = ids.get(`needs-card-/code/${name}`).kids.slice(-2);
    return [icon.elementId, lookOf(icon), icon.kids.map((kid: any) => [kid.file, kid.side, "color" in kid]), read(time).texts.map(({ text }) => text)];
  });
  // The picture has the colour of its box, also under the pointer.
  assert.deepEqual(ends, [["asks", "8m"], ["approve", "9m"], ["stuck", "41m"], ["see-pr", "3h"], ["no-pr", "3d"]].map(([name, time]) => [
    `needs-chat-/code/${name}`, ["muted", "foreground", true, true, LOOK], [["mods/hive/chat.svg", 13, false]], [time],
  ]));
});

/** A Herdr space on the folder of a hive space, which is no repo's folder and has no repo's name. */
const ACME = { ...API, name: "acme", folder: "/spaces/acme" };

/** Each row is a card, as `card` is given it, the first message of the chat that a click on the chat icon of its row starts, and what the read of its cards has beside them, when that isn't one repo. */
const FIRST: [what: string, its: Parameters<typeof card>, first: string, of?: object][] = [
  ["a stuck card with an issue", ["sort-the-orders", "Stuck", 8, { id: "LAB-131", title: "Sort the orders by date", folder: "/code/api-worktrees/sort-the-orders" }],
    "Look into the card LAB-131: Sort the orders by date, which is Stuck at the step build for 8m, in /code/api-worktrees/sort-the-orders."],
  ["a card with no issue", ["fix-it", "Approve?", 120, { at: 0, asks: { key: "q1" } }],
    "Look into the card fix-it: About fix-it, which is Approve? at the step plan for 2h, in /code/fix-it."],
  ["a card with no steps", ["cut-off", "Stuck", 3 * DAY, { steps: [], at: 0 }],
    "Look into the card cut-off: About cut-off, which is Stuck for 3d, in /code/cut-off."],
  ["a card that is past its steps", ["page-through", "No PR", 0, { id: "LAB-125", at: 4, repo: null }],
    "Look into the card LAB-125: About page-through, which is No PR for 0m, in /code/page-through."],
  ["a card in a space with several repos", ["show-a-total", "See PR", 185, { id: "LAB-126", title: "Show an order's total", at: 4, folder: "/code/api-worktrees/show-a-total", repo: "api" }],
    "Look into the card LAB-126: Show an order's total, which is See PR for 3h, in /code/api-worktrees/show-a-total, of the repo api.", { repo: null, repos: REPOS, noRepo: NO_REPO }],
];
for (const [what, its, first, of = { repo: "/code/api" }] of FIRST) {
  test(`a click on the chat icon of ${what} in the tile Needs you starts one chat in the folder of the Herdr space, whose first message says which card it is and how it stands`, async () => {
    const asked = card(...its);
    const { again } = await tile({ ...of, cards: [asked, card("other", "Stuck")] });
    world.spaces = [ACME];
    const click = (folder: string) => again().get(`needs-chat-${folder}`).click({}, context());
    const before = world.asked.length;
    click(asked.folder);
    click(asked.folder);
    click("/code/other");
    assert.deepEqual(world.asked.slice(before).map(([, [file]]: [string, string[]]) => path.basename(file!)), ["cards.ts", "chat-account.ts"], "a click while the chat starts, on this icon or another row's, starts none");
    await endReads(before);
    assert.equal(world.hcs.length, 1);
    const [args] = world.hcs[0];
    assert.deepEqual(args.slice(4, 8), ["--cwd", "/spaces/acme", "--label", "hive.chat=/spaces/acme"]);
    assert.deepEqual(args.slice(-2), [first, ""], "its first message, and no account's folder");
    assert.deepEqual(world.kept["hive-chats"], { "/spaces/acme": "t1" }, "it is picked in the Chat section");
  });
}

test("a press and a click on the chat icon of a row in the tile Needs you are kept from the row, whose dialog opens with a click on the rest of it", async () => {
  const { again } = await tile({ repo: "/code/api", cards: [card("stuck", "Stuck")] });
  world.spaces = [API];
  const ids = again();
  const icon = ids.get("needs-chat-/code/stuck");
  assert.equal(icon.pressButton, "left");
  for (const does of ["press", "click"]) {
    const cx = context();
    icon[does]({}, cx);
    assert.equal(cx.stopped, true, `a ${does} stops at the icon`);
  }
  assert.deepEqual(world.overlays, []);
  ids.get("needs-card-/code/stuck").click({}, context());
  assert.deepEqual(world.overlays.map(({ props }: { props: object }) => props), [{ part: "stuck", folder: "/code/stuck" }]);
});

// Each row is why no chat can start, the Herdr spaces that there are then, and what the icon says.
for (const [what, spaces, why] of [
  ["with no Herdr space open", [{ ...API, active: false }], "Open a space to chat in it."],
  ["in a Herdr space on another computer", [{ ...API, machine: "you@mini-1" }], "Chats run only on this computer, and this space is on another one."],
] as [string, object[], string][]) {
  test(`${what}, the chat icon of a row in the tile Needs you is dimmed, says why when you point at it, and takes no click`, async () => {
    const { again } = await tile({ repo: "/code/api", cards: [card("stuck", "Stuck")] });
    const icon = () => again().get("needs-chat-/code/stuck");
    world.spaces = [API];
    assert.deepEqual(lookOf(icon()), ["muted", "foreground", true, true, LOOK], "before that, a click starts a chat");
    world.spaces = spaces;
    assert.deepEqual(lookOf(icon()), ["dim", null, false, false, why]);
    const cx = context();
    icon().press({}, cx);
    assert.deepEqual([icon().pressButton, cx.stopped], ["left", true], "a press on it is still kept from the row");
  });
}

test("when the chat of a row can't start, the tile Needs you says why in red right over its rows, while it has any, until a chat starts", async () => {
  const needy = { repo: "/code/api", cards: [card("stuck", "Stuck"), card("no-pr", "No PR")], problem: "node ended with 1" };
  const { again } = await tile(needy);
  const { tellUnsent }: any = await import("../../herdr/mods/hive/seen.js");
  tellUnsent({ q1: { title: "About asks", place: "/code/api", text: "Yes", why: "It is gone." } });
  world.spaces = [API];
  /** Clicks the icon of the row of this card, and gives the number of the first read of the chat that this starts, for endReads. */
  const click = (name: string) => {
    const from = world.asked.length;
    again().get(`needs-chat-/code/${name}`).click({}, context());
    return from;
  };
  /** The first text of each part of the list, down to its first row, with its colour. */
  const over = () => {
    const { kids } = again().get("needs-rows");
    const first = kids.findIndex((kid: any) => "elementId" in kid && kid.elementId.startsWith("needs-card-"));
    return kids.slice(0, first === -1 ? undefined : first).map((kid: any) => read(kid).texts[0]);
  };
  const usual = over();
  assert.deepEqual([usual.length, usual[0]], [2, FAILED], "the read that failed, and the answer that wasn't sent");

  world.hcEnds = { code: 1, stdout: "", stderr: "no room\n" };
  await endReads(click("stuck"));
  const failed = [...usual, { text: "Couldn't start a chat: no room", color: "ansi1" }];
  assert.deepEqual(over(), failed);

  world.kept["hive-seen"] = { ...needy, cards: IDLE };
  assert.deepEqual(over(), usual, "with no row, there is no icon that could start the next chat");
  tellUnsent({});
  world.kept["hive-seen"] = { repo: "/code/api", cards: IDLE };
  assert.deepEqual(partsOf(again()), ["needs-head", "needs-hive"], "nor is there a box for the line alone");
  world.kept["hive-seen"] = { repo: "/code/api", cards: needy.cards };
  assert.deepEqual(over(), failed.slice(-1), "it is back with the next row");

  world.hcEnds = null;
  const from = click("no-pr");
  assert.deepEqual(over(), failed.slice(-1), "after a click whose chat hasn't started yet");
  await endReads(from);
  assert.equal(world.hcs.length, 2);
  assert.deepEqual(over(), []);
});
