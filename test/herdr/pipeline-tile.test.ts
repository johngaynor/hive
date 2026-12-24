// Starts hive: none
// The tile Pipeline of the layout hive-v3, drawn from the cards that the panel last read
// and from its own reads of the factories, and its column Todo from what the section of
// Dependencies and Issues read. What its columns have is in pipeline.test.ts.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { THEME, context, fakeHerdr, newWorld, read as drawn, world } from "../fake-herdr.ts";

const layoutOf = (name: string) => JSON.parse(readFileSync(path.join(import.meta.dirname, "../..", `herdr/layouts/${name}.json`), "utf8"));
/** The node `id` of the layout. */
const find = (node: any, id: string): any => (node.id === id ? node : (node.children ?? []).map((kid: any) => find(kid, id)).find(Boolean));

const NOW = new Date(2026, 0, 5, 18, 0).getTime();
const MINUTE = 60_000;
const FOLDER = "/hive/factories/main";
const OTHER = "/spaces/acme/factories/text";
const STEPS = ["plan", "build", "review", "pr"];
/** A card as cards.ts gives it, that has stood so for `minutes`. */
const card = (name: string, status: string, at: number, minutes = 0, more: object = {}) => ({ id: null, title: `About ${name}`, name, folder: `/code/${name}`, status, text: "", since: NOW - minutes * MINUTE, steps: STEPS, at, factory: FOLDER, asks: null, resume: null, answer: null, stop: null, ...more });

/** A factory of these steps, one after another, as factories.ts lists it. */
const factory = (folder: string, steps: string[]) => ({ folder, graph: { steps: steps.map((name) => ({ name })), starts: [{ step: steps[0] }], edges: steps.map((from, i) => ({ from, to: steps[i + 1] ?? "end" })) } });
const ends = (data: object) => ({ code: 0, stdout: JSON.stringify(data), stderr: "" });
const LISTED = ends({ spaces: [{ name: "acme", uses: { folder: FOLDER }, factories: [factory(FOLDER, STEPS), factory(OTHER, ["write", "check"])] }] });
const FAILS = { code: 1, stdout: "", stderr: "file:///x\nError: it broke\n" };

/** Which space of Herdr the last test was in. The tile keeps the factory that shows in each for as long as it runs, so each test has its own. */
let spaces = 0;

/** The tile, as the layout has Herdr make it, with `view` showing and this read of the cards, once factories.ts has ended with `said`, or before that with null, and pipeline-reads.ts with `figures`, in the same way. */
async function pipeline(t: TestContext, seen: object | undefined, said: object | null = LISTED, { view = "cards", visible = true, answers = {}, figures = null as object | null } = {}) {
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  fakeHerdr();
  const layout = layoutOf("hive-v3");
  const tell = (read: object | undefined, space = `pipeline-${spaces}`) => (world.kept["hive-seen"] = read && { label: "Space/acme", space, ...read });
  spaces += 1;
  newWorld({ layout, visible, kept: { "hive-answers": answers } });
  tell(seen);
  const show = (view: string) => (find(layout, "v3-views").active = `v3-${view}`);
  show(view);
  world.props = find(layout, "v3-pipeline-tile").content.props;
  const Hive = (await import("../../herdr/mods/hive/main.js")).default;
  const cx = context();
  const block: any = new Hive();
  block.init({}, cx);
  const calls: any[] = [cx];
  /** Ends the last run of `script`. */
  const end = async (said: object, script = "factories.ts") => {
    world.reads[scripts().lastIndexOf(script)](said);
    await new Promise(setImmediate);
  };
  if (said !== null) await end(said);
  if (figures !== null) await end(figures, "pipeline-reads.ts");
  return {
    show,
    tell,
    end,
    layout,
    draw() {
      const cx = context();
      calls.push(cx);
      return drawn(block.render(cx));
    },
    /** Has the timers of that many milliseconds go off, and gives how often they asked to have the tile drawn again. */
    tick(every: number) {
      const now = context();
      calls.push(now);
      for (const { ms, tick } of cx.timers) if (ms === every) tick(now);
      return now.notified;
    },
    /** How often a read that ended has had the tile drawn again. */
    redrawn: (): number => calls.reduce((sum, { later }) => sum + later.notified, 0),
  };
}
type Drawn = ReturnType<typeof drawn>;
const words = (tree: any): string[] => drawn(tree).texts.map(({ text }) => text);
/** The steps that have a column, in order, which come after the column Todo and before Merged. */
const steps = ({ ids }: Drawn): string[] => {
  const [todo, ...others] = ids.get("pipeline-columns").kids.map(({ elementId }: any) => elementId);
  assert.deepEqual([todo, others.pop()], ["pipeline-todo", "pipeline-merged"]);
  return others.map((id: string) => id.slice("pipeline-step-".length));
};
/** The names of the cards in the column of `step`, in order. */
const cardsOf = ({ ids }: Drawn, step: string): string[] => ids.get(`pipeline-step-${step}-cards`).kids.map(({ elementId }: any) => elementId.slice("pipeline-card-/code/".length));
/** The colour of a card's light, and whether it is hollow. */
const lightOf = (ids: Drawn["ids"], name: string): string => {
  const light = ids.get(`pipeline-light-/code/${name}`);
  return "fill" in light ? light.fill : `${light.edge}, hollow`;
};
const scripts = (): string[] => world.asked.map(([, [script]]: [string, [string]]) => path.basename(script));

const LONG = "Sort the orders by the date on which the customer paid for the last of them, and not by the first";
const EACH = [
  card("stuck", "Stuck", 1, 65, { id: "LAB-131", title: LONG, text: "build failed: No." }),
  card("working", "Working", 1, 22),
  card("on-pr", "On PR", 4, 3 * 24 * 60, { text: "waits for the checks" }),
  card("asking", "Asking", 1, 90, { text: "build asks: Which?" }),
  card("elsewhere", "Asking", 0, 0, { factory: OTHER }),
];

test("the Pipeline tile has its head row, a column as wide as the others for each step of the factory, and the step where cards pile up", async (t) => {
  const its = (await pipeline(t, { repo: "/code/api", cards: EACH })).draw();
  const { ids } = its;
  const { edge, corner, fill, kids } = ids.get("tile");
  assert.deepEqual([edge, corner, fill, kids.map(({ elementId }: any) => elementId)], ["border", 8, "background", ["pipeline-head", "pipeline-columns", "pipeline-foot"]]);
  assert.deepEqual(drawn(ids.get("pipeline-head")).texts, [
    { text: "Pipeline", color: "foreground" },
    { text: "4", color: "foreground" }, { text: "cards under way", color: "muted" },
    { text: "2", color: "blocked" }, { text: "need you", color: "muted" },
    { text: "–", color: "dim" }, { text: "wait to start", color: "muted" },
    { text: "–", color: "muted" }, { text: "merged today", color: "muted" },
    { text: "Factory", color: "muted" }, { text: "main", color: "background" }, { text: "text", color: "muted" },
  ]);
  assert.ok(!("tip" in ids.get("pipeline-under")));
  assert.deepEqual(steps(its), STEPS);
  for (const step of STEPS) {
    const { grows, leastWide } = ids.get(`pipeline-step-${step}`);
    assert.deepEqual([grows, leastWide], [true, 0], `${step} shares the width evenly`);
  }
  assert.deepEqual(STEPS.map((step) => words(ids.get(`pipeline-step-${step}`).kids[0])), [["plan", "0"], ["build", "3", "2 need you"], ["review", "0"], ["pr", "1"]]);
  assert.deepEqual(cardsOf(its, "build"), ["asking", "stuck", "working"]);
  assert.deepEqual(cardsOf(its, "pr"), ["on-pr"]);
  assert.deepEqual(words(ids.get("pipeline-foot")), ["build is where cards pile up", "3 cards", "the bar under each step is its median time, over the last 7 days"]);
  assert.equal(ids.get("pipeline-pile").kids[0].fill, "ansi1");

  /** The columns that have a ground of their own, which is a faint tint behind what is in them and moves nothing. */
  const grounds = ids.get("pipeline-columns").kids.flatMap(({ elementId, holds, kids: [first] }: any) => (first.apartFromFlow === true ? [[elementId, holds, first.whole, first.atTop, first.atLeft, first.fill, first.alpha]] : []));
  assert.deepEqual(grounds, ["pipeline-todo", "pipeline-merged"].map((id) => [id, true, true, 0, 0, "foreground", 0.016]), "no step has one, as in the design");
});

test("a card in the Pipeline tile has a light in its status's colour, which is hollow only while it works, its title on two lines at most, its name, its time and its text, and a frame in that colour only when it needs you", async (t) => {
  const { ids } = (await pipeline(t, { repo: "/code/api", cards: EACH })).draw();
  /** Each row is a card, the colour of its light, of its frame and of its text, and what it says. */
  const CARDS: [name: string, light: string, frame: string, text: string | null, says: string[]][] = [
    ["stuck", "ansi1", "ansi1", "ansi1", [LONG, "LAB-131", "1h 05m", "build failed: No."]],
    ["asking", "blocked", "blocked", "blocked", ["About asking", "asking", "1h 30m", "build asks: Which?"]],
    ["working", "working", "border", null, ["About working", "working", "22m"]],
    ["on-pr", "muted", "border", "muted", ["About on-pr", "on-pr", "3d", "waits for the checks"]],
  ];
  for (const [name, light, frame, text, says] of CARDS) {
    const box = ids.get(`pipeline-card-/code/${name}`);
    assert.deepEqual([lightOf(ids, name), box.edge, box.fill, words(box)], [name === "working" ? `${light}, hollow` : light, frame, "chrome", says], name);
    const line = ids.get(`pipeline-text-/code/${name}`);
    assert.deepEqual([line?.color ?? null, line?.tip ?? null], [text, text === null ? null : says.at(-1)], name);
  }
  assert.equal(ids.get("pipeline-light-/code/stuck").tip, "Stuck", "the state isn't told by the colour alone");
  const title = ids.get("pipeline-title-/code/stuck");
  assert.deepEqual([title.mostHigh, title.clips, title.tip], [30, true, LONG]);
});

test("a click on a card in the Pipeline tile picks it and frames it in the accent, also one that needs you, and a click on another moves the pick there, which a tile made anew still has", async (t) => {
  const its = await pipeline(t, { repo: "/code/api", cards: [card("pick-works", "Working", 1), card("pick-asks", "Asking", 1)] }); // No other test has these cards, since the pick outlasts this one.
  /** The colour of each card's frame. Only a card framed in the accent has a tint of it, as in the design, and that is behind its words and moves nothing. */
  const edges = ({ ids }: Drawn) => ["pick-works", "pick-asks"].map((name) => {
    const { edge, holds, kids } = ids.get(`pipeline-card-/code/${name}`);
    const tint = ids.get(`pipeline-tint-/code/${name}`);
    assert.equal(tint !== undefined, edge === "accent", name);
    if (tint !== undefined) assert.deepEqual([kids[0] === tint, holds, tint.apartFromFlow, tint.whole, tint.fill, tint.alpha], [true, true, true, true, "accent", 0.13]);
    return edge;
  });
  const click = (name: string): number => {
    const cx = context();
    its.draw().ids.get(`pipeline-card-/code/${name}`).click({}, cx);
    return cx.notified;
  };
  assert.deepEqual(edges(its.draw()), ["border", "blocked"], "none is picked at the start");
  assert.equal(its.draw().ids.get("pipeline-card-/code/pick-works").pointer, true);
  assert.equal(click("pick-works"), 1);
  assert.deepEqual(edges(its.draw()), ["accent", "blocked"]);
  assert.equal(click("pick-asks"), 1);
  assert.deepEqual(edges(its.draw()), ["border", "accent"]);
  assert.equal(lightOf(its.draw().ids, "pick-asks"), "blocked", "its light still says that it needs you");

  const Hive = (await import("../../herdr/mods/hive/main.js")).default;
  const again: any = new Hive();
  again.init({}, context());
  assert.deepEqual(edges(drawn(again.render(context()))), ["border", "accent"]);
});

test("40 cards on one step of the Pipeline tile scroll by themselves under the name of the step", async (t) => {
  const its = (await pipeline(t, { repo: "/code/api", cards: Array.from({ length: 40 }, (_, i) => card(`c${i}`, "Working", 1)) })).draw();
  const [head, time, list, ...more] = its.ids.get("pipeline-step-build").kids;
  assert.deepEqual([words(head), head.fixed, time.fixed, more], [["build", "40"], true, true, []]);
  assert.deepEqual([list.scrollsY, list.grows, list.leastHigh, list.kids.length], [true, true, 0, 40]);
  assert.ok(list.kids.every(({ fixed }: any) => fixed === true), "none is squeezed");
  assert.deepEqual([its.ids.get("pipeline-columns").leastHigh, its.ids.get("pipeline-step-build").leastHigh], [0, 0], "nor is the tile made higher");
});

test("a card whose answer is on its way counts as Working in the Pipeline tile, and says so, and one whose step can't be told is counted, and is in the count's tooltip with why", async (t) => {
  const lost = "main has no step qa any more, so this run can't go on. Start it again.";
  const unread = "The factory in /hive/factories/main can't be read.";
  const { ids } = (await pipeline(t, { repo: "/code/api", cards: [
    card("asks", "Asking", 0, 0, { text: "plan asks: Which?", asks: { key: "q1" } }),
    card("lost", "Stuck", 0, 0, { id: "LAB-7", steps: [], text: lost }),
    card("gone", "Stuck", 0, 0, { steps: [], text: unread }),
  ] }, LISTED, { answers: { q1: "Yes" } })).draw();
  assert.deepEqual(words(ids.get("pipeline-head")), ["Pipeline", "3", "cards under way", "2", "need you", "–", "wait to start", "–", "merged today"]);
  assert.equal(ids.get("pipeline-under").tip, `In no column, since hive can't tell the step:\nLAB-7: ${lost}\ngone: ${unread}`);
  assert.deepEqual([lightOf(ids, "asks"), ids.get("pipeline-card-/code/asks").edge], ["working, hollow", "border"]);
  assert.deepEqual(words(ids.get("pipeline-text-/code/asks")), ["your answer is on its way"]);
});

const FAILED = { text: "Couldn't read the cards: node ended with 1", color: "ansi1" };
const REPOS = ["api", "web"].map((name) => ({ name, folder: `/code/${name}` }));
const ONE = [card("one", "Working", 1)];
const COLUMNS = ["plan –", "build 1", "review –", "pr –"];
/** Why JSON.parse can't read `text`, in the words of the Node that runs. */
const unparsed = (text: string): string => {
  try {
    return JSON.parse(text);
  } catch (error) {
    return (error as Error).message;
  }
};
/** Each row is what the panel read, how factories.ts ended, the two counts, what the tile says over the columns, and each column with its count. Those with no columns have no repo whose logs could be read. */
const NOTES: [what: string, seen: object | undefined, said: object, counts: string, notes: object[], columns: string[]][] = [
  ["nothing read yet", undefined, LISTED, "– –", [{ text: "Looking for cards.", color: "muted" }], []],
  ["a first read that failed", { repo: null, label: null, cards: [], problem: "node ended with 1" }, LISTED, "– –", [FAILED], []],
  ["a read that failed after one that worked", { repo: "/code/api", cards: ONE, problem: "node ended with 1" }, LISTED, "1 –", [FAILED], COLUMNS],
  ["a repo of several that can't be read", { repo: null, repos: REPOS, across: { folder: "/spaces/acme", repos: REPOS }, cards: ONE, unread: [{ name: "web", why: "It is broken." }] }, LISTED, "1 –", [{ text: "Couldn't read the cards of web: It is broken.", color: "ansi1" }], COLUMNS],
  ["no repo", { repo: null, label: null, cards: [], noRepo: null }, LISTED, "– –", [{ text: "Open a terminal in a repo to see its cards.", color: "muted" }], []],
  ["no card", { repo: "/code/api", cards: [] }, LISTED, "0 0", [], STEPS.map((step) => `${step} 0`)],
  ["factories that can't be read", { repo: "/code/api", cards: [card("short", "Working", 0, 0, { steps: ["plan", "pr"] })] }, FAILS, "1 0", [{ text: "Couldn't read the factories: it broke", color: "ansi1" }], ["plan 1", "pr 0"]],
  ["factories that can't be read, with no word of why", { repo: "/code/api", cards: ONE }, { code: 7, stdout: "", stderr: "" }, "1 0", [{ text: "Couldn't read the factories: node ended with 7", color: "ansi1" }], ["plan 0", "build 1", "review 0", "pr 0"]],
  ["factories that aren't JSON", { repo: "/code/api", cards: ONE }, { code: 0, stdout: "not json", stderr: "" }, "1 0", [{ text: `Couldn't read the factories: ${unparsed("not json")}`, color: "ansi1" }], ["plan 0", "build 1", "review 0", "pr 0"]],
];
for (const [what, seen, said, counts, notes, columns] of NOTES) {
  test(`the Pipeline tile, with ${what}, says ${notes.length > 0 ? "so" : "nothing"} over ${columns.length > 0 ? "its columns" : "no columns"}, and has no 0 for what it doesn't know`, async (t) => {
    const its = (await pipeline(t, seen, said)).draw();
    const { ids } = its;
    const [, under, cards, need] = words(ids.get("pipeline-head"));
    assert.deepEqual([`${under} ${need}`, cards], [counts, under === "1" ? "card under way" : "cards under way"]);
    const between = ids.get("tile").kids.slice(1, -2);
    assert.deepEqual(between.flatMap((note: any) => drawn(note).texts), notes);
    assert.equal(ids.get("tile").kids.at(-2).elementId, "pipeline-columns");
    assert.deepEqual(words(ids.get("pipeline-columns").kids.at(-1)), ["Merged", "–", "today"], "that column is there all the same");
    assert.equal(scripts().filter((one) => one === "pipeline-reads.ts").length, columns.length > 0 ? 1 : 0, "with no repo it reads no logs, which would say that nothing has merged");
    assert.deepEqual(steps(its).map((step) => words(ids.get(`pipeline-step-${step}`).kids[0]).join(" ")), columns);
  });
}

test("the Pipeline tile reads the factories, and the medians and what merged, as Cards comes on, every 60 seconds and on going to another space, but not in another view, in Vibe or while the window is hidden, nor while a read goes on", async (t) => {
  const its = await pipeline(t, { repo: "/code/api", cards: [] }, null, { view: "overview" });
  /** How often each of the two scripts was run. */
  const reads = () => ["factories.ts", "pipeline-reads.ts"].map((script) => scripts().filter((one) => one === script).length);
  const tick = () => [2000, 60_000].forEach((ms) => its.tick(ms));
  const endBoth = async () => {
    await its.end(LISTED);
    await its.end(figures({}), "pipeline-reads.ts");
  };
  tick();
  its.draw();
  assert.deepEqual(reads(), [0, 0], "Overview shows");

  its.show("cards");
  its.tick(2000);
  assert.deepEqual(scripts(), ["factories.ts", "pipeline-reads.ts"], "its look sees Cards come on without a drawing");
  tick();
  its.draw();
  assert.deepEqual(reads(), [1, 1], "that read goes on");
  await endBoth();
  its.tick(2000);
  its.draw();
  assert.deepEqual(reads(), [1, 1]);
  its.tick(60_000);
  assert.deepEqual(reads(), [2, 2]);
  await endBoth();

  its.tell({ repo: "/code/api", cards: [] }, "pipeline-elsewhere");
  its.draw();
  assert.deepEqual(reads(), [3, 3], "in another space, on the same repo");
  await endBoth();

  world.visible = false;
  tick();
  its.draw();
  its.tell({ repo: "/code/api", cards: [] });
  tick();
  assert.deepEqual(reads(), [3, 3], "the window is hidden");
  world.visible = true;
  its.draw();
  assert.deepEqual(reads(), [4, 4], "it can be seen again");
  await endBoth();

  for (const view of ["overview", "compute", "settings"]) {
    its.show(view);
    tick();
    its.draw();
  }
  world.layout = layoutOf("hive");
  tick();
  assert.deepEqual(reads(), [4, 4], "another view or Vibe shows");
});

test("the Pipeline tile made while the window is hidden reads nothing until it can be seen", async (t) => {
  const its = await pipeline(t, { repo: "/code/api", cards: [] }, null, { visible: false });
  its.draw();
  assert.deepEqual(scripts(), []);
  world.visible = true;
  its.tick(2000);
  assert.deepEqual(scripts(), ["factories.ts", "pipeline-reads.ts"]);
});

/** What pipeline-reads.ts prints. */
const figures = (more: { merged?: object[]; lines?: object[]; unread?: object[] }) => ends({ merged: [], lines: [], unread: [], ...more });
/** A line of a log, of an hour ago, and a card that merged so many minutes ago, both in a repo of that name. */
const ended = (repo: string, step: string, seconds: number) => ({ repo: `/code/${repo}`, time: new Date(NOW - 60 * MINUTE).toISOString(), step, event: "done", seconds });
const merge = (repo: string, name: string, minutes: number, factory: string) => ({ repo: `/code/${repo}`, time: new Date(NOW - minutes * MINUTE).toISOString(), title: `About ${name}`, name, factory });
/** What is under a step's name: its words, and how long its bar is, if it has one. */
const timeOf = ({ ids }: Drawn, step: string) => [...words(ids.get(`pipeline-step-${step}-time`)), ids.get(`pipeline-step-${step}-bar`)?.wide ?? null];
/** What the column Merged says, under its head. */
const mergedOf = ({ ids }: Drawn) => words(ids.get("pipeline-merged-cards"));
const MERGES = [merge("api", "LAB-1", 65, FOLDER), merge("web", "LAB-2", 5, FOLDER), merge("api", "LAB-3", 30, OTHER), merge("web", "LAB-4", 20 * 60, FOLDER)];
const LOGS = figures({ merged: MERGES, lines: [ended("api", "plan", 540), ended("web", "plan", 60), ended("api", "build", 3900), ended("web", "build", 600), ended("web", "write", 99_000)] });

test("the Pipeline tile has the median of each step over a bar, and none for a step that has no line, and the cards merged today in a last column, of the picked factory and repo", async (t) => {
  const its = await pipeline(t, SEVERAL, LISTED, { figures: LOGS });
  assert.deepEqual(world.asked.at(-1), ["node", ["/home/herdr/mods/hive/pipeline-reads.ts", "/code/api", "/code/web"]]);
  const now = its.draw();
  const { ids } = now;
  assert.deepEqual(STEPS.map((step) => timeOf(now, step)), [["median 5m", `${(100 * 300) / 2250}%`], ["median 37m", "100%"], [null], [null]]);
  for (const id of ["pipeline-todo-time", ...STEPS.map((step) => `pipeline-step-${step}-time`), "pipeline-merged-time"]) assert.deepEqual([ids.get(id).high, ids.get(id).fixed], [23, true], `${id}: the cards of all columns start level`);
  assert.equal(ids.get("pipeline-step-review-time").kids.length, 0);

  const column = ids.get("pipeline-columns").kids.at(-1);
  assert.deepEqual([column.elementId, column.grows, column.leastWide, words(column)], ["pipeline-merged", true, 0, ["Merged", "2", "today", "About LAB-2", "LAB-2", "17:55", "About LAB-1", "LAB-1", "16:55"]]);
  assert.deepEqual([ids.get("pipeline-merged-cards").scrollsY, ids.get("pipeline-merged-light-0").fill, ids.get("pipeline-merged-light-0").tip], [true, "done", "Merged"]);
  assert.deepEqual(drawn(ids.get("pipeline-head")).texts.slice(7, 9), [{ text: "2", color: "done" }, { text: "merged today", color: "muted" }]);
  assert.deepEqual(words(ids.get("pipeline-foot")), ["the bar under each step is its median time, over the last 7 days"]);

  click(now, "tab-web");
  assert.deepEqual([timeOf(its.draw(), "plan"), timeOf(its.draw(), "build")], [["median 1m", "10%"], ["median 10m", "100%"]]);
  assert.deepEqual(mergedOf(its.draw()), ["About LAB-2", "LAB-2", "17:55"]);
  click(its.draw(), "tab-All repos");
  click(its.draw(), button(OTHER));
  assert.deepEqual([timeOf(its.draw(), "write"), mergedOf(its.draw())], [["median 1d", "100%"], ["About LAB-3", "LAB-3", "17:30"]]);
});

/** Each row is how pipeline-reads.ts ended, the medians of plan and build, what is said over the columns, the count of merged cards in the head row and what is in the column Merged. */
const READS: [what: string, said: object, times: unknown[][], notes: object[], count: string, merged: { text: string; color?: string }[]][] = [
  ["nothing in the logs and nothing merged", figures({}), [[null], [null]], [], "0", []],
  ["figures that can't be read", { ...FAILS, stderr: "Error: it \u001bbroke\n" }, [[null], [null]], [], "–", [{ text: "Couldn't read the medians and what merged: it ␛broke", color: "ansi1" }]],
  ["the log of one repo that can't be read", figures({ lines: [ended("api", "plan", 60)], unread: [{ repo: "/code/web", why: "EISDIR: \u001bread" }] }), [["median 1m", "100%"], [null]], [{ text: "Couldn't read the log of site: EISDIR: ␛read", color: "ansi1" }], "0", []],
];
for (const [what, said, times, notes, count, merged] of READS) {
  test(`the Pipeline tile, with ${what}, keeps its columns and says so`, async (t) => {
    const repos = [REPOS[0], { name: "site", folder: "/code/web" }]; // A link can have another name than the folder that it leads to.
    const its = await pipeline(t, { ...SEVERAL, repos, across: { folder: ACME, repos }, ...inAcme("api", "site") }, LISTED, { figures: LOGS });
    its.tick(60_000);
    await its.end(said, "pipeline-reads.ts");
    const now = its.draw();
    assert.deepEqual(steps(now), STEPS);
    assert.deepEqual([timeOf(now, "plan"), timeOf(now, "build")], times);
    assert.deepEqual(now.ids.get("tile").kids.slice(1, -2).flatMap((note: any) => drawn(note).texts), notes);
    assert.equal(words(now.ids.get("pipeline-merged-count"))[0], count);
    assert.deepEqual(drawn(now.ids.get("pipeline-merged-cards")).texts, merged);
  });
}

test("the Pipeline tile shows no median and no merged card of the space or the repos that you were in before, also when a read of them ends after you went, and then reads those of the new ones at once", async (t) => {
  const its = await pipeline(t, SEVERAL, LISTED, { figures: LOGS });
  const asked = () => world.asked.filter(([, [script]]: [string, [string]]) => script.endsWith("/pipeline-reads.ts")).map(([, [, ...folders]]: [string, string[]]) => folders);
  const isEmpty = (what: string) => {
    const now = its.draw();
    assert.deepEqual([timeOf(now, "plan"), words(now.ids.get("pipeline-merged-count"))[0], mergedOf(now)], [[null], "–", []], what);
  };
  /** Each row is where you go while a read goes on, the repos to read there, and one of those. */
  const MOVES: [what: string, seen: object, folders: string[], repo: string][] = [
    ["another space on the same repos", SEVERAL, ["/code/api", "/code/web"], "web"],
    ["another repo in the same space", { repo: "/code/docs", cards: [] }, ["/code/docs"], "docs"],
  ];
  for (const [what, seen, folders, repo] of MOVES) {
    its.tick(60_000);
    const before = asked().length;
    its.tell(seen, "pipeline-new-figures");
    isEmpty(what);
    assert.equal(asked().length, before, `${what}: the read of the old one goes on`);
    await its.end(LOGS, "pipeline-reads.ts");
    isEmpty(`${what}: that read has ended`);
    assert.deepEqual(asked().slice(before), [folders], what);
    await its.end(figures({ merged: [merge(repo, "LAB-9", 1, FOLDER)], lines: [ended(repo, "plan", 120)] }), "pipeline-reads.ts");
    assert.deepEqual([timeOf(its.draw(), "plan"), mergedOf(its.draw())], [["median 2m", "100%"], ["About LAB-9", "LAB-9", "17:59"]], what);
  }
  assert.equal(asked().length, 5, "one at first, and two for each move");

  its.tell({ repo: "/code/web", cards: [] }, "pipeline-new-figures");
  isEmpty("another repo while no read goes on");
  assert.deepEqual(asked().slice(5), [["/code/web"]]);
  its.show("overview");
  its.tick(2000);
  its.tell({ repo: "/code/docs", cards: [] }, "pipeline-new-figures");
  its.tick(2000);
  await its.end(LOGS, "pipeline-reads.ts");
  assert.equal(asked().length, 6, "Overview shows");
  its.show("cards");
  isEmpty("Cards is back");
  assert.deepEqual(asked().slice(6), [["/code/docs"]]);
});

test("the Pipeline tile keeps its medians and its merged cards while the cards can't be read", async (t) => {
  const its = await pipeline(t, SEVERAL, LISTED, { figures: LOGS });
  its.tell({ repo: null, across: SEVERAL.across, cards: ACROSS, problem: "node ended with 1" }); // As main.js has it, with no repos.
  assert.deepEqual([timeOf(its.draw(), "build"), mergedOf(its.draw()).length], [["median 37m", "100%"], 6]);
});

test("the Pipeline tile is drawn again after a read that says something new, as Cards comes on, and every 30 seconds for its times, only while it can be seen", async (t) => {
  const its = await pipeline(t, { repo: "/code/api", cards: ONE });
  assert.equal(its.redrawn(), 1);
  its.tick(60_000);
  await its.end(LISTED);
  assert.equal(its.redrawn(), 1, "the read said nothing new");
  /** Each row is what the read of the logs says next, and how often the tile has been drawn again by then. */
  for (const [said, times] of [[figures({}), 2], [figures({}), 2], [figures({ lines: [ended("api", "plan", 60)] }), 3]] as const) {
    await its.end(said, "pipeline-reads.ts");
    assert.equal(its.redrawn(), times, said.stdout);
    its.tick(60_000);
  }

  assert.equal(its.tick(2000), 0, "a look alone draws nothing");
  assert.equal(its.tick(30_000), 1);
  t.mock.timers.setTime(NOW + 5 * MINUTE);
  assert.deepEqual(words(its.draw().ids.get("pipeline-time-/code/one")), ["5m"]);
  its.show("overview");
  assert.equal(its.tick(30_000), 0);
  its.tick(2000);
  its.show("cards");
  assert.equal(its.tick(2000), 1, "the times may be old");
  world.visible = false;
  assert.equal(its.tick(30_000), 0);
});

const others = (count: number) => Array.from({ length: count }, (_, i) => card(`o${i}`, "Working", 0, 0, { factory: OTHER, steps: ["write", "check"] }));

test("the Pipeline tile stays with its factory while the space uses it, with no card on it, and while the space, a repo's cards or the factories can't be told, and goes to another once it is surely gone", async (t) => {
  const its = await pipeline(t, { repo: "/code/api", cards: [] });
  assert.deepEqual(steps(its.draw()), STEPS);
  /** Each row is what is read next, while only another factory has cards, or none has. */
  const READS: [what: string, seen: object][] = [
    ["the space uses it", { repo: "/code/api", cards: others(2) }],
    ["hive can't tell the space", { repo: "/code/api", label: null, cards: others(2) }],
    ["nor is there a card", { repo: "/code/api", label: null, cards: [] }],
    ["the cards can't be read", { repo: null, label: null, cards: [], problem: "node ended with 1" }],
  ];
  for (const [what, seen] of READS) {
    its.tell(seen);
    assert.deepEqual(steps(its.draw()), STEPS, what);
  }

  its.tick(60_000);
  await its.end(FAILS);
  its.tell({ repo: "/code/api", cards: [...ONE, ...others(2)] });
  assert.deepEqual(steps(its.draw()), STEPS, "the factories can't be read");
  its.tick(60_000);
  await its.end(ends({ spaces: [{ name: "acme", uses: { folder: OTHER }, factories: [factory(FOLDER, STEPS), factory(OTHER, ["write", "check"])] }] }));
  its.tell({ repo: null, repos: REPOS, cards: others(2), unread: [{ name: "web", why: "It is broken." }] });
  assert.deepEqual(steps(its.draw()), STEPS, "the repo that can't be read may have its cards");
  its.tell({ repo: null, repos: REPOS, cards: others(2) });
  assert.deepEqual(steps(its.draw()), ["write", "check"], "neither the space nor a card has it");
});

test("the Pipeline tile doesn't stay with a factory that it showed while the cards couldn't be read", async (t) => {
  // As after a read that worked and found no card, before the factories were read. main.js keeps the repo and the label of that one.
  const its = await pipeline(t, { repo: "/code/api", cards: [], problem: "node ended with 1" });
  assert.deepEqual(steps(its.draw()), STEPS, "the space uses it");
  its.tell({ repo: "/code/api", cards: others(1) });
  assert.deepEqual(steps(its.draw()), ["write", "check"], "it has the most cards");
});

test("the Pipeline tile shows the factory with the most cards at first and stays with it, also in a tile made anew, until the last card on it has ended, when the space doesn't use it", async (t) => {
  const mine = "/spaces/acme/factories/mine";
  const its = await pipeline(t, { repo: "/code/api", cards: [card("a", "Working", 0, 0, { factory: mine }), card("b", "Working", 0, 0, { factory: mine }), ...others(1)] }, null);
  assert.deepEqual(cardsOf(its.draw(), "plan"), ["a", "b"], "before the factories are read");
  await its.end(LISTED);
  assert.deepEqual(cardsOf(its.draw(), "plan"), ["a", "b"], "a factory that isn't listed has the steps of its cards");

  const later = { repo: "/code/api", cards: [card("a", "Working", 0, 0, { factory: mine }), ...others(3)] };
  its.tell(later);
  assert.deepEqual(cardsOf(its.draw(), "plan"), ["a"], "though another has more cards by now");
  const Hive = (await import("../../herdr/mods/hive/main.js")).default;
  const again: any = new Hive();
  again.init({}, context());
  assert.deepEqual(cardsOf(drawn(again.render(context())), "plan"), ["a"]);

  its.tell(later, "pipeline-new");
  assert.deepEqual(steps(its.draw()), ["write", "check"], "another space has a factory of its own");
  its.tell({ repo: "/code/api", cards: others(3) });
  assert.deepEqual(steps(its.draw()), ["write", "check"], "the last card of that factory has ended");
});

const TEXT = { factory: OTHER, steps: ["write", "check"] };
const ACROSS = [
  card("main-api", "Working", 0, 0, { repo: "api" }),
  card("main-web", "Working", 0, 0, { repo: "web" }),
  card("main-asks", "Asking", 1, 0, { repo: "web" }),
  card("text-api", "Working", 0, 0, { ...TEXT, repo: "api" }),
  card("text-web", "Stuck", 1, 0, { ...TEXT, repo: "web" }),
];
const DOCS = { name: "docs", folder: "/code/docs" };
/** The folder of the hive space that has these repos, and what cards.ts gives of a space that it could read. */
const ACME = "/spaces/acme";
const inAcme = (...names: string[]) => ({ hiveSpace: ACME, reposIn: { [ACME]: names } });
const SEVERAL = { repo: null, repos: REPOS, cards: ACROSS, across: { folder: ACME, repos: REPOS }, ...inAcme("api", "web") };
/** The two counts of the head row, and the names of the cards in all of the columns. */
const shown = (its: Drawn) => {
  const [, under, , need] = words(its.ids.get("pipeline-head"));
  return [`${under} ${need}`, ...steps(its).flatMap((step) => cardsOf(its, step))];
};
/** Clicks the element, which is there and takes one, and says how often that asked to have the tile drawn again. */
const click = ({ ids }: Drawn, id: string): number => {
  const cx = context();
  ids.get(id).click({}, cx);
  return cx.notified;
};
const button = (folder: string) => `pipeline-factory-${folder}`;
/** The words of the picked button of the switch and of the picked chip, which are the ones that take no click. */
const pickedOf = ({ ids }: Drawn) => ["pipeline-factories", "pipeline-repos"].map((id) => ids.get(id).kids.filter((kid: any) => !("click" in kid)).flatMap(words));

const ALL_MAIN = ["3 1", "main-api", "main-web", "main-asks"];
const ALL_TEXT = ["2 1", "text-api", "text-web"];

test("a click on a factory or a repo in the Pipeline tile keeps only its cards in the counts and the columns, and the picks hold in a tile made anew, each Herdr space with its own", async (t) => {
  const its = await pipeline(t, SEVERAL);
  let now = its.draw();
  assert.deepEqual(shown(now), ALL_MAIN);
  assert.deepEqual(pickedOf(now), [["main"], ["All repos"]]);
  assert.deepEqual(words(now.ids.get("pipeline-head")).slice(9), ["Factory", "main", "text", "All repos", "api", "web"]);
  assert.deepEqual([FOLDER, OTHER].map((folder) => now.ids.get(button(folder)).tip), [FOLDER, OTHER]);
  assert.deepEqual([now.ids.get(button(FOLDER)).fill, now.ids.get("tab-All repos").fill], ["foreground", "foreground"]);

  assert.equal(click(now, button(OTHER)), 1);
  now = its.draw();
  assert.deepEqual([shown(now), steps(now), pickedOf(now)], [ALL_TEXT, ["write", "check"], [["text"], ["All repos"]]]);
  assert.equal(click(now, "tab-web"), 1);
  now = its.draw();
  assert.deepEqual([shown(now), steps(now), pickedOf(now)], [["1 1", "text-web"], ["write", "check"], [["text"], ["web"]]]);

  const Hive = (await import("../../herdr/mods/hive/main.js")).default;
  const again: any = new Hive();
  again.init({}, context());
  assert.deepEqual(shown(drawn(again.render(context()))), ["1 1", "text-web"], "in a tile made anew");
  its.tell(SEVERAL, "pipeline-other-picks");
  assert.deepEqual(shown(its.draw()), ALL_MAIN, "in another space");
  its.tell(SEVERAL);

  click(its.draw(), button(FOLDER));
  assert.deepEqual(shown(its.draw()), ["2 1", "main-web", "main-asks"], "the repo stays picked");
  assert.equal(click(its.draw(), "tab-All repos"), 1);
  assert.deepEqual(shown(its.draw()), ALL_MAIN);
});

test("a factory or a repo picked in the Pipeline tile that is gone goes back to the one with the most cards and All repos, and a repo is still picked after a read that failed", async (t) => {
  const its = await pipeline(t, SEVERAL);
  click(its.draw(), button(OTHER));
  click(its.draw(), "tab-web");
  its.tell({ repo: null, cards: ACROSS, problem: "node ended with 1" }); // As main.js has it, with the cards of the read before and no repos.
  const failed = its.draw();
  assert.deepEqual([shown(failed), failed.ids.has("pipeline-repos")], [ALL_TEXT, false]);
  its.tell(SEVERAL);
  assert.deepEqual(shown(its.draw()), ["1 1", "text-web"]);

  const zoo = ["zoo-1", "zoo-2", "zoo-3", "zoo-4"].map((name) => card(name, "Working", 0, 0, { factory: "/spaces/acme/factories/zoo", repo: "web" }));
  its.tell({ ...SEVERAL, cards: [...ACROSS.filter(({ factory }) => factory === FOLDER), ...zoo] });
  assert.deepEqual([shown(its.draw()), pickedOf(its.draw())], [["4 0", "zoo-1", "zoo-2", "zoo-3", "zoo-4"], [["zoo"], ["web"]]], "neither the space nor a card has the factory, and the one with the most cards isn't the first by name, nor used by the space");
  its.tell(SEVERAL);
  assert.deepEqual(shown(its.draw()), ["2 1", "main-web", "main-asks"]);

  /** Each row is a read that worked, once the picked repo is gone. */
  const GONE: [what: string, seen: object][] = [
    ["the space has two others", { ...SEVERAL, repos: [REPOS[0], DOCS], ...inAcme("api", "docs") }],
    ["the space has one repo left, so there is no list of them", { repo: "/code/api", repos: null, cards: ACROSS, ...inAcme("api") }],
    ["git can't open it, which leaves the space one repo", { repo: "/code/api", repos: null, cards: ACROSS, unread: [{ name: "web", why: "It is broken." }], ...inAcme("api") }],
    ["the space has one repo left, and another space is the first that a terminal is in", { repo: "/code/api", repos: null, cards: ACROSS, hiveSpace: "/spaces/other", reposIn: { "/spaces/other": ["web"], [ACME]: ["api"] } }],
  ];
  for (const [what, seen] of GONE) {
    click(its.draw(), "tab-web");
    assert.deepEqual(pickedOf(its.draw()), [["main"], ["web"]]);
    its.tell(seen);
    assert.deepEqual(shown(its.draw()), ALL_MAIN, what);
    its.tell(SEVERAL);
    assert.deepEqual([shown(its.draw()), pickedOf(its.draw())], [ALL_MAIN, [["main"], ["All repos"]]], `${what}, and then the picked one is back`);
  }
});

test("a repo picked in the Pipeline tile is still picked after a read that worked and doesn't say that its space has lost it", async (t) => {
  const its = await pipeline(t, SEVERAL);
  click(its.draw(), "tab-web");
  const other = { hiveSpace: "/spaces/other", reposIn: { "/spaces/other": ["api", "docs"] } };
  /** Each row is such a read, and the chips that it has. */
  const READS: [what: string, seen: object, chips: string[]][] = [
    ["a terminal in the checkout of another repo of the space decides", { repo: "/code/api", repos: null, cards: ACROSS, hiveSpace: null, reposIn: {} }, []],
    ["that terminal decides, with another in the space's folder", { repo: "/code/api", repos: null, cards: ACROSS, ...inAcme("api", "web") }, []],
    ["hive can't use the space for a moment", { repo: null, repos: null, cards: [], noRepo: "hive can't read your spaces: EACCES", hiveSpace: ACME, reposIn: {} }, []],
    ["another space with several repos decides, which has no such repo", { ...SEVERAL, repos: [REPOS[0], DOCS], ...other }, ["All repos", "api", "docs"]],
    ["the picked repo is the only one that is left", { repo: "/code/web", repos: null, cards: ACROSS, ...inAcme("web") }, []],
  ];
  for (const [what, seen, chips] of READS) {
    its.tell(seen);
    const { ids } = its.draw();
    assert.deepEqual(ids.has("pipeline-repos") ? words(ids.get("pipeline-repos")) : [], chips, what);
    its.tell(SEVERAL);
    assert.deepEqual([shown(its.draw()), pickedOf(its.draw())], [["2 1", "main-web", "main-asks"], [["main"], ["web"]]], `${what}, and then the space is read again`);
  }

  its.tell({ ...SEVERAL, ...other, reposIn: { "/spaces/other": ["api", "web"] } });
  assert.deepEqual(pickedOf(its.draw()), [["main"], ["All repos"]], "a repo of the same name in another space isn't picked");
});

test("a pick of a repo in the Pipeline tile changes neither the factory nor those to choose from, also when the repo has no card of it", async (t) => {
  const repos = [...REPOS, DOCS];
  const cards = [card("main-api", "Working", 0, 0, { repo: "api" }), ...["text-1", "text-2"].map((name) => card(name, "Working", 0, 0, { ...TEXT, repo: "web" }))];
  const its = await pipeline(t, { ...SEVERAL, repos, cards });
  const both = (now: Drawn) => words(now.ids.get("pipeline-factories"));
  click(its.draw(), "tab-api");
  assert.deepEqual([shown(its.draw()), pickedOf(its.draw()), both(its.draw())], [["0 0"], [["text"], ["api"]], ["main", "text"]], "the repo has no card of a factory that the space doesn't use");
  its.tell({ ...SEVERAL, repos, cards: cards.slice(0, 1), unread: [{ name: "web", why: "It is broken." }] });
  assert.deepEqual([shown(its.draw()), pickedOf(its.draw())], [["0 0"], [["text"], ["api"]]], "the repo that can't be read may have the factory's cards, though the picked one could be read");
  its.tell({ ...SEVERAL, repos, cards });
  click(its.draw(), button(FOLDER));
  assert.deepEqual([shown(its.draw()), pickedOf(its.draw()), both(its.draw())], [["1 0", "main-api"], [["main"], ["api"]], ["main", "text"]], "the repo has no card of the other factory");
});

test("the Pipeline tile shows signs for the control characters in what it draws, and still picks by the names as they are", async (t) => {
  const odd = "/spaces/acme/factories/do\u001bcs";
  const cards = [
    card("odd", "Asking", 0, 0, { factory: odd, repo: "w\u001beb", steps: ["pl\u001ban"], id: "LAB\u001b-1", title: "A \u001btitle", text: "asks \u001b[2K" }),
    card("lost", "Stuck", 0, 0, { factory: odd, repo: "w\u001beb", steps: [], text: "no \u001bstep" }),
    ...["b", "c"].map((name) => card(name, "Working", 0, 0, { factory: odd, repo: "w\u001beb", steps: ["pl\u001ban"] })), // Three on one step, so that they pile up.
    card("main", "Working", 0, 0, { repo: "api" }),
  ];
  const its = await pipeline(t, { ...SEVERAL, ...inAcme("api", "w\u001beb"), repos: [REPOS[0], { name: "w\u001beb", folder: "/code/web" }], cards, unread: [{ name: "d\u001bocs", why: "No." }] }, LISTED, { figures: figures({ merged: [{ ...merge("web", "LAB\u001b-2", 5, odd), title: "Its \u001btitle" }], lines: [ended("web", "pl\u001ban", 60)] }) });
  click(its.draw(), button(FOLDER));
  click(its.draw(), button(odd));
  click(its.draw(), "tab-w␛eb");
  const { texts, ids } = its.draw();
  assert.deepEqual(pickedOf({ texts, ids } as Drawn), [["do␛cs"], ["w␛eb"]]);
  assert.equal(ids.get(button(odd)).tip, "/spaces/acme/factories/do␛cs");
  assert.deepEqual(words(ids.get("pipeline-note-0")), ["Couldn't read the cards of d␛ocs: No."]);
  assert.deepEqual(words(ids.get("pipeline-pile")), ["pl␛an is where cards pile up", "3 cards"]);
  assert.deepEqual(words(ids.get("pipeline-card-/code/odd")), ["A ␛title", "LAB␛-1", "0m", "asks ␛[2K"]);
  assert.deepEqual([timeOf({ texts, ids } as Drawn, "pl\u001ban"), mergedOf({ texts, ids } as Drawn)], [["median 1m", "100%"], ["Its ␛title", "LAB␛-2", "17:55"]]);
  const raw = [...texts.map(({ text }) => text), ...[...ids.values()].flatMap((el: any) => ("tip" in el ? [el.tip] : []))].filter((text) => text.includes("\u001b"));
  assert.deepEqual(raw, []);
});

test("the Pipeline tile has no Factory switch with one factory, and no chips with one repo", async (t) => {
  const its = await pipeline(t, { ...SEVERAL, cards: ACROSS.filter(({ factory }) => factory === FOLDER) });
  /** Each row is what is read, and whether the switch and the chips are there. */
  const READS: [what: string, seen: object, both: [boolean, boolean]][] = [
    ["one factory and two repos", { ...SEVERAL, cards: [] }, [false, true]],
    ["two factories and a list of one repo", { ...SEVERAL, repos: REPOS.slice(0, 1) }, [true, false]],
    ["two factories in a space with one repo", { repo: "/code/api", repos: null, cards: ACROSS }, [true, false]],
    ["one of each", { repo: "/code/api", repos: null, cards: ONE }, [false, false]],
  ];
  for (const [what, seen, both] of READS) {
    its.tell(seen);
    const { ids } = its.draw();
    assert.deepEqual([ids.has("pipeline-factories"), ids.has("pipeline-repos")], both, what);
    assert.equal(words(ids.get("pipeline-head")).includes("Factory"), both[0], what);
  }
});

test("a repo picked in the Pipeline tile has a 0 when its own cards could be read, and a dash when they couldn't", async (t) => {
  const its = await pipeline(t, { ...SEVERAL, cards: [], unread: [{ name: "web", why: "It is broken." }] });
  /** Each row is the chip to click and the two counts after it. */
  for (const [chip, counts] of [["api", "0 0"], ["web", "– –"], ["All repos", "– –"]] as const) {
    click(its.draw(), `tab-${chip}`);
    const now = its.draw();
    assert.deepEqual(shown(now), [counts], chip);
    assert.deepEqual(words(now.ids.get("pipeline-note-0")), ["Couldn't read the cards of web: It is broken."], chip);
  }
});

/** An open issue as issues.ts gives it, in Todo, which the issues `blockers` block. */
const issue = (id: string, blockers: string[] = [], more: object = {}) => ({ id, identifier: `LAB-${id}`, title: `About ${id}`, url: `https://linear.app/acme/issue/LAB-${id}`, state: { name: "Todo", type: "unstarted", position: 1 }, parent: null, labels: ["Space/acme"], blockers: blockers.map((id) => ({ id })), subIssues: [], ...more });
const BACKLOG = { state: { name: "Backlog", type: "backlog", position: 0 } };

/** The tile beside the section of Dependencies and Issues, once each read of the issues has ended as `reads` says, a minute after the one before. With `team` null, the space has none. */
async function beside(t: TestContext, seen: object, reads: object[], team: string | null = "LAB") {
  const its = await pipeline(t, seen);
  world.space = `pipeline-${spaces}`;
  world.kept["hive-teams"] = team === null ? {} : { [world.space]: team };
  world.props = { part: "issues" };
  const cx = context();
  const section: any = new (await import("../../herdr/mods/hive/main.js")).default();
  section.init({}, cx);
  section.render(cx); // It asks for the issues as it is drawn.
  for (const [i, said] of reads.entries()) {
    if (i > 0) for (const { ms, tick } of cx.timers) if (ms === 60_000) tick(cx);
    await its.end(said, "issues.ts");
  }
  return its;
}
/** What the column Todo shows: its count, the notes in it and the ids of its issues. */
const todo = ({ ids }: Drawn) => {
  const kids: any[] = ids.get("pipeline-todo-issues").kids;
  const isIssue = ({ elementId }: any) => elementId.startsWith("pipeline-issue-");
  return {
    count: words(ids.get("pipeline-todo-head"))[1],
    notes: kids.filter((kid) => !isIssue(kid)).flatMap((kid) => drawn(kid).texts),
    issues: kids.filter(isIssue).map(({ elementId }) => elementId.slice("pipeline-issue-".length)),
  };
};

const API_ONLY = { repo: "/code/api", cards: ONE };
/** What a space with several repos has for the issues, as cards.ts gives it. */
const ACROSS_ISSUES = { ...SEVERAL, across: { folder: ACME, teams: ["LAB"], repos: REPOS.map((repo) => ({ ...repo, links: [repo.name] })), unread: [] as object[] } };
const muted = (text: string) => ({ text, color: "muted" });
const red = (text: string) => ({ text, color: "ansi1" });
const TWO = ends({ issues: [issue("2"), issue("1")] });

// It is before any test that makes the section, since the tile goes by the newest one there has been.
test("the column Todo of the Pipeline tile, with no section of issues yet, says that it looks for the team, with a dash for its count", async (t) => {
  const its = (await pipeline(t, API_ONLY)).draw();
  assert.deepEqual(todo(its), { count: "–", notes: [muted("Looking for the space's Linear team.")], issues: [] });
});

const UNTOLD = { ...ACROSS_ISSUES, across: { ...ACROSS_ISSUES.across, unread: [{ name: "web", why: "It is broken." }] } };
const UNTOLD_NOTE = red("Couldn't tell which Linear team web names, so no issues are read: It is broken.");
type Its = Awaited<ReturnType<typeof pipeline>>;
/** You go to another space of Herdr, of the team OPS. The panel has read it already only when `read`. */
const elsewhere = (read: boolean) => (its: Its) => {
  world.space = "pipeline-of-ops";
  world.kept["hive-teams"] = { ...world.kept["hive-teams"], [world.space]: "OPS" };
  if (read) its.tell(API_ONLY, world.space);
};
/** Each row is what the panel read, how the reads of the issues ended, the space's team, the count, the notes and the issues of the column, and what happens after those reads, if anything. */
const TODOS: [what: string, seen: object, reads: object[], team: string | null, count: string, notes: object[], issues: string[], after?: (its: Its) => void][] = [
  ["a read that goes on", API_ONLY, [], "LAB", "–", [muted("Reading the open issues of LAB.")], []],
  ["no open issue", API_ONLY, [ends({ issues: [] })], "LAB", "0", [], []],
  ["only an issue in the backlog", API_ONLY, [ends({ issues: [issue("1", [], BACKLOG)] })], "LAB", "0", [], []],
  ["no team", API_ONLY, [], null, "–", [muted("This space has no Linear team. Set one in the settings: type the team's key, such as LAB.")], []],
  ["a first read that failed", API_ONLY, [FAILS], "LAB", "–", [red("Couldn't read the issues of LAB: it broke")], []],
  ["a read that failed after one that worked", API_ONLY, [TWO, FAILS], "LAB", "–", [red("Couldn't read the issues of LAB: it broke")], ["2", "1"]],
  ["a repo whose team can't be told", UNTOLD, [], "LAB", "–", [UNTOLD_NOTE], []],
  ["a repo whose team can't be told any more after a read that worked", ACROSS_ISSUES, [TWO], "LAB", "–", [UNTOLD_NOTE], ["2", "1"], (its) => its.tell(UNTOLD)],
  ["an issue of its own and one of another space", API_ONLY, [ends({ issues: [issue("2", [], { labels: ["Space/web"] }), issue("1")] })], "LAB", "1", [], ["1"]],
  ["another space of Herdr that isn't read yet, after a read in the one before", API_ONLY, [TWO], "LAB", "–", [muted("Looking for the space's Linear team.")], [], elsewhere(false)],
  ["another space of Herdr whose issues aren't read yet, after a read in the one before", API_ONLY, [TWO], "LAB", "–", [muted("Reading the open issues of OPS.")], [], elsewhere(true)],
];
for (const [what, seen, reads, team, count, notes, issues, after] of TODOS) {
  test(`the column Todo of the Pipeline tile, with ${what}, has the count ${count} and ${notes.length > 0 ? "says so" : "no word"}`, async (t) => {
    const tile = await beside(t, seen, reads, team);
    after?.(tile);
    const its = tile.draw();
    assert.deepEqual(todo(its), { count, notes, issues });
    assert.deepEqual(words(its.ids.get("pipeline-wait")), [count, "wait to start"]);
    assert.deepEqual(steps(its), STEPS);
  });
}

test("the Pipeline tile has the issues that wait to start in a column Todo before the steps and as wide, each with its title, its name and what it waits for, from the section's own read", async (t) => {
  const its = await beside(t, API_ONLY, [ends({ issues: [issue("3", ["2"], { title: LONG }), issue("2", [], BACKLOG), issue("1", ["closed"])] })]);
  assert.deepEqual(scripts(), ["factories.ts", "pipeline-reads.ts", "issues.ts"]);
  const now = its.draw();
  const { ids } = now;
  assert.deepEqual(steps(now), STEPS);
  const column = ids.get("pipeline-todo");
  assert.deepEqual([column.grows, column.leastWide, column.leastHigh], [true, 0, 0]);
  const [tint, head, under, list] = column.kids;
  assert.deepEqual([head, under].map(words), [["Todo", "2"], ["waits to start"]]);
  assert.deepEqual([tint.apartFromFlow, tint.fill, tint.alpha, tint.whole], [true, "foreground", 0.016, true], "a faint fill, which the steps' columns don't have");
  assert.ok(STEPS.every((step) => !("fill" in ids.get(`pipeline-step-${step}`)) && ids.get(`pipeline-step-${step}`).kids.length === 3));
  assert.deepEqual([under.high, under.fixed, column.apart, list.elementId], [23, true, 6, "pipeline-todo-issues"], "as much room over the list as a step's median and its bar take");
  assert.deepEqual(drawn(ids.get("pipeline-wait")).texts, [{ text: "2", color: "dim" }, { text: "wait to start", color: "muted" }]);
  assert.deepEqual(todo(now).issues, ["3", "1"]);

  const [blocked, free] = ["3", "1"].map((id) => ids.get(`pipeline-issue-${id}`));
  assert.deepEqual([words(blocked), words(free)], [[LONG, "LAB-3", "waits for LAB-2"], ["About 1", "LAB-1"]]);
  assert.deepEqual([blocked.alpha, "alpha" in free], [0.7, false]);
  assert.deepEqual(["3", "1"].map((id) => ids.get(`pipeline-issue-light-${id}`)).map(({ fill, tip }) => [fill, tip]), [["dim", "Todo"], ["foreground", "Todo"]]);
  const title = ids.get("pipeline-issue-title-3");
  assert.deepEqual([title.mostHigh, title.clips, title.tip], [30, true, LONG]);
  assert.ok(!("click" in blocked) && !("click" in free));

  for (const ms of [2000, 30_000, 60_000]) its.tick(ms);
  its.draw();
  assert.deepEqual(scripts().filter((script) => script === "issues.ts"), ["issues.ts"], "the tile asks Linear nothing itself");
});

test("40 issues in the column Todo of the Pipeline tile scroll by themselves under its name, also with no factory and no step", async (t) => {
  const its = (await beside(t, { repo: "/code/api", label: null, cards: [] }, [ends({ issues: Array.from({ length: 40 }, (_, i) => issue(String(i))) })])).draw();
  const [, head, under, list, ...more] = its.ids.get("pipeline-todo").kids;
  assert.deepEqual([head.fixed, under.fixed, more, steps(its)], [true, true, [], []]);
  assert.deepEqual([list.scrollsY, list.grows, list.leastHigh, list.kids.length], [true, true, 0, 40]);
  assert.ok(list.kids.every(({ fixed }: any) => fixed === true), "none is squeezed");
});

test("a click on a repo in the Pipeline tile keeps only its issues in the column Todo and the count, and one on a factory changes neither", async (t) => {
  const its = await beside(t, ACROSS_ISSUES, [ends({ issues: [issue("3", [], { labels: ["Repo/web"] }), issue("2", [], { labels: ["Repo/api"] }), issue("1")] })]);
  const all = { count: "3", notes: [], issues: ["3", "2", "1"] };
  assert.deepEqual(todo(its.draw()), all);
  click(its.draw(), button(OTHER));
  assert.deepEqual([todo(its.draw()), steps(its.draw())], [all, ["write", "check"]]);
  click(its.draw(), "tab-web");
  const now = its.draw();
  assert.deepEqual([todo(now), words(now.ids.get("pipeline-wait"))[0]], [{ count: "1", notes: [], issues: ["3"] }, "1"]);
});

test("the column Todo of the Pipeline tile shows signs for the control characters in its issues and in why they can't be read", async (t) => {
  const odd = issue("2", ["1"], { title: "A \u001btitle", identifier: "LAB\u001b-2", state: { name: "To\u001bdo", type: "unstarted", position: 1 } });
  const its = await beside(t, API_ONLY, [ends({ issues: [odd, issue("1", [], { ...BACKLOG, identifier: "LAB\u001b-1" })] }), { code: 1, stdout: "", stderr: "Error: it \u001bbroke\n" }]);
  const { ids } = its.draw();
  assert.deepEqual(words(ids.get("pipeline-issue-2")), ["A ␛title", "LAB␛-2", "waits for LAB␛-1"]);
  assert.deepEqual(words(ids.get("pipeline-todo-note")), ["Couldn't read the issues of LAB: it ␛broke"]);
  assert.deepEqual([...ids.values()].filter((el: any) => "tip" in el && el.tip.includes("\u001b")), []);
});
