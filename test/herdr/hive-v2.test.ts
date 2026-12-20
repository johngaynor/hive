import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { THEME, context, fakeHerdr, newWorld, read as drawn, world } from "../fake-herdr.ts";

const here = (file: string) => path.join(import.meta.dirname, "../..", file);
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

/** The six tabs of the row, as the stack has them. */
const TABS = ["dashboard", "routines", "services-tab", "machines", "factories", "settings"];

/** The id of each tab in the row: the gear has `view-settings`, so the Settings tab is `view-settings-tab`. */
const tabId = (tab: string) => (tab === "settings" ? "view-settings-tab" : `view-${tab}`);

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

test("the rest is one row of tabs, then a stack of the six tabs: five with nothing in them, and the settings as a page", () => {
  const body = byId(V2, "body");
  assert.deepEqual(byId(V2, "window").children.map(({ id }: { id: string }) => id), ["sidebar", "body"]);
  assert.equal(body.type, "column");
  const [row, views] = body.children;
  assert.deepEqual(row, { id: "views", type: "block", size: { px: 40 }, window_drag: true, content: { mod: "hive", props: { part: "views", bare: true } } });
  assert.equal(views.id, "right-body");
  assert.equal(views.type, "stack");
  assert.equal(views.active, "dashboard", "Herdr opens on it");
  assert.deepEqual(views.children.map(({ id }: { id: string }) => id), TABS);
  for (const view of views.children.slice(0, 5)) {
    assert.equal(view.content, undefined, view.id);
    assert.deepEqual(view.children, [], view.id);
  }
  assert.deepEqual(views.children[5], { id: "settings", type: "block", background: "background", content: { mod: "hive", props: { part: "settings", page: true } } });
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

/** The buttons of the three layouts, just left of the gear. */
const BUTTONS = ["view-layout-vibe", "view-layout-work", "view-layout-v2"];

test("the bare row has the six tabs with their counts, the layout buttons with V2 lit whichever choice is kept, and the gear at its end, which shows the Settings tab, and none of the other icons", async () => {
  fakeHerdr();
  const { ViewsHead }: any = await import("../../herdr/mods/hive/views.js");
  const { openSettings }: any = await import("../../herdr/mods/hive/settings.js");
  for (const kept of [{}, { "hive-layout": "work" }]) {
    newWorld({ layout: stack("dashboard"), kept: { ...kept, "hive-seen": { cards: [{ asks: { key: "q1" } }, { asks: { key: "q2" } }] }, "hive-all-machines": { count: 3, level: "critical" } } });
    const { texts, ids } = drawn(new ViewsHead({ bare: true }).draw(THEME));
    assert.deepEqual(texts.map(({ text }) => text), ["Dashboard", "2", "Routines", "Services", "Machines", "3", "Factories", "Settings", "Vibe", "Work", "V2"]);
    assert.deepEqual([...ids.keys()].filter((id) => typeof id === "string"), [...TABS.map(tabId), ...BUTTONS, "view-settings"]);
    assert.deepEqual(BUTTONS.filter((id) => ids.get(id).fill === "selected"), ["view-layout-v2"], JSON.stringify(kept));
    assert.deepEqual(BUTTONS.map((id) => ids.get(id).tip), ["Vibe", "Work", "V2"]);
    assert.equal(ids.get("view-settings").tip, "Settings");
    assert.notEqual(ids.get("view-settings").click, openSettings);
    await ids.get("view-layout-v2").click({}, context());
    assert.deepEqual(world.runs, [], "a click on the lit V2 asks Herdr for nothing");
    ids.get("view-settings").click();
    assert.deepEqual(world.runs, [["layout.select", { stack: "right-body", child: "settings" }]]);
  }
});

/** Each row is the choice clicked in hive-v2's row, with the other one kept, and what Herdr is then asked to hide, show and select, as setLayout does. */
const BLOCKS = ["hive-tests", "hive-services", "hive-limits", "hive-load", "middle"];
for (const [choice, kept, runs] of [
  ["work", "vibe", [...BLOCKS.map((id) => ["layout.hide", { id }]), ["layout.show", { id: "hive-work" }], ["layout.select", { stack: "right-body", child: "work" }]]],
  ["vibe", "work", [...BLOCKS.map((id) => ["layout.show", { id }]), ["layout.hide", { id: "hive-work" }]]],
] as const) {
  test(`in hive-v2, a click on ${choice} keeps it, has Herdr switch to the layout hive, then applies ${choice} there`, async () => {
    fakeHerdr();
    newWorld({ layout: stack("dashboard"), kept: { "hive-layout": kept } });
    world.answer = (what: string) => {
      if (what === "layout.switch") world.layout = null; // hive is on.
    };
    const { ViewsHead }: any = await import("../../herdr/mods/hive/views.js");
    await drawn(new ViewsHead({ bare: true }).draw(THEME)).ids.get(`view-layout-${choice}`).click({}, context());
    const asked = world.runs.filter(([what, args]: [string, { id?: string }]) => what.startsWith("layout.") && args?.id !== "hive-bar");
    assert.deepEqual(asked, [["layout.switch", { name: "hive" }], ...runs]);
    assert.equal(world.kept["hive-layout"], choice);
  });
}

test("in hive, in Vibe and in Work, the row has no Settings tab, and the gear opens the dialog", async () => {
  fakeHerdr();
  const { ViewsHead }: any = await import("../../herdr/mods/hive/views.js");
  const { openSettings }: any = await import("../../herdr/mods/hive/settings.js");
  for (const kept of [{}, { "hive-layout": "work" }]) {
    newWorld({ layout: null, kept });
    const { texts, ids } = drawn(new ViewsHead().draw(THEME));
    assert.ok(!ids.has("view-settings-tab"), JSON.stringify(kept));
    assert.ok(!texts.some(({ text }) => text === "Settings"), JSON.stringify(kept));
    assert.equal(ids.get("view-settings").click, openSettings, JSON.stringify(kept));
  }
});

for (const tab of TABS.slice(1)) {
  test(`in hive-v2, a click on ${tab} asks Herdr to show it, and the row then marks it`, async () => {
    fakeHerdr();
    newWorld({ layout: stack("dashboard") });
    const { ViewsHead }: any = await import("../../herdr/mods/hive/views.js");
    const draw = () => drawn(new ViewsHead({ bare: true }).draw(THEME)).ids;
    draw().get(tabId(tab)).click();
    assert.deepEqual(world.runs, [["layout.select", { stack: "right-body", child: tab }]]);
    world.layout = stack(tab);
    const ids = draw();
    assert.deepEqual(TABS.filter((each) => ids.get(tabId(each)).edge === "foreground"), [tab]);
  });
}

/** The scripts that the settings read when they open, and when the page shows again. */
const READS = ["billing.ts", "keys.ts", "account.ts", "api-key.ts", "notify.ts"].map((script) => ["node", [`/home/herdr/mods/hive/${script}`]]);

test("the Settings page draws every section the dialog has, without the ×, and reads again each time its tab is shown", async () => {
  fakeHerdr();
  newWorld({ layout: stack("settings"), kept: { "hive-teams": { s1: "LAB", s2: "OPS" } } });
  const { Settings }: any = await import("../../herdr/mods/hive/settings.js");
  const headings = (tree: any) => drawn(tree).texts.map(({ text }) => text).filter((text) => ["Linear", "Claude", "Layout", "Bottom bar", "Notifications"].includes(text));
  const layoutIds = (tree: any) => [...drawn(tree).ids.keys()].filter((id) => typeof id === "string" && id.startsWith("settings-layout-"));
  const dialog = new Settings(context());
  const dialogDrawn = dialog.draw(THEME);
  assert.ok(drawn(dialogDrawn).ids.has("settings-close"), "the dialog has the ×");
  world.asked = [];
  world.reads = [];

  const made = context();
  const page = new Settings(made, { page: true });
  made.open = false;
  assert.deepEqual(world.asked, [], "it reads nothing until it is drawn while its tab shows");
  let last: any;
  const draw = () => {
    last = context();
    const tree = page.draw(THEME, false, 800, 600, last);
    last.open = false;
    return tree;
  };
  const first = draw();
  assert.deepEqual(world.asked.map((one: unknown[]) => one.slice(0, 2)), READS);
  world.reads[0]({ code: 0, stdout: "subscription\n", stderr: "" });
  await last.spawned[0]; // The others wait for answers that never come.
  assert.deepEqual(headings(first), headings(dialogDrawn));
  assert.deepEqual(headings(first), ["Linear", "Claude", "Bottom bar", "Notifications"]);
  assert.deepEqual(layoutIds(dialogDrawn), [], "the dialog has no choice of layout");
  assert.deepEqual(layoutIds(first), [], "the page has no choice of layout");
  assert.ok(!drawn(first).ids.has("settings-close"), "the page has no ×");
  assert.equal(page.box.value(), "LAB");

  draw();
  assert.equal(world.asked.length, 5, "drawn again while it shows, it reads nothing more");

  const click = context();
  drawn(draw()).ids.get("settings-billing-api").click({}, click);
  click.open = false;
  assert.deepEqual(world.asked.slice(5).map((one: unknown[]) => one.slice(0, 2)), [["node", ["/home/herdr/mods/hive/billing.ts", "api"]]], "a click on API sets it, as in the dialog");

  world.layout = stack("dashboard");
  draw();
  world.layout = stack("settings");
  world.asked = [];
  draw();
  assert.deepEqual(world.asked.map((one: unknown[]) => one.slice(0, 2)), READS, "shown again, it reads again");

  world.spaces = [{ id: "s1", name: "api", active: false, tabs: [] }, { id: "s2", name: "ops", active: true, tabs: [] }];
  draw();
  assert.equal(page.box.value(), "OPS", "the team box follows the space that is active now");
});

test("in hive-v2, which has no pixel hive and no terminals, a click on the word asks Herdr for nothing", async () => {
  fakeHerdr();
  newWorld({ layout: stack("dashboard") });
  const { togglePixel }: any = await import("../../herdr/mods/hive/pixel.js");
  const { show }: any = await import("../../herdr/mods/hive/views.js");
  togglePixel();
  show("work");
  assert.deepEqual(world.runs, []);
});

test("in hive-v2, applying the Work choice asks Herdr to select no terminals, which its stack lacks", async () => {
  fakeHerdr();
  newWorld({ layout: stack("dashboard"), kept: { "hive-layout": "work" } });
  const { applyLayout }: any = await import("../../herdr/mods/hive/layout.js");
  applyLayout();
  assert.deepEqual(world.runs.filter(([what]: [string]) => what === "layout.select"), []);
});

test("in hive-v2 the Work choice changes nothing: the row keeps its six tabs, and a click on one still asks Herdr to show it", async () => {
  fakeHerdr();
  newWorld({ layout: stack("dashboard"), kept: { "hive-layout": "work" } });
  const { ViewsHead }: any = await import("../../herdr/mods/hive/views.js");
  const { ids } = drawn(new ViewsHead({ bare: true }).draw(THEME));
  assert.deepEqual([...ids.keys()].filter((id) => typeof id === "string"), [...TABS.map(tabId), ...BUTTONS, "view-settings"]);
  ids.get("view-routines").click();
  assert.deepEqual(world.runs, [["layout.select", { stack: "right-body", child: "routines" }]]);
});
