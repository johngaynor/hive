import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { THEME, context, fakeHerdr, newWorld, read as drawn, world } from "./fake-herdr.ts";

const says = (data: unknown) => ({ code: 0, stdout: JSON.stringify(data), stderr: "" });
const READING = says({ cpu: 63, memory: 81, pressure: "warning" });
const WIFI = says({ rate: 866, signal: -52 });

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

test("in Work, the sections it hides read nothing, and the Work block reads tests.ts, this computer and its Wi-Fi, once a tick and only while the window can be seen; in Vibe, the Work block reads nothing", async () => {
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
  assert.deepEqual(scripts(), ["tests.ts", "reading.ts", "wifi.ts"]);
  tickAll(cx);
  assert.deepEqual(scripts(), ["tests.ts", "reading.ts", "wifi.ts"], "not while those still run");
  world.reads.forEach((answer: any, i: number) => answer([says({ dispatcher: false, waiting: 0, rows: [] }), READING, WIFI][i]));
  await new Promise(setImmediate);
  tickAll(cx);
  hidden.forEach(tickAll);
  assert.deepEqual(scripts(), ["tests.ts", "reading.ts", "wifi.ts", "tests.ts", "reading.ts", "wifi.ts"]);

  world.reads.forEach((answer: any, i: number) => answer([says({ dispatcher: false, waiting: 0, rows: [] }), READING, WIFI][i % 3]));
  await new Promise(setImmediate);
  world.asked = [];
  world.visible = false;
  tickAll(cx);
  assert.deepEqual(scripts(), [], "nothing while the window can't be seen");

  await start("vibe");
  const vibe = context();
  new WorkSection(vibe);
  tickAll(vibe);
  assert.deepEqual(scripts(), [], "no wifi.ts, nor anything else");
});

/** Each row is how reads are paused, and how they start again. */
const PAUSES: [what: string, pause: () => void, resume: () => void][] = [
  ["the window can't be seen", () => (world.visible = false), () => (world.visible = true)],
  ["the layout is Vibe", () => (world.kept["hive-layout"] = "vibe"), () => (world.kept["hive-layout"] = "work")],
];
for (const [what, pause, resume] of PAUSES) {
  test(`after a pause in reading while ${what}, neither cell shows what it read before as the figure now`, async () => {
    await start("work");
    const { WorkSection } = await import("../herdr/mods/hive/work.js");
    const cx = context();
    const work: any = new WorkSection(cx);
    const answerAll = async () => {
      world.reads.forEach((answer: any, i: number) => answer([says({ dispatcher: false, waiting: 0, rows: [] }), READING, WIFI][i % 3]));
      await new Promise(setImmediate);
    };
    const shown = () => {
      const { ids } = drawn(work.draw(THEME, false, 320));
      return { mac: drawn(ids.get("machine-0")).texts.map(({ text }) => text).includes("63%"), wifi: drawn(ids.get("wifi")).texts.map(({ text }) => text) };
    };
    await answerAll();
    assert.deepEqual(shown(), { mac: true, wifi: ["Wi-Fi", "866 Mbps", "-52 dBm", "Link with the router"] });

    pause();
    tickAll(cx);
    resume();
    assert.deepEqual(shown(), { mac: false, wifi: ["Wi-Fi", "–", "–", "Reading"] }, "until the next read ends");
    tickAll(cx);
    await answerAll();
    assert.deepEqual(shown(), { mac: true, wifi: ["Wi-Fi", "866 Mbps", "-52 dBm", "Link with the router"] });
  });
}

const FAILS = { code: 1, stdout: "", stderr: "file:///wifi.ts:9\nError: macOS didn't say the Wi-Fi signal\n    at wifiOf\n" };
/** Each row is what wifi.ts answers, read after read, and what the Wi-Fi cell then says, from the top. */
const WIFI_STATES: [what: string, answers: object[], texts: string[]][] = [
  ["while the first read runs", [], ["Wi-Fi", "–", "–", "Reading"]],
  ["connected", [WIFI], ["Wi-Fi", "866 Mbps", "-52 dBm", "Link with the router"]],
  ["with Wi-Fi off, after it was connected", [WIFI, says({ off: true })], ["Wi-Fi", "–", "–", "Wi-Fi is off"]],
  ["with no Wi-Fi interface", [says({ none: true })], ["Wi-Fi", "–", "–", "No Wi-Fi interface"]],
  ["joined to no network", [says({ problem: "Wi-Fi is on, but joined to no network" })], ["Wi-Fi", "–", "–", "Wi-Fi is on, but joined to no network"]],
  ["when a read fails, after it was connected", [WIFI, FAILS], ["Wi-Fi", "–", "–", "macOS didn't say the Wi-Fi signal"]],
  ["when a read fails without a word", [{ code: 3, stdout: "", stderr: "" }], ["Wi-Fi", "–", "–", "node ended with 3"]],
];
for (const [what, answers, texts] of WIFI_STATES) {
  test(`the Wi-Fi cell ${what} says so, with no old figure`, async () => {
    await start("work");
    const { WorkSection } = await import("../herdr/mods/hive/work.js");
    const cx = context();
    const work: any = new WorkSection(cx);
    for (const answer of answers) {
      const at = world.asked.findLastIndex(([, [file]]: [string, string[]]) => path.basename(file!) === "wifi.ts");
      world.reads[at](answer);
      await new Promise(setImmediate);
      tickAll(cx);
    }
    const cell = drawn(work.draw(THEME, false, 320)).ids.get("wifi");
    assert.deepEqual(drawn(cell).texts.map(({ text }) => text), texts);
    assert.equal(cell.tip, texts.at(-1));
  });
}

test("the Work block has the grid's cell for this Mac at the bottom left, with the Wi-Fi cell beside it, and is as high as that cell", async () => {
  await start("vibe");
  const { MachinesGrid } = await import("../herdr/mods/hive/grid.js");
  const { WorkSection, workHeight } = await import("../herdr/mods/hive/work.js");
  const grid: any = new MachinesGrid(context());
  world.reads.shift()(READING);
  world.asked = [];
  await new Promise(setImmediate);

  world.kept["hive-layout"] = "work";
  const work: any = new WorkSection(context());
  assert.deepEqual(scripts(), ["tests.ts", "reading.ts", "wifi.ts"]);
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
    assert.equal(mine.more, false, "no other machine beside it");
  }
  assert.deepEqual(cell(work.draw(THEME, false, 320)).texts.map(({ text }) => text), ["studio", "63%", "81%"]);
  assert.equal(cell(work.draw(THEME, false, 320)).tip, "LAB-1 · 2m");

  const resized = () => world.runs.filter(([what, { id }]: [string, { id: string }]) => what === "layout.resize" && id === "hive-work").map(([, { px }]: [string, { px: number }]) => px);
  assert.deepEqual(resized(), [158, 44, 158]);

  /** The ids of the cells in the row that holds this Mac's. */
  const rowOf = (tree: unknown) => {
    const find = (node: any): any => ((node?.kids ?? []).some((kid: any) => kid?.elementId === "machine-0") ? node : (node?.kids ?? []).map(find).find(Boolean));
    return find(tree).kids.map((kid: any) => kid.elementId);
  };
  assert.deepEqual(rowOf(work.draw(THEME, false, 320)), ["machine-0", "wifi"], "the Wi-Fi cell is beside it");
  assert.deepEqual(resized(), [158, 44, 158], "and leaves the block as high as one cell");
  assert.deepEqual(rowOf(work.draw(THEME, true, 44)), ["machine-0"], "a narrow sidebar has this Mac's row alone");
  assert.equal(drawn(work.draw(THEME, true, 44)).ids.has("wifi"), false);
  const find = (node: any): any => (node.id === "hive-work" ? node : (node.children ?? []).map(find).find(Boolean));
  const block = find(JSON.parse(readFileSync(path.join(import.meta.dirname, "../herdr/layouts/hive.json"), "utf8")));
  assert.deepEqual([block.size.px, block.hidden, block.content], [workHeight(320, false), true, { mod: "hive", props: { part: "work" } }]);
});
