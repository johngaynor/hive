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

test("the row has the tabs Dashboard with its count and Rented, and none for All spaces, then the icons of the routines, with no count while routines run and have ended, the machines with their count, the factories, the terminals, the pixel hive and the settings, and each part of the layout but All spaces has one that asks for it", async () => {
  fakeHerdr();
  const routines = { running: [{ name: "flaky-tests", pid: 7, since: 1, ended: 4, waiting: 2 }], ended: [{ id: "flaky-tests-1", name: "flaky-tests", how: "stopped", runs: 4 }] };
  newWorld({ layout: stack("dashboard"), kept: { "hive-seen": { cards: [{ asks: { key: "q1" } }, { asks: { key: "q2" } }], routines }, "hive-all-machines": { count: 3, level: "critical" } } });
  const { ViewsHead }: any = await import("../../herdr/mods/hive/views.js");
  const draw = () => drawn(new ViewsHead().draw(THEME));
  const { texts, ids } = draw();
  assert.deepEqual(texts.map(({ text }) => text), ["Dashboard", "2", "Rented","Vibe", "V3", "3"]);
  const icons = ["view-routines", "view-machines", "view-factories", "view-work", "view-pixel", "view-settings"];
  assert.deepEqual([...ids.keys()].filter((id) => typeof id === "string"), ["view-tabs", "view-dashboard", "view-rented", "view-layout-vibe", "view-layout-v3", ...icons]);
  assert.deepEqual(icons.map((id) => ids.get(id).tip), ["Routines", "Machines", "Factories", "Terminals", "Hive", "Settings"]);
  for (const [id, file] of [["view-routines", "cycle"], ["view-machines", "machine"], ["view-factories", "factory"]]) {
    const [picture] = ids.get(id!).kids;
    assert.equal(picture.file, `mods/hive/${file}.svg`);
    assert.ok(existsSync(path.join(import.meta.dirname, "../../herdr", picture.file)));
  }

  // The number is in the icon's own box, so a click on it is one on the icon.
  for (const [count, level, number] of [[3, "critical", [{ text: "3", color: "ansi1" }]], [1, "warning", [{ text: "1", color: "blocked" }]], [0, "pending", []]] as const) {
    world.kept["hive-all-machines"] = { count, level };
    assert.deepEqual(drawn(draw().ids.get("view-machines")).texts, number, level);
  }

  const { find }: any = await import("../../herdr/mods/hive/chat.js");
  const layout = JSON.parse(readFileSync(path.join(import.meta.dirname, "../../herdr/layouts/hive.json"), "utf8"));
  const { active, children } = find(layout, "right-body");
  const parts = children.map(({ id }: { id: string }) => id);
  assert.equal(active, "dashboard", "Herdr opens on it");
  assert.deepEqual(parts, ["work", "dashboard", "all-spaces", "routines", "pixel", "machines", "rented", "factories"]);
  for (const part of ["all-spaces", "routines", "rented", "factories"]) assert.deepEqual(find(layout, part).content, { mod: "hive", props: { part } });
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
  assert.deepEqual(parts.map(lit), [["view-work"], [], [], ["view-routines"], ["view-pixel"], ["view-machines"], [], ["view-factories"]]);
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

test("a click on the word hive opens the pixel hive, and the next one puts it away", async () => {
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
  ["the Machines tab", "machines", "machines.js", "MachinesView"],
  ["the Rented tab", "rented", "rented.js", "RentedView"],
  ["the Factories tab", "factories", "factories.js", "FactoriesView"],
  ["the pixel hive", "pixel", "pixel.js", "PixelHive"],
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

test("the bees of the pixel hive have more or fewer small bees at the next draw after the cards were read with other numbers of open subagents", async () => {
  fakeHerdr();
  newWorld({ layout: stack("pixel"), tabs: [{ id: "t1", active: true }] });
  const { PixelHive }: any = await import("../../herdr/mods/hive/pixel.js");
  const view = new PixelHive(context());
  /** The pictures of the bees around the hive, each with its place, once the cards were read with these numbers. */
  const bees = (...open: number[]) => {
    world.kept["hive-seen"] = { cards: [{ status: "Stuck", asks: null, resume: null, subagents: 1 }, ...open.map((subagents) => ({ status: "Working", asks: null, subagents }))] };
    const pictures = (node: any): any[] => (node === null || typeof node !== "object" ? [] : "file" in node ? [node.file] : node.kids.flatMap(pictures));
    return pictures(view.draw(THEME, false, 800, 600, context())).filter((file) => /(bee|furious)-\d/.test(file)).map((file) => file.replace("mods/hive/pixel/", ""));
  };
  assert.deepEqual(bees(0, 3), ["furious-1.gif", "bee-2.gif", "bee-3-with-3.gif"]);
  assert.deepEqual(bees(1, 2), ["furious-1.gif", "bee-2-with-1.gif", "bee-3-with-2.gif"]);
  assert.deepEqual(bees(4, 0), ["furious-1.gif", "bee-2-with-3.gif", "bee-3.gif"]);
});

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
