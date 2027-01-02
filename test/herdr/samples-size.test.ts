// Starts hive: none
// Counts what each of Herdr's checks of the mod draws, with the stand-in kit. Herdr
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

newWorld();
fakeHerdr();
// Herdr's own, which makes an element too, and is counted as one.
(globalThis as any).window = {
  paint_path: (path: object, color: string) => {
    world.elements++;
    world.calls++;
    return { size_full: () => (world.calls++, { kids: [], painted: color, path }) };
  },
};
const { IssuesSection } = await import("../../herdr/mods/hive/issues-section.js");
const { Settings } = await import("../../herdr/mods/hive/settings.js");
const { SpaceView }: any = await import("../../herdr/mods/hive/space.js"); // TypeScript takes it for space.ts, which is beside it.
const { GROUPS } = await import("../../herdr/mods/hive/samples.js");
const { combSamples }: any = await import("../../herdr/mods/hive/comb-picture.js");

type Draw = (t: object, sections: object) => any[];
const groups = Object.entries(GROUPS) as [string, Draw][];

// Each group is a check of its own in test/herdr/mod-check.test.ts, so a group added to samples.js is counted here too.
for (const [name, draw] of groups) {
  test(`the check of the samples' group ${name} draws at most ${LIMIT} builder calls`, (t) => {
    newWorld();
    const sections = { issues: new IssuesSection(context()), settings: new Settings(context()), spaceView: new SpaceView(context()) };
    newWorld(); // What the sections made in main.js's init isn't drawn by the check's render.
    draw(THEME, sections);
    const { calls, elements } = world;
    t.diagnostic(`${name}: ${calls} builder calls in ${elements} elements`);
    assert.ok(calls <= LIMIT, `${name} draws ${calls} builder calls in ${elements} elements, ${calls - LIMIT} over the ${LIMIT} that one check may draw`);
    assert.ok(calls > 0, `${name} draws nothing`);
  });
}

/** Each path that is painted in `el`, as the `box` that it is in, which is the closest element that isn't just as big as what it is in, its colour and its points. */
function piecesIn(el: any, box = el): string[] {
  return el.kids.flatMap((kid: any) => {
    if ("painted" in kid) return [JSON.stringify([box.atLeft, box.atTop, box.wide, box.high, kid.painted, kid.path.polygons])];
    return piecesIn(kid, "whole" in kid ? box : kid);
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
    // Counts, since a list of the paths would be far too long to read.
    const leftOut = [...whole].filter((piece) => !together.has(piece)).length;
    const added = [...together].filter((piece) => !whole.has(piece)).length;
    assert.deepEqual({ leftOut, added }, { leftOut: 0, added: 0 });
    for (const [i, { size }] of painted.entries()) assert.ok(size <= 0.6 * whole.size, `${comb}-${i + 1} paints ${size} of the ${whole.size} paths, more than 60%`);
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
