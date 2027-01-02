import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { THEME, context, fakeHerdr, newWorld, read as drawn, world } from "../fake-herdr.ts";

/** The layout, as Herdr has it each time it loads it. */
const loaded = () => JSON.parse(readFileSync(path.join(import.meta.dirname, "../..", "herdr/layouts/hive-v3.json"), "utf8"));

/** Every node of the layout, the root first. */
function nodes(node: any): any[] {
  return [node, ...(node.children ?? []).flatMap(nodes)];
}

const byId = (layout: any, id: string) => nodes(layout).find((node) => node.id === id);

/** The root's own settings. */
const ROOT = {
  id: "root",
  type: "column",
  titlebar: "none",
  traffic_lights: [12, 16],
  theme: "graphite",
  colors: {
    background: "#0f0d0c", canvas: "#15110a", chrome: "#1b1610", surface: "#0f0d0c", popover: "#2b2419", raised: "#2b2419", hover: "#ffffff0f", selected: "#ffffff1f", border: "#ffffff14", input: "#70664f",
    foreground: "#f3e8d2", muted: "#b8a888", dim: "#8a8a8a", accent: "#ffaf00", accent_foreground: "#15110a", solid: "#ffaf00", solid_foreground: "#15110a", ring: "#f3e8d2",
    working: "#ffaf00", blocked: "#ff8700", done: "#00d700", idle: "#8a8a8a", unknown: "#8a8a8a", terminal_foreground: "#e9e4dc", cursor: "#e9e4dc", selection: "#70664f",
    ansi1: "#ff5f5f", ansi2: "#00d700", ansi3: "#ffaf00", ansi8: "#8a8a8a",
  },
  background: "chrome",
  terminal_padding: [6, 18],
};

test("hive-v3 has its own colours, a head row, and under it Needs you over Chat at the left, and at the right a stack of Overview, Cards and Compute, each with its tiles, each at its size, Settings, with the tile Space and the block of the other columns over the tile Factory, which is as wide as all of them, Routines, and Terminal, with the row of the tabs over the active one", () => {
  const v3 = loaded();
  const { children: [window, bar, ...more], ...root } = v3;
  assert.deepEqual(root, ROOT);
  assert.deepEqual([bar, more], [{ id: "hive-bar", type: "block", size: { px: 30 }, hidden: true, content: { mod: "hive", props: { part: "bar" } } }, []]);

  const ids = nodes(v3).map(({ id }) => id);
  assert.equal(new Set(ids).size, ids.length, "each id is there once");
  for (const gone of ["sidebar", "spaces", "hive", "hive-tests", "hive-services", "hive-limits", "right-body"]) assert.ok(!ids.includes(gone), gone);

  // The whole of each node is compared, so that one that is hidden, or has any other setting, fails.
  const gap = (id: string) => ({ id, type: "row", size: { px: 6 }, children: [] });
  const box = (id: string, type: string, size: object, children: object[]) => ({ id, type, size, resizable: false, divider: { width: 6, color: "chrome" }, children });
  const view = (id: string, children: object[]) => ({ id, type: "row", resizable: false, children });
  const tile = (id: string, size: object, props: object) => ({
    id,
    type: "column",
    size,
    resizable: false,
    background: "background",
    corners: { radii: [8, 8, 8, 8], outside: "chrome" }, // The design's, where Chat and Issues have 11.
    children: [{ id: `${id}-tile`, type: "block", content: { mod: "hive", props } }],
  });
  /** Chat or Issues, which fills the rest of its column or row. */
  const section = (id: string, more: object, children: object[]) => ({ id, type: "column", min: 120, ...more, background: "background", corners: { radii: [11, 11, 11, 11], outside: "chrome" }, children, size: { weight: 1 } });
  const chat = section("chat", { resizable: false }, [
    { id: "chat-head", type: "block", size: { px: 40 }, content: { mod: "hive", props: { part: "chat" } } },
    {
      id: "chat-body",
      type: "stack",
      active: "chat-none",
      children: [
        { id: "chat-none", type: "block", content: { mod: "hive", props: { part: "no-chat" } } },
        { id: "chat-pane", type: "block", content: { agent: "focused" } },
      ],
    },
  ]);
  const issues = section("issues", {}, [{ id: "issues-list", type: "block", content: { mod: "hive", props: { part: "issues" } } }]);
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
            box("v3-left", "column", { weight: 2 }, [tile("v3-needs", { px: 240 }, { part: "needs" }), chat]),
            {
              id: "v3-right",
              type: "column",
              size: { weight: 3 },
              resizable: false,
              children: [
                {
                  id: "v3-views",
                  type: "stack",
                  active: "v3-overview",
                  // Each view has the 6 pixels at the window's right edge itself, since the columns of Settings have theirs already.
                  children: [
                    view("v3-overview", [
                      box("v3-overview-tiles", "column", { weight: 1 }, [
                        box("v3-top", "row", { px: 232 }, [tile("v3-runs", { weight: 1 }, { part: "test-runs" }), tile("v3-balance", { px: 480 }, { part: "balance" })]),
                        box("v3-lower", "row", { weight: 1 }, [
                          issues,
                          box("v3-side", "column", { px: 420 }, [tile("v3-mac", { px: 158 }, { part: "mac" }), tile("v3-services", { weight: 1 }, { part: "services-tile" }), tile("v3-dev", { px: 140 }, { part: "dev" })]),
                        ]),
                      ]),
                      gap("v3-overview-right"),
                    ]),
                    view("v3-cards", [
                      box("v3-cards-tiles", "column", { weight: 1 }, [
                        tile("v3-pipeline", { weight: 1 }, { part: "pipeline" }),
                        box("v3-cards-lower", "row", { px: 400 }, [tile("v3-card-timeline", { weight: 1 }, { part: "card-timeline" }), tile("v3-flow", { px: 400 }, { part: "flow" })]),
                      ]),
                      gap("v3-cards-right"),
                    ]),
                    view("v3-compute", [
                      box("v3-compute-tiles", "row", { weight: 1 }, [
                        tile("v3-autoscaler", { px: 440 }, { part: "autoscaler" }),
                        box("v3-compute-side", "column", { weight: 1 }, [tile("v3-fleet", { weight: 1 }, { part: "fleet" }), tile("v3-scaling", { px: 250 }, { part: "scaling-trends" })]),
                      ]),
                      gap("v3-compute-right"),
                    ]),
                    {
                      id: "v3-settings",
                      type: "column",
                      resizable: false,
                      children: [
                        {
                          id: "v3-settings-upper",
                          type: "row",
                          size: { weight: 3 },
                          resizable: false,
                          children: [
                            // Each of the four columns has its 6 pixels at its right in its own quarter, so that all four are as wide. The block has three.
                            { id: "v3-settings-first", type: "row", size: { weight: 1 }, resizable: false, children: [tile("v3-settings-space", { weight: 1 }, { part: "settings-space" }), gap("v3-settings-space-right")] },
                            { id: "v3-settings-rest", type: "block", size: { weight: 3 }, content: { mod: "hive", props: { part: "settings" } } },
                          ],
                        },
                        gap("v3-settings-between"),
                        { id: "v3-settings-lower", type: "row", size: { weight: 2 }, resizable: false, children: [tile("v3-settings-factory", { weight: 1 }, { part: "settings-factory" }), gap("v3-settings-lower-right")] },
                      ],
                    },
                    // The view has the name that the others' tiles have before their -tile, so what is round the block has another.
                    view("v3-routines", [
                      { ...tile("v3-routines-box", { weight: 1 }, {}), children: [{ id: "v3-routines-tile", type: "block", content: { mod: "hive", props: { part: "routines" } } }] },
                      gap("v3-routines-right"),
                    ]),
                    // Both blocks are Herdr's own.
                    view("v3-terminal", [
                      {
                        ...tile("v3-terminal-box", { weight: 1 }, {}),
                        children: [
                          { id: "tabs", type: "block", size: { px: 46 }, content: { mod: "sheet-tabs" } },
                          {
                            id: "main",
                            type: "block",
                            background: "border",
                            content: {
                              tab: "active",
                              pane: {
                                gap: 1,
                                background: "background",
                                border: { width: 1, color: "background" },
                                focus: { width: 1, color: "accent" },
                                focus_lone: false,
                                veil: 0.15,
                                lone: true,
                                header: { content: { mod: "sheet-pane" }, program_background: true, height: 32 },
                              },
                            },
                          },
                        ],
                      },
                      gap("v3-terminal-right"),
                    ]),
                  ],
                },
              ],
            },
          ]),
        ],
      },
      gap("v3-body-bottom"),
      { id: "hive-v3", type: "row", size: { px: 0 }, hidden: true, children: [] },
    ],
  });
});

/** A fresh world with the layout on. Herdr switches the part of a stack that shows as it is asked to. */
function start(more: object = {}) {
  fakeHerdr();
  newWorld({ layout: loaded(), ...more });
  world.answer = (what: string, asked: { stack: string; child: string }) => {
    if (what === "layout.select") byId(world.layout, asked.stack).active = asked.child;
  };
}

const SWITCH = ["v3-view-overview", "v3-view-cards", "v3-view-compute", "v3-view-settings", "v3-view-routines", "v3-view-terminal"];

test("in hive-v3, the head row has the logo, the space selector and the switch, with Overview lit, at the left, then the six counts, and nothing after them", async () => {
  start();
  const { ViewsHead }: any = await import("../../herdr/mods/hive/views.js");
  const row = new ViewsHead().draw(THEME);
  const { texts, ids } = drawn(row);
  assert.deepEqual(texts.map(({ text }) => text), ["Space", "api", "Overview", "Cards", "Compute", "Settings", "Routines", "Terminal", "–", "need you", "–", "working", "–", "rented", "–/h", "–", "tests", "–", "weekly", "–", "rented today"]);
  assert.deepEqual([...ids.keys()].filter((id) => typeof id === "string"), ["v3-logo", "space-selector", "space-selector-face", "v3-switch", ...SWITCH, "v3-counts", "v3-count-needs", "v3-count-working", "v3-count-rented", "v3-count-tests", "v3-count-weekly", "v3-count-today"]);
  assert.deepEqual(SWITCH.filter((id) => ids.get(id).fill === "selected"), ["v3-view-overview"]);
  const [logo, selector, toggle, , counts] = row.kids;
  assert.deepEqual([row.kids.length, logo.elementId, selector.elementId, toggle.elementId, counts.elementId], [6, "v3-logo", "space-selector", "v3-switch", "v3-counts"], "the counts, with free room on both sides, are the last in the row");
  assert.deepEqual([logo, selector, toggle].map(({ fixed }) => fixed), [true, true, true], "which all stay whole");
  const [picture] = logo.kids;
  assert.deepEqual([picture.file, picture.wide, picture.high], ["mods/hive/hive.svg", 72, 28]);
  assert.equal(row.middled, true, "the word is centred in the height of the row");
  assert.ok(existsSync(path.join(import.meta.dirname, "../../herdr", picture.file)));
  assert.deepEqual([toggle.high, toggle.edge, toggle.fill], [32, "border", "chrome"], "one frame, which fits in the row");
  for (const id of SWITCH) {
    const cx = context();
    const { press, pressButton } = ids.get(id);
    press({}, cx);
    assert.deepEqual([pressButton, cx.stopped], ["left", true], `a press on ${id} doesn't drag the window`);
  }
  assert.deepEqual(world.runs, [], "and Herdr is asked for nothing");
});

/** The ids in the row of V3 after those of the word and the version. */
const AFTER_LOGO = ["space-selector", "space-selector-face", "v3-switch", ...SWITCH, "v3-counts", "v3-count-needs", "v3-count-working", "v3-count-rented", "v3-count-tests", "v3-count-weekly", "v3-count-today"];

test("in hive-v3, with the version 1.2.3 read, it stands 6 after the word hive, in pixels whose bottom is level with the word's", async () => {
  start();
  world.kept["hive-seen"] = { version: "1.2.3" };
  const { ViewsHead }: any = await import("../../herdr/mods/hive/views.js");
  const { pixelsOf, versionBeside } = await import("../../herdr/mods/hive/wordmark.js");
  const row = new ViewsHead().draw(THEME);
  const { ids } = drawn(row);
  assert.deepEqual([...ids.keys()].filter((id) => typeof id === "string"), ["v3-logo", "v3-version", ...AFTER_LOGO]);
  const [logo, selector, toggle] = row.kids;
  assert.deepEqual([row.kids.length, row.apart, logo.apart, logo.kids.length], [6, 16, 6, 2]);
  assert.equal(logo.stacked, "across", "the two stand side by side");
  const [picture, version] = logo.kids;
  assert.deepEqual([picture.file, version.elementId], ["mods/hive/hive.svg", "v3-version"], "the word is first");
  assert.deepEqual([logo, version, selector, toggle].map(({ fixed }) => fixed), [true, true, true, true], "which all stay whole");
  assert.deepEqual([version.holds, version.wide, version.high], [true, 38, picture.high], "as high as the word, so that their bottoms are level");
  const rectangles = version.kids.map((r: any) => ({ left: r.atLeft, top: r.atTop, width: r.wide, height: r.high, color: r.fill }));
  assert.deepEqual(rectangles, versionBeside(pixelsOf("1.2.3")!, picture.high).rectangles);
  assert.ok(version.kids.every((r: any) => r.apartFromFlow === true), "each is placed by its corner");
  assert.equal(Math.min(...rectangles.map(({ top }: { top: number }) => top)), picture.high - 10);
  assert.equal(Math.max(...rectangles.map(({ top, height }: { top: number; height: number }) => top + height)), picture.high);
});

/** Each row is what the panel has read when there is no version to draw. */
const VERSIONLESS: [what: string, seen: object | undefined][] = [
  ["nothing read yet", undefined],
  ["a version that isn't known", { version: "unknown" }],
  // As main.js tells it when neither the cards nor what is of no repo could be read.
  ["a read that failed", { repo: "/code/api", cards: [], watch: null, problem: "node ended with 1", away: false, dispatcher: { problem: "node ended with 1" }, notifier: { problem: "node ended with 1" }, space: "s1" }],
];
for (const [what, seen] of VERSIONLESS) {
  test(`in hive-v3, with ${what}, only the word hive stands before the space selector`, async () => {
    start();
    world.kept["hive-seen"] = seen;
    const { ViewsHead }: any = await import("../../herdr/mods/hive/views.js");
    const row = new ViewsHead().draw(THEME);
    assert.deepEqual([...drawn(row).ids.keys()].filter((id) => typeof id === "string"), ["v3-logo", ...AFTER_LOGO]);
    const [logo, selector] = row.kids;
    assert.deepEqual([row.kids.length, row.apart, selector.elementId], [6, 16, "space-selector"]);
    assert.deepEqual(logo.kids.map(({ file }: { file: string }) => file), ["mods/hive/hive.svg"]);
  });
}

/** The head row, drawn as the layout now is: its elements by id. */
async function headRow(): Promise<Map<string, any>> {
  const { ViewsHead }: any = await import("../../herdr/mods/hive/views.js");
  return drawn(new ViewsHead().draw(THEME)).ids;
}

/** Has V3 show `view`, by a click on its button. */
const goTo = async (view: string) => (await headRow()).get(`v3-view-${view}`).click({}, context());

/** Has V3 on Overview again once the test has ended, since the mod keeps the choice for as long as it runs, so for the next test too. */
const backAfter = (t: { after: (end: () => Promise<void>) => void }) => t.after(async () => {
  start();
  await goTo("overview");
});

const selects = (view: string) => ["layout.select", { stack: "v3-views", child: `v3-${view}` }];
/** Each row is the view that shows, the button that is clicked, and what Herdr is asked. */
const CLICKS: [from: string, to: string, runs: unknown[]][] = [
  ["overview", "compute", [selects("compute")]],
  ["compute", "overview", [selects("overview")]],
  ["overview", "overview", []],
  ["compute", "compute", []],
  ["overview", "settings", [selects("settings")]],
  ["compute", "settings", [selects("settings")]],
  ["settings", "overview", [selects("overview")]],
  ["settings", "compute", [selects("compute")]],
  ["settings", "settings", []],
  ["overview", "cards", [selects("cards")]],
  ["cards", "overview", [selects("overview")]],
  ["cards", "compute", [selects("compute")]],
  ["compute", "cards", [selects("cards")]],
  ["cards", "settings", [selects("settings")]],
  ["settings", "cards", [selects("cards")]],
  ["cards", "cards", []],
  ...["overview", "cards", "compute", "settings"].flatMap((other): [string, string, unknown[]][] => [[other, "routines", [selects("routines")]], ["routines", other, [selects(other)]]]),
  ["routines", "routines", []],
  ...["overview", "cards", "compute", "settings", "routines"].flatMap((other): [string, string, unknown[]][] => [[other, "terminal", [selects("terminal")]], ["terminal", other, [selects(other)]]]),
  ["terminal", "terminal", []],
];
for (const [from, to, runs] of CLICKS) {
  test(`in hive-v3, with ${from} showing, a click on ${to} ${runs.length === 0 ? "does nothing" : "shows that one, and lights its button"}`, async (t) => {
    backAfter(t);
    start();
    await goTo(from);
    world.runs = [];
    await goTo(to);
    const ids = await headRow();
    assert.deepEqual(world.runs, runs);
    assert.equal(byId(world.layout, "v3-views").active, `v3-${to}`);
    assert.deepEqual(SWITCH.map((id) => ids.get(id)).map((side) => [side.color, "fill" in side && side.fill]), SWITCH.map((id) => (id === `v3-view-${to}` ? ["foreground", "selected"] : ["muted", false])));
    assert.deepEqual([world.sets, world.posted], [[], []], "Herdr isn't given the choice to keep, since it would keep it over a restart");
  });
}

/** The time in the tests that go by how long ago Herdr was asked. */
const NOW = 1_000_000_000_000;

for (const view of ["compute", "routines"]) test(`${view} shows again after Herdr has loaded the layout again, with Overview active, and is asked for again only when Herdr hasn't shown it in 200 ms`, async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  backAfter(t);
  start();
  await goTo(view);
  await headRow();
  const { answer } = world;
  world.answer = (what: string, asked: object) => (what === "layout.select" ? undefined : answer(what, asked));
  world.layout = loaded();
  assert.equal(byId(world.layout, "v3-views").active, "v3-overview");
  world.runs = [];
  const ids = await headRow();
  assert.equal(ids.get("v3-view-overview").fill, "selected", "the one that shows is lit until then");
  t.mock.timers.setTime(NOW + 199);
  await headRow();
  assert.deepEqual(world.runs, [selects(view)]);
  world.answer = answer;
  t.mock.timers.setTime(NOW + 200);
  await headRow();
  assert.deepEqual(world.runs, [selects(view), selects(view)]);
  assert.equal((await headRow()).get(`v3-view-${view}`).fill, "selected");
  assert.deepEqual(world.sets, []);
});

test("the tile Space of Settings has its title and under it the sections Space, Factory, Repos and Designs of the space that is picked, in the design's frame, and scrolls by itself", async (t) => {
  start({ spaces: [{ id: "s1", name: "api", folder: "/code/api", active: true, tabs: [] }] });
  world.kept["hive-seen"] = { space: "s1", label: "Space/acme", cards: [] };
  const { pickV3View }: any = await import("../../herdr/mods/hive/v3-view.js");
  t.after(() => pickV3View("overview")); // The mod keeps the choice for as long as it runs, so for the next test too.
  pickV3View("settings");
  world.props = byId(world.layout, "v3-settings-space-tile").content.props;
  const Hive = (await import("../../herdr/mods/hive/main.js")).default;
  const cx = context();
  const tile: any = new Hive();
  tile.init({}, cx);
  tile.render(cx);
  assert.deepEqual(world.asked, [["node", ["/home/herdr/mods/hive/space.ts", "acme", "/code/api"]]]);
  const space = { name: "acme", folder: "/spaces/acme", label: "Space/acme", claudeMd: false, uses: "the space acme's factory small", factories: [{ name: "small", whose: "space", used: true }], repos: [], designs: [{ kind: "system" }, { kind: "prototypes" }] };
  world.reads.shift()({ code: 0, stdout: JSON.stringify({ space }), stderr: "" });
  await Promise.all(cx.spawned);

  const { ids } = drawn(tile.render(context()));
  const { edge, corner, fill, kids: [head, body, ...more] } = ids.get("tile");
  assert.deepEqual([edge, corner, fill, head.kids, head.color, head.textSize, head.bold, more], ["border", 8, "background", ["Space"], "foreground", 13, true, []]);
  assert.deepEqual([body.elementId, body.scrollsY, body.grows, body.leastHigh], ["space", true, true, 0], "it is as high as the tile has room for, and not as what it holds");
  assert.deepEqual(body.kids.map((section: any) => [section.elementId, drawn(section).texts[0]!.text]), [["space-about", "Space"], ["space-factories", "Factory"], ["space-repos", "Repos"], ["space-designs", "Designs"]]);
  assert.ok(body.kids.every(({ fixed }: any) => fixed), "none is squeezed");
});

test("the block beside Space in Settings has three columns as wide as each other, Linear over Bottom bar, Claude, and Notifications over Rented machines, each a tile in the design's frame that scrolls by itself, with Linear and Rented machines at most half as high as their column, and no chat", async () => {
  start();
  world.props = byId(world.layout, "v3-settings-rest").content.props;
  const Hive = (await import("../../herdr/mods/hive/main.js")).default;
  const cx = context();
  const block: any = new Hive();
  block.init({}, cx);
  const draw = (height: number) => {
    block.height = height;
    return drawn(block.render(cx)).ids;
  };
  const ids = draw(801);
  const columns = ids.get("settings-columns");
  assert.equal(columns.fill, "chrome", "what is around and between the tiles");
  const tilesOf = (column: any) => column.kids.map(({ elementId }: any) => elementId);
  assert.deepEqual(columns.kids.map(tilesOf), [["settings-linear-tile", "settings-bar-tile"], ["settings-claude-tile"], ["settings-notifications-tile", "settings-rented-tile"]]);
  for (const column of columns.kids) assert.deepEqual([column.grows, column.leastWide, column.padRight, column.apart], [true, 0, 6, 6], "and all share the width evenly");
  for (const [name, title] of [["linear", "Linear"], ["bar", "Bottom bar"], ["claude", "Claude"], ["notifications", "Notifications"], ["rented", "Rented machines"]]) {
    const { edge, corner, fill, kids: [head, body, ...more] } = ids.get(`settings-${name}-tile`);
    assert.deepEqual([edge, corner, fill, head.kids, head.textSize, head.bold, more], ["border", 8, "background", [title], 13, true, []]);
    assert.deepEqual([body.elementId, body.scrollsY], [`settings-${name}-body`, true]);
    if (name !== "linear" && name !== "rented") assert.deepEqual([body.grows, body.leastHigh], [true, 0], `${title} is as high as its tile has room for, and not as what it holds, so that it scrolls`);
  }
  const tileOf = (name: string) => ids.get(`settings-${name}-tile`);
  assert.equal(tileOf("claude").whole, true, "Claude has all of its column");
  const unmeasured = draw(Infinity);
  for (const [name, over] of [["linear", "bar"], ["rented", "notifications"]] as const) {
    assert.equal(tileOf(name).fixed, true, `${name} is as high as it needs`);
    assert.deepEqual([tileOf(over).grows, tileOf(over).leastHigh], [true, 0], `and ${over} has the rest of the column`);
    // The title, the space around it and the border take 50 pixels.
    assert.equal(ids.get(`settings-${name}-body`).mostHigh, 350);
    assert.ok(!("mostHigh" in unmeasured.get(`settings-${name}-body`)), "until the block has been measured, it is as high as it needs");
  }
});

/** The part of the mod that the layout's block `id` names, and the `cx` that it was made with. */
async function partOf(id: string) {
  world.props = byId(world.layout, id).content.props;
  const Hive = (await import("../../herdr/mods/hive/main.js")).default;
  const cx = context();
  const part: any = new Hive();
  part.init({}, cx);
  return { part, cx };
}

const ROUTINES_NOW = new Date(2026, 0, 5, 18, 0).getTime();
const HIVE_DO = ["node", "/hive/src/cli.ts", "do"];
const ISSUE_LINE = "Can make a card in LAB and start it, or add to its open issue.";
/** Each row is where the routines are, what cards.ts gives there, the repo whose rows are clicked, or null for a space with one, the folder that Start runs in, and what that adds to hive do. */
const ROUTINES_IN: [where: string, found: object, repo: string | null, folder: string, args: string[]][] = [
  ["a repo", { repo: "/code/api" }, null, "/code/api", ["guard"]],
  [
    "a space with two repos",
    { repo: null, repos: ["api", "web"].map((name) => ({ name, folder: `/code/${name}` })), noRepo: "The space /s has more than one repo.", across: { folder: "/s", teams: [], repos: [], unread: [] } },
    "web", "/s", ["--repo", "web", "guard"],
  ],
];
for (const [where, found, repo, folder, args] of ROUTINES_IN) {
  test(`the tile Routines of ${where} has a row for each routine under its title, in the design's frame, from what the head row's block read alone, and its Start, Stop and reports work`, async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: ROUTINES_NOW });
    start({ spaces: [{ id: "s1", name: "api", folder: "/code/api", active: true, tabs: [] }] });
    const of = repo === null ? {} : { repo };
    const ended = [
      { id: "guard-2", name: "guard", time: new Date(2026, 0, 5, 17, 0).toISOString(), passed: 7, failed: 3, problem: null, card: { what: "none" }, file: "/reports/2.md", ...of },
      { id: "guard-1", name: "guard", time: new Date(2026, 0, 5, 16, 0).toISOString(), how: "stopped", runs: 4, ...of },
    ];
    const since = new Date(2026, 0, 5, 14, 2).getTime();
    const routines = {
      running: [{ name: "flaky-tests", pid: 7, since, ended: 4, waiting: 2, ...of }],
      ended,
      can: [{ name: "guard", description: "Checks the guard.", card: true, ...(repo === null ? {} : { repo, issues: "LAB" }) }],
      start: HIVE_DO,
      issues: repo === null ? "LAB" : null,
      unread: [],
    };

    const { cx: readerCx } = await partOf("hive-reader");
    const cards = world.asked.findIndex(([, [file]]: [string, string[]]) => path.basename(file!) === "cards.ts");
    world.reads[cards]({ code: 0, stdout: JSON.stringify({ cards: [], watch: null, ...found, routines }), stderr: "" });
    await readerCx.spawned[0];
    Object.assign(world, { asked: [], reads: [], runs: [] });

    const { part, cx } = await partOf("v3-routines-tile");
    const draw = () => drawn(part.render(context()));
    const { ids } = draw();
    const { edge, corner, fill, whole, kids: [head, body, ...more] } = ids.get("tile");
    assert.deepEqual([edge, corner, fill, whole, head.kids, head.color, head.textSize, head.bold, more], ["border", 8, "background", true, ["Routines"], "foreground", 13, true, []]);
    assert.deepEqual([body.elementId, body.scrollsY, body.grows, body.leastHigh], ["routines", true, true, 0], "it is as high as the tile has room for, and not as what it holds");
    const tag = repo === null ? [] : [repo];
    const rows = [
      ...tag, "guard", "Checks the guard.", ISSUE_LINE, "Start",
      ...tag, "flaky-tests", "since 14:02 · 4 runs ended · 2 wait", "Stop",
      "17:00", ...tag, "guard", "7 passed, 3 failed", "There was no card to make.",
    ];
    const stopped = ["16:00", ...tag, "guard", "4 runs ended", "Stopped, so there is no report."];
    const texts = () => drawn(draw().ids.get("routines")).texts.map(({ text }) => text);
    assert.deepEqual(texts(), [...rows, ...stopped]);
    assert.deepEqual([world.asked, cx.timers, world.runs], [[], [], []], "it reads nothing itself");

    const row = (id: string) => (repo === null ? id : `${repo} ${id}`);
    const { startWith } = await import("../../herdr/mods/hive/starting.js");
    const clicks = [`ended-${row("guard-2")}`, `routine-start-${row("guard")}`, `routine-stop-7 ${since}`].map((id) => {
      const cx = context();
      ids.get(id).click({}, cx);
      return cx;
    });
    assert.deepEqual(world.asked, [
      ["cat", ["/reports/2.md"]],
      [...startWith([...HIVE_DO, ...args], folder), { cwd: folder, timeout: 120_000 }],
      ["node", ["/home/herdr/mods/hive/stop.ts", "7"]],
    ]);
    assert.ok(["starting…", "stopping…"].every((said) => texts().includes(said)));
    world.reads[0]({ code: 0, stdout: "All is well.", stderr: "" });
    for (const end of world.reads.slice(1)) end({ code: 0, stdout: "", stderr: "" });
    await Promise.all(clicks.flatMap(({ spawned }) => spawned));
    assert.deepEqual(texts().slice(-stopped.length - 1), ["All is well.", ...stopped], "the report is under its row");
  });
}

test("in hive-v3, going to another of Herdr's tabs while Routines shows asks Herdr for no other view", async (t) => {
  backAfter(t);
  start({ tabs: [{ id: "t1", active: true }] });
  await goTo("routines");
  const { part } = await partOf("v3-routines-tile");
  part.render(context());
  world.runs = [];
  world.tabs = [{ id: "t2", active: true }];
  part.render(context());
  assert.deepEqual(world.runs, []);
  assert.equal(byId(world.layout, "v3-views").active, "v3-routines");
});

test("the Chat section asks Herdr to show and focus the chat whichever view shows, and while Herdr has yet to show the one that was chosen", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: NOW }); // Chat asks for the same again after 200 ms.
  backAfter(t);
  const folder = "/code/api";
  start({
    spaces: [{ id: "s1", name: "api", folder, active: true, tabs: [] }],
    terminals: [{ address: "t1", state: "live", labels: { "hive.chat": folder }, title: "Export orders", created_ms: 1 }],
  });
  const { ChatHead }: any = await import("../../herdr/mods/hive/chat.js");
  /** What Herdr is asked by a Chat section that is drawn, and then looks again by its timers. */
  const asks = () => {
    world.runs = [];
    const cx = context();
    new ChatHead(cx).draw(THEME);
    for (const { tick } of cx.timers) tick(context());
    return world.runs;
  };
  const shown = [["layout.select", { stack: "chat-body", child: "chat-pane" }], ["agent.focus", { terminal: "t1" }]];
  for (const view of ["overview", "cards", "settings", "routines", "terminal", "compute"]) {
    await goTo(view);
    byId(world.layout, "chat-body").active = "chat-none"; // As Herdr loads it, so that each view has the same to ask for.
    assert.equal(byId(world.layout, "v3-views").active, `v3-${view}`);
    assert.deepEqual(asks(), shown, view);
  }
  world.layout = loaded();
  assert.equal(byId(world.layout, "v3-views").active, "v3-overview");
  assert.deepEqual(asks(), shown, "with Compute chosen, which Herdr has yet to show");
});

/** `count` spaces of Herdr, s1 and on, of which the one called `active` is, if any. */
const spacesOf = (count: number, active: string | null) => Array.from({ length: count }, (_, i) => ({ id: `s${i + 1}`, name: `space ${i + 1}`, active: `s${i + 1}` === active, tabs: [] }));

/** Each row is Herdr's spaces, the name that the selector has, and its tooltip. */
const SELECTED: [what: string, spaces: object[], name: string, tip: string, all?: object][] = [
  ["the second of three spaces active", spacesOf(3, "s2"), "space 2", "space 2"],
  ["ALL chosen", spacesOf(3, "s2"), "ALL", "ALL", { space: "s2" }],
  ["no space active", spacesOf(3, null), "–", "No space is active"],
];
for (const [what, spaces, name, tip, all] of SELECTED) {
  test(`in hive-v3, with ${what}, the space selector has the word Space, a light and ${name}`, async () => {
    start({ spaces });
    if (all !== undefined) world.kept["hive-all-spaces"] = all;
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
  [0, 30], // Room for ALL.
  [3, 105],
  [11, 305], // The most that fit.
  [12, 320],
  [40, 320],
];
for (const [count, height] of HEIGHTS) {
  test(`in hive-v3, a click on the space selector opens a dialog ${height} high with ALL and a line for each of ${count} spaces, in Herdr's order, that scrolls`, async () => {
    start({ spaces: spacesOf(count, "s2") });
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
    const lines = ["ALL", ...spacesOf(count, "s2").flatMap(({ name, active }) => (active ? ["✓", name] : [name]))];
    assert.deepEqual(texts.map(({ text }) => text), lines);
    assert.equal(ids.get("space-menu-lines").scrollsY, true);
    assert.deepEqual([world.asked, world.runs, world.closed], [[], [], []], "it reads nothing, and nothing is picked yet");
  });
}

test("in hive-v3, a click on a line of the space menu has Herdr show that space, and closes the menu", async () => {
  start({ spaces: spacesOf(3, "s2"), props: { part: "space-menu", overlay: "o1" } });
  const Hive = (await import("../../herdr/mods/hive/main.js")).default;
  const cx = context();
  const menu: any = new Hive();
  menu.init({}, cx);
  drawn(menu.render(cx)).ids.get("space-menu-s3").click({}, context());
  assert.deepEqual([world.runs, world.closed], [[["space.select", { id: "s3" }]], ["o1"]]);
});

test("the This Mac tile is drawn by the part that the layout names, which reads this Mac", async () => {
  start();
  world.props = byId(world.layout, "v3-mac-tile").content.props;
  const Hive = (await import("../../herdr/mods/hive/main.js")).default;
  const cx = context();
  const tile: any = new Hive();
  tile.init({}, cx);
  assert.ok(drawn(tile.render(cx)).ids.has("mac-tile-cells"));
  assert.deepEqual(world.asked.map(([, [file]]: [string, string[]]) => path.basename(file!)), ["machine.ts"]);
});

test("the tile Needs you draws the cards that the panel read, in the design's frame, and reads only what merged and whether macOS has Reduce motion on itself", async () => {
  start();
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
  assert.deepEqual(world.motionAsked, [["defaults", ["read", "com.apple.universalaccess", "reduceMotion"]]]);
  assert.deepEqual(world.mergesAsked, [["/code/api"]]);
});

/** Each row is a card, by what it has that another hasn't, and what the dialog that a click on its row opens has. */
const OPENED: [what: string, more: object, has: string[]][] = [
  ["a card that asks", { status: "Asking", at: 0, asks: { key: "q1", quick: "yes", text: "Should it?", brief: null, command: [] } }, ["ask-yes", "ask-question"]],
  ["a stuck card", { status: "Stuck", at: 0, text: "plan failed: No.", asks: null, resume: { key: "r1", step: "plan", command: [] } }, ["stuck-resume", "stuck-why"]],
  ["a card whose pull request waits for you", { status: "See PR", at: 2, asks: null, text: "ready to merge", link: "https://github.com/acme/api/pull/31" }, ["stands-pr", "stands-text"]],
];
for (const [what, more, has] of OPENED) test(`the dialog of ${what} is drawn by the part that a click on its row names`, async () => {
  const card = { id: "LAB-1", title: "Export orders", name: "export", folder: "/code/export", since: Date.now(), steps: ["plan", "build"], model: "", issue: null, cost: null, ...more };
  start();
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
  assert.deepEqual(has.filter((id) => !ids.has(id)), []);
});

/** An account as limits.ts prints it, with this much of its week used. */
const printed = (name: string, used: number) => ({ name, folders: [null], limits: { asOf: Date.UTC(2100), weekly: { used, resets: "Mon 6am", resetsAt: Date.UTC(2100) } }, problem: null });
/** Each row is what is kept of the bar, what is so before the 2 minutes are over, and how often limits.ts has run after them. */
const LIMITS: [what: string, bar: object, meanwhile: () => void, runs: number][] = [
  ["the bar off, as it is at first", {}, () => {}, 2],
  ["the bar on", { "hive-bar": true, "hive-bar-off": ["machines", "wifi"] }, () => {}, 2],
  ["the bar on and its Usage off", { "hive-bar": true, "hive-bar-off": ["machines", "wifi", "usage"] }, () => {}, 2],
  ["the window hidden by then", {}, () => (world.visible = false), 1],
];
for (const [what, bar, meanwhile, runs] of LIMITS) {
  test(`in hive-v3, with ${what}, the limits are read once as it starts, for the settings and the bar, and ${runs === 2 ? "again" : "not again"} after 2 minutes`, async () => {
    start();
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

test("what is rented is read as hive-v3 comes on and then every 15 seconds, in Overview and in Compute, but not while the window is hidden or while a read goes on, and is shared only when it has changed", async () => {
  start();
  world.props = { part: "reader" };
  const Hive = (await import("../../herdr/mods/hive/main.js")).default;
  const cx = context();
  const reader: any = new Hive();
  reader.init({}, cx);
  const asked = (): number[] => world.asked.flatMap(([, [file]]: [string, string[]], i: number) => (path.basename(file!) === "rented-totals.ts" ? [i] : []));
  const reads = () => asked().length;
  const shares = () => world.sets.filter(([key]: [string]) => key === "hive-rented-totals").length;
  const end = async (today: number) => {
    world.reads[asked().at(-1)!]({ code: 0, stdout: JSON.stringify({ count: 1, hour: 0.17, today }), stderr: "" });
    await new Promise(setImmediate);
  };
  const tick = () => {
    for (const { ms, tick } of cx.timers) if (ms === 15_000) tick(context());
  };
  const draw = () => reader.render(context());

  draw();
  assert.equal(reads(), 1, "V3 has come on");
  tick();
  assert.equal(reads(), 1, "it waits for the read that goes on");
  await end(4.2);
  assert.deepEqual([world.kept["hive-rented-totals"], shares()], [{ count: 1, hour: 0.17, today: 4.2 }, 1]);
  draw();
  assert.equal(reads(), 1, "it only draws again");
  tick();
  assert.equal(reads(), 2, "in Overview");
  await end(4.2);
  assert.equal(shares(), 1, "each share has all of Herdr drawn again");

  byId(world.layout, "v3-views").active = "v3-compute";
  tick();
  assert.equal(reads(), 3, "in Compute");
  await end(4.21);
  assert.equal(shares(), 2);

  world.visible = false;
  tick();
  assert.equal(reads(), 3, "the window is hidden");
  world.visible = true;
  tick();
  assert.equal(reads(), 4, "the window shows again");
});

test("in hive-v3, when limits.ts fails, the settings say why", async () => {
  start();
  world.props = { part: "reader" };
  const Hive = (await import("../../herdr/mods/hive/main.js")).default;
  const { Settings }: any = await import("../../herdr/mods/hive/settings.js");
  const reader: any = new Hive();
  reader.init({}, context());
  world.reads[world.asked.findIndex(([, [file]]: [string, string[]]) => path.basename(file!) === "limits.ts")]({ code: 1, stdout: "", stderr: "file:///x\nError: claude isn't installed\n" });
  await new Promise(setImmediate);
  assert.ok(drawn(new Settings(context()).draw(THEME)).texts.some(({ text }) => text === "claude isn't installed"));
});

test("in hive-v3, the block at the left of the head row reads the cards of the space you are in for the other parts, applies the bar, and draws no words", async () => {
  start({ spaces: [{ id: "read", name: "api", folder: "/code/api", active: true, tabs: [] }] });
  world.kept["hive-bar"] = true;
  world.props = byId(world.layout, "hive-reader").content.props;
  const Hive = (await import("../../herdr/mods/hive/main.js")).default;
  const cx = context();
  const reader: any = new Hive();
  reader.init({}, cx);
  assert.deepEqual(world.runs, [["layout.show", { id: "hive-bar" }]], "and it asks for nothing else");
  assert.deepEqual(world.asked.map(([, [file, ...folders]]: [string, string[]]) => [path.basename(file!), ...folders]), [["cards.ts", "/code/api"], ["limits.ts"], ["rented-totals.ts"]]);
  assert.deepEqual(cx.timers.map(({ ms }: { ms: number }) => ms), [5000, 120_000, 15_000], "and again every 5 seconds, the limits every 2 minutes, and what is rented every 15 seconds");
  const found = { repo: "/code/api", label: "Space/api", cards: [], watch: null, version: "1.2.3" };
  world.reads.shift()({ code: 0, stdout: JSON.stringify(found), stderr: "" });
  world.reads.shift()({ code: 0, stdout: JSON.stringify({ accounts: [] }), stderr: "" });
  world.reads.shift()({ code: 0, stdout: "null", stderr: "" });
  await Promise.all(cx.spawned);
  assert.deepEqual(world.kept["hive-seen"], { ...found, hiveSpace: null, space: "read" });
  const { texts, ids } = drawn(reader.render(cx));
  assert.deepEqual([texts, ids.has("word"), ids.has("version")], [[], false, false]);
});

const API = { id: "s1", name: "api", folder: "/code/api", active: true, tabs: [] };
/** Each row is the spaces that Herdr has, and how each read of the cards ends, or null when it never does. */
const SHELL_LOOKS: [what: string, spaces: object[], cards: object | null][] = [
  ["when the cards of the space you are in were read", [API], { code: 0, stdout: JSON.stringify({ repo: "/code/api", cards: [] }), stderr: "" }],
  ["when the cards can't be read", [API], { code: 1, stdout: "", stderr: "Error: it broke\n" }],
  ["while the cards are still being read", [API], null],
  ["with no space open", [], { code: 0, stdout: JSON.stringify({ repo: null, cards: [] }), stderr: "" }],
];
for (const [what, spaces, cards] of SHELL_LOOKS) {
  test(`in hive-v3, the block at the left of the head row looks for a chat that came back as a bare shell as it starts and every 5 seconds, also ${what}`, async () => {
    start({ spaces, terminals: [{ address: "t1", state: "live", labels: { "hive.chat": "/code/web" }, title: "zsh", created_ms: 1, foreground: { pid: 7 } }] });
    world.props = byId(world.layout, "hive-reader").content.props;
    const Hive = (await import("../../herdr/mods/hive/main.js")).default;
    const ends: Record<string, object | null> = {
      "cards.ts": cards,
      "limits.ts": { code: 0, stdout: JSON.stringify({ accounts: [] }), stderr: "" },
      "rented-totals.ts": { code: 0, stdout: "null", stderr: "" },
      "idle.ts": { code: 0, stdout: JSON.stringify({ idle: [], gone: [] }), stderr: "" },
    };
    /** Has all that was asked for end, also what is only asked for then, but for a read that never does. */
    const endAll = async () => {
      while (world.reads.length > 0) {
        const [, [file]] = world.asked.at(-world.reads.length);
        const end = world.reads.shift();
        const how = ends[path.basename(file)];
        if (how !== null) end(how);
        await new Promise(setImmediate);
      }
    };
    const looks = () => world.asked.filter(([, [file]]: [string, string[]]) => path.basename(file!) === "idle.ts").map(([, [, asked]]: [string, string[]]) => JSON.parse(asked!));
    const cx = context();
    const reader: any = new Hive();
    reader.init({}, cx);
    await endAll();
    assert.deepEqual(looks(), [{ pids: [7], folders: [] }]);
    for (const { ms, tick } of cx.timers) if (ms === 5000) tick(context());
    await endAll();
    assert.deepEqual(looks(), [{ pids: [7], folders: [] }, { pids: [7], folders: [] }]);
    world.visible = false;
    for (const { ms, tick } of cx.timers) if (ms === 5000) tick(context());
    await endAll();
    assert.equal(looks().length, cards === null ? 3 : 2, "none while the window can't be seen, once the cards were read or failed to be");
    assert.deepEqual(world.runs.filter(([asked]: [string]) => asked === "terminal.kill"), [], "something runs in it");
  });
}
