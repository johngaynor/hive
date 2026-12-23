import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { graphOf, readFactory } from "../../src/factory/factory.ts";
import { AUDITED, nested } from "../factory/nested-shared.ts";
import { THEME, context, fakeHerdr, newWorld, read as drawn, world } from "../fake-herdr.ts";

(globalThis as any).window = { paint_path: () => ({ size_full: () => ({ kids: [] }) }) }; // Herdr's own.

const stack = (active: string) => ({ id: "right-body", active, children: [] });

const asksFor = (view: string) => ["layout.select", { stack: "right-body", child: view }];

test("the row has the tab Dashboard with its count, and none for All spaces, then the icons of the routines, with no count while routines run and have ended, the factories, the terminals, the Hive view and the settings, and none for the machines, and each part of the layout but All spaces has one that asks for it", async () => {
  fakeHerdr();
  const routines = { running: [{ name: "flaky-tests", pid: 7, since: 1, ended: 4, waiting: 2 }], ended: [{ id: "flaky-tests-1", name: "flaky-tests", how: "stopped", runs: 4 }] };
  newWorld({ layout: stack("dashboard"), kept: { "hive-seen": { cards: [{ asks: { key: "q1" } }, { asks: { key: "q2" } }], routines } } });
  const { ViewsHead }: any = await import("../../herdr/mods/hive/views.js");
  const draw = () => drawn(new ViewsHead().draw(THEME));
  const { texts, ids } = draw();
  assert.deepEqual(texts.map(({ text }) => text), ["Dashboard", "2", "Vibe", "V3"]);
  const icons = ["view-routines", "view-factories", "view-work", "view-pixel", "view-settings"];
  assert.deepEqual([...ids.keys()].filter((id) => typeof id === "string"), ["view-tabs", "view-dashboard", "view-layout-vibe", "view-layout-v3", ...icons]);
  assert.deepEqual(icons.map((id) => ids.get(id).tip), ["Routines", "Factories", "Terminals", "Hive", "Settings"]);
  for (const [id, file] of [["view-routines", "cycle"], ["view-factories", "factory"]]) {
    const [picture] = ids.get(id!).kids;
    assert.equal(picture.file, `mods/hive/${file}.svg`);
    assert.ok(existsSync(path.join(import.meta.dirname, "../../herdr", picture.file)));
  }

  const { find }: any = await import("../../herdr/mods/hive/chat.js");
  const layout = JSON.parse(readFileSync(path.join(import.meta.dirname, "../../herdr/layouts/hive.json"), "utf8"));
  const { active, children } = find(layout, "right-body");
  const parts = children.map(({ id }: { id: string }) => id);
  assert.equal(active, "dashboard", "Herdr opens on it");
  assert.deepEqual(parts, ["work", "dashboard", "all-spaces", "routines", "pixel", "factories"]);
  for (const part of ["all-spaces", "routines", "factories"]) assert.deepEqual(find(layout, part).content, { mod: "hive", props: { part } });
  assert.equal(ids.get("view-all-spaces"), undefined, "the All spaces view is still in the layout, with no tab");
  for (const part of parts.filter((part: string) => part !== active && part !== "all-spaces")) {
    world.runs = [];
    ids.get(`view-${part}`).click();
    assert.deepEqual(world.runs, [asksFor(part)]);
  }

  /** The icons that are lit while the view shows. */
  const lit = (view: string) => {
    world.layout = stack(view);
    const { ids } = draw();
    return icons.filter((id) => {
      const icon = ids.get(id);
      const isLit = "fill" in icon;
      assert.deepEqual([icon.color, isLit && icon.fill], isLit ? ["foreground", "selected"] : ["muted", false]);
      return isLit;
    });
  };
  assert.deepEqual(parts.map(lit), [["view-work"], [], [], ["view-routines"], ["view-pixel"], ["view-factories"]]);
});

test("Herdr's first draws, before it knows its spaces and tabs, leave the Dashboard, and going to another tab then shows the terminals", async () => {
  fakeHerdr();
  newWorld({ layout: stack("dashboard") });
  const { Dashboard }: any = await import("../../herdr/mods/hive/dashboard.js");
  const view = new Dashboard(context());
  const draw = () => void view.draw(THEME);
  for (const state of [{ spaces: [] }, { spaces: null, tabs: [] }, { tabs: [{ id: "t1", active: true }] }]) {
    Object.assign(world, state);
    draw();
    draw();
    assert.deepEqual(world.runs, [], JSON.stringify(state));
  }
  world.tabs = [{ id: "t2", active: true }];
  draw();
  assert.deepEqual(world.runs, [asksFor("work")]);
});

test("a click on the word hive opens the Hive view, and the next one puts it away", async () => {
  fakeHerdr();
  newWorld({ layout: stack("dashboard") });
  const { togglePixel }: any = await import("../../herdr/mods/hive/pixel.js");
  togglePixel();
  world.layout = stack("pixel");
  togglePixel();
  assert.deepEqual(world.runs, [asksFor("pixel"), asksFor("work")]);
});

const says = (data: object) => ({ code: 0, stdout: JSON.stringify(data), stderr: "" });

/** Each row is a view, its part of the stack, and the file and the class that draw it. The Dashboard has a case of its own above. */
const VIEWS: [what: string, part: string, file: string, name: string][] = [
  ["the Routines tab", "routines", "routineview.js", "RoutinesView"],
  ["the Factories tab", "factories", "factories.js", "FactoriesView"],
  ["the Hive view", "pixel", "pixel.js", "PixelHive"],
];
for (const [what, part, file, name] of VIEWS) {
  test(`going to another of Herdr's tabs shows the terminals again in place of ${what}`, async () => {
    fakeHerdr();
    newWorld({ layout: stack(part), tabs: [{ id: "t1", active: true }] });
    const view = new (await import(`../../herdr/mods/hive/${file}`))[name](context());
    const draw = () => void view.draw(THEME, false, 800, 600, context());
    draw();
    assert.deepEqual(world.runs, []);
    world.tabs = [{ id: "t2", active: true }];
    draw();
    assert.deepEqual(world.runs, [asksFor("work")]);
  });
}

/** The Hive view over the tab t1, once these cards and machines were read, with the `cx` that it was made with. */
async function hiveView(cards: object[], machines: object[]) {
  fakeHerdr();
  newWorld({ layout: stack("pixel"), tabs: [{ id: "t1", active: true }] });
  const { PixelHive }: any = await import("../../herdr/mods/hive/pixel.js");
  /** Has the panel read these. */
  const reads = (cards: object[], machines: object[]) => Object.assign(world.kept, { "hive-seen": { space: "s1", repo: "/code/api", cards }, "hive-machines": machines });
  reads(cards, machines);
  const cx = context();
  const view = new PixelHive(cx);
  return { cx, reads, draw: (width: number, height: number) => view.draw(THEME, false, width, height, context()) };
}
const cardsOf = (...statuses: string[]) => statuses.map((status, i) => ({ folder: `/code/card-${i}`, status, asks: null, resume: null }));
const rentedOnes = (...states: string[]) => states.map((state, i) => ({ name: `rent-${i}`, state, isRented: true }));
/** What is in the hive scene, by the ids of its combs and its clouds. */
const standing = (el: any) => [...drawn(el).ids.keys()].filter((id) => /^scene-(comb|cloud)-/.test(id)).sort();

/** Each row is a room, the layout that fits it best, by its picture, how big that is in its own pixels, how big each of those is drawn, where its corner and the hive's middle are, the ids of its first two combs, and where the first card's cell and the second cloud are. */
const HIVES: [room: [number, number], name: string, own: [number, number], size: number, corner: [number, number], hive: [number, number], combs: [string, string], cell: [number, number], cloud: [number, number]][] = [
  [[1500, 500], "panel", [734, 210], 2, [16, 40], [367, 118], ["scene-comb--4,4", "scene-comb-4,-6"], [268, 164], [707, 87]],
  [[1600, 300], "strip", [734, 136], 2, [66, 14], [367, 86], ["scene-comb--4,2", "scene-comb-4,-4"], [268, 112], [710, 75]],
  [[480, 900], "square", [501, 460], 1, [-10, 220], [251, 238], ["scene-comb--4,8", "scene-comb-4,-8"], [152, 322], [472, 198]],
];
for (const [[width, height], name, [wide, high], size, corner, [hiveX, hiveY], combs, [cellX, cellY], [cloudX, cloudY]] of HIVES) {
  test(`the Hive view has the combs, the clouds and the bees of the hive scene in the layout ${name}, in the middle of a room of ${width} by ${height}, with no head row`, async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: 1_000_000_000_000 }); // The scene is at its first moment.
    const { draw } = await hiveView(cardsOf("Working", "Asking", "Stuck", "See PR", "No PR", "On PR", "Working"), rentedOnes("busy", "idle"));
    const room = draw(width, height);
    const { ids, texts } = drawn(room);
    assert.deepEqual([room.fill, room.whole, room.clips, room.kids.length, texts], ["#0f0e0d", true, true, 1, []]);
    const [scene] = room.kids;
    assert.deepEqual([scene.apartFromFlow, [scene.atLeft, scene.atTop], scene.wide, scene.high], [true, corner, wide * size, high * size]);
    const [floor] = scene.kids; // With its clear edge of a pixel of the picture, which is cut off.
    assert.deepEqual([floor.file, floor.atLeft, floor.atTop, floor.wide, floor.high], [`mods/hive/pixel/${name}.gif`, -size, -size, (wide + 2) * size, (high + 2) * size]);
    const [hive] = ids.get("scene-hive").kids; // It is 60 to the left of its middle and 77 over it.
    assert.deepEqual([hive.atLeft, hive.atTop], [(hiveX - 60) * size, (hiveY - 77) * size]);
    assert.deepEqual(standing(room), [...combs, "scene-cloud-0", "scene-cloud-1"].sort());
    // The bee that circles the card that asks, the one that sits on the stuck one, and the two around the hive.
    for (const id of ["scene-bee-1", "scene-bee-2", "scene-bee-home-0", "scene-bee-home-1"]) assert.ok(ids.has(id), id);
    // The box of a cell is 11 to the left of where it stands and 28 over it, that of a cloud 40 and 14, and that of a bee 3 and 2.
    const cell = ids.get(combs[0]).kids.filter(({ wide }: { wide: number }) => wide === 22 * size)[5]; // From back to front, the first card's is the sixth.
    const cloud = ids.get("scene-cloud-1").kids[0];
    const bee = ids.get("scene-bee-home-0"); // It starts 54 to the right of the hive's middle and 46 over it.
    const places = { cell: [cell.atLeft, cell.atTop], cloud: [cloud.atLeft, cloud.atTop], bee: [bee.atLeft, bee.atTop] };
    const from = (x: number, y: number) => [x * size, y * size];
    assert.deepEqual(places, { cell: from(cellX - 11, cellY - 28), cloud: from(cloudX - 40, cloudY - 14), bee: from(hiveX + 54 - 3, hiveY - 46 - 2) });
  });
}

test("in the Hive view, a card whose answer or resume is on its way has no bubble over its cell any more", async () => {
  const [asks, stuck] = cardsOf("Asking", "Stuck");
  const { draw } = await hiveView([{ ...asks, asks: { key: "q1" } }, { ...stuck, resume: { key: "r1" } }], []);
  /** What is over the combs and the bees, which have an id each, and the floor, which has a file. */
  const bubbles = () => draw(1500, 500).kids[0].kids.filter((kid: object) => !("elementId" in kid) && !("file" in kid)).length;
  assert.equal(bubbles(), 2);
  world.kept["hive-answers"] = { q1: "Yes" };
  assert.equal(bubbles(), 1);
  world.kept["hive-answers"] = { q1: "Yes", r1: null };
  assert.equal(bubbles(), 0);
});

test("the Hive view has only the dark of the hive scene before Herdr has said how much room there is", async () => {
  const { draw } = await hiveView(cardsOf("Working"), []);
  const room = draw(Infinity, Infinity);
  assert.deepEqual([room.fill, room.whole, room.kids], ["#0f0e0d", true, []]);
});

test("in the Hive view, the comb of a new card rises as the time goes by, and each card and machine keeps its place when the room gets another layout", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_000_000_000_000 });
  const seven = cardsOf(...Array(7).fill("Working"));
  const { draw, reads } = await hiveView([], rentedOnes("idle", "idle"));
  draw(1500, 500);
  reads(seven, rentedOnes("idle", "idle"));
  /** How many cells of the first comb show. A cell's box is 22 wide, and what blinks on it is less. */
  const cells = () => drawn(draw(1500, 500)).ids.get("scene-comb--4,4").kids.filter(({ wide }: { wide: number }) => wide === 22 * 2).length;
  assert.equal(cells(), 0);
  t.mock.timers.tick(450);
  const some = cells();
  assert.ok(some > 0 && some < 7, `${some} cells are up, the core first`);
  t.mock.timers.tick(5000);
  assert.equal(cells(), 7);

  // With its first cards and the first machine gone, the seventh card would get the first comb and the machine the first cloud, were they given out afresh.
  reads(seven.slice(6), rentedOnes("idle", "idle").slice(1));
  draw(1500, 500);
  t.mock.timers.tick(5000);
  assert.deepEqual([standing(draw(1500, 500)), standing(draw(480, 900))], [["scene-cloud-1", "scene-comb-4,-6"], ["scene-cloud-1", "scene-comb-4,-8"]]);
});

const V3 = JSON.parse(readFileSync(path.join(import.meta.dirname, "../../herdr/layouts/hive-v3.json"), "utf8"));
/** Each row is the layout, whether the window can be seen, and whether the Hive view is drawn again. */
const TICKS: [what: string, layout: object, visible: boolean, drawn: boolean][] = [
  ["while it shows", stack("pixel"), true, true],
  ["but not while the window is hidden", stack("pixel"), false, false],
  ["but not while the terminals show", stack("work"), true, false],
  ["but not in hive-v3", V3, true, false],
];
for (const [what, layout, visible, again] of TICKS) {
  test(`the Hive view is drawn again every 62 ms, ${what}`, async () => {
    const { cx } = await hiveView([], []);
    Object.assign(world, { layout, visible });
    assert.deepEqual(cx.timers.map(({ ms }: { ms: number }) => ms), [62]);
    const later = context();
    cx.timers[0].tick(later);
    assert.equal(later.notified, again ? 1 : 0);
  });
}

/** A factory's graph of one step, as graphOf gives it, and what its flowchart says below its name. */
const ONE = {
  name: "One",
  steps: [{ name: "build", agent: "foreman", main: true, model: "opus", web: false, may: "change", card: "", gates: [] }],
  starts: [{ step: "build" }],
  edges: [{ from: "build", to: "end" }],
};
const ONE_DRAWN = ["start", "end", "build", "foreman", "main session", "opus"];
/** A graph with a label on an edge between two steps, and on one from a step to itself, which is a chip. */
const BY_LABEL = {
  name: "By label",
  steps: ["triage", "fast", "plan"].map((name) => ({ ...ONE.steps[0]!, name })),
  starts: [{ step: "triage" }],
  edges: [
    { from: "triage", to: "fast", label: "Flow/fast", when: "It is clear." },
    { from: "triage", to: "plan" },
    { from: "fast", to: "end" },
    { from: "plan", to: "plan", label: "Flow/again", when: "It fails." },
    { from: "plan", to: "end", when: "It holds." },
  ],
};
const CLICK = "Click a factory to draw it";
/** The button below the groups that starts a chat to make a space. */
const NEW = "New space…";
/** What factories.ts says of a factory, as `hive factories --json` has it, with `more` on top. */
const factory = (name: string, whose: "space" | "hive", more: object = {}) => ({ name, whose, folder: `/f/${whose}/${name}`, called: `${whose}'s ${name}`, used: false, graph: ONE, ...more });
const space = (name: string, more: object = {}) => ({
  name,
  folder: `/spaces/${name}`,
  uses: { written: "default", name: "default", whose: "hive", folder: "/f/hive/default", called: "hive's factory default" },
  factories: [factory("default", "hive", { used: true })],
  ...more,
});
/** What a space's group says when it uses hive's default and has none of its own. */
const plain = (name: string) => [name, `/spaces/${name}`, "Change…", "Uses hive's factory default", "●", "default", "hive's", "in use"];
const UNREADABLE = "Couldn't read the factories: hive can't read your spaces: EACCES: permission denied";
const NOT_JSON = `Couldn't read the factories: ${(() => {
  try {
    return JSON.parse("not json");
  } catch (error) {
    return (error as Error).message;
  }
})()}`;

/** The graph of a factory with a step that has steps of its own worker inside it. */
const AUDITED_GRAPH = (() => {
  const folder = mkdtempSync(path.join(tmpdir(), "hive-graph-"));
  try {
    return graphOf(readFactory(nested(folder, AUDITED)));
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
})();

/** Each row is the label of the space of the repo you are in, how factories.ts ended, what the tab says, and which of that is in red. */
const FACTORIES: [what: string, label: string | null, said: object, texts: string[], red: string[]][] = [
  [
    "spaces are in hive's order, with the current one first, and below them the factory it uses",
    "Space/hive",
    says({ spaces: [space("api"), space("hive"), space("web")] }),
    [...plain("hive"), ...plain("api"), ...plain("web"), NEW, "hive's default", ...ONE_DRAWN],
    [],
  ],
  ["no space is the current one", "Space/gone", says({ spaces: [space("api"), space("hive")] }), [...plain("api"), ...plain("hive"), NEW, CLICK], []],
  [
    "the current space uses hive's default, drawn with each step, badge, way in and when",
    "Space/acme",
    says({ spaces: [space("acme", { factories: [factory("default", "hive", { used: true, graph: graphOf(readFactory("test/fixture/factory")) })] })] }),
    [
      ...plain("acme"),
      NEW,
      "hive's default",
      "start",
      "end",
      ...["research", "foreman", "main session", "fable", "web", "may: edit"],
      ...["fast", "foreman", "main session", "opus"],
      ...["plan", "foreman", "main session", "opus"],
      ...["build", "foreman", "main session", "opus"],
      ...["review", "reviewer", "fresh session", "opus", "may: read"],
      ...["qa", "foreman", "main session", "opus"],
      ...["pr", "foreman", "main session", "sonnet", "card Flow/fast"],
      "Flow/research",
      "Flow/fast",
      "The human approved something.",
      "The human approved nothing.",
      "Nothing must be fixed.",
      "Every item that shows in the app was seen to work, or there was nothing to try.",
      "The pull request is open and has all of the work.",
      "Something must be fixed.",
      "An item didn't work.",
      "You settled a conflict, fixed a failed check or made the changes of the human's review, and have not pushed it.",
    ],
    [],
  ],
  [
    "a label leads to a step from another step, and from a step back to itself",
    "Space/acme",
    says({ spaces: [space("acme", { factories: [factory("default", "hive", { used: true, graph: BY_LABEL })] })] }),
    [
      ...plain("acme"),
      NEW,
      "hive's default",
      "start",
      "end",
      ...["triage", "foreman", "main session", "opus"],
      ...["fast", "foreman", "main session", "opus"],
      ...["plan", "foreman", "main session", "opus", "back to plan: Flow/again · It fails."],
      "Flow/fast · It is clear.",
      "It holds.",
    ],
    [],
  ],
  [
    "the factory in use has a step with steps inside it, whose worker shares one session among its own there",
    "Space/acme",
    says({ spaces: [space("acme", { factories: [factory("default", "hive", { used: true, graph: AUDITED_GRAPH })] })] }),
    [
      ...plain("acme"),
      NEW,
      "hive's default",
      "start",
      "end",
      ...["triage", "lead", "main session", "opus"],
      ...["first", "auditor", "shared session", "opus", "may: read"],
      ...["count", "checker", "fresh session", "opus", "may: read"],
      ...["second", "auditor", "shared session", "opus", "may: read"],
      ...["release", "lead", "main session", "opus"],
      "It is out.",
      "It needs another audit.",
    ],
    [],
  ],
  [
    "the factory that the current space uses can't be used, so its problems are where the chart would be",
    "Space/acme",
    says({ spaces: [space("acme", { factories: [factory("default", "hive", { used: true, graph: undefined, problems: ["factory.yaml: isn't YAML"] })] })] }),
    [...plain("acme"), "can't be used", "- factory.yaml: isn't YAML", NEW, "hive's default", "can't be used", "- factory.yaml: isn't YAML"],
    ["can't be used", "- factory.yaml: isn't YAML", "can't be used", "- factory.yaml: isn't YAML"],
  ],
  [
    "a space uses its own factory, which hides hive's of the same name",
    null,
    says({
      spaces: [
        space("acme", {
          uses: { written: "default", name: "default", whose: "space", folder: "/f/space/default", called: "the space acme's factory default" },
          factories: [factory("default", "space", { used: true, hides: true }), factory("small", "space"), factory("default", "hive")],
        }),
      ],
    }),
    ["acme", "/spaces/acme", "Change…", "Uses the space acme's factory default", "●", "default", "the space's", "in use", "small", "the space's", "default", "hive's", "the space's own default hides it", NEW, CLICK],
    [],
  ],
  [
    "a space can't be used",
    null,
    says({ spaces: [space("acme", { uses: undefined, problem: "/spaces/acme/hive.yaml isn't there", factories: [factory("default", "hive")] }), space("good")] }),
    ["acme", "/spaces/acme", "Fix in chat", "/spaces/acme/hive.yaml isn't there", "default", "hive's", ...plain("good"), NEW, CLICK],
    ["/spaces/acme/hive.yaml isn't there"],
  ],
  [
    "a factory can't be used, and the others still draw",
    null,
    says({
      spaces: [
        space("acme", { factories: [factory("broken", "space", { graph: undefined, problems: ["factory.yaml: isn't YAML", "steps: has none"] }), factory("default", "hive", { used: true })] }),
        space("good"),
      ],
    }),
    ["acme", "/spaces/acme", "Change…", "Uses hive's factory default", "broken", "the space's", "can't be used", "- factory.yaml: isn't YAML", "- steps: has none", "●", "default", "hive's", "in use", ...plain("good"), NEW, CLICK],
    ["can't be used", "- factory.yaml: isn't YAML", "- steps: has none"],
  ],
  ["there are no spaces", null, says({ spaces: [] }), ["There are no spaces in ~/.hive/spaces.", NEW], []],
  ["the spaces can't be read", null, { code: 1, stdout: "", stderr: "node:fs:1\n\nHiveError: hive can't read your spaces: EACCES: permission denied\n    at listSpaces" }, [UNREADABLE, NEW], [UNREADABLE]],
  ["factories.ts prints no JSON", null, { code: 0, stdout: "not json", stderr: "" }, [NOT_JSON, NEW], [NOT_JSON]],
];
for (const [what, label, said, texts, red] of FACTORIES) {
  test(`the Factories tab draws what factories.ts says when ${what}`, async () => {
    fakeHerdr();
    newWorld({ layout: stack("factories"), tabs: [{ id: "t1", active: true }], kept: { "hive-seen": { label } } });
    const { FactoriesView }: any = await import("../../herdr/mods/hive/factories.js"); // TypeScript takes it for factories.ts, which is beside it.
    const view = new FactoriesView(context());
    const draw = (cx = context()) => drawn(view.draw(THEME, false, 800, 600, cx)).texts;
    const cx = context();
    assert.deepEqual(draw(cx).map(({ text }) => text), ["Looking…"]);
    assert.deepEqual(world.asked, [["node", ["/home/herdr/mods/hive/factories.ts"]]]);
    world.reads.shift()(said);
    await Promise.all(cx.spawned);
    const shown = draw();
    assert.deepEqual(shown.map(({ text }) => text), texts);
    if (texts.includes("Fix in chat")) {
      const ids = drawn(view.draw(THEME, false, 800, 600, context())).ids;
      assert.ok(ids.has("factories-acme-fix") && !ids.has("factories-acme-change"), "a space that can start no card has Fix in chat in place of Change…");
    }
    if (texts.includes("shared session")) {
      const tips = [...drawn(view.draw(THEME, false, 800, 600, context())).ids].filter(([id]) => String(id).endsWith("-session")).map(([, { tip }]) => tip);
      assert.deepEqual(tips, Array(2).fill("auditor carries on its session within audit"));
    }
    assert.deepEqual(shown.filter(({ color }) => color === "ansi1").map(({ text }) => text), red);
  });
}

/** A space's own factory with a graph of its own, unlike ONE's. */
const SMALL = {
  name: "Small",
  steps: [
    { name: "draft", agent: "writer", main: true, model: "sonnet", web: false, may: "change", card: "", gates: [] },
    { name: "check", agent: "checker", main: false, model: "opus", web: false, may: "read", card: "", gates: [] },
  ],
  starts: [{ step: "draft" }],
  edges: [{ from: "draft", to: "check" }, { from: "check", to: "end", when: "It passed." }],
};
const SMALL_DRAWN = ["space's small", "start", "end", "draft", "writer", "main session", "sonnet", "check", "checker", "fresh session", "opus", "may: read", "It passed."];
/** The current space acme, with its own small and broken and hive's default in use, and other, which uses the same default of hive's. */
const CLICKED = (mine = [factory("small", "space", { graph: SMALL }), factory("broken", "space", { graph: undefined, problems: ["factory.yaml: isn't YAML"] })]) =>
  says({ spaces: [space("acme", { factories: [...mine, factory("default", "hive", { used: true })] }), space("other")] });
const IN_USE = ["factories-acme-factory-2", "factories-other-factory-0"];

/** Each row is the factory clicked, what each read after the click says, what the chart then says, which of that is in red, and the rows marked as the one drawn. */
const CLICKS: [what: string, row: string, after: object[], chart: string[], red: string[], marked: string[]][] = [
  ["a space's own factory is drawn with its own steps", "factories-acme-factory-0", [], SMALL_DRAWN, [], ["factories-acme-factory-0"]],
  ["a factory that can't be used shows its problems in place of the chart", "factories-acme-factory-1", [], ["space's broken", "can't be used", "- factory.yaml: isn't YAML"], ["can't be used", "- factory.yaml: isn't YAML"], ["factories-acme-factory-1"]],
  ["a chosen factory stays after another read", "factories-acme-factory-0", [CLICKED()], SMALL_DRAWN, [], ["factories-acme-factory-0"]],
  ["a chosen factory that is gone falls back to the one in use, and isn't drawn again when it comes back", "factories-acme-factory-0", [CLICKED([]), CLICKED()], ["hive's default", ...ONE_DRAWN], [], IN_USE],
];
for (const [what, clicked, after, chart, red, marked] of CLICKS) {
  test(`a click on a factory in the Factories tab: ${what}, and the tab changes nothing`, async () => {
    fakeHerdr();
    newWorld({ layout: stack("factories"), tabs: [{ id: "t1", active: true }], kept: { "hive-seen": { label: "Space/acme" } } });
    const { FactoriesView }: any = await import("../../herdr/mods/hive/factories.js");
    const start = context();
    const view = new FactoriesView(start);
    const see = (cx = context()) => drawn(view.draw(THEME, false, 800, 600, cx)).ids;
    /** The words of each space's group, and the rows marked as the one drawn. */
    const listed = (ids: Map<string, any>) => ["factories-acme", "factories-other"].map((id) => drawn(ids.get(id)).texts.map(({ text }) => text));
    const marks = (ids: Map<string, any>) => [...ids.keys()].filter((id) => /^factories-\w+-factory-\d+$/.test(id) && ids.get(id).fill === "selected");
    const cx = context();
    see(cx);
    world.reads.shift()(CLICKED());
    await Promise.all(cx.spawned);
    const before = see();
    assert.deepEqual(drawn(before.get("factories-chart")).texts.map(({ text }) => text), ["hive's default", ...ONE_DRAWN]);
    assert.deepEqual(marks(before), IN_USE, "the one in use is drawn at first");

    const click = context();
    before.get(clicked).click(undefined, click);
    assert.equal(click.notified, 1);
    for (const said of after) {
      const tick = context();
      start.timers[0]!.tick(tick);
      world.reads.shift()(said);
      await Promise.all(tick.spawned);
    }
    const ids = see();
    if (after.length === 0) assert.deepEqual(listed(ids), listed(before), "the list still draws as it did");
    const texts = drawn(ids.get("factories-chart")).texts;
    assert.deepEqual(texts.map(({ text }) => text), chart);
    assert.deepEqual(texts.filter(({ color }) => color === "ansi1").map(({ text }) => text), red);
    assert.deepEqual(marks(ids), marked);
    assert.deepEqual(world.runs, []);
    assert.deepEqual(world.hcs, [], "it starts no chat");
    assert.deepEqual(world.asked, Array.from({ length: 1 + after.length }, () => ["node", ["/home/herdr/mods/hive/factories.ts"]]), "it only reads the factories");
  });
}

/** The folder of the Herdr space you are in, which is no space's in ~/.hive/spaces. */
const HERDR_FOLDER = "/code/shop";
const herdrSpace = (more: object = {}) => ({ id: "s1", name: "shop", active: true, folder: HERDR_FOLDER, tabs: [{ id: "t1", active: true }], ...more });
const CHANGE = "Claude Code in this space's folder, to change it with hive space";

const FIX = "Claude Code in this space's folder, told why no card of it starts, to fix it with hive space";
/** Why no card of the space other starts, in hive's words, with what a shell would change if it read it as part of a command. */
const REASON = `The space other has no repo: "/spaces/other/repos" is empty. Add one with \`hive space repo other <folder>\`, not $(ln -s).`;
/** As CLICKED, with other a space that can start no card. */
const BROKEN = says({ spaces: [space("acme"), space("other", { uses: undefined, problem: REASON, factories: [factory("default", "hive")] })] });

const NEW_SPACE = "Claude Code in this Herdr space's folder, to make a hive space for its repo with hive space new";
const FIRST_NEW = "I want to make a new hive space.";
const AWAY = "Chats run only on this computer, and this space is on another one.";
const NONE_OPEN = "Open a space to chat in it.";

/** Each row is the Herdr space, the id of the button clicked, what it says when pointed at, which is CHANGE, FIX or NEW_SPACE when a click starts a chat, what was read of the spaces, and the folder that the chat starts in and its first message, when it starts one. */
const CHANGES: [what: string, herdr: object, button: string, tip: string, said: object, folder?: string, first?: string][] = [
  ["Change… of the current space", herdrSpace(), "factories-acme-change", CHANGE, CLICKED(), "/spaces/acme", ""],
  ["Change… of another space", herdrSpace(), "factories-other-change", CHANGE, CLICKED(), "/spaces/other", ""],
  ["Change… of any space, with the Herdr space on another computer", herdrSpace({ machine: "you@mini-1" }), "factories-other-change", AWAY, CLICKED()],
  ["Change… of any space, with no Herdr space open", herdrSpace({ active: false }), "factories-other-change", NONE_OPEN, CLICKED()],
  ["Fix in chat of a space that can start no card", herdrSpace(), "factories-other-fix", FIX, BROKEN, "/spaces/other", REASON],
  ["Fix in chat of any space, with the Herdr space on another computer", herdrSpace({ machine: "you@mini-1" }), "factories-other-fix", AWAY, BROKEN],
  ["Fix in chat of any space, with no Herdr space open", herdrSpace({ active: false }), "factories-other-fix", NONE_OPEN, BROKEN],
  ["New space…, with no spaces yet", herdrSpace(), "factories-new-space", NEW_SPACE, says({ spaces: [] }), HERDR_FOLDER, FIRST_NEW],
  ["New space…, with the Herdr space on another computer", herdrSpace({ machine: "you@mini-1" }), "factories-new-space", AWAY, CLICKED()],
  ["New space…, with no Herdr space open", herdrSpace({ active: false }), "factories-new-space", NONE_OPEN, CLICKED()],
];
for (const [what, herdr, id, tip, said, folder, first] of CHANGES) {
  const starts = folder !== undefined;
  test(`a click on ${what} in the Factories tab ${starts ? "starts a chat in its folder, in the Chat section of the Herdr space you are in" : "is dimmed and starts nothing"}`, async () => {
    fakeHerdr();
    newWorld({ layout: stack("factories"), spaces: [herdr], kept: { "hive-seen": { label: "Space/acme" } } });
    const { FactoriesView }: any = await import("../../herdr/mods/hive/factories.js");
    const view = new FactoriesView(context());
    const see = (cx = context()) => drawn(view.draw(THEME, false, 800, 600, cx)).ids;
    const cx = context();
    see(cx);
    world.reads.shift()(said);
    await Promise.all(cx.spawned);
    const button = see().get(id);
    assert.equal(button.tip, tip);
    const read = ["node", ["/home/herdr/mods/hive/factories.ts"]];
    if (!starts) {
      assert.equal(button.color, "dim");
      const press = context();
      button.click({}, press);
      assert.deepEqual(press.spawned, [], "a click does nothing");
      assert.deepEqual(world.asked, [read]);
      assert.deepEqual(world.hcs, []);
      return;
    }

    const press = context();
    button.click({}, press);
    press.open = false;
    see().get(id).click({}, context());
    assert.deepEqual(world.asked, [read, ["node", ["/home/herdr/mods/hive/cards.ts", folder], { timeout: 10_000 }], ["node", ["/home/herdr/mods/hive/chat-account.ts"], { timeout: 10_000 }]], "a second click while it starts reads nothing more");
    world.reads.shift()({ code: 0, stdout: JSON.stringify({ repo: null, label: null, cards: [], watch: null, start: null, space: folder, noRepo: null }), stderr: "" });
    world.reads.shift()({ code: 0, stdout: '"/home/.hive/accounts/second"\n', stderr: "" });
    await Promise.all(press.spawned);

    assert.equal(world.hcs.length, 1);
    const [args] = world.hcs[0];
    assert.deepEqual(args.slice(0, 8), ["run", "--bg", "--json", "--no-parent", "--cwd", folder, "--label", `hive.chat=${HERDR_FOLDER}`]);
    assert.equal(args.at(-2), first, "Fix in chat's first message is the reason, just as the group shows it, New space…'s says that a space is wanted, and Change… gives none");
    assert.equal(args.at(-1), "/home/.hive/accounts/second", "it runs on the chosen account");
    assert.deepEqual(world.kept["hive-chats"], { [HERDR_FOLDER]: "t1" });
    assert.deepEqual(world.written, [], "the tab writes nothing");
    assert.ok(!drawn(view.draw(THEME, false, 800, 600, context())).texts.some(({ text }) => text.startsWith("Couldn't start a chat")));
  });
}

test("a chat that Change… can't start says why in red below the groups, and the next click tries again", async () => {
  fakeHerdr();
  newWorld({ layout: stack("factories"), spaces: [herdrSpace()], kept: { "hive-seen": { label: "Space/acme" } }, hcEnds: { code: 1, stdout: "", stderr: "no room\n" } });
  const { FactoriesView }: any = await import("../../herdr/mods/hive/factories.js");
  const view = new FactoriesView(context());
  const see = (cx = context()) => drawn(view.draw(THEME, false, 800, 600, cx));
  const cx = context();
  see(cx);
  world.reads.shift()(CLICKED());
  await Promise.all(cx.spawned);
  const press = context();
  see().ids.get("factories-other-change").click({}, press);
  press.open = false;
  world.reads.shift()({ code: 1, stdout: "", stderr: "" });
  world.reads.shift()({ code: 0, stdout: "null\n", stderr: "" });
  await Promise.all(press.spawned);

  const { texts } = see();
  assert.deepEqual(texts.at(-1), { text: "Couldn't start a chat: no room", color: "ansi1" }, "it is in red below the groups and the chart");
  assert.equal(world.kept["hive-chats"], undefined);
  see().ids.get("factories-other-change").click({}, context());
  assert.equal(world.asked.length, 5, "the next click tries again, with the two reads of a chat that starts");
});
