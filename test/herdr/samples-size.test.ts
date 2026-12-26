// Starts hive: none
// Counts what each of Herdr's checks of the mod draws, with the stand-in kit. Herdr
// stops a render after 50 ms, and the workers can't run its check, so this finds
// a group that is far too big there. It doesn't show that a group fits, since some
// calls take longer than others: only test/herdr/mod-check.test.ts does, on a Mac.
// It also checks that the samples of the hive scene, which are in many small groups
// for that reason, still have all of each scene, that those of the table of the rent
// levels' figures have a refusal and each Reset, and that those of the tile Test
// balance have each state of hive rent shards, which the check then draws.
import assert from "node:assert/strict";
import { test } from "node:test";
import { cloudsOf, combsOf } from "../../herdr/mods/hive/combs.js";
import { CLOUDS, Moving, risen } from "../../herdr/mods/hive/moving.js";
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
const { SAMPLED, paintScene }: any = await import("../../herdr/mods/hive/hive-scene.js");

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

test("the samples' group balance-shards draws the tile Test balance with hive rent shards off, at a number, at one for a while, with why it can't be read and with why a pick wasn't saved, and in a narrow tile", () => {
  newWorld();
  const [, draw] = groups.find(([name]) => name === "balance-shards")!;
  const drawn = draw(THEME, {}).map((sample) => {
    const { ids } = read(sample);
    const [number, caption, side] = ["shards-number", "shards-caption", "side"].map((end) => ids.get(`${sample.elementId}-tile-${end}`));
    const [said] = caption === undefined ? [] : read(caption).texts;
    return [sample.wide, side === undefined ? "beside" : "under", read(number).texts.map(({ text }) => text).join(" "), said === undefined ? null : [said.text.replace(/\d\d:\d\d$/, "<HH:MM>").replace(/ (from|to) \/.*$/, ""), said.color]];
  });
  const [forAWhile, unread, unsaved] = [["until <HH:MM>", "dim"], ["What hive rent shards is set to can't be read", "ansi1"], ["What hive rent shards is to be set to can't be saved", "ansi1"]];
  assert.deepEqual(drawn, [
    [480, "beside", "Off", null],
    [480, "beside", "12", null],
    [480, "beside", "12", forAWhile],
    [480, "beside", "–", unread],
    [400, "under", "12", forAWhile],
    [400, "under", "–", unread],
    [480, "beside", "12", unsaved],
    [400, "under", "12", unsaved],
  ]);
});

const STATUSES = ["Asking", "Stuck", "See PR", "No PR", "Working", "On PR", "Finished"];
/** The combs of this many cards, which have every status in turn, or all the one that is given. */
const cards = (count: number, status?: string) => combsOf(Array.from({ length: count }, (_, i) => ({ folder: `/code/${i}`, status: status ?? STATUSES[i % STATUSES.length] })), {}).combs;
/** The combs of this many rented machines, of which every other one runs tests. */
const machines = (count: number) => cloudsOf(Array.from({ length: count }, (_, i) => ({ name: `rent-${i + 1}`, state: i % 2 ? "idle" : "busy", isRented: true }))).combs;

/** What there is of combs at SAMPLED, once `before` was there at `first` and `after` from `then` on. */
function moved(moving: Moving, before: object[], first: number, after: object[], then: number): object[] {
  moving.look(before, first);
  moving.look(after, then);
  return moving.at(SAMPLED);
}

/** Each scene that the samples have to draw, by what the id of its sample ends in, with its combs. */
const SCENES: [scene: string, combs: object[]][] = [
  ["0", risen(cards(0))],
  ["1", risen(cards(7))],
  ["2", risen(cards(48, "Working"))],
  ["3", risen(cards(60))],
  ["rising", moved(new Moving(), cards(6), 0, cards(8), SAMPLED - 0.8)],
  ["clouds-24", [...risen(cards(48)), ...risen(machines(24), CLOUDS)]],
  ["clouds-30", [...risen(cards(60)), ...risen(machines(30), CLOUDS)]],
  ["clouds-rising-0", moved(new Moving(CLOUDS), machines(1), SAMPLED - 5, machines(2), SAMPLED - 0.2)],
  ["clouds-rising-1", moved(new Moving(CLOUDS), machines(1), SAMPLED - 5, machines(2), SAMPLED - 2)],
];

/** Each path that is painted in `el`, as the `box` that it is in, which is the closest element that isn't just as big as what it is in, its colour and its points. */
function piecesIn(el: any, box = el): string[] {
  return el.kids.flatMap((kid: any) => {
    if ("painted" in kid) return [JSON.stringify([box.atLeft, box.atTop, box.wide, box.high, kid.painted, kid.path.polygons])];
    return piecesIn(kid, "whole" in kid ? box : kid);
  });
}

for (const [scene, combs] of SCENES) {
  test(`the samples of the hive scene draw all of the scene ${scene}, whole or in parts`, () => {
    newWorld();
    const id = `scene-sample-${scene}`;
    const samples = groups.filter(([name]) => name.startsWith("hive-scene")).flatMap(([, draw]) => draw(THEME, {}))
      .filter(({ elementId }) => elementId === id || elementId.startsWith(`${id}-`));
    assert.notEqual(samples.length, 0, "a group draws it");
    const drawn = new Set(samples.flatMap(piecesIn));
    const whole = new Set(piecesIn(paintScene(combs, SAMPLED, 1)));
    // Counts, since a list of the paths would be far too long to read.
    assert.equal([...whole].filter((piece) => !drawn.has(piece)).length, 0, "nothing of the scene is left out");
    assert.equal([...drawn].filter((piece) => !whole.has(piece)).length, 0, "nothing else is drawn");
    assert.ok(whole.size > 0, "the scene has something painted");
  });
}
