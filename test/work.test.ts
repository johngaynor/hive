import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { THEME, context, fakeHerdr, newWorld, read as drawn, world } from "./fake-herdr.ts";

const says = (data: unknown) => ({ code: 0, stdout: JSON.stringify(data), stderr: "" });
const READING = says({ cpu: 63, memory: 81, pressure: "warning" });

/** What Herdr is asked to do for each choice: the Vibe blocks hidden or shown, and the Work block the other way round. */
const RUNS = (choice: "vibe" | "work") => {
  const [vibe, work] = choice === "work" ? ["layout.hide", "layout.show"] : ["layout.show", "layout.hide"];
  return [...["hive-tests", "hive-services", "hive-limits", "hive-load"].map((id) => [vibe, { id }]), [work, { id: "hive-work" }]];
};
const layoutRuns = () => world.runs.filter(([what]: [string]) => what === "layout.hide" || what === "layout.show");

/** A fresh world in which the layout kept is `kept`, or none. */
async function start(kept?: string) {
  newWorld(kept === undefined ? {} : { kept: { "hive-layout": kept } });
  fakeHerdr();
  (globalThis as any).window = { paint_path: () => ({ size_full: () => ({ kids: [] }) }) }; // Herdr's own.
}

/** Which of the Layout choices the dialog fills, and the dialog's ids. */
async function marked() {
  const { Settings } = await import("../herdr/mods/hive/settings.js");
  const settings: any = new Settings(context());
  const ids = () => drawn(settings.draw(THEME)).ids;
  const filled = () => ["vibe", "work"].filter((choice) => ids().get(`settings-layout-${choice}`).fill === "selected");
  return { settings, ids, filled };
}

/** Each row is the choice clicked, from the other one. */
for (const [choice, from] of [["work", "vibe"], ["vibe", "work"]] as const) {
  test(`a click on ${choice} in the settings keeps it for this computer, hides and shows the sidebar's blocks at once, and marks it`, async () => {
    await start(from);
    const { ids, filled } = await marked();
    assert.deepEqual(filled(), [from]);
    const click = context();
    ids().get(`settings-layout-${choice}`).click({}, click);
    assert.equal(world.kept["hive-layout"], choice);
    assert.deepEqual(layoutRuns(), RUNS(choice));
    assert.ok(click.notified > 0, "the dialog is drawn again");
    assert.deepEqual(filled(), [choice]);

    world.runs = [];
    ids().get(`settings-layout-${choice}`).click({}, context());
    assert.deepEqual(layoutRuns(), [], "a click on the one that is on does nothing");
  });
}

/** Each row is what Herdr kept over a restart, and the choice that is then on. */
for (const [kept, on] of [[undefined, "vibe"], ["vibe", "vibe"], ["work", "work"]] as const) {
  test(`as Herdr starts with ${kept ?? "no layout"} kept, the word's view applies ${on}, and the settings mark it`, async () => {
    await start(kept);
    const Hive = (await import("../herdr/mods/hive/main.js")).default;
    (new Hive() as any).init({}, context());
    assert.deepEqual(layoutRuns(), RUNS(on));
    assert.deepEqual((await marked()).filled(), [on]);
  });
}

/** The scripts that the panel has asked to run, by their file's name. */
const scripts = () => world.asked.map(([, [file]]: [string, string[]]) => path.basename(file!));
const tickAll = (cx: any) => cx.timers.forEach(({ tick }: any) => tick(context()));

test("in Work, the sections it hides read nothing, and the Work block reads tests.ts and this computer, once a tick; in Vibe, the Work block reads nothing", async () => {
  await start("work");
  // TypeScript takes these for tests.ts and limits.ts, which are beside them.
  const { TestsSection }: any = await import("../herdr/mods/hive/tests.js");
  const { LimitsSection }: any = await import("../herdr/mods/hive/limits.js");
  const { MachinesGrid } = await import("../herdr/mods/hive/grid.js");
  const { WorkSection } = await import("../herdr/mods/hive/work.js");
  const hidden = [TestsSection, LimitsSection, MachinesGrid].map((Section: any) => {
    const cx = context();
    new Section(cx);
    return cx;
  });
  hidden.forEach(tickAll);
  assert.deepEqual(scripts(), [], "no tests.ts, macs.ts, limits.ts or reading.ts");

  const cx = context();
  new WorkSection(cx);
  assert.deepEqual(scripts(), ["tests.ts", "reading.ts"]);
  tickAll(cx);
  assert.deepEqual(scripts(), ["tests.ts", "reading.ts"], "not while those still run");
  world.reads.forEach((answer: any, i: number) => answer(i === 0 ? says({ dispatcher: false, waiting: 0, rows: [] }) : READING));
  await new Promise(setImmediate);
  tickAll(cx);
  hidden.forEach(tickAll);
  assert.deepEqual(scripts(), ["tests.ts", "reading.ts", "tests.ts", "reading.ts"]);

  await start("vibe");
  const vibe = context();
  new WorkSection(vibe);
  tickAll(vibe);
  assert.deepEqual(scripts(), []);
});

test("the Work block has the grid's cell for this Mac, alone at the bottom left, and is as high as that cell", async () => {
  await start("vibe");
  const { MachinesGrid } = await import("../herdr/mods/hive/grid.js");
  const { WorkSection, workHeight } = await import("../herdr/mods/hive/work.js");
  const grid: any = new MachinesGrid(context());
  world.reads.shift()(READING);
  world.asked = [];
  await new Promise(setImmediate);

  world.kept["hive-layout"] = "work";
  const work: any = new WorkSection(context());
  assert.deepEqual(scripts(), ["tests.ts", "reading.ts"]);
  world.kept["hive-seen"] = { cards: [] };
  const row = { name: "you@studio", state: "busy", text: "a-card · build", more: null, since: Date.now() - 120_000, tests: null, id: "LAB-1" };
  world.reads[0](says({ name: "you@studio", dispatcher: false, waiting: 0, rows: [row] }));
  world.reads[1](READING);
  await new Promise(setImmediate);

  /** The first cell, with every text and its colour, every fill, and its tooltip. */
  const cell = (tree: unknown) => {
    const { ids } = drawn(tree);
    const first = ids.get("machine-0");
    const { texts, fills } = drawn(first);
    return { texts, fills, tip: first.tip, more: ids.has("machine-1") };
  };
  for (const [narrow, width] of [[false, 320], [true, 44]] as const) {
    const mine = cell(work.draw(THEME, narrow, width));
    assert.deepEqual(mine, cell(grid.draw(THEME, narrow, width)));
    assert.equal(mine.more, false, "nothing beside it");
  }
  assert.deepEqual(cell(work.draw(THEME, false, 320)).texts.map(({ text }) => text), ["studio", "63%", "81%"]);
  assert.equal(cell(work.draw(THEME, false, 320)).tip, "LAB-1 · 2m");

  const resized = world.runs.filter(([what, { id }]: [string, { id: string }]) => what === "layout.resize" && id === "hive-work").map(([, { px }]: [string, { px: number }]) => px);
  assert.deepEqual(resized, [158, 44, 158]);
  const find = (node: any): any => (node.id === "hive-work" ? node : (node.children ?? []).map(find).find(Boolean));
  const block = find(JSON.parse(readFileSync(path.join(import.meta.dirname, "../herdr/layouts/hive.json"), "utf8")));
  assert.deepEqual([block.size.px, block.hidden, block.content], [workHeight(320, false), true, { mod: "hive", props: { part: "work" } }]);
});
