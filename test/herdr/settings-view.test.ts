// Starts hive: none
// The view Settings of hive-v3 as a whole, herdr/mods/hive/settings-view.js: its
// navigation, and the one section that shows beside it. What each section holds is in
// settings.test.ts, space-tab.test.ts and factory-tile.test.ts.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { setImmediate } from "node:timers/promises";
import { THEME, context, fakeHerdr, newWorld, read, world } from "../fake-herdr.ts";

/** The sections in the order of their rows, each by its name in the ids, with what its row says. */
const SECTIONS = [["space", "Space"], ["linear", "Linear"], ["claude", "Claude"], ["notifications", "Notifications"], ["bar", "Bottom bar"], ["rented", "Rented machines"]] as const;
const NAMES = SECTIONS.map(([name]) => name);
const CHOOSE = "Choose a space in the selector to see its settings.";

const loaded = () => JSON.parse(readFileSync(path.join(import.meta.dirname, "../../herdr/layouts/hive-v3.json"), "utf8"));
/** The node `id` in `node`, or undefined. */
const find = (node: any, id: string): any => (node.id === id ? node : (node.children ?? []).map((kid: any) => find(kid, id)).find(Boolean));

/** A graph of the one step `name`. */
const one = (name: string) => ({ name, steps: [{ name, agent: "foreman", main: true, model: "opus", web: false, may: "change", card: "", gates: [] }], starts: [{ step: name }], edges: [{ from: name, to: "end" }] });
const factory = (name: string, used: boolean) => ({ name, whose: "space", folder: `/factories/${name}`, called: `the space's factory ${name}`, used, graph: one(`step-${name}`) });
const ACME = { name: "acme", folder: "/spaces/acme", label: "Space/acme", claudeMd: false, uses: "the space's factory first", factories: [factory("first", true), factory("second", false)], repos: [], designs: [{ kind: "system" }, { kind: "prototypes" }] };

/** What each script that the view reads with answers, by its name, in the order in which settings.js and then space.js start them. */
const ANSWERS: Record<string, unknown> = {
  "billing.ts": "subscription",
  "keys.ts": { linear: { set: true }, admin: { set: false }, environment: false },
  "account.ts": { folder: null, signIn: null },
  "api-key.ts": { name: "default", missing: false },
  "notify.ts": { on: [], problem: null },
  "rent-figures.ts": { figures: [], problem: null },
  "space.ts": { space: ACME },
};
const READS = Object.keys(ANSWERS).sort();

/** Answers all that was read, until nothing more is, and gives back the scripts that ran, by name, sorted. */
async function answerAll(): Promise<string[]> {
  const ran: string[] = [];
  await setImmediate();
  while (world.reads.length > 0) {
    const asked = world.asked.splice(0).map(([, [script]]: [string, string[]]) => path.basename(script!));
    ran.push(...asked);
    world.reads.splice(0).forEach((answer: (with_: object) => void, i: number) => {
      const said = ANSWERS[asked[i]!];
      answer({ code: 0, stdout: typeof said === "string" ? said : JSON.stringify(said), stderr: "" });
    });
    await setImmediate();
  }
  return ran.sort();
}

/** The part of the mod that the layout's view Settings names, and what a test does with it. */
async function part() {
  world.props = find(world.layout, "v3-settings-sections").content.props;
  const Hive = (await import("../../herdr/mods/hive/main.js")).default;
  const hive: any = new Hive();
  hive.init({}, context());
  const draw = () => read(hive.render(context())).ids;
  return {
    draw,
    section: hive.section,
    click: (name: string) => {
      const cx = context();
      draw().get(`settings-nav-${name}`).click({}, cx);
      return cx;
    },
    /** The rows of the navigation that are highlighted. */
    lit: () => NAMES.filter((name) => {
      const row = draw().get(`settings-nav-${name}`);
      assert.equal(row.color, "fill" in row ? "foreground" : "muted");
      return "fill" in row && row.fill === "selected";
    }),
    /** The sections that are drawn. */
    shown: () => NAMES.filter((name) => draw().has(name === "space" ? "settings-space-column" : `settings-${name}-tile`)),
  };
}

/** The view Settings, which shows, in a fresh world. Once the test has ended, V3 is on Overview and the section is Space again, since the mod keeps both for as long as it runs. */
async function opened(t: TestContext, more: object = {}) {
  fakeHerdr();
  (globalThis as any).window = { paint_path: () => ({ size_full: () => ({ kids: [] }) }) }; // Herdr's own, which draws a path.
  newWorld({ layout: loaded(), spaces: [{ id: "s1", name: "api", folder: "/code/api", active: true, tabs: [] }], kept: { "hive-seen": { space: "s1", label: "Space/acme", cards: [] }, "hive-teams": { s1: "LAB" } }, ...more });
  world.answer = (what: string, asked: { stack: string; child: string }) => {
    if (what === "layout.select") find(world.layout, asked.stack).active = asked.child;
  };
  const { pickV3View }: any = await import("../../herdr/mods/hive/v3-view.js");
  t.after(async () => {
    const { pickSection }: any = await import("../../herdr/mods/hive/settings-view.js");
    pickSection("space");
    pickV3View("overview");
  });
  pickV3View("settings");
  return { ...(await part()), goTo: pickV3View as (view: string) => void };
}

test("Settings has a navigation 180 wide with a row for each of the six sections, in their order, and shows Space first, with its row alone highlighted", async (t) => {
  const it = await opened(t);
  const ids = it.draw();
  const nav = ids.get("settings-nav");
  assert.deepEqual(nav.kids.map((row: any) => [row.elementId, read(row).texts.map(({ text }) => text)]), SECTIONS.map(([name, label]) => [`settings-nav-${name}`, [label]]));
  assert.deepEqual([nav.wide, nav.fixed, nav.whole, nav.stacked], [180, true, true, "down"], "as high as the view");
  const view = ids.get("settings-view");
  assert.deepEqual([view.whole, view.stacked, view.fill, view.kids[0].elementId], [true, "across", "chrome", "settings-nav"], "it is at the left");
  assert.deepEqual([it.lit(), it.shown()], [["space"], ["space"]]);
});

for (const [name, title] of SECTIONS) {
  test(`a click on ${title} in the navigation of Settings shows that section alone, as high as the view, and highlights its row alone`, async (t) => {
    const it = await opened(t);
    it.click(name === "space" ? "linear" : "space"); // So that each click changes what shows.
    assert.equal(it.click(name).notified, 1, "it is drawn again");
    assert.deepEqual([it.lit(), it.shown()], [[name], [name]]);
    const ids = it.draw();
    const [, ...beside] = ids.get("settings-view").kids;
    assert.equal(ids.has("settings-factory-column"), name === "space");
    if (name === "space") {
      assert.deepEqual(beside.map((column: any) => column.elementId), ["settings-space-column", "settings-factory-column"]);
      const [space, chart] = beside;
      assert.deepEqual([space.wide, space.fixed, space.fullHigh], [360, true, true]);
      assert.deepEqual([chart.grows, chart.leastWide, chart.fullHigh], [true, 0, true], "the chart has the rest of the width");
      assert.deepEqual(beside.map((column: any) => [column.kids.length, column.kids[0].whole, read(column).texts[0]!.text]), [[1, true, "Space"], [1, true, "Factory"]]);
      return;
    }
    assert.equal(beside.length, 1);
    assert.deepEqual([beside[0].grows, beside[0].leastWide, beside[0].fullHigh], [true, 0, true]);
    const tile = ids.get(`settings-${name}-tile`);
    assert.deepEqual([beside[0].kids.length, beside[0].kids[0].elementId, tile.whole, tile.mostWide], [1, `settings-${name}-tile`, true, 720]);
    const { edge, corner, fill, kids: [head, body, ...more] } = tile;
    assert.deepEqual([edge, corner, fill, head.kids, head.textSize, head.bold, more], ["border", 8, "background", [title], 13, true, []]);
    assert.deepEqual([body.elementId, body.scrollsY, body.grows, body.leastHigh, "mostHigh" in body], [`settings-${name}-body`, true, true, 0, false], "it scrolls by itself, and has all of the height");
  });
}

test("the section of Settings that was chosen still shows after the view was left and came back, and when the part is made anew, and Herdr isn't given it to keep", async (t) => {
  const it = await opened(t);
  world.sets = [];
  it.click("rented");
  assert.deepEqual(world.sets, [], "Herdr would keep it over a restart");
  it.goTo("overview");
  it.draw();
  it.goTo("settings");
  assert.deepEqual([it.lit(), it.shown()], [["rented"], ["rented"]]);
  const again = await part();
  assert.deepEqual([again.lit(), again.shown()], [["rented"], ["rented"]]);
});

test("a click on a factory's row in the section Space has the chart beside it draw that factory", async (t) => {
  const it = await opened(t);
  it.draw();
  await answerAll();
  const chart = () => read(it.draw().get("settings-factory-column")).texts.map(({ text }) => text);
  assert.ok(chart().includes("step-first"));
  it.draw().get("space-factory-1").click({}, context());
  assert.deepEqual([chart().includes("step-first"), chart().includes("step-second")], [false, true]);
});

test("a switch between the sections of Settings reads nothing and keeps what was typed, and when the view comes to show again, all is read once, whichever section is chosen, and the team's box has the kept team", async (t) => {
  const it = await opened(t);
  it.draw();
  assert.deepEqual(await answerAll(), READS);
  const { settings, space } = it.section;
  settings.box.set_value("ops");
  space.view.box.set_value("~/code/shop");
  const typed = () => [settings.box.value(), space.view.box.value()];
  for (const name of [...NAMES, "space"]) {
    it.click(name);
    it.draw();
    assert.deepEqual(await answerAll(), [], name);
  }
  assert.deepEqual(typed(), ["ops", "~/code/shop"]);
  it.click("linear");
  assert.equal(it.draw().get("settings-team").kids[0].box, settings.box, "the box that is drawn is the same one");

  it.goTo("overview");
  it.draw();
  assert.deepEqual(await answerAll(), [], "nothing is read while another view shows");
  it.goTo("settings");
  it.draw();
  assert.deepEqual(await answerAll(), READS, "with Linear chosen");
  assert.deepEqual(typed(), ["LAB", "~/code/shop"], "the boxes of Space keep their text");
  it.click("space");
  it.draw();
  assert.deepEqual(await answerAll(), []);

  it.goTo("overview");
  it.draw();
  it.goTo("settings");
  it.draw();
  assert.deepEqual(await answerAll(), READS, "with Space chosen");
});

test("when another space is picked while Linear shows, the hive space is read at once, and not when Space is clicked later", async (t) => {
  const it = await opened(t);
  it.click("linear");
  it.draw();
  await answerAll();
  world.spaces = [{ id: "s2", name: "web", folder: "/code/web", active: true, tabs: [] }];
  world.kept["hive-seen"] = { space: "s2", label: "Space/shop", cards: [] };
  it.draw();
  assert.deepEqual(await answerAll(), ["space.ts"]);
  it.click("space");
  it.draw();
  assert.deepEqual(await answerAll(), []);
});

test("with ALL chosen, the section Space says to choose a space in its column and in the chart's, Linear says it in place of the team's box, and the navigation is the same and takes clicks", async (t) => {
  const it = await opened(t);
  it.draw();
  await answerAll();
  const nav = () => read(it.draw().get("settings-nav")).texts;
  const before = nav();
  const { chooseAll }: any = await import("../../herdr/mods/hive/all-spaces.js");
  chooseAll();
  const says = (id: string) => read(it.draw().get(id)).texts.map(({ text }) => text);
  assert.deepEqual([says("settings-space-column"), says("settings-factory-column")], [["Space", CHOOSE], ["Factory", CHOOSE]]);
  assert.deepEqual(nav(), before);
  it.click("linear");
  assert.deepEqual([it.lit(), it.shown()], [["linear"], ["linear"]]);
  assert.deepEqual(says("settings-linear-tile").slice(0, 3), ["Linear", "Linear team", CHOOSE]);
  assert.ok(!it.draw().has("settings-team"));
  it.click("space");
  assert.deepEqual([it.lit(), it.shown()], [["space"], ["space"]]);
  assert.deepEqual(await answerAll(), [], "and no space is read");
});

test("the samples of the view Settings have the navigation with each row highlighted, and the section Space with a space and with ALL chosen", async () => {
  fakeHerdr();
  newWorld();
  const { SpaceView }: any = await import("../../herdr/mods/hive/space.js");
  const { GROUPS }: any = await import("../../herdr/mods/hive/samples.js");
  const samples = GROUPS["settings-view"](THEME, { spaceView: new SpaceView(context()) }).map((sample: any) => read(sample));
  const lit = samples.map(({ ids }: any) => NAMES.filter((name) => "fill" in ids.get(`settings-nav-${name}`)));
  const ofSpace = samples.filter(({ ids }: any) => ids.has("settings-space-column") && ids.has("settings-factory-column"));
  assert.deepEqual(NAMES.filter((name) => !lit.some((rows: string[]) => rows.length === 1 && rows[0] === name)), []);
  assert.deepEqual(ofSpace.map(({ texts }: any) => texts.filter(({ text }: any) => text === CHOOSE).length), [0, 2]);
});
