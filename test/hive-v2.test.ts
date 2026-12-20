import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { THEME, fakeHerdr, newWorld, read as drawn, world } from "./fake-herdr.ts";

const here = (file: string) => path.join(import.meta.dirname, "..", file);
const layoutOf = (name: string) => JSON.parse(readFileSync(here(`herdr/layouts/${name}.json`), "utf8"));
const [V2, V1] = [layoutOf("hive-v2"), layoutOf("hive")];

/** Every node of the layout, the root first. */
function nodes(node: any): any[] {
  return [node, ...(node.children ?? []).flatMap(nodes)];
}

/** The nodes that show: those under a hidden one don't. */
function shownNodes(node: any): any[] {
  return node.hidden ? [] : [node, ...(node.children ?? []).flatMap(shownNodes)];
}

const byId = (layout: any, id: string) => nodes(layout).find((node) => node.id === id);

/** The five tabs of the row, as the stack has them. */
const TABS = ["dashboard", "routines", "services-tab", "machines", "factories"];

const stack = (active: string) => ({ id: "right-body", active, children: TABS.map((id) => ({ id, type: "row", children: [] })) });

test("just herdr links both layouts into Herdr's folder, and hive-v2 is a layout with the root Herdr takes", () => {
  const recipe = readFileSync(here("justfile"), "utf8").split("\nherdr ")[1]!.split("\n\n")[0]!;
  for (const name of ["hive", "hive-v2"]) {
    assert.ok(recipe.includes(`ln -sfn "{{justfile_directory()}}/herdr/layouts/${name}.json" "{{home}}/layouts/${name}.json"`), name);
  }
  assert.equal(V2.id, "root");
});

test("hive-v2 looks as hive does, and its sidebar shows only Herdr's top, the word, the spaces and Herdr's foot, as hive has them", () => {
  for (const key of ["type", "titlebar", "traffic_lights", "theme", "colors", "background", "terminal_padding"]) assert.deepEqual(V2[key], V1[key], key);
  const sidebar = byId(V2, "sidebar");
  assert.deepEqual(byId(V2, "window").children[0], sidebar, "the sidebar is at the left");
  for (const key of ["size", "min", "max", "resizable"]) assert.deepEqual(sidebar[key], byId(V1, "sidebar")[key], key);
  const blocks = shownNodes(sidebar).filter(({ type }) => type === "block");
  assert.deepEqual(blocks.map(({ id }) => id), ["sidebar-top", "hive", "spaces", "sidebar-footer"]);
  for (const block of blocks) assert.deepEqual(block, byId(V1, block.id), block.id);
  for (const id of ["sidebar-lists", "spaces-box", "spaces-top"]) assert.deepEqual(byId(V2, id), byId(V1, id), id);

  const parts = shownNodes(V2).map(({ content }) => content?.props?.part);
  for (const part of ["tests", "services", "limits", "load", "work"]) assert.ok(!parts.includes(part), part);
  for (const id of ["hive-tests", "hive-services", "hive-limits", "hive-load", "hive-work"]) assert.equal(byId(V2, id), undefined, `${id}, which the Vibe and Work choice shows`);
});

test("the rest is one row of tabs, then a stack of the five tabs with nothing in them", () => {
  const body = byId(V2, "body");
  assert.deepEqual(byId(V2, "window").children.map(({ id }: { id: string }) => id), ["sidebar", "body"]);
  assert.equal(body.type, "column");
  const [row, views] = body.children;
  assert.deepEqual(row, { id: "views", type: "block", size: { px: 40 }, window_drag: true, content: { mod: "hive", props: { part: "views", bare: true } } });
  assert.equal(views.id, "right-body");
  assert.equal(views.type, "stack");
  assert.equal(views.active, "dashboard", "Herdr opens on it");
  assert.deepEqual(views.children.map(({ id }: { id: string }) => id), TABS);
  for (const view of views.children) {
    assert.equal(view.content, undefined, view.id);
    assert.deepEqual(view.children, [], view.id);
  }
  const all = nodes(V2);
  assert.ok(!all.some(({ content }) => content !== undefined && ("agent" in content || "tab" in content)), "no chat and no terminals");
  for (const id of ["agents", "chat", "main"]) assert.equal(byId(V2, id), undefined, id);
});

test("the sections that keep the counts and the line of bees read in hidden blocks, which the Vibe and Work choice doesn't touch", () => {
  for (const part of ["tests", "work", "machines"]) {
    const block = byId(V2, `v2-${part}`);
    assert.equal(block.hidden, true, part);
    assert.deepEqual(block.content, { mod: "hive", props: { part } });
  }
  const switched = readFileSync(here("herdr/mods/hive/layout.js"), "utf8");
  for (const part of ["tests", "work", "machines"]) assert.ok(!switched.includes(`"v2-${part}"`), part);
});

test("the bare row has the five tabs with their counts and the settings at its end, and none of the other icons", async () => {
  fakeHerdr();
  newWorld({ layout: stack("dashboard"), kept: { "hive-seen": { cards: [{ asks: { key: "q1" } }, { asks: { key: "q2" } }] }, "hive-all-machines": { count: 3, level: "critical" } } });
  const { ViewsHead }: any = await import("../herdr/mods/hive/views.js");
  const { openSettings }: any = await import("../herdr/mods/hive/settings.js");
  const { texts, ids } = drawn(new ViewsHead({ bare: true }).draw(THEME));
  assert.deepEqual(texts.map(({ text }) => text), ["Dashboard", "2", "Routines", "Services", "Machines", "3", "Factories"]);
  assert.deepEqual([...ids.keys()].filter((id) => typeof id === "string"), [...TABS.map((tab) => `view-${tab}`), "view-settings"]);
  assert.equal(ids.get("view-settings").tip, "Settings");
  assert.equal(ids.get("view-settings").click, openSettings);
});

for (const tab of TABS.slice(1)) {
  test(`in hive-v2, a click on ${tab} asks Herdr to show it, and the row then marks it`, async () => {
    fakeHerdr();
    newWorld({ layout: stack("dashboard") });
    const { ViewsHead }: any = await import("../herdr/mods/hive/views.js");
    const draw = () => drawn(new ViewsHead({ bare: true }).draw(THEME)).ids;
    draw().get(`view-${tab}`).click();
    assert.deepEqual(world.runs, [["layout.select", { stack: "right-body", child: tab }]]);
    world.layout = stack(tab);
    const ids = draw();
    assert.deepEqual(TABS.filter((each) => ids.get(`view-${each}`).edge === "foreground"), [tab]);
  });
}

test("in hive-v2, which has no pixel hive and no terminals, a click on the word asks Herdr for nothing", async () => {
  fakeHerdr();
  newWorld({ layout: stack("dashboard") });
  const { togglePixel }: any = await import("../herdr/mods/hive/pixel.js");
  const { show }: any = await import("../herdr/mods/hive/views.js");
  togglePixel();
  show("work");
  assert.deepEqual(world.runs, []);
});

test("in hive-v2, applying the Work choice asks Herdr to select no terminals, which its stack lacks", async () => {
  fakeHerdr();
  newWorld({ layout: stack("dashboard"), kept: { "hive-layout": "work" } });
  const { applyLayout }: any = await import("../herdr/mods/hive/layout.js");
  applyLayout();
  assert.deepEqual(world.runs.filter(([what]: [string]) => what === "layout.select"), []);
});

test("in hive-v2 the Work choice changes nothing: the row keeps its five tabs, and a click on one still asks Herdr to show it", async () => {
  fakeHerdr();
  newWorld({ layout: stack("dashboard"), kept: { "hive-layout": "work" } });
  const { ViewsHead }: any = await import("../herdr/mods/hive/views.js");
  const { ids } = drawn(new ViewsHead({ bare: true }).draw(THEME));
  assert.deepEqual([...ids.keys()].filter((id) => typeof id === "string"), [...TABS.map((tab) => `view-${tab}`), "view-settings"]);
  ids.get("view-routines").click();
  assert.deepEqual(world.runs, [["layout.select", { stack: "right-body", child: "routines" }]]);
});
