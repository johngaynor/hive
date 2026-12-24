// Starts hive: none
// The tile Needs you of the layout hive-v3, drawn from what the panel last read.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { mock, test } from "node:test";
import { THEME, context, fakeHerdr, newWorld, read, world } from "../fake-herdr.ts";
import { API, endReads, lookOf } from "./chat-icon.ts";

// The scene moves with the time, so it goes on only when a test says so.
mock.timers.enable({ apis: ["Date"], now: 1_000_000_000_000 });

const MINUTE = 60_000;
const DAY = 24 * 60;
const STEPS = ["plan", "build", "review", "pr"];
/** A card in the folder of its name, as cards.ts gives it, that has stood so for `minutes`. */
const card = (name: string, status: string, minutes = 0, more: object = {}) => ({ id: null, title: `About ${name}`, name, folder: `/code/${name}`, status, text: "", since: Date.now() - minutes * MINUTE, steps: STEPS, at: 1, asks: null, resume: null, answer: null, stop: null, ...more });

/** Cards that don't need you, another number of each status, so that none can be taken for another: three are under way. */
const IDLE = ["Working", "On PR", "On PR", "Finished", "Finished", "Finished"].map((status, i) => card(`idle-${i}`, status));

/** How wide the tile is where the scene just fits at its own size. */
const WIDE = 760;
/** The state of a cell by the colour of its top. */
const TOPS: Record<string, string> = { "#ffab24": "work", "#8fd0ff": "ask", "#d63b36": "stuck", "#fff0b8": "merge", "#4a3413": "nopr" };
/** Where the cells of a comb stand, in the design's pixels from the comb's middle, in the order that they fill. */
const CELLS = [[-11, 9.6], [11, 9.6], [-22, 0], [22, 0], [-11, -9.6], [11, -9.6]] as const;

type Path = { painted: string; path: { polygons: [string, string][][] } };
type Placed = Path & { left: number; top: number; wide: number; high: number };
/** Every path in `el` but those of the bees in it, which fly over the rest, in the order that they are painted, with its box in `el`, which `size_full` makes as big as what it is in. */
function pathsOf(el: any, left = 0, top = 0, wide = el.wide, high = el.high): Placed[] {
  return el.kids.flatMap((kid: any) => {
    if ("painted" in kid) return [{ ...kid, left, top, wide, high }];
    if ("file" in kid || ("elementId" in kid && kid.elementId.startsWith("scene-bee-"))) return [];
    return pathsOf(kid, left + kid.atLeft, top + kid.atTop, "whole" in kid ? wide : kid.wide, "whole" in kid ? high : kid.high);
  });
}
/** Those of the scene. */
const pathsIn = (ids: Map<string, any>) => pathsOf(ids.get("needs-hive").kids[0]);

/** Gives the colour that is painted last on a pixel of the scene's picture, however big the scene is drawn, or undefined for one with only the floor. */
const pixelsIn = (ids: Map<string, any>) => pixelsOf(pathsIn(ids), ids.get("needs-hive").kids[0].high / 210);

/** The same for these paths, with each pixel `size` big. */
function pixelsOf(placed: Placed[], size: number): (x: number, y: number) => string | undefined {
  const paths = placed.map(({ painted, path, left, top, wide, high }) => ({
    painted,
    polygons: path.polygons.map((points) => points.map(([x, y]) => [left + (parseFloat(x) / 100) * wide, top + (parseFloat(y) / 100) * high] as const)),
  }));
  return (x, y) => {
    const [atX, atY] = [(x + 0.5) * size, (y + 0.5) * size];
    // A path is filled where an odd number of its edges is to the right.
    const fills = (polygons: (readonly [number, number])[][]) => polygons.flatMap((points) => points.filter(([ax, ay], i) => {
      const [bx, by] = points[(i + 1) % points.length]!;
      return ay <= atY !== by <= atY && ax + ((atY - ay) / (by - ay)) * (bx - ax) > atX;
    })).length % 2 === 1;
    return paths.findLast(({ polygons }) => fills(polygons))?.painted;
  };
}

/** Where a cell of the comb at `at` on the floor stands in the scene's picture. */
function standsAt(at: string, cell: number): [x: number, y: number] {
  const [q, r] = at.split(",").map(Number) as [number, number];
  const [across, down] = CELLS[cell]!;
  return [367 + 22 * q + across, Math.floor(116 + 9.6 * r + down)];
}

/** The states of the cells of each comb of the scene in the order that they fill, with a dash for an empty one, by the comb's place on the floor. Each is what is painted on the cell's top, beside its middle. */
function combsIn(ids: Map<string, any>): Record<string, string> {
  const places = [...ids.keys()].filter((id) => typeof id === "string" && id.startsWith("scene-comb-")).map((id) => id.slice("scene-comb-".length));
  if (places.length === 0) return {};
  const pixel = pixelsIn(ids);
  return Object.fromEntries(places.map((at) => [at, CELLS.map((_, i) => {
    const [x, y] = standsAt(at, i);
    return TOPS[pixel(x + 5, y - 18) ?? ""] ?? "-";
  }).join(" ")]));
}

/** A machine as tests.js shares it. `isRented` is left out by a dispatcher of an older hive. */
const machine = (name: string, state: string, isRented?: boolean) => ({ name, state, ...(isRented === undefined ? {} : { isRented }) });
/** This many rented machines in this state, rent-1 the first. */
const rented = (count: number, state = "idle") => Array.from({ length: count }, (_, i) => machine(`rent-${i + 1}`, state, true));
const MAC = machine("this Mac", "busy", false);

/** Has a test start with nothing kept, and with the stand-ins of all that the tile draws with. */
function startAfresh() {
  newWorld();
  fakeHerdr();
  (globalThis as any).window = { paint_path: (path: object, color: string) => ({ size_full: () => ({ kids: [], painted: color, path }) }) }; // Herdr's own.
}

/** The scene alone, with these cards and machines, for cards that need you, with which the tile has its rows in place of the scene. It gives what draws it once more, with other cards or as big as `size` says, and every element by its id, with the scene in `needs-hive` as in the tile. */
async function sceneAlone(cards: object[], machines: object[] = []) {
  startAfresh();
  const { paintScene }: any = await import("../../herdr/mods/hive/hive-scene.js");
  const { Scene }: any = await import("../../herdr/mods/hive/moving.js");
  const scene = new Scene();
  const again = (now: object[] = cards, size = 1): Map<string, any> => {
    cards = now;
    scene.look({ space: "s1", repo: "/code/api", cards }, {}, machines);
    const painted = paintScene(scene.combs(), scene.now, size);
    return read(painted).ids.set("needs-hive", { kids: [painted] });
  };
  return { again, ids: again() };
}

/** The tile, this wide, with this read of the cards, what was answered, by its key, and the machines as they were last read. */
async function tile(seen: object | undefined, answers: object = {}, width: number = WIDE, machines?: object[]) {
  startAfresh();
  const { NeedsSection }: any = await import("../../herdr/mods/hive/needs.js");
  world.kept = { "hive-seen": seen, "hive-answers": answers, "hive-machines": machines };
  const cx = context();
  const section = new NeedsSection(cx);
  const { texts, ids } = read(section.draw(THEME, false, width));
  const words = (id: string) => read(ids.get(id)).texts;
  return {
    cx,
    /** Every element by its id, when it is drawn once more, this wide. */
    again: (now: number = width) => read(section.draw(THEME, false, now)).ids,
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
    combs: combsIn(ids),
    /** The names of the cards that have a row, in their order. */
    rows: [...ids.keys()].filter((id) => typeof id === "string" && id.startsWith("needs-card-")).map((id) => id.slice("needs-card-/code/".length)),
  };
}

test("the tile Needs you has the cards under way and those that need you, each reason's count, and a row for each, by status and then the longest first", async () => {
  // Each reason has another count of cards, and none has 0, so that no two can be taken for each other.
  const { ids, words, counts, figures, rows, cx } = await tile({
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

  assert.deepEqual(cx.timers.map(({ ms }: { ms: number }) => ms), [30_000, 300, 62], "the times, the answers of the dialog, and the scene");
  const redraws = () => {
    const later = context();
    cx.timers[0].tick(later);
    return later.notified;
  };
  assert.equal(redraws(), 1, "the times are drawn again as they go by");
  world.visible = false;
  assert.equal(redraws(), 0, "but not while the window is hidden");
});

const V3 = readFileSync(path.join(import.meta.dirname, "../../herdr/layouts/hive-v3.json"), "utf8");
/** Each row is the view that Herdr shows of hive-v3, the one that was picked there, whether the window can be seen, and whether the scene is drawn again. */
const SEEN: [what: string, shows: string, chosen: string, visible: boolean, drawn: boolean][] = [
  ["while Overview shows", "overview", "overview", true, true],
  ["but not while the window is hidden", "overview", "overview", false, false],
  ["while Cards shows", "cards", "cards", true, true],
  ["while Compute shows", "compute", "compute", true, true],
  ["while Settings shows", "settings", "settings", true, true],
  ["while Compute is about to show", "overview", "compute", true, true],
];
for (const [what, shows, chosen, visible, drawn] of SEEN) {
  test(`the hive scene is drawn again every 62 ms, ${what}`, async () => {
    const { cx } = await tile({ repo: "/code/api", cards: [] });
    const { pickV3View }: any = await import("../../herdr/mods/hive/v3-view.js");
    world.layout = JSON.parse(V3.replace('"active": "v3-overview"', `"active": "v3-${shows}"`));
    world.visible = visible;
    pickV3View(chosen);
    try {
      const { ms, tick } = cx.timers[2];
      const later = context();
      tick(later);
      assert.deepEqual([ms, later.notified], [62, drawn ? 1 : 0]);
    } finally {
      pickV3View("overview");
    }
  });
}

test("the timer of the hive scene draws the tile Needs you again only while the scene shows, and not while the rows do", async () => {
  const idle = { repo: "/code/api", cards: IDLE };
  const needy = { repo: "/code/api", cards: [...IDLE, card("stuck", "Stuck")] };
  const { cx, again } = await tile(needy);
  /** How often it is drawn again over a second. */
  const redraws = () => {
    const later = context();
    for (let ms = 62; ms <= 1000; ms += 62) cx.timers[2].tick(later);
    return later.notified;
  };
  const counts = [redraws()];
  for (const seen of [idle, needy]) {
    world.kept["hive-seen"] = seen;
    again();
    counts.push(redraws());
  }
  assert.deepEqual(counts, [0, 16, 0], "with a card that needs you, with none, and with one again");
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
  const { figures, counts, rows, combs } = await tile({ repo: "/code/api", cards }, { q1: "Yes", r1: null });
  assert.deepEqual(figures.slice(0, 3), [{ text: "2", color: "dim" }, { text: "/", color: "dim" }, { text: "0", color: "muted" }]);
  assert.deepEqual(counts, Array(4).fill(["0", "muted"]), "a count of 0 is there, muted");
  assert.deepEqual(rows, []);
  assert.deepEqual(combs, { "-4,4": "work work - - - -" }, "and its cell in the scene is a working one");
  assert.deepEqual(world.sets, [], "and what was answered is kept");
});

/** The parts of the tile that are there, in their order. */
const partsOf = (ids: Map<string, any>) => [...ids.keys()].filter((id) => ["needs-head", "needs-hive", "needs-rows"].includes(id));

test("the tile Needs you has only the rows under its head row while a card needs you, and else only the hive scene, with a cell for each card under way", async () => {
  const works = card("works", "Working");
  const done = card("done", "Finished");
  const needed = await tile({ repo: "/code/api", cards: [card("asks", "Asking", 1, { asks: { key: "q1" } }), works, done] });
  assert.deepEqual([partsOf(needed.ids), needed.rows], [["needs-head", "needs-rows"], ["asks"]]);
  const alone = await tile({ repo: "/code/api", cards: [works, done] });
  assert.deepEqual([partsOf(alone.ids), alone.combs], [["needs-head", "needs-hive"], { "-4,4": "work - - - - -" }]);
  const none = await tile({ repo: "/code/api", cards: [] });
  assert.deepEqual([partsOf(none.ids), none.combs, none.ids.has("scene-hive")], [["needs-head", "needs-hive"], {}, true], "with no card, there is the hive with no comb");
});

/** This many cards that are working. */
const working = (count: number) => Array.from({ length: count }, (_, i) => card(`works-${i}`, "Working"));

/** Each row is the status of a card, the colour of its cell's top, and that of the bubble over it, with the bubble's sign, or null when it has none. */
const CARDS: [status: string, top: string, bubble: { color: string; ink: string; sign: string[] } | null][] = [
  ["Working", "#ffab24", null],
  ["On PR", "#ffab24", null],
  ["Asking", "#8fd0ff", { color: "#8fd0ff", ink: "#17100a", sign: [".###.", "...#.", "..##.", ".....", "..#.."] }],
  ["Approve?", "#8fd0ff", { color: "#8fd0ff", ink: "#17100a", sign: [".###.", "...#.", "..##.", ".....", "..#.."] }],
  ["Stuck", "#d63b36", { color: "#d63b36", ink: "#ffffff", sign: ["..#..", "..#..", "..#..", ".....", "..#.."] }],
  ["See PR", "#fff0b8", { color: "#fff0b8", ink: "#17100a", sign: [".....", "....#", "#..#.", ".##..", "....."] }],
  ["No PR", "#4a3413", { color: "#ffd166", ink: "#17100a", sign: [".....", ".###.", ".#.#.", ".###.", "....."] }],
];
for (const [status, top, bubble] of CARDS) {
  test(`a card that is ${status} has a cell of its colour in the hive scene, ${bubble === null ? "with no bubble" : "and a bubble with its sign"} over it`, async () => {
    const pixel = pixelsIn((await sceneAlone([card("one", status)])).ids);
    const [x, y] = standsAt("-4,4", 0);
    assert.equal(pixel(x + 5, y - 18), top);
    // The bubble is the 11 rows that end 23 over where the cell stands, and its sign is in the middle.
    const inBubble = [0, 1, 2, 3, 4].map((row) => [-2, -1, 0, 1, 2].map((column) => pixel(x + column, y - 32 + row)));
    if (bubble === null) return assert.ok(!inBubble.flat().some((color) => ["#8fd0ff", "#d63b36", "#fff0b8", "#ffd166"].includes(color!)), "no bubble's colour is there");
    assert.deepEqual(inBubble, bubble.sign.map((row) => [...row].map((dot) => (dot === "#" ? bubble.ink : bubble.color))));
  });
}

test("a card keeps its cell in the hive scene when the cards come in another order", async () => {
  const works = working(6);
  const { again, ids } = await sceneAlone([...works, card("before", "Working"), card("last", "Working")]);
  assert.deepEqual(combsIn(ids), { "-4,4": "work work work work work work", "4,-6": "work work - - - -" });
  assert.deepEqual(combsIn(again([card("last", "Asking", 0, { asks: { key: "q1" } }), ...works, card("before", "Working")])), { "-4,4": "work work work work work work", "4,-6": "work ask - - - -" });
});

test("the hive scene has the cards of now as it comes back in the tile Needs you, with those that came while the rows showed already up, each in its own cell", async () => {
  const [first, second] = working(2);
  const { again } = await tile({ repo: "/code/api", cards: [first] });
  world.kept["hive-seen"] = { repo: "/code/api", cards: [card("asks", "Asking"), second, first] };
  assert.deepEqual(partsOf(again()), ["needs-head", "needs-rows"]);
  mock.timers.tick(5000);
  world.kept["hive-seen"] = { repo: "/code/api", cards: [second, first] };
  assert.deepEqual(combsIn(again()), { "-4,4": "work ask work - - -" }, "the cell of the one that asked is about to sink");
  mock.timers.tick(1000);
  assert.deepEqual(combsIn(again()), { "-4,4": "work - work - - -" });
});

test("the hive scene paints what stands further back first, with the hive between the combs behind and before it, and each cloud by where it stands", async () => {
  const { ids } = await tile({ repo: "/code/api", cards: working(48) }, {}, WIDE, [MAC, ...rented(24)]);
  const clouds = (...slots: number[]) => slots.map((slot) => `cloud-${slot}`);
  // The clouds in a row stand on 44, 58, 87, 101, 130, 144, 173 and 187, the combs on 58.4, 96.8, 154.4 and 173.6, and the hive counts as on 120.
  assert.deepEqual([...ids.keys()].filter((id) => typeof id === "string" && /^scene-(comb|hive|cloud)/.test(id)).map((id) => id.replace("scene-", "")), [
    ...clouds(4, 5, 20, 21, 12, 13), "comb-4,-6", "comb--4,-6", ...clouds(0, 1, 16, 17), "comb--8,-2", "comb-8,-2", ...clouds(8, 9),
    "hive", ...clouds(2, 3, 18, 19, 10, 11), "comb--4,4", "comb-4,4", ...clouds(6, 7, 22, 23), "comb--8,6", "comb-8,6", ...clouds(14, 15),
  ]);
});

test("the hive scene builds the paths of a cell and of what blinks once, for all cells in its state and at every size", async () => {
  const { again } = await tile({ repo: "/code/api", cards: working(6) });
  /** The paths of the scene over 6 seconds, in which all that blinks has done so. */
  const drawn = (width: number) => Array.from({ length: 60 }, () => {
    mock.timers.tick(100);
    return pathsIn(again(width)).map(({ path }) => path);
  });
  const before = drawn(WIDE);
  world.kept["hive-seen"] = { repo: "/code/api", cards: working(12) };
  drawn(WIDE); // The second comb rises, which builds a cell at each height.
  assert.ok(new Set(before.map((paths) => paths.length)).size > 1, "what blinks comes and goes");
  const known = new Set(before.flat());
  const after = drawn(1494);
  assert.ok(after[0]!.length > before[0]!.length, "more is painted");
  assert.ok(after.flat().every((path) => known.has(path)), "but nothing new is built");
});

/** Each row is a part of the scene that moves in its place, the pixels of the picture to look at, and the colours that they have over 6 seconds, in the order of the alphabet, with a dash for only the floor. */
const MOVES: [what: string, pixels: [x: number, y: number][], colors: string[]][] = [
  ["the middle of a working cell", [[268, 146]], ["#ffab24", "#ffd166"]],
  ["the middle of a stuck cell", [[290, 146]], ["#96241f", "#ff8a7a"]],
  ["the light of a core", [[274, 136]], ["#1c5a18", "#3ae02c"]],
  ["the light of a core on a cloud, a pixel on the core's top", [[24, 77], [25, 77], [26, 77]], ["#828185 #1c5a18 #828185", "#828185 #3ae02c #828185"]],
  ["the row over the usual place of a bubble", [[257, 119]], ["#8fd0ff", "-"]],
  ["the hive's door, at its corner", [[353, 125], [353, 126]], ["#1c1206 #1c1206", "#1c1206 #7a4210", "#7a4210 #7a4210"]],
];
test("the cells, the lights, the bubbles and the hive's door move in the hive scene as the time goes by", async () => {
  const { again } = await sceneAlone([card("works", "Working"), card("stuck", "Stuck"), card("asks", "Asking")], [MAC, ...rented(1)]);
  const seen = MOVES.map(() => new Set<string>());
  for (let i = 0; i < 60; i++) {
    mock.timers.tick(100);
    const pixel = pixelsIn(again());
    MOVES.forEach(([, pixels], part) => seen[part]!.add(pixels.map(([x, y]) => pixel(x, y) ?? "-").join(" ")));
  }
  assert.deepEqual(MOVES.map(([what, pixels], part) => [what, pixels, [...seen[part]!].sort()]), MOVES.map(([what, pixels, colors]) => [what, pixels, [...colors].sort()]));
});

test("the cell of a new card rises in the tile Needs you as the time goes by, also when the computer's clock is set back, and the cards of another repo or space stand at once", async () => {
  const [first, second] = working(2);
  const { again } = await tile({ space: "s1", repo: "/code/api", cards: [first] });
  /** How far the amber top of the comb's second cell is over where it stands, or null with no such top. */
  const high = () => {
    const pixel = pixelsIn(again());
    const [x, y] = standsAt("-4,4", 1);
    const row = Array.from({ length: 30 }, (_, i) => 30 - i).find((up) => pixel(x + 7, y - up) === "#ffab24");
    return row ?? null;
  };
  world.kept["hive-seen"] = { space: "s1", repo: "/code/api", cards: [first, second] };
  assert.equal(high(), null);
  mock.timers.tick(450);
  const half = high()!;
  mock.timers.reset();
  mock.timers.enable({ apis: ["Date"], now: 900_000_000_000 });
  assert.equal(high(), half, "it stays where it is when the clock is set back");
  mock.timers.tick(450);
  assert.equal(high()! - half, 6, "and goes on from there: a card's part is 12 high, and half of it is up after 0.45 seconds");
  world.kept["hive-seen"] = { space: "s1", repo: "/code/web", cards: working(8) };
  assert.deepEqual(combsIn(again()), { "-4,4": "work work work work work work", "4,-6": "work work - - - -" }, "in another repo");
  world.kept["hive-seen"] = { space: "s2", repo: "/code/web", cards: working(10) };
  assert.deepEqual(combsIn(again()), { "-4,4": "work work work work work work", "4,-6": "work work work work - -" }, "in another space");
});

test("the first cards that are read stand at once in the tile Needs you, also after a read that failed", async () => {
  const { again } = await tile(undefined);
  world.kept["hive-seen"] = { space: "s1", repo: "/code/api", cards: [], problem: "node ended with 1" };
  again();
  world.kept["hive-seen"] = { space: "s1", repo: "/code/api", cards: working(2) };
  assert.deepEqual(combsIn(again()), { "-4,4": "work work - - - -" });
});

/** The clouds that the scene has, by the number of their place in the design's order. */
const cloudsIn = (ids: Map<string, any>) => [...ids.keys()].filter((id) => typeof id === "string" && id.startsWith("scene-cloud-")).map((id) => Number(id.slice("scene-cloud-".length))).sort((a, b) => a - b);

/** Each row is the machines as they were last read, or undefined before that, what the head row says of them, and how many clouds the scene has. */
const COUNTED: [what: string, machines: object[] | undefined, count: string, clouds: number][] = [
  ["some rented machines", [MAC, ...rented(3)], "3", 3],
  ["no rented machine", [MAC, machine("mini", "idle", false)], "0", 0],
  ["more rented machines than the scene has clouds for", [MAC, ...rented(26)], "26", 24],
  ["no dispatcher, and so only this computer", [MAC], "0", 0],
  ["nothing read of the machines yet", undefined, "–", 0],
  ["a dispatcher that can't say how its machines stand", [], "–", 0],
  ["a dispatcher of an older hive", [machine("this Mac", "busy"), machine("rent-1", "busy")], "–", 0],
];
for (const [what, machines, count, clouds] of COUNTED) {
  test(`the head row of the tile Needs you, with ${what}, ends in ${count} of 32 machines rented, and the scene has ${clouds} clouds`, async () => {
    const { ids, words } = await tile({ repo: "/code/api", cards: [] }, {}, WIDE, machines);
    assert.deepEqual(words("needs-rented"), [{ text: `${count} of 32 machines rented`, color: "muted" }]);
    const head = ids.get("needs-head");
    const [room, last] = head.kids.slice(-2);
    assert.deepEqual([head.wraps, room.grows, room.kids.length, last.elementId, last.fixed], [true, true, 0, "needs-rented", true], "it is at the right end, after the room that is left, and wraps whole");
    assert.deepEqual(cloudsIn(ids), Array.from({ length: clouds }, (_, i) => i));
    for (const seen of [undefined, { repo: null, cards: [], problem: "node ended with 1" }]) {
      const unread = await tile(seen, {}, WIDE, machines);
      assert.equal(unread.words("needs-rented")[0]!.text, `${count} of 32 machines rented`, "it doesn't go by the cards, which weren't read");
    }
  });
}

/** Pixels of the first cloud in the scene's picture, which stands on 27, 87, and what is painted there with a run on the machine and with none. They are worked out by hand from the design's numbers. */
const CLOUD: [what: string, x: number, y: number, busy: string, idle: string][] = [
  ["the cloud behind the comb", 5, 86, "#4b5061", "#4b5061"],
  ["the cloud in front of the comb", 8, 89, "#a3abc0", "#a3abc0"],
  ["the cloud in front of the cell of the run", 24, 91, "#8a92a8", "#8a92a8"],
  ["the top of the cell of the run, and with no run the wall of the core behind it", 21, 82, "#ffab24", "#5c5b60"],
  ["the wall of that cell, and with no run the edge of its top", 24, 86, "#955c15", "#6d4c1c"],
  ["the top of the cell beside it, which is empty", 34, 88, "#1d150c", "#1d150c"],
  ["the light of the core, which is on at first", 25, 77, "#3ae02c", "#3ae02c"],
];
for (const state of ["busy", "idle"]) {
  test(`a rented machine that is ${state} is a comb between the two halves of a cloud in the tile Needs you, ${state === "busy" ? "with one amber cell" : "with none but empty cells"}`, async () => {
    const pixel = pixelsIn((await tile({ repo: "/code/api", cards: [] }, {}, WIDE, [MAC, machine("rent-1", state, true)])).ids);
    assert.deepEqual(CLOUD.map(([what, x, y]) => [what, pixel(x, y)]), CLOUD.map(([what, , , busy, idle]) => [what, state === "busy" ? busy : idle]));
  });
}

/** When the first cloud is looked at in GROWN: 0.6 seconds after its machine came, 1.7 seconds after, once it stands, and 1.1 seconds after its machine went. */
const [SWELLS, HALF, STANDS, SINKS] = [0, 1, 2, 3];
/** Pixels of the first cloud, and what is painted there at each of those times, or undefined for only the floor. They are worked out by hand from the design: the cloud is then up to 0.2, 0.54, 1 and 0.7 of its size, and the core 0, 6, 12 and 2 high. */
const GROWN: [what: string, x: number, y: number, colors: (string | undefined)[]][] = [
  ["the cloud behind the comb, and then the comb's left cell over it, first its wall and then its top", 10, 86, ["#4b5061", "#4b5061", "#4d3412", "#1d150c"]],
  ["the cloud behind the comb, further out", 1, 84, [undefined, "#4b5061", "#8a92a8", "#4b5061"]],
  ["the cloud in front of the comb", 25, 90, ["#8a92a8", "#8a92a8", "#8a92a8", "#8a92a8"]],
  ["the top of the core once it stands", 27, 73, [undefined, undefined, "#828185", undefined]],
  ["the top of the core when it is half up, its wall later, and the wall of a cell behind it as it sinks first", 27, 80, [undefined, "#828185", "#3b3a3f", "#4d3412"]],
  ["the cloud behind the comb, then the edge of the core's top, its wall, and its top when it is nearly down", 27, 85, ["#4b5061", "#b5b4b9", "#3b3a3f", "#828185"]],
  ["the edge of the core's top, then the top of the cell of the run, and the wall of a cell behind that", 20, 82, [undefined, "#b5b4b9", "#ffab24", "#33220c"]],
];
/** Fails unless the first cloud and its comb are painted as GROWN has them at the time `when`. */
function looksGrown(ids: Map<string, any>, when: number, why: string) {
  const pixel = pixelsIn(ids);
  assert.deepEqual(GROWN.map(([what, x, y]) => [what, pixel(x, y)]), GROWN.map(([what, , , colors]) => [what, colors[when]]), why);
}

test("a machine that is rented has its cloud swell and its comb rise in the tile Needs you as the time goes by, also when you go to another repo or space meanwhile", async () => {
  const { again } = await tile({ space: "s1", repo: "/code/api", cards: [] }, {}, WIDE, [MAC]);
  world.kept["hive-machines"] = [MAC, ...rented(1, "busy")];
  again();
  mock.timers.tick(600);
  world.kept["hive-seen"] = { space: "s2", repo: "/code/web", cards: [] };
  looksGrown(again(), SWELLS, "the cloud swells, with no comb yet");
  mock.timers.tick(1100);
  looksGrown(again(), HALF, "the comb is half up");
  mock.timers.tick(2000);
  looksGrown(again(), STANDS, "the comb stands");
  world.kept["hive-seen"] = { space: "s2", repo: "/code/api", cards: [] };
  looksGrown(again(), STANDS, "and it stays up in another repo");
});

test("the rented machines that are first read stand at once in the tile Needs you, sink while the dispatcher can't say, and come back to their own clouds", async () => {
  const { again } = await tile({ repo: "/code/api", cards: [] });
  mock.timers.tick(5000);
  world.kept["hive-machines"] = [MAC, ...rented(2, "busy")];
  looksGrown(again(), STANDS, "they stand at once");
  world.kept["hive-machines"] = [];
  looksGrown(again(), STANDS, "they don't vanish");
  mock.timers.tick(1100);
  looksGrown(again(), SINKS, "the comb sinks as its cloud shrinks");
  mock.timers.tick(900);
  assert.deepEqual(cloudsIn(again()), []);
  world.kept["hive-machines"] = [MAC, ...rented(2).slice(1)];
  again();
  mock.timers.tick(5000);
  const ids = again();
  // The tops of the cores of the first two clouds.
  assert.deepEqual([cloudsIn(ids), pixelsIn(ids)(27, 73), pixelsIn(ids)(707, 73)], [[1], undefined, "#828185"]);
});

test("the clouds of the hive scene and their combs share few paths, so that Herdr has few to build", async () => {
  const { again } = await tile({ repo: "/code/api", cards: [] }, {}, WIDE, [MAC, ...rented(24).map((its, i) => (i % 2 ? its : { ...its, state: "busy" }))]);
  const parts = new Set<object>();
  for (let i = 0; i < 130; i++) {
    mock.timers.tick(100); // The clouds drift to one side and back in 12.6 seconds.
    const ids = again();
    for (const cloud of cloudsIn(ids)) for (const part of ids.get(`scene-cloud-${cloud}`).kids) parts.add(pathsOf(part)[0]!.path);
  }
  assert.equal(parts.size, 3 + 3 + 2 + 2, "3 for each half of a cloud, one for each place that it drifts to, 2 for the combs, one with a run and one with none, and 2 for the light, on and off");
});

/** What the scene has, from what is painted first to what is last. */
const layersIn = (ids: Map<string, any>) => ids.get("needs-hive").kids[0].kids.map((kid: any) => ("elementId" in kid ? kid.elementId : "file" in kid ? "floor" : "bubble"));

test("the bees of the hive scene are painted over the combs and the hive, and under the bubbles", async () => {
  const { ids } = await sceneAlone([card("stuck", "Stuck")]);
  assert.deepEqual(layersIn(ids), ["floor", "scene-hive", "scene-comb--4,4", "scene-bee-0", "scene-bee-home-0", "scene-bee-home-1", "bubble"]);
});

test("a new card has its bubble in the hive scene only once most of its cell has risen", async () => {
  const { again } = await sceneAlone(working(1));
  again([...working(1), card("asks", "Asking")]);
  const bubbles = [600, 100].map((ms) => {
    mock.timers.tick(ms);
    return layersIn(again()).filter((name: string) => name === "bubble").length;
  });
  assert.deepEqual(bubbles, [0, 1], "after 0.6 seconds, and after 0.7");
});

/** A bee that faces right, a letter for the colour of each pixel, and the drop of honey under it. */
const BEE = ["..ww...", ".www...", "ykyky..", "kykykyd", ".kyky.."];
const [NO_HONEY, HONEY] = [["", ""], ["..hh...", "..hh..."]].map((rows) => rows.map((row) => row.padEnd(7, "."))) as [string[], string[]];
const LETTERS: Record<string, string> = { "#f4efe2": "w", "#ffb52e": "y", "#1c1206": "k", "#fff3d0": "d", "#ffd166": "h" };

test("each bee of the hive scene is painted where moving.js has it at the time, facing the way that it flies, with honey on its way back", async () => {
  // A working card at each side of the hive, and one stuck, among cards that ask, and a rented machine with a run at each side.
  const cards = [card("left", "Working"), ...Array.from({ length: 5 }, (_, i) => card(`asks-${i}`, "Asking")), card("right", "Working"), card("stuck", "Stuck")];
  const machines = [MAC, ...rented(2, "busy")];
  const { again } = await sceneAlone(cards, machines);
  const { cloudsOf, combsOf }: any = await import("../../herdr/mods/hive/combs.js");
  const { CLOUDS, beesOf, flyingAt, risen }: any = await import("../../herdr/mods/hive/moving.js");
  const bees = beesOf([...risen(combsOf(cards, {}).combs), ...risen(cloudsOf(machines).combs, CLOUDS)]);
  assert.deepEqual([bees.length, bees.filter(({ id }: { id: string }) => id.startsWith("cloud-")).length], [12, 2]);
  const looks = new Set<string>();
  let now = 0;
  for (let i = 0; i < 50; i++) {
    mock.timers.tick(200);
    now += 0.2;
    const ids = again();
    for (const bee of bees) {
      const drawn = ids.get(`scene-bee-${bee.id}`);
      const flying = flyingAt(bee, now);
      if (flying === null) {
        assert.equal(drawn, undefined, "it is in the hive");
        looks.add("in the hive");
        continue;
      }
      const { x, y, flip, honey } = flying;
      assert.deepEqual([drawn.atLeft, drawn.atTop, drawn.wide, drawn.high, drawn.apartFromFlow], [x - 3, y - 2, 7, 7, true], `${bee.id} at ${now}`);
      const pixel = pixelsOf(pathsOf(drawn), 1);
      const picture = Array.from({ length: 7 }, (_, row) => Array.from({ length: 7 }, (_, column) => LETTERS[pixel(column, row) ?? ""] ?? ".").join(""));
      const faces = BEE.map((row) => (flip ? [...row].reverse().join("") : row));
      assert.deepEqual(picture, [...faces, ...(honey ? HONEY : NO_HONEY)], `${bee.id} at ${now}`);
      looks.add(`${flip ? "left" : "right"}${honey ? " with honey" : ""}`);
    }
  }
  assert.deepEqual([...looks].sort(), ["in the hive", "left", "left with honey", "right", "right with honey"], "each was seen");
});

/** Each row is how wide the tile is, how high it is asked to be for the scene, and where the scene is in its room: how far to the right, which is less than 0 where it is cut off, how wide and how high. */
const PLACED: [width: number, asks: number, left: number, wide: number, high: number][] = [[300, 240, -46, 367, 105], [WIDE, 264, 0, 734, 210], [1127, 369, 0, 1101, 315], [1494, 474, 0, 1468, 420]];
/** The heights that Herdr was asked to give the tile. */
const asked = () => world.runs.map(([what, { id, px }]: [string, any]) => {
  assert.deepEqual([what, id], ["layout.resize", "v3-needs"]);
  return px;
});

test("the hive scene is in the middle of the room under the head row of the tile Needs you, cut off where the tile is narrower, and looks the same at every size", async () => {
  const alone = await sceneAlone([card("works", "Working"), card("stuck", "Stuck")]);
  const { again } = await tile({ repo: "/code/api", cards: working(2) }, {}, 300);
  for (const [width, , left, wide, high] of PLACED) {
    const ids = again(width);
    const room = ids.get("needs-hive");
    assert.deepEqual([room.fill, room.spans, room.grows, room.leastHigh, room.stacked, room.centred, room.clips, "high" in room], ["#0f0e0d", true, true, 0, "down", true, true, false], "it has all the room that is left, with the scene in its middle from top to bottom");
    const [scene] = room.kids;
    assert.deepEqual([scene.holds, scene.fixed, "atTop" in scene, scene.atLeft, scene.wide, scene.high, scene.clips], [true, true, false, left, wide, high, true], `${width} wide`);
    const size = high / 210;
    const [floor] = scene.kids; // With its clear edge of a pixel of the picture, which is cut off.
    assert.deepEqual([floor.file, floor.atLeft, floor.atTop, floor.wide, floor.high], ["mods/hive/pixel/panel.gif", -size, -size, 736 * size, 212 * size]);
    // The hive's lid, in its middle and near its right corner, with none beside that, and the cells.
    const pixel = pixelsIn(ids);
    assert.deepEqual([pixel(367, 65), pixel(411, 70), pixel(414, 70), combsIn(ids)], ["#fcd05a", "#d99c3a", undefined, { "-4,4": "work work - - - -" }], `at ${size}`);
    // A stuck card's cell, and its bubble's edge with the empty cell behind it beside that.
    const needy = alone.again(undefined, size);
    const [x, y] = standsAt("-4,4", 1);
    assert.deepEqual([combsIn(needy), pixelsIn(needy)(x + 5, y - 28), pixelsIn(needy)(x + 6, y - 28)], [{ "-4,4": "work stuck - - - -" }, "#d63b36", "#1d150c"], `at ${size}`);
  }
});

test("the tile Needs you is asked to be as high as the hive scene needs while that shows, and 240 while the rows do, once for each change", async () => {
  const idle = { repo: "/code/api", cards: working(1) };
  const needy = { repo: "/code/api", cards: [...working(1), card("stuck", "Stuck")] };
  for (const [width, high] of PLACED) {
    await tile(needy, {}, width);
    assert.deepEqual(asked(), [240], `with rows, ${width} wide, at first also for the layout's own height, since Herdr may have kept another`);
    const { again } = await tile(idle, {}, width);
    again();
    for (const seen of [needy, idle]) {
      world.kept["hive-seen"] = seen;
      again();
      again();
    }
    assert.deepEqual(asked(), high === 240 ? [240] : [high, 240, high], `with the scene, ${width} wide, then with rows, and with the scene again`);
  }
  const { again } = await tile(idle, {}, 300);
  for (const width of [WIDE, 1127, 1130, 1494, WIDE]) again(width);
  assert.deepEqual(asked(), [240, 264, 369, 474, 264], "as the tile gets wider and narrower");
});

test("the tile Needs you has only the dark of the scene, and asks for no height, before Herdr has said how wide it is", async () => {
  const { ids } = await tile({ repo: "/code/api", cards: [card("works", "Working")] }, {}, Infinity);
  assert.deepEqual([ids.get("needs-hive").kids, world.runs], [[], []]);
});

test("the tile Needs you has an answer that wasn't sent in place of the hive scene, also with no row", async () => {
  const { again } = await tile({ repo: "/code/api", cards: [] });
  const { tellUnsent }: any = await import("../../herdr/mods/hive/seen.js");
  tellUnsent({ q1: { title: "About asks", place: "/code/api", text: "Yes", why: "It is gone." } });
  const now = again();
  assert.deepEqual([partsOf(now), read(now.get("needs-rows")).ids.has("needs-unsent-q1")], [["needs-head", "needs-rows"], true]);
  const rows = now.get("needs-rows");
  assert.deepEqual([rows.grows, rows.leastHigh, rows.scrollsY], [true, 0, true], "and it has the rest of the room, where it scrolls");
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
/** Each row is what was read, what the head row says, what the tile says above its rows, and whether the stuck card has its row under that. With neither, the hive scene is there. */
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
  test(`the tile Needs you, with ${what}, says ${said.length > 0 ? "so" : "nothing"}, ${row ? "over the card's row" : "with no row"}, has the hive scene only with nothing to list, and has no 0 for what it doesn't know`, async () => {
    const { ids, rows, words, figures, counts, texts } = await tile(seen);
    assert.deepEqual(partsOf(ids), ["needs-head", said.length > 0 || row ? "needs-rows" : "needs-hive"]);
    assert.equal(texts.length, words("needs-head").length + words("needs-rows").length, "no text is anywhere else");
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
  assert.deepEqual(partsOf(again()), ["needs-head", "needs-hive"], "nor does the line keep the hive scene away");
  world.kept["hive-seen"] = { repo: "/code/api", cards: needy.cards };
  assert.deepEqual(over(), failed.slice(-1), "it is back with the next row");

  world.hcEnds = null;
  const from = click("no-pr");
  assert.deepEqual(over(), failed.slice(-1), "after a click whose chat hasn't started yet");
  await endReads(from);
  assert.equal(world.hcs.length, 2);
  assert.deepEqual(over(), []);
});
