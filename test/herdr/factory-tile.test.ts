// Starts hive: none
// The Factory tile of V3's Settings view, herdr/mods/hive/factory-tile.js: the
// flowchart of the factory that the Space tile beside it last read as the one in
// use, or whose row was clicked there. The Space tile's own tests are in
// space-tab.test.ts, and where each part of a chart goes is in flow.test.ts.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { graphOf, readFactory } from "../../src/factory/factory.ts";
import { AUDITED, nested } from "../factory/nested-shared.ts";
import { THEME, context, fakeHerdr, newWorld, read as drawn, world } from "../fake-herdr.ts";

const says = (said: object) => ({ code: 0, stdout: JSON.stringify(said), stderr: "" });
const FAILS = { code: 1, stdout: "", stderr: "HiveError: EACCES: permission denied\n    at listSpaces" };
const FAILED = "Couldn't read the space: EACCES: permission denied";
const CLICK = "Click a factory to draw it";

const step = (name: string, more: object = {}) => ({ name, agent: "foreman", main: true, model: "opus", web: false, may: "change", card: "", gates: [], ...more });
/** A graph of the one step `name`, and what its chart says below the head line. */
const one = (name: string) => ({ name, steps: [step(name)], starts: [{ step: name }], edges: [{ from: name, to: "end" }] });
const oneSays = (name: string) => ["start", "end", name, "foreman", "main session", "opus"];
/** A graph with gates, every badge, a chip and a label on an edge. */
const FULL = {
  name: "Full",
  steps: [
    step("build", { model: "", web: true, may: "edit", card: "Flow/research", gates: [{ name: "lint" }, { name: "types", label: "Flow/typed" }] }),
    step("check", { agent: "checker", main: false, model: "sonnet", may: "read" }),
  ],
  starts: [{ step: "build" }],
  edges: [{ from: "build", to: "check", label: "Flow/fast" }, { from: "check", to: "check", when: "It isn't done." }, { from: "check", to: "end", when: "It passed." }],
};
/** A graph with a label and a when on an edge between two steps, and on one from a step to itself, which is a chip. */
const BY_LABEL = {
  name: "By label",
  steps: ["triage", "fast", "plan"].map((name) => step(name)),
  starts: [{ step: "triage" }],
  edges: [
    { from: "triage", to: "fast", label: "Flow/fast", when: "It is clear." },
    { from: "triage", to: "plan" },
    { from: "fast", to: "end" },
    { from: "plan", to: "plan", label: "Flow/again", when: "It fails." },
    { from: "plan", to: "end", when: "It holds." },
  ],
};
/** The graph, as hive gives it, of a factory with a step that has steps of its own worker inside it. */
const AUDITED_GRAPH = (() => {
  const folder = mkdtempSync(path.join(tmpdir(), "hive-graph-"));
  try {
    return graphOf(readFactory(nested(folder, AUDITED)));
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
})();
/** What space.ts prints of a factory, whose graph has one step that is called as it is. */
const factory = (name: string, whose: "space" | "repo", more: object = {}) => ({ name, whose, folder: `/${whose}/factories/${name}`, called: `${whose}'s factory ${name}`, used: false, graph: one(`${whose}-${name}`), ...more });
const DEFAULT = factory("default", "space", { used: true });
const DOCS = factory("docs", "space");
const REPOS_DEFAULT = factory("default", "repo");
const BROKEN = factory("broken", "space", { graph: undefined, problems: ["factory.yaml: isn't YAML", "steps: has none"] });
const having = (factories: object[], name = "acme") => says({ space: { name, folder: `/spaces/${name}`, label: `Space/${name}`, claudeMd: false, uses: "space's factory default", factories, repos: [], designs: [{ kind: "system" }, { kind: "prototypes" }] } });
const DEFAULT_SAYS = ["space's factory default", ...oneSays("space-default")];
const DOCS_SAYS = ["space's factory docs", ...oneSays("space-docs")];
const BROKEN_SAYS = ["space's factory broken", "can't be used", "- factory.yaml: isn't YAML", "- steps: has none"];

const herdrSpace = (id: string, more: object = {}) => ({ id, name: id, active: true, folder: `/code/${id}`, tabs: [], ...more });
/** What main.js tells of the Herdr space `space`, whose repo's space has `label`. */
const told = (space: string, label: string | null) => ({ space, label, cards: [] });

/** The node `id` in `node`, or undefined. */
const find = (node: any, id: string): any => (node.id === id ? node : (node.children ?? []).map((kid: any) => find(kid, id)).find(Boolean));

/** The Factory tile beside the Space tile in V3's Settings, in Herdr's space s1, with what `more` changes of the world. */
async function tiles(more: object = {}) {
  fakeHerdr();
  (globalThis as any).window = { paint_path: () => ({ size_full: () => ({ kids: [] }) }) }; // Herdr's own, which draws a path.
  const layout = JSON.parse(readFileSync(path.join(import.meta.dirname, "../../herdr/layouts/hive-v3.json"), "utf8"));
  newWorld({ layout, spaces: [herdrSpace("s1")], kept: { "hive-seen": told("s1", "Space/acme") }, ...more });
  world.answer = (what: string, asked: { child: string }) => {
    if (what === "layout.select") find(world.layout, "v3-views").active = asked.child;
  };
  const { SettingsSpaceTile }: any = await import("../../herdr/mods/hive/settings-space-tile.js");
  const { FactoryTile }: any = await import("../../herdr/mods/hive/factory-tile.js");
  const { pickV3View }: any = await import("../../herdr/mods/hive/v3-view.js");
  pickV3View("settings");
  const start = context();
  const beside = new SettingsSpaceTile(start);
  const whole = new FactoryTile();
  const list = () => drawn(beside.draw(THEME, false, 300, 600, context())).ids;
  const see = () => drawn(whole.draw(THEME));
  /** What is under the title. */
  const body = () => drawn(see().ids.get("factory")).texts;
  const texts = () => body().map(({ text }) => text);
  /** Has the Space tile read the space, which ends with `said`. */
  const answer = async (said: object) => {
    list();
    if (world.reads.length === 0) start.timers[0]!.tick(context());
    world.reads.shift()(said);
    await new Promise(setImmediate);
  };
  /** A click on the row of the factory that is `i`th in the Space tile's list. */
  const click = (i: number) => list().get(`space-factory-${i}`).click({}, context());
  return { see, body, texts, answer, click };
}

/** Each row is what differs in the world, how the reads end one after the other, what the tile then says under its title, and which of that is in red. */
const DRAWS: [what: string, more: object, reads: object[], texts: string[], red: string[]][] = [
  ["the factory in use", {}, [having([DOCS, DEFAULT])], DEFAULT_SAYS, []],
  [
    "a factory with gates, every badge, a chip and a labelled edge",
    {},
    [having([factory("full", "space", { used: true, graph: FULL })])],
    [
      ...["space's factory full", "start", "end"],
      ...["build", "foreman", "main session", "default model", "web", "may: edit", "card Flow/research"],
      ...["check", "checker", "fresh session", "sonnet", "may: read", "back to check: It isn't done."],
      ...["Flow/fast", "It passed."],
    ],
    [],
  ],
  [
    "a label with its when on an edge between two steps, and on a chip",
    {},
    [having([factory("labels", "space", { used: true, graph: BY_LABEL })])],
    [
      ...["space's factory labels", "start", "end"],
      ...["triage", "foreman", "main session", "opus"],
      ...["fast", "foreman", "main session", "opus"],
      ...["plan", "foreman", "main session", "opus", "back to plan: Flow/again · It fails."],
      ...["Flow/fast · It is clear.", "It holds."],
    ],
    [],
  ],
  [
    "a step with steps inside it, whose worker shares one session among its own there",
    {},
    [having([factory("audited", "space", { used: true, graph: AUDITED_GRAPH })])],
    [
      ...["space's factory audited", "start", "end"],
      ...["triage", "lead", "main session", "opus"],
      ...["first", "auditor", "shared session", "opus", "may: read"],
      ...["count", "checker", "fresh session", "opus", "may: read"],
      ...["second", "auditor", "shared session", "opus", "may: read"],
      ...["release", "lead", "main session", "opus"],
      ...["It is out.", "It needs another audit."],
    ],
    [],
  ],
  ["a factory in use that can't be used", {}, [having([{ ...BROKEN, used: true }, DOCS])], BROKEN_SAYS, BROKEN_SAYS.slice(1)],
  ["a space with no factory in use", {}, [having([DOCS])], [CLICK], []],
  ["a space that wasn't read yet", {}, [], ["Looking…"], []],
  ["a folder in no space", { kept: { "hive-seen": told("s1", null) } }, [says({ space: null })], ["This folder is in no hive space."], []],
  ["a failed read with nothing drawn before", {}, [FAILS], [FAILED], [FAILED]],
  ["a failed read after one that worked", {}, [having([DEFAULT]), FAILS], [FAILED, ...DEFAULT_SAYS], [FAILED]],
  ["a Herdr space on another computer", { spaces: [herdrSpace("s1", { machine: "you@mini-1" })] }, [], ["Couldn't read the space: it is on another computer"], ["Couldn't read the space: it is on another computer"]],
];
for (const [what, more, reads, texts, red] of DRAWS) {
  test(`the Factory tile draws ${what}`, async () => {
    const it = await tiles(more);
    for (const said of reads) await it.answer(said);
    assert.deepEqual(it.texts(), texts);
    assert.deepEqual(it.body().filter(({ color }) => color === "ansi1").map(({ text }) => text), red);
    const sessions = [...it.see().ids].filter(([id]) => String(id).endsWith("-session")).map(([, { tip }]) => tip);
    assert.deepEqual(sessions, texts.filter((text) => text === "shared session").map(() => "auditor carries on its session within audit"));
  });
}

test("the Factory tile has its title in the design's frame, and its chart scrolls both ways under the head line, with the gates of a step in a tooltip and no card on one", async () => {
  const it = await tiles();
  world.kept["hive-seen"] = { ...told("s1", "Space/acme"), cards: [{ id: "LAB-1", name: "one", title: "One", status: "Working", steps: ["build"], at: 0, factory: "/hive/factories/full" }] };
  await it.answer(having([factory("full", "space", { used: true, graph: FULL })]));
  const { ids, texts } = it.see();
  const { edge, corner, fill, whole, kids: [head, body, ...more] } = ids.get("tile");
  assert.deepEqual([edge, corner, fill, whole, head.kids, head.color, head.textSize, head.bold, more], ["border", 8, "background", true, ["Factory"], "foreground", 13, true, []]);
  assert.deepEqual([body.grows, body.leastHigh, "scrollsY" in body], [true, 0, false]);
  const chart = ids.get("factory-chart-scroll");
  assert.deepEqual([chart.scrollsX, chart.scrollsY, chart.grows, chart.leastHigh], [true, true, true, 0]);
  assert.equal(ids.get("factory-chart-step-0-gates").tip, "gates: lint, types (Flow/typed)");
  assert.ok(!texts.some(({ text }) => text === "LAB-1"));
  assert.ok(!ids.has("factory-chart-step-0-cards"));
});

test("what the Factory tile has in place of a chart scrolls when it is higher than the tile", async () => {
  const it = await tiles();
  await it.answer(having([{ ...BROKEN, used: true }]));
  assert.equal(it.see().ids.get("factory").scrollsY, true);
});

/** Goes to the Herdr space `id`, whose repo is in the space of `label`. What is shared stays. */
const goTo = (id: string, label: string) => {
  world.spaces = [herdrSpace(id)];
  world.kept["hive-seen"] = told(id, label);
};
const ALL = [DEFAULT, DOCS, REPOS_DEFAULT, BROKEN];
/** Each row is which of ALL is clicked, what happens after that, and what the tile then says. */
const CLICKS: [what: string, clicked: number, after: (it: Awaited<ReturnType<typeof tiles>>) => Promise<void>, texts: string[]][] = [
  ["that factory", 1, async () => {}, DOCS_SAYS],
  ["a repo's default, and not the space's own in use", 2, async () => {}, ["repo's factory default", ...oneSays("repo-default")]],
  ["what is wrong with one that can't be used", 3, async () => {}, BROKEN_SAYS],
  ["that factory still after another read", 1, async (it) => it.answer(having(ALL)), DOCS_SAYS],
  ["that factory still under why a read failed", 1, async (it) => it.answer(FAILS), [FAILED, ...DOCS_SAYS]],
  ["the one in use once the clicked one is gone", 1, async (it) => it.answer(having([DEFAULT])), DEFAULT_SAYS],
  ["the one in use also when the clicked one comes back", 1, async (it) => {
    await it.answer(having([DEFAULT]));
    await it.answer(having(ALL));
  }, DEFAULT_SAYS],
  ["nothing yet in another Herdr space", 1, async () => goTo("s2", "Space/acme"), ["Looking…"]],
  ["the one in use once that is clicked too", 1, async (it) => it.click(0), DEFAULT_SAYS],
  ["the clicked one also when that was in use and another is now", 0, async (it) => it.answer(having([{ ...DEFAULT, used: false }, { ...DOCS, used: true }])), DEFAULT_SAYS],
  ["the one in use in another Herdr space of the same hive space", 1, async (it) => {
    goTo("s2", "Space/acme");
    await it.answer(having(ALL));
  }, DEFAULT_SAYS],
  ["the one in use after a visit to another Herdr space of the same hive space", 1, async (it) => {
    goTo("s2", "Space/acme");
    await it.answer(having(ALL));
    goTo("s1", "Space/acme");
    await it.answer(having(ALL));
  }, DEFAULT_SAYS],
  ["the one in use once the Herdr space is of another hive space", 1, async (it) => it.answer(having(ALL, "shop")), DEFAULT_SAYS],
];
for (const [what, clicked, after, texts] of CLICKS) {
  test(`after a click on a factory in the Space tile, the Factory tile draws ${what}`, async () => {
    const it = await tiles();
    await it.answer(having(ALL));
    assert.deepEqual(it.texts(), DEFAULT_SAYS);
    it.click(clicked);
    await after(it);
    assert.deepEqual(it.texts(), texts);
  });
}

test("with ALL chosen, the Factory tile has only its title and the line that says to choose a space, and the factory that was clicked is back once the space is", async () => {
  const it = await tiles();
  const { chooseAll, endAll } = await import("../../herdr/mods/hive/all-spaces.js");
  await it.answer(having(ALL));
  it.click(1);
  assert.deepEqual(it.texts(), DOCS_SAYS);
  chooseAll();
  const inAll = () => {
    const { texts, ids } = it.see();
    assert.deepEqual([texts.map(({ text }) => text), [...ids.keys()].filter((id) => typeof id === "string")], [["Factory", "Choose a space in the selector to see its settings."], ["tile", "factory"]]);
    assert.ok([...ids.values()].every((element) => !("click" in element)));
  };
  inAll();
  world.spaces = [herdrSpace("s1", { machine: "you@mini-1" })];
  inAll();
  world.spaces = [herdrSpace("s1")];
  endAll();
  assert.deepEqual(it.texts(), DOCS_SAYS);
});

test("a read that says the same and a click on the factory that is drawn already share nothing anew, since that has all of Herdr drawn again", async () => {
  const it = await tiles();
  await it.answer(having(ALL));
  it.click(1);
  world.sets = [];
  await it.answer(having(ALL));
  it.click(1);
  assert.deepEqual(world.sets.map(([key]: [string, unknown]) => key), []);
});

test("the Factory tile starts no script and no timer, and what Herdr kept from its last run is forgotten as the Space tile starts", async () => {
  const it = await tiles();
  await it.answer(having(ALL));
  it.click(1);
  const { kept } = world;
  Object.assign(world, { asked: [], reads: [], sets: [] });
  world.props = { part: "settings-factory" };
  const Hive = (await import("../../herdr/mods/hive/main.js")).default;
  const cx = context();
  const block: any = new Hive();
  block.init({}, cx);
  assert.deepEqual(drawn(drawn(block.render(cx)).ids.get("factory")).texts.map(({ text }) => text), DOCS_SAYS);
  assert.deepEqual([world.asked, cx.timers, world.sets], [[], [], []]);

  const again = await tiles({ kept });
  assert.deepEqual(again.texts(), ["Looking…"]);
  await again.answer(having(ALL));
  assert.deepEqual(again.texts(), DEFAULT_SAYS);
});
