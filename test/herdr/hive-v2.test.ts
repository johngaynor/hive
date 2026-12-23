import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { THEME, context, fakeHerdr, newWorld, read as drawn, world } from "../fake-herdr.ts";

const here = (file: string) => path.join(import.meta.dirname, "../..", file);
const layoutOf = (name: string) => JSON.parse(readFileSync(here(`herdr/layouts/${name}.json`), "utf8"));

/** Every node of the layout, the root first. */
function nodes(node: any): any[] {
  return [node, ...(node.children ?? []).flatMap(nodes)];
}

const byId = (layout: any, id: string) => nodes(layout).find((node) => node.id === id);

test("just herdr links the three layouts into Herdr's folder, and hive-v2 is a layout with the root Herdr takes", () => {
  const recipe = readFileSync(here("justfile"), "utf8").split("\nherdr ")[1]!.split("\n\n")[0]!;
  for (const name of ["hive", "hive-v2", "hive-v3"]) {
    assert.ok(recipe.includes(`ln -sfn "{{justfile_directory()}}/herdr/layouts/${name}.json" "{{home}}/layouts/${name}.json"`), name);
  }
  assert.equal(layoutOf("hive-v2").id, "root");
});

test("in hive, the body has Chat alone in the middle, then the right side, and at the far right a column of its own with Agents over the section of the issues, and a divider between the two", () => {
  const { children } = byId(layoutOf("hive"), "body");
  assert.deepEqual(children.map(({ id, size, min, resizable }: any) => [id, size, min, resizable]), [
    ["middle", { weight: 4 }, 300, false],
    ["right", { weight: 7 }, 300, false],
    ["side", { weight: 4 }, 300, false],
  ]);
  const [middle, , side] = children;
  const gap = (id: string) => ({ id, type: "row", size: { px: 8 }, children: [] });
  const [top, body, bottom] = middle.children;
  assert.deepEqual([middle.children.length, top, bottom], [3, gap("middle-top"), gap("middle-bottom")]);
  assert.deepEqual(body.children.map(({ id }: any) => id), ["chat"]);

  const section = (part: string) => ({
    id: part,
    type: "column",
    min: 120,
    background: "background",
    corners: { radii: [11, 11, 11, 11], outside: "chrome" },
    children: [{ id: `${part}-list`, type: "block", content: { mod: "hive", props: { part } } }],
    size: { weight: 1 },
  });
  const sections = { id: "side-sections", type: "column", divider: { width: 8, color: "chrome", hover: "border", active: "border" }, children: [section("agents"), section("issues")] };
  assert.equal(side.type, "column");
  assert.deepEqual(side.children, [
    gap("side-top"),
    { id: "side-body", type: "row", resizable: false, children: [sections, gap("side-right-margin")] },
    gap("side-bottom"),
  ]);
});

test("hive-v2 is the layout hive with a hidden, empty row hive-v2 at the end of the sidebar, the middle and the side hidden and the terminals showing, and nothing else different", () => {
  const v2 = layoutOf("hive-v2");
  const sidebar = byId(v2, "sidebar");
  const mark = sidebar.children.at(-1);
  assert.deepEqual(mark, { id: "hive-v2", type: "row", size: { px: 0 }, hidden: true, children: [] });
  assert.equal(nodes(v2).filter(({ id }) => id === "hive-v2").length, 1);
  sidebar.children.pop();
  const body = byId(v2, "right-body");
  assert.equal(body.active, "work");
  for (const id of ["middle", "side"]) {
    const column = byId(v2, id);
    assert.equal(column?.hidden, true, id);
    delete column.hidden;
  }
  body.active = "dashboard";
  assert.deepEqual(v2, layoutOf("hive"));
});

for (const name of ["hive", "hive-v2"]) {
  test(`in ${name}, the sidebar has the word hive, the spaces, and the Tests, Services and Usage sections, in that order, and no grid of machines`, () => {
    const layout = layoutOf(name);
    const parts = nodes(byId(layout, "sidebar")).filter(({ type, hidden }) => type === "block" && hidden !== true).map(({ content }) => `${content.mod} ${content.props?.part ?? ""}`.trim());
    assert.deepEqual(parts, ["sheet-side top", "hive", "sheet-side spaces", "hive tests", "hive services", "hive limits", "sheet-side foot"]);
    assert.deepEqual(nodes(layout).filter(({ id, content }) => id === "hive-load" || content?.props?.part === "load"), []);
  });
}

/** Each row is the layout on, and whether hive takes it for hive-v2. */
for (const [name, v2] of [["hive-v2", true], ["hive", false], [null, false]] as const) {
  test(`with ${name ?? "no layout"} on, isV2() is ${v2}`, async () => {
    fakeHerdr();
    newWorld({ layout: name === null ? null : layoutOf(name) });
    const { isV2 }: any = await import("../../herdr/mods/hive/layout.js");
    assert.equal(isV2(), v2);
  });
}

/** The buttons of the four layouts, just left of the gear. */
const BUTTONS = ["view-layout-vibe", "view-layout-work", "view-layout-v2", "view-layout-v3"];

/** Each row is what is kept of the Vibe or Work choice. */
for (const kept of [{}, { "hive-layout": "work" }]) {
  test(`in hive-v2, with ${JSON.stringify(kept)} kept, the row of tabs is Work's, with V2 lit and the gear that opens the dialog`, async () => {
    fakeHerdr();
    newWorld({ layout: layoutOf("hive-v2"), kept: { ...kept, "hive-seen": { cards: [{ asks: { key: "q1" } }, { asks: { key: "q2" } }] }, "hive-all-machines": { count: 3, level: "critical" } } });
    const { ViewsHead }: any = await import("../../herdr/mods/hive/views.js");
    const { openSettings }: any = await import("../../herdr/mods/hive/settings.js");
    const { texts, ids } = drawn(new ViewsHead().draw(THEME));
    assert.deepEqual(texts.map(({ text }) => text), ["Terminal", "Vibe", "Work", "V2", "V3"]);
    assert.deepEqual([...ids.keys()].filter((id) => typeof id === "string"), ["view-terminal", ...BUTTONS, "view-settings"]);
    assert.deepEqual(BUTTONS.filter((id) => ids.get(id).fill === "selected"), ["view-layout-v2"]);
    assert.equal(ids.get("view-settings").click, openSettings);
    await ids.get("view-layout-v2").click({}, context());
    ids.get("view-terminal").click();
    assert.deepEqual(world.runs, [], "a click on the lit V2, or on Terminal, asks Herdr for nothing");
  });
}

/** What Herdr is asked to do in hive-v2: show Vibe's sidebar, hide the middle, the side and the Work block, and show the terminals. */
const V2_RUNS = [
  ...["hive-tests", "hive-services", "hive-limits"].map((id) => ["layout.show", { id }]),
  ["layout.hide", { id: "middle" }],
  ["layout.hide", { id: "side" }],
  ["layout.hide", { id: "hive-work" }],
  ["layout.select", { stack: "right-body", child: "work" }],
];
/** Those of the bar's block, which bar.test.ts checks, are left out. */
const layoutRuns = () => world.runs.filter(([what, asked]: [string, { id?: string }]) => what.startsWith("layout.") && asked?.id !== "hive-bar");

/** A fresh world in hive-v2, in which `kept` is the choice kept. */
function startV2(kept: string, more: object = {}) {
  fakeHerdr();
  newWorld({ layout: layoutOf("hive-v2"), kept: { "hive-layout": kept }, ...more });
  (globalThis as any).window = { paint_path: () => ({ size_full: () => ({ kids: [] }) }) }; // Herdr's own.
}

/** Each row is the choice kept while hive-v2 is on. */
for (const kept of ["vibe", "work"]) {
  test(`in hive-v2, with ${kept} kept, applying the layout shows Vibe's sidebar and the terminals, hides the middle and the side, and keeps ${kept}`, async () => {
    startV2(kept);
    const { applyLayout, isWork }: any = await import("../../herdr/mods/hive/layout.js");
    assert.equal(isWork(), false, "the sidebar isn't Work's");
    applyLayout();
    assert.deepEqual(layoutRuns(), V2_RUNS);
    assert.equal(world.kept["hive-layout"], kept);
  });

  test(`as Herdr starts in hive-v2 with ${kept} kept, the word's view applies V2`, async () => {
    startV2(kept, { spaces: [{ id: `start-${kept}`, name: "api", active: true, tabs: [{ id: "t1", name: "Terminal", active: true }] }] });
    const Hive = (await import("../../herdr/mods/hive/main.js")).default;
    (new Hive() as any).init({}, context());
    assert.deepEqual(layoutRuns(), V2_RUNS);
    assert.equal(world.kept["hive-layout"], kept);
  });
}

/** Each row is something that would show another view than the terminals, which V2 keeps from doing so, as Work does. */
const SWITCHES: [what: string, does: () => Promise<void>][] = [
  ["a click on the word hive", async () => (await import("../../herdr/mods/hive/pixel.js")).togglePixel()],
  ["openDashboard", async () => (await import("../../herdr/mods/hive/dashboard.js")).openDashboard("/code/x")],
  ["the Tests icon's view", async () => (await import("../../herdr/mods/hive/views.js")).show("runs")],
  ["the Routines tab's view", async () => (await import("../../herdr/mods/hive/views.js")).show("routines")],
];
for (const kept of ["vibe", "work"]) {
  for (const [what, does] of SWITCHES) {
    test(`in hive-v2, with ${kept} kept, ${what} leaves the terminals showing`, async () => {
      startV2(kept);
      await does();
      assert.deepEqual(world.runs.filter(([what]: [string]) => what === "layout.select"), []);
    });
  }
}

/** What Herdr was asked to do for the Terminal tab: open it, and split its panes. */
const terminalRuns = () => world.runs.filter(([what]: [string]) => what === "tab.new" || what === "pane.split");
/** Herdr, which answers every `run` with null, and says of the new tab and panes only in `spaces()` and `panes()`, as in work.test.ts. */
const PANES = (what: string, asked: { name?: string; space?: string; pane?: string | null }) => {
  if (what === "tab.new") {
    const tab = `${asked.space}-terminal`;
    world.spaces.find(({ id }: { id: string }) => id === asked.space).tabs.push({ id: tab, name: asked.name, active: true });
    world.panes.push({ pane: `${asked.space}-p1`, tab });
  } else if (what === "pane.split") {
    const { tab } = world.panes.find(({ pane }: { pane: string }) => pane === asked.pane) ?? world.panes.at(-1);
    const space = tab.slice(0, -"-terminal".length);
    world.panes.push({ pane: `${space}-p${world.panes.filter((pane: { tab: string }) => pane.tab === tab).length + 1}`, tab });
  } else if (what === "layout.switch") world.layout = layoutOf("hive-v2");
  return null;
};
/** What opens the Terminal tab in `space`, in `folder`: the first pane split to the right, then it and the right one each split down. */
const FOUR = (space: string, folder: string) => [
  ["tab.new", { name: "Terminal", space, folder }],
  ["pane.split", { pane: `${space}-p1`, direction: "right" }],
  ["pane.split", { pane: `${space}-p1`, direction: "down" }],
  ["pane.split", { pane: `${space}-p2`, direction: "down" }],
];
const settle = () => new Promise(setImmediate);

/** Each row is how V2 comes to show the space, the tabs that the space has, and whether the four shells then open in it. */
for (const [how, tabs, opens] of [
  ["Herdr starts in hive-v2", [], true],
  ["V2 is clicked in hive's Vibe", [], true],
  ["Herdr starts in hive-v2", [{ id: "t1", name: "Terminal", active: true }], false],
] as const) {
  test(`when ${how} in a space with ${tabs.length === 0 ? "no tabs" : "a tab named Terminal"}, V2 ${opens ? "opens the tab of four shells there, once" : "opens no Terminal tab"}`, async () => {
    const id = `${how.startsWith("Herdr") ? "start" : "click"}-${tabs.length}`;
    startV2("vibe", { spaces: [{ id, name: "api", folder: "/code/api", active: true, tabs: [...tabs] }] });
    world.answer = PANES;
    const Hive = (await import("../../herdr/mods/hive/main.js")).default;
    const hive: any = new Hive();
    const cx = context();
    if (how.startsWith("Herdr")) hive.init({}, cx);
    else {
      world.layout = layoutOf("hive");
      hive.init({}, cx);
      await settle();
      assert.deepEqual(terminalRuns(), [], "none in Vibe");
      const { ViewsHead }: any = await import("../../herdr/mods/hive/views.js");
      await drawn(new ViewsHead().draw(THEME)).ids.get("view-layout-v2").click({}, context());
    }
    await settle();
    const opened = opens ? FOUR(id, "/code/api") : [];
    assert.deepEqual(terminalRuns(), opened);
    hive.look(cx);
    await settle();
    assert.deepEqual(terminalRuns(), opened, "not again at the next look");
  });
}

/** The scripts that the panel has asked to run, by their file's name, with what they were asked beside it. */
const scripts = () => world.asked.map(([, [file, ...args]]: [string, string[]]) => [path.basename(file!), ...args].join(" "));

/** Each row is the choice kept while hive-v2 is on. */
for (const kept of ["vibe", "work"]) {
  test(`in hive-v2, with ${kept} kept, the sidebar's Tests and Usage sections read as in Vibe, and the Work block reads nothing`, async () => {
    startV2(kept);
    // TypeScript takes these for tests.ts and limits.ts, which are beside them.
    const { TestsSection }: any = await import("../../herdr/mods/hive/tests.js");
    const { LimitsSection }: any = await import("../../herdr/mods/hive/limits.js");
    const { WorkSection } = await import("../../herdr/mods/hive/work.js");
    new WorkSection(context());
    assert.deepEqual(scripts(), [], "the Work block reads nothing");
    for (const Section of [TestsSection, LimitsSection]) new Section(context());
    assert.deepEqual(scripts(), ["tests.ts", "limits.ts", "spend.ts"], "neither reads how busy a machine is");
  });
}

/** Each row is the choice clicked in hive-v2's row, with the other one kept, and what Herdr is then asked to hide, show and select, as setLayout does. */
const VIBE_BLOCKS = ["hive-tests", "hive-services", "hive-limits", "middle", "side"];
for (const [choice, kept, runs] of [
  ["work", "vibe", [...VIBE_BLOCKS.map((id) => ["layout.hide", { id }]), ["layout.show", { id: "hive-work" }], ["layout.select", { stack: "right-body", child: "work" }]]],
  ["vibe", "work", [...VIBE_BLOCKS.map((id) => ["layout.show", { id }]), ["layout.hide", { id: "hive-work" }]]],
] as const) {
  test(`in hive-v2, a click on ${choice} keeps it, has Herdr switch to the layout hive, then applies ${choice} there`, async () => {
    fakeHerdr();
    newWorld({ layout: layoutOf("hive-v2"), kept: { "hive-layout": kept } });
    world.answer = (what: string) => {
      if (what === "layout.switch") world.layout = layoutOf("hive");
    };
    const { ViewsHead }: any = await import("../../herdr/mods/hive/views.js");
    await drawn(new ViewsHead().draw(THEME)).ids.get(`view-layout-${choice}`).click({}, context());
    const asked = world.runs.filter(([what, args]: [string, { id?: string }]) => what.startsWith("layout.") && args?.id !== "hive-bar");
    assert.deepEqual(asked, [["layout.switch", { name: "hive" }], ...runs]);
    assert.equal(world.kept["hive-layout"], choice);
  });
}
