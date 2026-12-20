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

test("just herdr links both layouts into Herdr's folder, and hive-v2 is a layout with the root Herdr takes", () => {
  const recipe = readFileSync(here("justfile"), "utf8").split("\nherdr ")[1]!.split("\n\n")[0]!;
  for (const name of ["hive", "hive-v2"]) {
    assert.ok(recipe.includes(`ln -sfn "{{justfile_directory()}}/herdr/layouts/${name}.json" "{{home}}/layouts/${name}.json"`), name);
  }
  assert.equal(layoutOf("hive-v2").id, "root");
});

test("hive-v2 is the layout hive with one node more: a hidden, empty row hive-v2 at the end of the sidebar", () => {
  const v2 = layoutOf("hive-v2");
  const sidebar = byId(v2, "sidebar");
  const mark = sidebar.children.at(-1);
  assert.deepEqual(mark, { id: "hive-v2", type: "row", size: { px: 0 }, hidden: true, children: [] });
  assert.equal(nodes(v2).filter(({ id }) => id === "hive-v2").length, 1);
  sidebar.children.pop();
  assert.deepEqual(v2, layoutOf("hive"));
});

/** Each row is the layout on, and whether hive takes it for hive-v2. */
for (const [name, v2] of [["hive-v2", true], ["hive", false], [null, false]] as const) {
  test(`with ${name ?? "no layout"} on, isV2() is ${v2}`, async () => {
    fakeHerdr();
    newWorld({ layout: name === null ? null : layoutOf(name) });
    const { isV2 }: any = await import("../../herdr/mods/hive/layout.js");
    assert.equal(isV2(), v2);
  });
}

/** The buttons of the three layouts, just left of the icons. */
const BUTTONS = ["view-layout-vibe", "view-layout-work", "view-layout-v2"];

/** Each row is what is kept of the Vibe or Work choice. */
for (const kept of [{}, { "hive-layout": "work" }]) {
  test(`in hive-v2, with ${JSON.stringify(kept)} kept, the row of tabs is Vibe's, with V2 lit and the gear that opens the dialog`, async () => {
    fakeHerdr();
    newWorld({ layout: layoutOf("hive-v2"), kept: { ...kept, "hive-seen": { cards: [{ asks: { key: "q1" } }, { asks: { key: "q2" } }] }, "hive-all-machines": { count: 3, level: "critical" } } });
    const { ViewsHead }: any = await import("../../herdr/mods/hive/views.js");
    const { openSettings }: any = await import("../../herdr/mods/hive/settings.js");
    const { texts, ids } = drawn(new ViewsHead().draw(THEME));
    assert.deepEqual(texts.map(({ text }) => text), ["Dashboard", "2", "Routines", "Services", "Machines", "3", "Factories", "Vibe", "Work", "V2"]);
    assert.deepEqual([...ids.keys()].filter((id) => typeof id === "string"), ["view-dashboard", "view-routines", "view-services-tab", "view-machines", "view-factories", ...BUTTONS, "view-runs", "view-work", "view-pixel", "view-settings"]);
    assert.deepEqual(BUTTONS.filter((id) => ids.get(id).fill === "selected"), ["view-layout-v2"]);
    assert.equal(ids.get("view-settings").click, openSettings);
    await ids.get("view-layout-v2").click({}, context());
    assert.deepEqual(world.runs, [], "a click on the lit V2 asks Herdr for nothing");
  });
}

const VIBE_BLOCKS = ["hive-tests", "hive-services", "hive-limits", "hive-load", "middle"];

/** Each row is the choice kept while hive-v2 is on. */
for (const kept of ["vibe", "work"]) {
  test(`in hive-v2, with ${kept} kept, it works as Vibe: applying the choice shows Vibe's blocks and selects nothing, and a click on a tab shows it`, async () => {
    fakeHerdr();
    newWorld({ layout: layoutOf("hive-v2"), kept: { "hive-layout": kept } });
    const { applyLayout, isWork }: any = await import("../../herdr/mods/hive/layout.js");
    const { show }: any = await import("../../herdr/mods/hive/views.js");
    assert.equal(isWork(), false);
    applyLayout();
    assert.deepEqual(world.runs, [...VIBE_BLOCKS.map((id) => ["layout.show", { id }]), ["layout.hide", { id: "hive-work" }]]);
    world.runs = [];
    show("routines");
    assert.deepEqual(world.runs, [["layout.select", { stack: "right-body", child: "routines" }]]);
    assert.equal(world.kept["hive-layout"], kept);
  });
}

/** Each row is the choice clicked in hive-v2's row, with the other one kept, and what Herdr is then asked to hide, show and select, as setLayout does. */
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
