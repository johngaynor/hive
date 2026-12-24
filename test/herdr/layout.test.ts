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

test("just herdr links the layout hive-v3 alone into Herdr's folder, and removes the links to the two before it", () => {
  const recipe = readFileSync(here("justfile"), "utf8").split("\nherdr ")[1]!.split("\n\n")[0]!;
  const linked = [...recipe.matchAll(/ln -sfn "\{\{justfile_directory\(\)\}\}\/herdr\/layouts\/(.+)\.json" "\{\{home\}\}\/layouts\/(.+)\.json"/g)].map(([, from, to]) => [from, to]);
  assert.deepEqual(linked, [["hive-v3", "hive-v3"]]);
  const removed = [...recipe.matchAll(/rm -f "\{\{home\}\}\/layouts\/(.+)\.json"/g)].map(([, name]) => name);
  assert.deepEqual(removed, ["hive", "hive-v2"]);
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

test("in hive, the sidebar has the word hive, the spaces, and the Tests, Services and Usage sections, in that order, and no other block, not even a hidden one", () => {
  const parts = nodes(byId(layoutOf("hive"), "sidebar")).filter(({ type }) => type === "block").map(({ content }) => `${content.mod} ${content.props?.part ?? ""}`.trim());
  assert.deepEqual(parts, ["sheet-side top", "hive", "sheet-side spaces", "hive tests", "hive services", "hive limits", "sheet-side foot"]);
});

test("in hive-v3, Needs you over Chat is a column of its own at the left, outside the stack of the views, two parts wide to the three of the stack's side, and Flow is 400 wide", () => {
  const v3 = layoutOf("hive-v3");
  const [left, right, ...more] = byId(v3, "v3-columns").children;
  assert.deepEqual([left.id, left.size, right.id, right.size, more], ["v3-left", { weight: 2 }, "v3-right", { weight: 3 }, []]);
  assert.equal(byId(v3, "v3-columns").divider.width, 6);
  assert.deepEqual(left.children.map(({ id }: any) => id), ["v3-needs", "chat"]);
  const views = byId(right, "v3-views");
  assert.deepEqual(views.children.map(({ id }: any) => id), ["v3-overview", "v3-cards", "v3-compute", "v3-settings", "v3-routines"]);
  const inViews = new Set(nodes(views).map(({ id }) => id));
  assert.deepEqual(nodes(left).map(({ id }) => id).filter((id) => inViews.has(id)), [], "so a switch of view leaves it as it is");
  assert.deepEqual(byId(views, "v3-flow").size, { px: 400 });
});

/** The layout buttons of a row, one for each layout. */
const BUTTONS = ["view-layout-vibe", "view-layout-v3"];
/** What has Herdr show the blocks that the layout choice Work, which hive once had, hid. */
const SHOWN_AGAIN = ["hive-tests", "hive-services", "hive-limits", "middle", "side"].map((id) => ["layout.show", { id }]);

/** Each row is the layout choice that Herdr kept over a restart, and what the word's view then asks Herdr to do with the blocks. */
for (const [kept, runs] of [[undefined, []], ["vibe", []], ["work", SHOWN_AGAIN]] as const) {
  test(`as Herdr starts in hive with ${kept ?? "no layout"} kept, Vibe is on and lit, of the choices Vibe and V3, and ${runs.length === 0 ? "no block is shown or hidden" : "the blocks that were hidden show again, once"}`, async () => {
    fakeHerdr();
    newWorld({ layout: layoutOf("hive"), kept: kept === undefined ? {} : { "hive-layout": kept } });
    const { CHOICES, layoutOn }: any = await import("../../herdr/mods/hive/layout.js");
    const { ViewsHead }: any = await import("../../herdr/mods/hive/views.js");
    const Hive = (await import("../../herdr/mods/hive/main.js")).default;
    /** Those of the bar's block, which bar.test.ts checks, are left out. */
    const layoutRuns = () => world.runs.filter(([, asked]: [string, { id?: string }]) => asked?.id !== "hive-bar");
    assert.deepEqual(CHOICES, { vibe: "Vibe", v3: "V3" });
    assert.equal(layoutOn(), "vibe");
    (new Hive() as any).init({}, context());
    assert.deepEqual(layoutRuns(), runs);
    assert.equal(layoutOn(), "vibe");
    const { ids } = drawn(new ViewsHead().draw(THEME));
    assert.deepEqual([...ids.keys()].filter((id) => typeof id === "string" && id.startsWith("view-layout-")), BUTTONS);
    const looks = BUTTONS.map((id) => ids.get(id)).map((button) => [button.tip, button.color, "fill" in button && button.fill]);
    assert.deepEqual(looks, [["Vibe", "foreground", "selected"], ["V3", "muted", false]]);
    ids.get("view-layout-vibe").click({}, context());
    (new Hive() as any).init({}, context());
    assert.deepEqual(layoutRuns(), runs, "neither a click on the lit one nor the next start asks for more");
  });
}

test("a click on the gear in Vibe, whose tip is Settings, has Herdr switch to V3 with the Settings view showing, and opens no dialog", async (t) => {
  fakeHerdr();
  newWorld({ layout: layoutOf("hive") });
  world.answer = (what: string, asked: { name: string; stack: string; child: string }) => {
    if (what === "layout.switch") world.layout = layoutOf(asked.name);
    if (what === "layout.select") byId(world.layout, asked.stack).active = asked.child;
  };
  const { ViewsHead }: any = await import("../../herdr/mods/hive/views.js");
  const row = () => drawn(new ViewsHead().draw(THEME)).ids;
  t.after(() => row().get("v3-view-overview").click({}, context())); // The mod keeps the choice for as long as it runs, so for the next test too.
  const gear = row().get("view-settings");
  assert.equal(gear.tip, "Settings");
  await gear.click({}, context());
  row(); // As V3 comes on.
  assert.deepEqual(world.runs, [["layout.switch", { name: "hive-v3" }], ["layout.select", { stack: "v3-views", child: "v3-settings" }]]);
  assert.equal(row().get("v3-view-settings").fill, "selected");
  assert.deepEqual([world.overlays, world.posted], [[], []]);
});

test("in Vibe, with too little room for the row of tabs, the tabs that are words give it up and scroll, and the layout buttons and the icons keep theirs", async () => {
  fakeHerdr();
  newWorld({ layout: layoutOf("hive") });
  const { ViewsHead }: any = await import("../../herdr/mods/hive/views.js");
  const row = new ViewsHead().draw(THEME);
  const inside = (part: any) => [...drawn(part).ids.keys()].filter((id) => typeof id === "string");
  const tabs = drawn(row).ids.get("view-tabs");
  assert.ok(tabs !== undefined, "the words are in a box of their own");
  assert.deepEqual(inside(tabs), ["view-tabs", "view-dashboard"]);
  assert.deepEqual([tabs.leastWide, tabs.scrollsX, "fixed" in tabs], [0, true, false]);
  const end = row.kids.at(-1);
  assert.deepEqual(inside(end), [...BUTTONS, "view-routines", "view-work", "view-pixel", "view-settings"]);
  assert.equal(end.fixed, true);
});
