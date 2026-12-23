// Starts hive: none
// The tile Flow of hive-v3's Cards: what it draws of what flow-log.ts prints, and when
// it reads. flow-figures.test.ts has what is worked out, and flow-log.test.ts what is read.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { context, fakeHerdr, newWorld, read as drawn, world } from "../fake-herdr.ts";

const MINUTE = 60_000;
const RANGES = ["7d", "14d", "30d"] as const;
type Range = (typeof RANGES)[number];

/** The layout `name`, with `view` of hive-v3 active when that is given. */
function layoutOf(name: string, view?: string) {
  const layout = JSON.parse(readFileSync(path.join(import.meta.dirname, "../..", `herdr/layouts/${name}.json`), "utf8"));
  const nodes = (node: any): any[] => [node, ...(node.children ?? []).flatMap(nodes)];
  if (view !== undefined) nodes(layout).find(({ id }) => id === "v3-views").active = `v3-${view}`;
  return layout;
}

/** What the panel has read of one repo, with a card under way and one that has merged. */
const API = { space: "s1", repo: "/code/api", across: null, unread: [], cards: [{ name: "lab-1", status: "On PR", repo: null }, { name: "lab-2", status: "Finished", repo: null }] };
/** The same of a space with three repos, one of whose cards can't be read. */
const ACROSS = {
  space: "s1",
  repo: null,
  noRepo: "The space acme has several repos.",
  across: { repos: ["api", "docs", "web"].map((name) => ({ name, folder: `/code/${name}`, links: [name] })) },
  unread: [{ name: "docs", why: "it is\n  closed" }],
  cards: [{ name: "lab-1", status: "Working", repo: "web" }, { name: "lab-3", status: "Stuck", repo: "api" }],
};
/** What the tile then has flow-log.ts read. */
const asks = (repos: object[]) => ["node", ["/home/herdr/mods/hive/flow-log.ts", JSON.stringify(repos)]];
const API_ASKS = asks([{ name: "api", folder: "/code/api", underWay: ["lab-1"] }]);
const ACROSS_ASKS = asks([{ name: "api", folder: "/code/api", underWay: ["lab-3"] }, { name: "web", folder: "/code/web", underWay: ["lab-1"] }]);

const NO_TIMES = { median: null, most: null, medianAt: null, mostAt: null };
const NO_RUNS = { merged: 0, took: null, sentBack: null, neededYou: null, steps: [], waits: NO_TIMES };
const runs = (merged: number) => ({
  merged,
  took: "1h 52m",
  sentBack: 38,
  neededYou: 41,
  steps: [{ name: "plan", median: "9m", most: "24m", medianAt: 5, mostAt: 12.5 }, { name: "qa", ...NO_TIMES }],
  waits: { median: "18m", most: "3h 10m", medianAt: 10, mostAt: 100 },
});
const FLOWS = { "7d": runs(7), "14d": runs(14), "30d": NO_RUNS };
const says = (data: object) => ({ code: 0, stdout: JSON.stringify(data), stderr: "" });
const ALL = says({ flows: FLOWS, unread: [] });

/** What those are of the element, or null for one that it wasn't given, since any name that isn't there reads as a method of the kit's. */
const its = (el: any, ...names: string[]) => names.map((name) => (name in el ? el[name] : null));

/** The tile as the layout hive-v3 has it, in a world of its own, with `view` showing and `seen` what the panel has read. */
async function tile({ view = "cards", seen = API }: { view?: string; seen?: object } = {}) {
  fakeHerdr();
  newWorld({ layout: layoutOf("hive-v3", view), props: { part: "flow" }, kept: { "hive-seen": seen } });
  const Hive = (await import("../../herdr/mods/hive/main.js")).default;
  const start = context();
  const shown: any = new Hive();
  shown.init({}, start);
  const see = () => drawn(shown.render(context()));
  const answer = async (said: object) => {
    world.reads.shift()(said);
    await new Promise(setImmediate);
  };
  const says = () => see().texts.map(({ text, color }) => [text, color]);
  /** Clicks on that choice, unless it is the picked one, which takes no click, and gives how often that asked for the tile to be drawn again. */
  const pick = (range: Range) => {
    const cx = context();
    const [click] = its(see().ids.get("flow-ranges").kids[RANGES.indexOf(range)], "click");
    click?.({}, cx);
    return cx.notified;
  };
  return { see, says, answer, pick, start, tick: (cx = context()) => start.timers[0]!.tick(cx) };
}

type Said = [text: string, color: string];
const headOf = (range: Range): Said[] => [["Flow", "foreground"], ...RANGES.map((one): Said => [one, one === range ? "background" : "muted"])];
const figuresOf = (...figures: Said[]) => ["merged", "start to merge", "sent back", "needed you"].flatMap((words, i): Said[] => [figures[i]!, [words, "muted"]]);
const DASH: Said = ["–", "dim"];
const UNKNOWN = figuresOf(DASH, DASH, DASH, DASH);
const COLUMNS: Said[] = ["How long a card is in each step", "Step", "Median", "9 in 10"].map((text) => [text, "dim"]);
/** All that the tile says of `runs(merged)`, and of no run, under its head row. */
const RUNS_SAY = (merged: number): Said[] => [
  ...figuresOf([String(merged), "accent"], ["1h 52m", "foreground"], ["38%", "ansi1"], ["41%", "blocked"]),
  ...COLUMNS,
  ["plan", "foreground"], ["9m", "foreground"], ["24m", "dim"],
  ["qa", "foreground"], DASH, DASH,
  ["waits for you", "blocked"], ["18m", "foreground"], ["3h 10m", "dim"],
];
const NO_RUNS_SAY: Said[] = [...figuresOf(["0", "accent"], DASH, DASH, DASH), ...COLUMNS, ["waits for you", "blocked"], DASH, DASH];

// The first test that draws the tile, since the choice lasts while the module does.
test("the Flow tile has 14d picked when Herdr starts, and a click on another range shows that at once with no read, also after another view and when Herdr makes the tile anew", async (t) => {
  const { says, answer, pick, see } = await tile();
  t.after(() => {
    world.layout = layoutOf("hive-v3", "cards");
    pick("14d");
  });
  await answer(ALL);
  const shows = { "7d": RUNS_SAY(7), "14d": RUNS_SAY(14), "30d": NO_RUNS_SAY };
  assert.deepEqual(says(), [...headOf("14d"), ...shows["14d"]], "at the start");
  for (const range of ["30d", "14d", "7d"] as const) {
    assert.equal(pick(range), 1, "it is drawn again");
    assert.deepEqual(says(), [...headOf(range), ...shows[range]]);
  }
  assert.equal(world.asked.length, 1, "no click reads");
  world.layout = layoutOf("hive-v3", "overview");
  see();
  world.layout = layoutOf("hive-v3", "cards");
  assert.deepEqual(says(), [...headOf("7d"), ...shows["7d"]], "after a visit elsewhere");
  const anew = await tile();
  await anew.answer(ALL);
  assert.deepEqual(anew.says(), [...headOf("7d"), ...shows["7d"]], "a tile made anew");
});

const UNREAD_CARDS = "Couldn't read the cards of docs: it is closed";
/** Each row is what the panel has read, what flow-log.ts then says, or null before it has or when it isn't asked, and what the tile says under its head row. */
const DRAWN: [what: string, seen: object, said: object | null, texts: Said[]][] = [
  ["before the first read", API, null, [...UNKNOWN, ["Looking…", "muted"]]],
  ["when a log can't be read, beside the figures of the others", API, says({ flows: FLOWS, unread: [{ name: "web", why: "EISDIR: a directory" }] }), [["Couldn't read the log of web: EISDIR: a directory", "ansi1"], ...RUNS_SAY(14)]],
  ["when the cards of a repo and the log of another can't be read", ACROSS, says({ flows: FLOWS, unread: [{ name: "web", why: "EISDIR: a directory" }] }), [[`${UNREAD_CARDS} · Couldn't read the log of web: EISDIR: a directory`, "ansi1"], ...RUNS_SAY(14)]],
  ["when flow-log.ts fails", API, { code: 1, stdout: "", stderr: "file:///flow-log.ts:1\n\nError: it broke\n    at readLogs" }, [["Couldn't read the logs: it broke", "ansi1"], ...UNKNOWN]],
  ["when the cards of no repo can be read", { ...ACROSS, across: { repos: [ACROSS.across.repos[1]] } }, null, [[UNREAD_CARDS, "ansi1"], ...UNKNOWN]],
  ["before the panel has read anything", {}, null, [...UNKNOWN, ["Looking for cards.", "muted"]]],
  ["in no repo", { repo: null, across: null, cards: [] }, null, [...UNKNOWN, ["Open a terminal in a repo to see its cards.", "muted"]]],
  ["in a space that can't be used", { repo: null, across: null, cards: [], noRepo: "The space acme has no repo." }, null, [...UNKNOWN, ["The space acme has no repo.", "muted"]]],
  ["when the panel couldn't read the cards", { repo: null, across: null, cards: [], problem: "it broke" }, null, [["Couldn't read the cards: it broke", "ansi1"], ...UNKNOWN]],
];
for (const [what, seen, said, texts] of DRAWN) {
  test(`the Flow tile ${what} says so, or only what is so, under its title and in the design's frame`, async () => {
    const { see, says, answer } = await tile({ seen });
    if (said !== null) await answer(said);
    assert.deepEqual(says(), [...headOf("14d"), ...texts]);
    assert.equal(world.asked.length, seen === API || seen === ACROSS ? 1 : 0, "it reads only when there is a repo to read");
    const { edge, corner, whole, kids: [head] } = see().ids.get("flow");
    assert.deepEqual([edge, corner, whole, head.kids[0].textSize, head.kids[0].bold], ["border", 8, true, 13, true]);
  });
}

test("why the Flow tile can't read something is one line, cut to fit, with the whole of it in its tooltip", async () => {
  const { see, answer } = await tile({ seen: ACROSS });
  await answer(ALL);
  assert.deepEqual(its(see().ids.get("flow-unread"), "cut", "tip"), [true, "Couldn't read the cards of docs: it is\n  closed"]);
});

test("a bar of the Flow tile is filled up to the median, with a thin line on to the 90th percentile and a tick at its end, on a track, which is alone when there is no time", async () => {
  const { see, answer } = await tile();
  await answer(ALL);
  const { ids } = see();
  const parts = (id: string) => ids.get(id).kids.map((part: any) => its(part, "atLeft", "wide", "atTop", "high", "fill"));
  const track = [0, null, 5, 2, "border"];
  const bar = (color: string, median: number, most: number) => [track, [`${median}%`, `${most - median}%`, 5, 2, color], [`${most}%`, 2, 2, 8, color], [0, `${median}%`, 1, 10, color]];
  assert.deepEqual(parts("flow-step-0-bar"), bar("accent", 5, 12.5));
  assert.deepEqual(parts("flow-step-1-bar"), [track]);
  assert.deepEqual(parts("flow-waits-bar"), bar("blocked", 10, 100));
  const [line, tick, filled] = ids.get("flow-waits-bar").kids.slice(1);
  assert.deepEqual([line, tick, filled].map((part) => its(part, "alpha")[0]), [0.53, 0.53, null]);
  assert.equal(ids.get("flow-steps").scrollsY, true, "the rows scroll when they don't all fit");
});

test("the Flow tile reads every 60 seconds only while Cards shows and the window can be seen, and at once when that comes to be so", async () => {
  const { see, answer, start, tick } = await tile({ view: "overview" });
  assert.deepEqual(start.timers.map(({ ms }: { ms: number }) => ms), [MINUTE]);
  see();
  tick();
  assert.deepEqual(world.asked, [], "Overview shows");
  world.layout = layoutOf("hive-v3", "cards");
  see();
  see();
  tick();
  assert.deepEqual(world.asked, [API_ASKS], "at once, and one read at a time");
  await answer(ALL);
  see();
  assert.equal(world.asked.length, 1, "it only draws again");
  tick();
  assert.equal(world.asked.length, 2, "a minute later");
  await answer(ALL);
  const cards = { layout: world.layout, visible: true };
  for (const [i, away] of [{ layout: layoutOf("hive-v3", "overview") }, { layout: layoutOf("hive") }, { visible: false }].entries()) {
    Object.assign(world, away);
    tick();
    see();
    tick();
    assert.equal(world.asked.length, 2 + i, "Cards can't be seen");
    Object.assign(world, cards);
    see();
    assert.equal(world.asked.length, 3 + i, "it can be seen again");
    await answer(ALL);
  }
});

test("the Flow tile reads at once when the repos that the panel shows are others, and never shows the figures of the ones before", async () => {
  const { says, answer, start, tick } = await tile();
  const see = (seen: object) => {
    world.kept["hive-seen"] = seen;
    return says();
  };
  const looking = [...headOf("14d"), [UNREAD_CARDS, "ansi1"], ...UNKNOWN, ["Looking…", "muted"]];
  assert.deepEqual(see(ACROSS), looking, "while the first read goes on");
  assert.deepEqual(world.asked, [API_ASKS]);
  await answer(ALL);
  assert.equal(start.later.notified, 0);
  assert.deepEqual([says(), world.asked], [looking, [API_ASKS, ACROSS_ASKS]], "what was read of the other repo is dropped");
  await answer(ALL);
  const shown = [...headOf("14d"), [UNREAD_CARDS, "ansi1"], ...RUNS_SAY(14)];
  assert.deepEqual(says(), shown);
  assert.deepEqual(see({ ...ACROSS, cards: ACROSS.cards.slice(1) }), shown);
  assert.equal(world.asked.length, 2, "other cards alone wait for the timer");
  tick();
  assert.deepEqual(world.asked.slice(2), [asks([{ name: "api", folder: "/code/api", underWay: ["lab-3"] }, { name: "web", folder: "/code/web", underWay: [] }])], "which goes by the cards of now");
  await answer(ALL);
  assert.deepEqual(see(API), [...headOf("14d"), ...UNKNOWN, ["Looking…", "muted"]]);
  assert.deepEqual(world.asked.slice(3), [API_ASKS]);
});

/** What the panel has read once a read of its cards failed after `at`, as main.js keeps it: without the repos whose cards couldn't be read. */
const failedAfter = ({ space, repo, across, cards }: typeof API | typeof ACROSS) => ({ space, repo, across, cards, problem: "it broke" });
/** The space with the cards of none of its repos read. */
const ALL_UNREAD = { ...ACROSS, cards: [], unread: ["api", "docs", "web"].map((name) => ({ name, why: "it is closed" })) };
const FAILED = "Couldn't read the cards: it broke";
/** Each row is what the panel has read before its read of the cards fails, or null when Herdr makes the tile only then, what it has once that failed, what the tile says then under its head row, what the panel reads once that works again, and what the tile then has read. */
const FAILS: [what: string, before: object | null, failed: object, texts: Said[], after: object, asked: unknown][] = [
  ["of one repo", API, failedAfter(API), [[FAILED, "ansi1"], ...RUNS_SAY(14)], { ...API, cards: [{ name: "lab-9", status: "On PR", repo: null }] }, asks([{ name: "api", folder: "/code/api", underWay: ["lab-9"] }])],
  ["of a space with a repo whose cards couldn't be read before either", ACROSS, failedAfter(ACROSS), [[`${FAILED} · ${UNREAD_CARDS}`, "ansi1"], ...RUNS_SAY(14)], ACROSS, ACROSS_ASKS],
  ["of a space where those of no repo could be read before", ALL_UNREAD, failedAfter(ALL_UNREAD), [[[FAILED, ...["api", "docs", "web"].map((name) => `Couldn't read the cards of ${name}: it is closed`)].join(" · "), "ansi1"], ...UNKNOWN], ACROSS, ACROSS_ASKS],
  ["of a space with several repos, as Herdr makes the tile", null, failedAfter(ACROSS), [[FAILED, "ansi1"], ...UNKNOWN], ACROSS, ACROSS_ASKS],
  ["of one repo, as Herdr makes the tile", null, failedAfter(API), [[FAILED, "ansi1"], ...UNKNOWN], API, API_ASKS],
  ["of another space than the one it has the figures of", API, { space: "s2", repo: null, across: null, cards: [], problem: "it broke" }, [[FAILED, "ansi1"], ...UNKNOWN], { ...API, space: "s2" }, API_ASKS],
];
for (const [what, before, failed, texts, after, asked] of FAILS) {
  test(`while the panel can't read the cards ${what}, the Flow tile says why and reads no log, since a card under way could pass for a merged one, and reads at once when that works again`, async () => {
    const { says, answer, tick } = await tile({ seen: before ?? failed });
    if (world.reads.length > 0) await answer(ALL);
    const reads = before === null || before === ALL_UNREAD ? 0 : 1;
    assert.equal(world.asked.length, reads);
    world.kept["hive-seen"] = failed;
    assert.deepEqual(says(), [...headOf("14d"), ...texts]);
    tick();
    assert.deepEqual(says(), [...headOf("14d"), ...texts], "a minute later");
    assert.equal(world.asked.length, reads);
    world.kept["hive-seen"] = after;
    says();
    assert.deepEqual(world.asked.slice(reads), [asked]);
    await answer(ALL);
    assert.deepEqual(says().slice(-RUNS_SAY(14).length), RUNS_SAY(14));
    assert.ok(!JSON.stringify(says()).includes(FAILED), "it no longer says so");
  });
}

test("the Flow tile is drawn again only when what it read has changed", async () => {
  const { answer, start, tick } = await tile();
  await answer(ALL);
  assert.equal(start.later.notified, 1);
  const cx = context();
  tick(cx);
  await answer(ALL);
  assert.equal(cx.later.notified, 0);
  tick(cx);
  await answer(says({ flows: { ...FLOWS, "7d": NO_RUNS }, unread: [] }));
  assert.equal(cx.later.notified, 1);
});
