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

/** The five tiles that are empty for now, and the title of each. */
const TILES = { "v3-needs": "Needs you", "v3-runs": "Test runs", "v3-balance": "Test balance", "v3-mac": "This Mac", "v3-services": "Services" };

test("hive-v3 has the root of hive, no sidebar, a head row, and under it Chat and the tiles in two columns, each at its size", () => {
  const v3 = layoutOf("hive-v3");
  const hive = layoutOf("hive");
  const { children: [window, bar, ...more], ...root } = v3;
  const { children: _, ...hives } = hive;
  assert.deepEqual(root, hives, "the root's own settings are those of hive");
  assert.deepEqual([bar, more], [byId(hive, "hive-bar"), []]);

  const ids = nodes(v3).map(({ id }) => id);
  assert.equal(new Set(ids).size, ids.length, "each id is there once");
  for (const gone of ["sidebar", "spaces", "hive", "hive-tests", "hive-services", "hive-limits", "hive-work", "right-body"]) assert.ok(!ids.includes(gone), gone);

  const gap = (id: string) => ({ id, type: "row", size: { px: 6 }, children: [] });
  const [head, top, body, bottom, mark] = window.children;
  assert.deepEqual([window.id, window.type, window.resizable, window.children.length], ["window", "column", false, 5]);
  assert.deepEqual(head, {
    id: "v3-head",
    type: "row",
    size: { px: 40 },
    resizable: false,
    children: [
      { id: "hive-reader", type: "block", size: { px: 80 }, window_drag: true, content: { mod: "hive", props: { part: "reader" } } },
      { id: "right-head", type: "block", size: { weight: 1 }, window_drag: true, content: { mod: "hive", props: { part: "views" } } },
    ],
  });
  assert.deepEqual([top, bottom], [gap("v3-body-top"), gap("v3-body-bottom")]);
  assert.deepEqual(mark, { id: "hive-v3", type: "row", size: { px: 0 }, hidden: true, children: [] });
  const [left, columns, right] = body.children;
  assert.deepEqual([body.id, body.type, body.resizable, body.children.length, left, right], ["v3-body", "row", false, 3,gap("v3-body-left"), gap("v3-body-right")]);

  /** A box's id, type and size, and what is in it, down to the tiles, Chat and Issues. */
  const tree = (node: any): unknown => {
    const isBox = !(node.id in TILES) && node.id !== "chat" && node.id !== "issues";
    if (node.id !== "issues") assert.equal(node.resizable, false, `${node.id} can't be dragged to another size`); // Vibe's Issues, which has one part, doesn't say.
    if (isBox) assert.deepEqual(node.divider, { width: 6, color: "chrome" }, node.id);
    return isBox ? [node.id, node.type, node.size, node.children.map(tree)] : [node.id, node.size];
  };
  assert.deepEqual(tree(columns), ["v3-columns", "row", { weight: 1 }, [
    ["v3-left", "column", { weight: 2 }, [["v3-needs", { px: 240 }], ["chat", { weight: 1 }]]],
    ["v3-right", "column", { weight: 3 }, [
      ["v3-top", "row", { px: 220 }, [["v3-runs", { weight: 1 }], ["v3-balance", { px: 480 }]]],
      ["v3-lower", "row", { weight: 1 }, [
        ["issues", { weight: 1 }],
        ["v3-side", "column", { px: 420 }, [["v3-mac", { px: 158 }], ["v3-services", { weight: 1 }]]],
      ]],
    ]],
  ]]);
  for (const id of ["chat", "issues"]) assert.deepEqual(byId(v3, id), byId(hive, id), `${id} is Vibe's`);
  for (const [id, title] of Object.entries(TILES)) {
    const { background, corners, children } = byId(v3, id);
    assert.deepEqual([background, corners], ["background", byId(hive, "issues").corners], id);
    assert.deepEqual(children, [{ id: `${id}-tile`, type: "block", content: { mod: "hive", props: { part: "tile", title } } }]);
  }
});

/** A fresh world with the layout of `name` on, in which `kept` is the choice of Vibe or Work. Herdr switches the layout as it is asked to. */
function start(name: string, kept: string, more: object = {}) {
  fakeHerdr();
  newWorld({ layout: layoutOf(name), kept: { "hive-layout": kept }, ...more });
  world.answer = (what: string, asked: { name: string }) => {
    if (what === "layout.switch") world.layout = layoutOf(asked.name);
  };
}

const BUTTONS = ["view-layout-vibe", "view-layout-work", "view-layout-v2", "view-layout-v3"];

for (const kept of ["vibe", "work"]) {
  test(`in hive-v3, with ${kept} kept, the head row has only the four layout buttons, with V3 lit, and the gear, and nothing opens a view`, async () => {
    start("hive-v3", kept);
    const { ViewsHead, show }: any = await import("../../herdr/mods/hive/views.js");
    const { openSettings }: any = await import("../../herdr/mods/hive/settings.js");
    const { togglePixel }: any = await import("../../herdr/mods/hive/pixel.js");
    const { applyLayout }: any = await import("../../herdr/mods/hive/layout.js");
    const { texts, ids } = drawn(new ViewsHead().draw(THEME));
    assert.deepEqual(texts.map(({ text }) => text), ["Vibe", "Work", "V2", "V3"]);
    assert.deepEqual([...ids.keys()].filter((id) => typeof id === "string"), [...BUTTONS, "view-settings"]);
    assert.deepEqual(BUTTONS.filter((id) => ids.get(id).fill === "selected"), ["view-layout-v3"]);
    assert.equal(ids.get("view-settings").click, openSettings);
    await ids.get("view-layout-v3").click({}, context());
    for (const view of ["dashboard", "routines", "machines", "factories", "runs", "work", "pixel"]) show(view);
    togglePixel();
    applyLayout();
    assert.deepEqual(world.runs, [], "nor does Herdr get asked to show or hide what V3 hasn't");
  });
}

const VIBES = ["hive-tests", "hive-services", "hive-limits"];
const COLUMNS = ["middle", "side"];
const each = (what: string, ids: string[]) => ids.map((id) => [what, { id }]);
const TERMINALS = ["layout.select", { stack: "right-body", child: "work" }];
/** What Herdr is asked to do once each layout is on. */
const APPLIES: Record<string, unknown[]> = {
  vibe: [...each("layout.show", [...VIBES, ...COLUMNS]), ...each("layout.hide", ["hive-work"])],
  work: [...each("layout.hide", [...VIBES, ...COLUMNS]), ...each("layout.show", ["hive-work"]), TERMINALS],
  v2: [...each("layout.show", VIBES), ...each("layout.hide", [...COLUMNS, "hive-work"]), TERMINALS],
  v3: [],
};
/** Each row is the layout file that is on, the choice kept, the button that is clicked, the file that Herdr then switches to, and the choice kept after it. */
const SWITCHES: [file: string, kept: string, click: string, to: string, after: string][] = [
  ["hive", "vibe", "v3", "hive-v3", "vibe"],
  ["hive", "work", "v3", "hive-v3", "work"],
  ["hive-v2", "vibe", "v3", "hive-v3", "vibe"],
  ["hive-v2", "work", "v3", "hive-v3", "work"],
  ["hive-v3", "vibe", "vibe", "hive", "vibe"],
  ["hive-v3", "work", "vibe", "hive", "vibe"],
  ["hive-v3", "vibe", "work", "hive", "work"],
  ["hive-v3", "work", "work", "hive", "work"],
  ["hive-v3", "vibe", "v2", "hive-v2", "vibe"],
  ["hive-v3", "work", "v2", "hive-v2", "work"],
];
for (const [file, kept, click, to, after] of SWITCHES) {
  test(`in ${file} with ${kept} kept, a click on ${click} has Herdr switch to ${to}, keeps ${after}${click === "v3" ? ", and opens no terminals" : ""}`, async () => {
    // A space of its own, since each gets its terminals only once.
    start(file, kept, { spaces: [{ id: `${file}-${kept}-${click}`, name: "api", folder: "/code/api", active: true, tabs: [] }] });
    const { ViewsHead }: any = await import("../../herdr/mods/hive/views.js");
    const { openTerminals }: any = await import("../../herdr/mods/hive/terminals.js");
    const lit = () => {
      const { ids } = drawn(new ViewsHead().draw(THEME));
      return BUTTONS.filter((id) => ids.get(id).fill === "selected");
    };
    await drawn(new ViewsHead().draw(THEME)).ids.get(`view-layout-${click}`).click({}, context());
    if (click === "v3") await openTerminals(); // As each look of the reader does.
    assert.deepEqual(world.runs.filter(([what]: [string]) => what.startsWith("layout.")), [["layout.switch", { name: to }], ...APPLIES[click]!]);
    assert.equal(world.kept["hive-layout"], after);
    assert.deepEqual(lit(), [`view-layout-${click}`]);
    const opened = world.runs.some(([what]: [string]) => what === "tab.new" || what === "pane.split");
    assert.equal(opened, click === "work" || click === "v2");
  });
}

test("each empty tile draws only the title that the layout gives it, in the muted colour", async () => {
  start("hive-v3", "vibe");
  const Hive = (await import("../../herdr/mods/hive/main.js")).default;
  for (const [id, title] of Object.entries(TILES)) {
    world.props = byId(world.layout, `${id}-tile`).content.props;
    const cx = context();
    const tile: any = new Hive();
    tile.init({}, cx);
    assert.deepEqual(drawn(tile.render(cx)).texts, [{ text: title, color: "muted" }]);
    assert.deepEqual([cx.timers, world.asked, world.runs], [[], [], []], "it reads nothing");
  }
});

test("in hive-v3, the block at the left of the head row reads the cards of the space you are in for the other parts, applies the bar, and draws no words", async () => {
  start("hive-v3", "work", { spaces: [{ id: "read", name: "api", folder: "/code/api", active: true, tabs: [] }] });
  world.kept["hive-bar"] = true;
  world.props = byId(world.layout, "hive-reader").content.props;
  const Hive = (await import("../../herdr/mods/hive/main.js")).default;
  const cx = context();
  const reader: any = new Hive();
  reader.init({}, cx);
  assert.deepEqual(world.runs, [["layout.show", { id: "hive-bar" }]], "and it opens no terminals, though Work is kept");
  assert.deepEqual(world.asked.map(([, [file, ...folders]]: [string, string[]]) => [path.basename(file!), ...folders]), [["cards.ts", "/code/api"]]);
  assert.deepEqual(cx.timers.map(({ ms }: { ms: number }) => ms), [5000], "and again every 5 seconds");
  const found = { repo: "/code/api", label: "Space/api", cards: [], watch: null, version: "1.2.3" };
  world.reads.shift()({ code: 0, stdout: JSON.stringify(found), stderr: "" });
  await Promise.all(cx.spawned);
  assert.deepEqual(world.kept["hive-seen"], { ...found, space: "read" });
  const { texts, ids } = drawn(reader.render(cx));
  assert.deepEqual([texts, ids.has("word"), ids.has("version")], [[], false, false]);
});
