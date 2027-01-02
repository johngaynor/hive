// Starts hive: none
// Counts what each of Herdr's checks of the mod draws, with the stand-in kit. Herdr
// stops a render after 50 ms, and the workers can't run its check, so this finds
// a group that is far too big there. It doesn't show that a group fits, since some
// calls take longer than others: only test/herdr/mod-check.test.ts does, on a Mac.
// It also checks that the samples of the table of the rent levels' figures have a
// refusal and each Reset, and those of the view Routines the headings of its groups,
// which the check then draws.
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
