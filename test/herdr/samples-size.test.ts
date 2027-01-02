// Starts hive: none
// Counts what each of Herdr's checks of the mod draws, with the stand-in kit: the
// builder calls, and the points of the paths that are painted. Herdr
// stops a render after 50 ms, and the workers can't run its check, so this finds
// a group that is far too big there. It doesn't show that a group fits, since some
// calls take longer than others: only test/herdr/mod-check.test.ts does, on a Mac.
// It also checks that the samples of the table of the rent levels' figures have a
// refusal and each Reset, and those of the view Routines the headings of its groups,
// which the check then draws, and that the parts of each comb that is drawn in
// parts, each a group, still paint all of it together.
import assert from "node:assert/strict";
import { test } from "node:test";
import { THEME, context, fakeHerdr, newWorld, read, world } from "../fake-herdr.ts";

/** The most builder calls that one check may draw: about a third of what failed nearly every time. */
const LIMIT = 20_000;
/** The most points that the paths of one drawing may have together, each path counted each time it is painted. They take Herdr about 7 ms of the 50 that a drawing has. */
const MOST_POINTS = 10_000;

/** Fails when the paths that the drawing `name` paints have more points together than it may paint. */
function checkPoints(name: string, points: number): void {
  assert.ok(points <= MOST_POINTS, `${name} paints paths of ${points} points together, ${points - MOST_POINTS} over the ${MOST_POINTS} that one drawing may paint`);
}

newWorld();
fakeHerdr();
// Herdr's own, which makes an element too, and is counted as one.
(globalThis as any).window = {
  paint_path: (path: any, color: string) => {
    world.elements++;
    world.calls++;
    // Any name that isn't in the path reads as a method of the kit's.
    world.points += ("polygons" in path ? path.polygons.flat().length : 0) + ("through" in path ? path.through.length : 0);
    return { size_full: () => (world.calls++, { kids: [], painted: color, path }) };
  },
};
const { PathBuilder } = await import("gpui-kit" as string); // Only Herdr has it, so TypeScript can't find it.
const { IssuesSection } = await import("../../herdr/mods/hive/issues-section.js");
const { Settings } = await import("../../herdr/mods/hive/settings.js");
const { SpaceView }: any = await import("../../herdr/mods/hive/space.js"); // TypeScript takes it for space.ts, which is beside it.
const { GROUPS } = await import("../../herdr/mods/hive/samples.js");
const { combSamples }: any = await import("../../herdr/mods/hive/comb-picture.js");

type Draw = (t: object, sections: object) => any[];
const groups = Object.entries(GROUPS) as [string, Draw][];

// Each group is a check of its own in test/herdr/mod-check.test.ts, so a group added to samples.js is counted here too.
for (const [name, draw] of groups) {
  test(`the check of the samples' group ${name} draws at most ${LIMIT} builder calls, and paths of at most ${MOST_POINTS} points`, (t) => {
    newWorld();
    const sections = { issues: new IssuesSection(context()), settings: new Settings(context()), spaceView: new SpaceView(context()) };
    newWorld(); // What the sections made in main.js's init isn't drawn by the check's render.
    draw(THEME, sections);
    const { calls, elements, points } = world;
    t.diagnostic(`${name}: ${calls} builder calls in ${elements} elements, ${points} points`);
    assert.ok(calls <= LIMIT, `${name} draws ${calls} builder calls in ${elements} elements, ${calls - LIMIT} over the ${LIMIT} that one check may draw`);
    checkPoints(name, points);
    assert.ok(calls > 0, `${name} draws nothing`);
  });
}

/** Paints the path that `build` gives this many times, as a drawing that keeps the built path does. */
function paint(build: () => object, times: number): void {
  const path = build();
  for (let i = 0; i < times; i++) (globalThis as any).window.paint_path(path, "red").size_full();
}

const SQUARE = [["0%", "0%"], ["50%", "0%"], ["50%", "50%"], ["0%", "50%"]];
/** Each row is what gives a path its points, the path, and how many points it counts for when it is painted 3 times. */
const PAINTED: [how: string, build: () => object, points: number][] = [
  ["two add_polygon of 4 points each", () => PathBuilder.fill().add_polygon(SQUARE, true).add_polygon(SQUARE, true).build(), 24],
  ["a move_to and two line_to", () => PathBuilder.stroke(1).move_to("0%", "0%").line_to("50%", "0%").line_to("50%", "50%").build(), 9],
];
for (const [how, build, points] of PAINTED) {
  test(`a path of ${how} counts its points each of the 3 times it is painted`, () => {
    newWorld();
    paint(build, 3);
    assert.equal(world.points, points);
  });
}

test(`a drawing whose paths have ${MOST_POINTS} points together passes, and one with a point more fails, with its name, its points and how far over it is`, () => {
  newWorld();
  paint(() => PathBuilder.fill().add_polygon(Array.from({ length: 100 }, (_, i) => [`${i}%`, "0%"]), true).build(), 100);
  assert.equal(world.points, 10_000);
  checkPoints("made-up", world.points);
  paint(() => PathBuilder.stroke(1).move_to("0%", "0%").build(), 1);
  assert.throws(() => checkPoints("made-up", world.points), { message: "made-up paints paths of 10001 points together, 1 over the 10000 that one drawing may paint" });
});

/** Each row is a group with as much as a real board has: how wide its tile is, how many cards are under way and need you, how many merges have a cell, or null where some are out of view, and how far down the thumb of the comb's scrollbar is and how high, or null with none. */
const BIG: [group: string, width: number, cards: string, merges: number | null, thumb: [top: number, high: number] | null][] = [
  ["needs-wide", 1371, "60 / 6 need you", 60, null],
  ["needs-widest", 2043, "60 / 6 need you", 60, null],
  ["needs-scrolled", 1371, "150 / 10 need you", null, [26, 93]], // Halfway: 144 is the window's height.
  ["needs-most", 2043, "150 / 10 need you", 100, null],
];
/** The colours that only the cell of a merge is filled with. */
const CAPS = ["#875f00", "#af8700", "#585858"];
for (const [group, width, cards, merges, thumb] of BIG) {
  test(`the samples' group ${group} draws the tile Needs you ${width} wide with ${cards}${thumb === null ? "" : ", scrolled halfway"}`, () => {
    newWorld();
    const [sample, ...others] = groups.find(([name]) => name === group)![1](THEME, {});
    const { ids } = read(sample);
    const words = (id: string) => read(ids.get(id)).texts.map(({ text }) => text).join(" ");
    const filesIn = (el: any): any[] => el.kids.flatMap((kid: any) => (typeof kid === "string" ? [] : "file" in kid ? [kid] : filesIn(kid)));
    const capped = filesIn(ids.get("needs-comb")).filter(({ file, color }) => file === "mods/hive/comb-fill.svg" && CAPS.includes(color)).length;
    const bar = ids.get("needs-scroll-thumb");
    assert.deepEqual(
      [others, sample.wide, words("needs-figures"), words("needs-rented"), merges === null ? null : capped, bar === undefined ? null : [bar.atTop, bar.high]],
      [[], width, cards, "8 of 32 machines rented", merges, thumb],
    );
  });
}

/** Each thing that is painted in `el`, as where it and each box that it is in are, and how big, with its colour and its points or its file. */
function piecesIn(el: any, above: unknown[] = []): string[] {
  return el.kids.flatMap((kid: any) => {
    if (typeof kid === "string") return [];
    if ("painted" in kid) return [JSON.stringify([above, kid.painted, kid.path.polygons])];
    const at = [...above, [kid.atLeft, kid.atTop, kid.wide, kid.high]];
    if ("file" in kid) return [JSON.stringify([at, kid.file, kid.color])];
    if ("fill" in kid) return [JSON.stringify([at, kid.fill])];
    return piecesIn(kid, at);
  });
}

/** Each comb that is drawn in parts, with what combSamples takes for it, and how many parts it has, each a group. */
const IN_PARTS: [comb: string, asked: unknown[], parts: number][] = [
  ["comb-full", [82], 2],
  ["comb-over", [83], 2],
  ["comb-needs-full", [82, 20, [5]], 2],
  ["comb-work-full", [82, 0, [0], true], 2],
];

for (const [comb, asked, count] of IN_PARTS) {
  test(`the ${count} parts of ${comb} together paint what the whole comb does, and none of them most of it`, (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: 1_000_000_000_000 }); // The strip goes by the time.
    newWorld();
    const parts = groups.filter(([name]) => name === comb || name.startsWith(`${comb}-`));
    assert.deepEqual(parts.map(([name]) => name), Array.from({ length: count }, (_, i) => `${comb}-${i + 1}`));
    const whole = new Set<string>(combSamples(...asked).flatMap((sample: any) => piecesIn(sample)));
    assert.ok(whole.size > 0, "the whole comb has something painted");
    const painted = parts.map(([, draw]) => new Set(draw(THEME, {}).flatMap((sample) => piecesIn(sample))));
    const together = new Set(painted.flatMap((pieces) => [...pieces]));
    // Counts, since a list of the pieces would be far too long to read.
    const leftOut = [...whole].filter((piece) => !together.has(piece)).length;
    const added = [...together].filter((piece) => !whole.has(piece)).length;
    assert.deepEqual({ leftOut, added }, { leftOut: 0, added: 0 });
    for (const [i, { size }] of painted.entries()) assert.ok(size <= 0.6 * whole.size, `${comb}-${i + 1} paints ${size} of the ${whole.size} pieces, more than 60%`);
  });
}

test("the samples' group rent-table draws the table of the levels' figures with one that hive refuses, said in red", () => {
  newWorld();
  const [, draw] = groups.find(([name]) => name === "rent-table")!;
  const drawn = draw(THEME, { settings: new Settings(context()) }).map((sample) => read(sample));
  const refused = drawn.filter(({ ids, texts }) => ids.has("settings-rent-figures") && texts.some(({ text, color }) => color === "ansi1" && text.startsWith("hive rent set ")));
  assert.equal(refused.length, 1);
});

test("the samples' group rent-table draws a Reset beside each figure that is set, and beside no other, also dimmed", () => {
  newWorld();
  const [, draw] = groups.find(([name]) => name === "rent-table")!;
  const tables = draw(THEME, { settings: new Settings(context()) }).map((sample) => read(sample).ids).filter((ids) => ids.has("settings-rent-figures"));
  /** The figures that are set in each table, which are those with a tooltip. */
  const set = tables.map((ids) => [...ids].filter(([, el]) => "tip" in el).map(([id]) => id));
  assert.deepEqual(set.map((ids) => ids.length), [0, 5, 5, 5]);
  assert.deepEqual(tables.map((ids) => [...ids.keys()].filter((id) => /-reset$/.test(id))), set.map((ids) => ids.map((id) => `${id}-reset`)));
  assert.deepEqual(tables.map((ids) => ids.get("settings-rent-low-wait-reset")?.alpha), [undefined, 1, 0.5, 1]);
});

test("the samples' group dev-tile draws a row up and started by hive, up and started outside, down with a tab, down with none, and with no url", () => {
  newWorld();
  const [, draw] = groups.find(([name]) => name === "dev-tile")!;
  const states = new Set(draw(THEME, {}).flatMap((sample) => {
    const { ids } = read(sample);
    return [...ids.keys()].filter((id) => /^dev-tile-row-\d+$/.test(id)).map((id) => {
      const i = id.slice("dev-tile-row-".length);
      return `${ids.get(`dev-tile-light-${i}`)?.fill ?? "no light"}, ${read(ids.get(id)).texts.at(-1)!.text}`;
    });
  }));
  for (const state of ["ansi2, Stop", "ansi2, up", "dim, Stop", "dim, Start", "no light, Start"]) assert.ok(states.has(state), state);
});

for (const name of ["routines", "routines-across", "routines-all"]) {
  test(`the samples' group ${name} draws a heading over the routines that are inherited and one over those that the factory adds`, () => {
    newWorld();
    const [, draw] = groups.find(([group]) => group === name)!;
    const texts = draw(THEME, {}).flatMap((sample) => read(sample).texts.map(({ text }) => text));
    assert.ok(texts.some((text) => text.startsWith("Inherited from ")), "inherited");
    assert.ok(texts.includes("Added by this factory"), "added");
  });
}
