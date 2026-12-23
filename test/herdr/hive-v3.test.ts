import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { THEME, context, fakeHerdr, newWorld, read as drawn, world } from "../fake-herdr.ts";

const layoutOf = (name: string) => JSON.parse(readFileSync(path.join(import.meta.dirname, "../..", `herdr/layouts/${name}.json`), "utf8"));

/** Every node of the layout, the root first. */
function nodes(node: any): any[] {
  return [node, ...(node.children ?? []).flatMap(nodes)];
}

const byId = (layout: any, id: string) => nodes(layout).find((node) => node.id === id);

test("hive-v3 has the root of hive, no sidebar, a head row, and under it Chat and the tiles in two columns, each at its size", () => {
  const v3 = layoutOf("hive-v3");
  const hive = layoutOf("hive");
  const { children: [window, bar, ...more], ...root } = v3;
  const { children: _, ...hives } = hive;
  assert.deepEqual(root, hives, "the root's own settings are those of hive");
  assert.deepEqual([bar, more], [byId(hive, "hive-bar"), []]);

  const ids = nodes(v3).map(({ id }) => id);
  assert.equal(new Set(ids).size, ids.length, "each id is there once");
  for (const gone of ["sidebar", "spaces", "hive", "hive-tests", "hive-services", "hive-limits", "right-body"]) assert.ok(!ids.includes(gone), gone);

  // The whole of each node is compared, so that one that is hidden, or has any other setting, fails.
  const gap = (id: string) => ({ id, type: "row", size: { px: 6 }, children: [] });
  const box = (id: string, type: string, size: object, children: object[]) => ({ id, type, size, resizable: false, divider: { width: 6, color: "chrome" }, children });
  const tile = (id: string, size: object, props: object) => ({
    id,
    type: "column",
    size,
    resizable: false,
    background: "background",
    corners: { radii: [8, 8, 8, 8], outside: "chrome" }, // The design's, where Chat and Issues keep Vibe's 11.
    children: [{ id: `${id}-tile`, type: "block", content: { mod: "hive", props } }],
  });
  assert.deepEqual([byId(hive, "chat").size, byId(hive, "issues").size], [{ weight: 1 }, { weight: 1 }], "both of Vibe's fill the rest");
  assert.deepEqual(window, {
    id: "window",
    type: "column",
    resizable: false,
    children: [
      {
        id: "v3-head",
        type: "row",
        size: { px: 40 },
        resizable: false,
        children: [
          { id: "hive-reader", type: "block", size: { px: 80 }, window_drag: true, content: { mod: "hive", props: { part: "reader" } } },
          { id: "right-head", type: "block", size: { weight: 1 }, window_drag: true, content: { mod: "hive", props: { part: "views" } } },
        ],
      },
      gap("v3-body-top"),
      {
        id: "v3-body",
        type: "row",
        resizable: false,
        children: [
          gap("v3-body-left"),
          box("v3-columns", "row", { weight: 1 }, [
            box("v3-left", "column", { weight: 2 }, [tile("v3-needs", { px: 240 }, { part: "needs" }), byId(hive, "chat")]),
            box("v3-right", "column", { weight: 3 }, [
              box("v3-top", "row", { px: 220 }, [tile("v3-runs", { weight: 1 }, { part: "test-runs" }), tile("v3-balance", { px: 480 }, { part: "balance" })]),
              box("v3-lower", "row", { weight: 1 }, [
                byId(hive, "issues"),
                box("v3-side", "column", { px: 420 }, [tile("v3-mac", { px: 158 }, { part: "mac" }), tile("v3-services", { weight: 1 }, { part: "services-tile" })]),
              ]),
            ]),
          ]),
          gap("v3-body-right"),
        ],
      },
      gap("v3-body-bottom"),
      { id: "hive-v3", type: "row", size: { px: 0 }, hidden: true, children: [] },
    ],
  });
});

/** A fresh world with the layout of `name` on, in which `kept` is the choice that an older hive kept, vibe or work. Herdr switches the layout as it is asked to. */
function start(name: string, kept: string, more: object = {}) {
  fakeHerdr();
  newWorld({ layout: layoutOf(name), kept: { "hive-layout": kept }, ...more });
  world.answer = (what: string, asked: { name: string }) => {
    if (what === "layout.switch") world.layout = layoutOf(asked.name);
  };
}

const BUTTONS = ["view-layout-vibe", "view-layout-v3"];

for (const kept of ["vibe", "work"]) {
  test(`in hive-v3, with ${kept} kept, the head row has only the space selector, the two layout buttons, with V3 lit, and the gear, and nothing opens a view`, async () => {
    start("hive-v3", kept);
    const { ViewsHead, show }: any = await import("../../herdr/mods/hive/views.js");
    const { openSettings }: any = await import("../../herdr/mods/hive/settings.js");
    const { togglePixel }: any = await import("../../herdr/mods/hive/pixel.js");
    const { applyLayout }: any = await import("../../herdr/mods/hive/layout.js");
    const { texts, ids } = drawn(new ViewsHead().draw(THEME));
    assert.deepEqual(texts.map(({ text }) => text), ["Space", "api", "Vibe", "V3"]);
    assert.deepEqual([...ids.keys()].filter((id) => typeof id === "string"), ["space-selector", "space-selector-face", ...BUTTONS, "view-settings"]);
    assert.deepEqual(BUTTONS.filter((id) => ids.get(id).fill === "selected"), ["view-layout-v3"]);
    assert.equal(ids.get("view-settings").click, openSettings);
    await ids.get("view-layout-v3").click({}, context());
    for (const view of ["dashboard", "routines", "machines", "factories", "runs", "work", "pixel"]) show(view);
    togglePixel();
    applyLayout();
    assert.deepEqual(world.runs, [], "nor does Herdr get asked to show or hide what V3 hasn't");
  });
}

/** `count` spaces of Herdr, s1 and on, of which the one called `active` is, if any. */
const spacesOf = (count: number, active: string | null) => Array.from({ length: count }, (_, i) => ({ id: `s${i + 1}`, name: `space ${i + 1}`, active: `s${i + 1}` === active, tabs: [] }));

/** Each row is Herdr's spaces, the name that the selector has, and its tooltip. */
const SELECTED: [what: string, spaces: object[], name: string, tip: string][] = [
  ["the second of three spaces active", spacesOf(3, "s2"), "space 2", "space 2"],
  ["no space active", spacesOf(3, null), "–", "No space is active"],
];
for (const [what, spaces, name, tip] of SELECTED) {
  test(`in hive-v3, with ${what}, the space selector has the word Space, a light and ${name}`, async () => {
    start("hive-v3", "vibe", { spaces });
    const { ViewsHead }: any = await import("../../herdr/mods/hive/views.js");
    const selector = drawn(new ViewsHead().draw(THEME)).ids.get("space-selector");
    const { texts, fills } = drawn(selector);
    assert.deepEqual(texts.map(({ text }) => text), ["Space", name]);
    assert.deepEqual(fills, ["raised", "accent"], "the button's own, and the light");
    assert.equal(selector.tip, tip);
  });
}

/** Each row is how many spaces Herdr has, and how high the dialog is that a click on the selector opens. */
const HEIGHTS: [count: number, height: number][] = [
  [0, 30], // Room for one line.
  [3, 80],
  [12, 305], // The most that fit.
  [13, 320],
  [40, 320],
];
for (const [count, height] of HEIGHTS) {
  test(`in hive-v3, a click on the space selector opens a dialog ${height} high with a line for each of ${count} spaces, in Herdr's order, that scrolls`, async () => {
    start("hive-v3", "vibe", { spaces: spacesOf(count, "s2") });
    const { ViewsHead }: any = await import("../../herdr/mods/hive/views.js");
    drawn(new ViewsHead().draw(THEME)).ids.get("space-selector").click({}, context());
    assert.equal(world.overlays.length, 1);
    const [{ props, ...asked }] = world.overlays;
    assert.deepEqual(asked, { mod: "hive", kind: "dialog", width: 296, height });

    world.props = { ...props, overlay: "o1" };
    const Hive = (await import("../../herdr/mods/hive/main.js")).default;
    const cx = context();
    const menu: any = new Hive();
    menu.init({}, cx);
    const { texts, ids } = drawn(menu.render(cx));
    const lines = spacesOf(count, "s2").flatMap(({ name, active }) => (active ? ["✓", name] : [name]));
    assert.deepEqual(texts.map(({ text }) => text), lines);
    assert.equal(ids.get("space-menu-lines").scrollsY, true);
    assert.deepEqual([world.asked, world.runs, world.closed], [[], [], []], "it reads nothing, and nothing is picked yet");
  });
}

test("in hive-v3, a click on a line of the space menu has Herdr show that space, and closes the menu", async () => {
  start("hive-v3", "vibe", { spaces: spacesOf(3, "s2"), props: { part: "space-menu", overlay: "o1" } });
  const Hive = (await import("../../herdr/mods/hive/main.js")).default;
  const cx = context();
  const menu: any = new Hive();
  menu.init({}, cx);
  drawn(menu.render(cx)).ids.get("space-menu-s3").click({}, context());
  assert.deepEqual([world.runs, world.closed], [[["space.select", { id: "s3" }]], ["o1"]]);
});

/** What has Herdr show the blocks of hive that the choice Work, which hive once had, hid. */
const SHOWN_AGAIN = ["hive-tests", "hive-services", "hive-limits", "middle", "side"].map((id) => ["layout.show", { id }]);
/** Each row is the layout file that is on, the choice kept, the button that is clicked, the file that Herdr then switches to, what else it is asked, and the choice kept after it. */
const SWITCHES: [file: string, kept: string, click: string, to: string, runs: unknown[], after: string][] = [
  ["hive", "vibe", "v3", "hive-v3", [], "vibe"],
  ["hive-v3", "vibe", "vibe", "hive", [], "vibe"],
  ["hive-v3", "work", "vibe", "hive", SHOWN_AGAIN, "vibe"],
];
for (const [file, kept, click, to, runs, after] of SWITCHES) {
  test(`in ${file} with ${kept} kept, a click on ${click} has Herdr switch to ${to}${runs.length === 0 ? "" : " and show the blocks that were hidden"}, keeps ${after}, and opens no terminals`, async () => {
    start(file, kept, { spaces: [{ id: "s1", name: "api", folder: "/code/api", active: true, tabs: [] }] });
    const { ViewsHead }: any = await import("../../herdr/mods/hive/views.js");
    const lit = () => {
      const { ids } = drawn(new ViewsHead().draw(THEME));
      return BUTTONS.filter((id) => ids.get(id).fill === "selected");
    };
    await drawn(new ViewsHead().draw(THEME)).ids.get(`view-layout-${click}`).click({}, context());
    assert.deepEqual(world.runs, [["layout.switch", { name: to }], ...runs], "and no tab or pane is opened");
    assert.equal(world.kept["hive-layout"], after);
    assert.deepEqual(lit(), [`view-layout-${click}`]);
    assert.deepEqual(world.posted, [], "and nothing is said of it");
  });
}

/** Each row is the layout file that is on, the choice kept, the button that is clicked, and the file it needs, which Herdr doesn't have. */
const MISSING: [file: string, kept: string, click: string, missing: string][] = [
  ["hive", "vibe", "v3", "hive-v3"],
  ["hive-v3", "work", "vibe", "hive"],
];
for (const [file, kept, click, missing] of MISSING) {
  test(`in ${file} with ${kept} kept, a click on ${click} when Herdr has no layout ${missing} says so once, and does nothing else`, async () => {
    start(file, kept, { layouts: ["hive", "hive-v3"].filter((name) => name !== missing) });
    const { ViewsHead }: any = await import("../../herdr/mods/hive/views.js");
    await drawn(new ViewsHead().draw(THEME)).ids.get(`view-layout-${click}`).click({}, context());
    assert.deepEqual(world.posted, [{ title: `Herdr has no layout ${missing}`, body: "Run `just herdr` in hive's folder, then click again.", level: "warning" }]);
    assert.deepEqual([world.runs, world.sets], [[], []], "Herdr is asked for nothing, and nothing is kept");
    assert.equal(world.kept["hive-layout"], kept);
  });
}

test("the This Mac tile is drawn by the part that the layout names, which reads this Mac", async () => {
  start("hive-v3", "vibe");
  world.props = byId(world.layout, "v3-mac-tile").content.props;
  const Hive = (await import("../../herdr/mods/hive/main.js")).default;
  const cx = context();
  const tile: any = new Hive();
  tile.init({}, cx);
  assert.ok(drawn(tile.render(cx)).ids.has("mac-tile-cells"));
  assert.deepEqual(world.asked.map(([, [file]]: [string, string[]]) => path.basename(file!)), ["machine.ts"]);
});

test("the tile Needs you draws the cards that the panel read, in the design's frame, and reads nothing itself", async () => {
  start("hive-v3", "vibe");
  world.kept["hive-seen"] = { repo: "/code/api", cards: [{ id: "LAB-1", title: "Export orders", name: "export", folder: "/code/export", status: "Stuck", since: Date.now(), steps: ["plan", "build"], at: 1 }] };
  world.props = byId(world.layout, "v3-needs-tile").content.props;
  const Hive = (await import("../../herdr/mods/hive/main.js")).default;
  const cx = context();
  const tile: any = new Hive();
  tile.init({}, cx);
  const { texts, ids } = drawn(tile.render(cx));
  assert.deepEqual([texts[0], ids.has("needs-card-/code/export")], [{ text: "Needs you", color: "foreground" }, true]);
  const { edge, corner } = ids.get("tile");
  assert.deepEqual([edge, corner], ["border", 8], "a border, as round as the layout cuts the tile's corners");
  assert.deepEqual([world.asked, world.runs], [[], []]);
});

/** Each row is a card whose row in the tile Needs you opens a dialog, how the card stands, and what only that dialog has. */
const OPENED: [what: string, stands: object, has: string[]][] = [
  ["a card that asks", { status: "Asking", asks: { key: "q1", quick: "yes", text: "Should it?", brief: null, command: [] } }, ["ask-yes", "ask-question"]],
  ["a stuck card", { status: "Stuck", text: "plan failed: No.", asks: null, resume: { key: "r1", step: "plan", command: [] } }, ["stuck-resume", "stuck-why"]],
];
for (const [what, stands, has] of OPENED) test(`the dialog of ${what} is drawn by the part that a click on its row names`, async () => {
  const card = { id: "LAB-1", title: "Export orders", name: "export", folder: "/code/export", since: Date.now(), steps: ["plan", "build"], at: 0, model: "", issue: null, ...stands };
  start("hive-v3", "vibe");
  world.kept["hive-seen"] = { repo: "/code/api", cards: [card] };
  const Hive = (await import("../../herdr/mods/hive/main.js")).default;
  /** The part of the mod with these props. */
  const part = (props: object) => {
    world.props = props;
    const cx = context();
    const view: any = new Hive();
    view.init({}, cx);
    return drawn(view.render(cx)).ids;
  };
  part(byId(world.layout, "v3-needs-tile").content.props).get("needs-card-/code/export").click({}, context());
  const ids = part({ ...world.overlays[0].props, overlay: "o1" });
  for (const id of has) assert.ok(ids.has(id), `${id} is there`);
});

/** An account as limits.ts prints it, with this much of its week used. */
const printed = (name: string, used: number) => ({ name, folders: [null], limits: { asOf: Date.UTC(2100), weekly: { used, resets: "Mon 6am", resetsAt: Date.UTC(2100) } }, problem: null });
/** Each row is what is kept of the bar, what is so before the 2 minutes are over, and how often limits.ts has run after them. */
const LIMITS: [what: string, bar: object, meanwhile: () => void, runs: number][] = [
  ["the bar off, as it is at first", {}, () => {}, 2],
  ["the bar on", { "hive-bar": true, "hive-bar-off": ["machines", "wifi"] }, () => {}, 2],
  ["the bar on and its Usage off", { "hive-bar": true, "hive-bar-off": ["machines", "wifi", "usage"] }, () => {}, 2],
  ["the window hidden by then", {}, () => (world.visible = false), 1],
  ["Vibe on by then, whose Usage section reads them", {}, () => (world.layout = layoutOf("hive")), 1],
];
for (const [what, bar, meanwhile, runs] of LIMITS) {
  test(`in hive-v3, with ${what}, the limits are read once as it starts, for the settings and the bar, and ${runs === 2 ? "again" : "not again"} after 2 minutes`, async () => {
    start("hive-v3", "vibe");
    Object.assign(world.kept, { "hive-usage": [printed("old@acme.test", 88)], ...bar });
    const Hive = (await import("../../herdr/mods/hive/main.js")).default;
    const { Settings }: any = await import("../../herdr/mods/hive/settings.js");
    const asked = (): number[] => world.asked.flatMap(([, [file]]: [string, string[]], i: number) => (path.basename(file!) === "limits.ts" ? [i] : []));
    const cxs = ["reader", "bar"].map((part) => {
      world.props = { part };
      const cx = context();
      const view: any = new Hive();
      view.init({}, cx);
      view.render(cx);
      return cx;
    });
    const settings = new Settings(context());
    const said = () => drawn(settings.draw(THEME)).texts.map(({ text }) => text);
    assert.ok(said().includes("Reading your Claude accounts…"), "not what Herdr kept from its last run");
    assert.equal(asked().length, 1, "by one of the two alone");

    world.reads[asked()[0]!]({ code: 0, stdout: JSON.stringify({ accounts: [printed("me@acme.test", 9), printed("b@acme.test", 31)] }), stderr: "" });
    await new Promise(setImmediate);
    const { texts, ids } = drawn(settings.draw(THEME));
    assert.deepEqual([0, 1].map((i) => drawn(ids.get(`settings-account-${i}`)).texts.map(({ text }) => text)), [["me@acme.test"], ["b@acme.test"]], "the agents' account can be chosen");
    assert.ok(["9%", "31%"].every((figure) => texts.some(({ text }) => text === figure)), "and the usage shows");

    meanwhile();
    for (const cx of cxs) for (const { ms, tick } of cx.timers) if (ms === 120_000) tick(context());
    assert.equal(asked().length, runs);
  });
}

test("in hive-v3, when limits.ts fails, the settings say why", async () => {
  start("hive-v3", "vibe");
  world.props = { part: "reader" };
  const Hive = (await import("../../herdr/mods/hive/main.js")).default;
  const { Settings }: any = await import("../../herdr/mods/hive/settings.js");
  const reader: any = new Hive();
  reader.init({}, context());
  world.reads.at(-1)({ code: 1, stdout: "", stderr: "file:///x\nError: claude isn't installed\n" });
  await new Promise(setImmediate);
  assert.ok(drawn(new Settings(context()).draw(THEME)).texts.some(({ text }) => text === "claude isn't installed"));
});

test("in hive-v3, the block at the left of the head row reads the cards of the space you are in for the other parts, applies the bar, and draws no words", async () => {
  start("hive-v3", "work", { spaces: [{ id: "read", name: "api", folder: "/code/api", active: true, tabs: [] }] });
  world.kept["hive-bar"] = true;
  world.props = byId(world.layout, "hive-reader").content.props;
  const Hive = (await import("../../herdr/mods/hive/main.js")).default;
  const cx = context();
  const reader: any = new Hive();
  reader.init({}, cx);
  assert.deepEqual(world.runs, [["layout.show", { id: "hive-bar" }]], "and it asks for nothing else, though an older hive kept work");
  assert.deepEqual(world.asked.map(([, [file, ...folders]]: [string, string[]]) => [path.basename(file!), ...folders]), [["cards.ts", "/code/api"], ["limits.ts"]]);
  assert.deepEqual(cx.timers.map(({ ms }: { ms: number }) => ms), [5000, 120_000], "and again every 5 seconds, and the limits every 2 minutes");
  const found = { repo: "/code/api", label: "Space/api", cards: [], watch: null, version: "1.2.3" };
  world.reads.shift()({ code: 0, stdout: JSON.stringify(found), stderr: "" });
  world.reads.shift()({ code: 0, stdout: JSON.stringify({ accounts: [] }), stderr: "" });
  await Promise.all(cx.spawned);
  assert.deepEqual(world.kept["hive-seen"], { ...found, space: "read" });
  const { texts, ids } = drawn(reader.render(cx));
  assert.deepEqual([texts, ids.has("word"), ids.has("version")], [[], false, false]);
});
