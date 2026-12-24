// Starts hive: none
// The tile Card timeline of hive-v3's Cards: what it draws of the picked card and of what
// card-timeline-log.ts prints, and when it reads. card-timeline.test.ts has what the figures,
// the rows of its table and the places in its chart are, and card-timeline-log.test.ts what
// is read.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { context, fakeHerdr, newWorld, read as drawn, world } from "../fake-herdr.ts";

const SCRIPT = "/home/herdr/mods/hive/card-timeline-log.ts";
const MINUTE = 60_000;
const at = (hour: number, minute: number) => new Date(2026, 11, 23, hour, minute);
const NOW = at(14, 22).getTime();

/** The layout `name`, with `view` of hive-v3 active when that is given. */
function layoutOf(name: string, view?: string) {
  const layout = JSON.parse(readFileSync(path.join(import.meta.dirname, "../..", `herdr/layouts/${name}.json`), "utf8"));
  const nodes = (node: any): any[] => [node, ...(node.children ?? []).flatMap(nodes)];
  if (view !== undefined) nodes(layout).find(({ id }) => id === "v3-views").active = `v3-${view}`;
  return layout;
}

const card = (name: string, more: object = {}) => ({ id: null, title: `About ${name}`, name, folder: `/trees/${name}`, status: "Working", text: "", since: NOW, steps: ["plan", "build", "review"], at: 1, factory: "/f", pid: 7, asks: null, resume: null, answer: null, stop: null, repo: null, ...more });
const A = card("a", { id: "LAB-140", title: "Rate-limit\u001b the export", model: "son\u001bnet", cost: 5.584 });
const B = card("b", { status: "Asking", at: 0, pid: null, model: "", cost: null });
const API = { space: "s1", repo: "/code/api", repos: null, across: null, unread: [], cards: [A, B] };
const REPOS = ["api", "web"].map((name) => ({ name, folder: `/code/${name}` }));
const ACROSS = { ...API, repo: null, repos: REPOS, across: { repos: REPOS }, cards: [{ ...A, repo: "web" }] };
const asks = (name: string, repo = "/code/api") => [SCRIPT, repo, name, `/trees/${name}`];
/** What was answered in the panel: a question and a stuck card's resume, by their keys. */
const ANSWERS = { q1: "Yes.", r1: null };

const line = (time: Date, step: string, event: string, more: object = {}) => ({ time: time.toISOString(), step, event, ...more });
/** What card-timeline-log.ts prints: `data`, with a hive that runs the card unless that says otherwise. */
const prints = (data: object) => ({ code: 0, stdout: JSON.stringify({ pid: 7, ...data }), stderr: "" });
const WHY = "The API\u001b\n  gave no answer";
const LINES = [
  line(at(12, 40), "plan", "started"), line(at(12, 49), "plan", "needs-human", { seconds: 540, cost: 1 }),
  line(at(13, 1), "plan", "started"), line(at(13, 4), "plan", "done", { seconds: 180, cost: 0.11, next: "bu\u001bild" }),
  line(at(13, 4), "build", "started"), line(at(13, 5), "build", "crashed", { seconds: 60, why: WHY }),
  line(at(13, 6), "build", "started"),
  line(at(13, 7), "build", "started"), line(at(13, 9), "build", "done", { seconds: 120, cost: 2, next: "plan", sentBack: true }),
  line(at(14, 0), "build", "started"),
];

/** The width at which the chart from the first of LINES to NOW is 1020 wide, which is 10 for each minute. */
const WIDE = 1124;

/** The tile as the layout hive-v3 has it, in a world of its own, with `view` showing, `seen` what the panel has read and the card in the folder `pick` picked, if any. It is as wide as `width`, or without that as before Herdr has said how wide it is, when it has no chart. */
async function timeline(t: TestContext, { view = "cards", seen = API as object, pick = null as string | null, width = null as number | null } = {}) {
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  fakeHerdr();
  (globalThis as any).window = { paint_path: (path: object, color: string) => ({ kids: [], painted: color, path, whole: false, size_full() { return { ...this, whole: true }; } }) }; // Herdr's own.
  newWorld({ layout: layoutOf("hive-v3", view), kept: { "hive-seen": seen, "hive-answers": ANSWERS } });
  const Hive = (await import("../../herdr/mods/hive/main.js")).default;
  const { lookAtPick, pickCard, pickedCard }: any = await import("../../herdr/mods/hive/card-pick.js");
  // The pick lasts while the module does, so for the next test too.
  t.after(() => {
    lookAtPick({ ...API, cards: [A, B].map((one) => ({ ...one, status: "Finished" })) }, context());
    assert.equal(pickedCard(), null);
  });
  const picks = (name: string) => pickCard(`/trees/${name}`, context());
  if (pick !== null) picks(pick);
  const make = (part: string) => {
    world.props = { part };
    const cx = context();
    const block: any = new Hive();
    block.init({}, cx);
    if (width !== null) block.width = width;
    return { cx, see: () => drawn(block.render(context())) };
  };
  const { cx: start, see } = make("card-timeline");
  const asked = () => world.asked.map(([, args]: [string, string[]]) => args).filter(([script]: string[]) => script === SCRIPT);
  return {
    make, start, see, asked, picks, lookAtPick,
    says: () => see().texts.map(({ text, color }) => [text, color]),
    /** Ends the last read of the tile. */
    async answer(said: object) {
      world.reads[world.asked.findLastIndex(([, [script]]: [string, string[]]) => script === SCRIPT)](said);
      await new Promise(setImmediate);
    },
    tick: (cx = context()) => start.timers[0]!.tick(cx),
  };
}

type Said = [text: string, color: string];
const NOTHING_PICKED: Said[] = [["Card timeline", "foreground"], ["Pick a card in Pipeline.", "muted"]];
const HEAD_A: Said[] = [["LAB-140", "muted"], ["Rate-limit␛ the export", "foreground"], ["Working", "working"], ["plan", "foreground"], ["build", "background"], ["review", "dim"]];
const HEAD_B: Said[] = [["b", "muted"], ["About b", "foreground"], ["Asking", "blocked"], ["plan", "background"], ["build", "dim"], ["review", "dim"]];
/** What the figures say, each over its words. */
const figures = (inAll: string, waited: string, sentBack: string, cost: string, onNow: string): Said[] => [
  [inAll, "foreground"], ["in all", "muted"], [waited, "blocked"], ["waited for you", "muted"], [sentBack, "ansi1"], ["sent back", "muted"],
  [cost, cost === "–" ? "dim" : "foreground"], ["cost", "muted"], [onNow, "accent"], ["on now", "muted"],
];
const COLUMNS: Said[] = ["Each step, newest first", "At", "Step", "Took", "Cost", "Ended", "Then"].map((text) => [text, "dim"]);
/** What a row says, whose Ended is in the colour `color`. */
const row = (at: string, step: string, took: string, cost: string, ended: string, color: string, then?: string): Said[] => [
  [at, "dim"], [step, "foreground"], [took, "foreground"], [cost, "foreground"], [ended, color], ...(then === undefined ? [] : [[then, "muted"] as Said]),
];
/** Those attributes of the element, or null for one that it wasn't given, since any name that isn't there reads as a method of the kit's. */
const its = (el: any, ...names: string[]) => names.map((name) => (name in el ? el[name] : null));

test("the Card timeline tile says to pick a card, and after a click on one in Pipeline shows its name, title, status and steps over the figures of its run and a table of its steps, the newest first",async (t) => {
  const { make, see, says, asked, answer } = await timeline(t);
  assert.deepEqual([says(), asked()], [NOTHING_PICKED, []]);
  const { edge, corner, fill, whole } = see().ids.get("tile");
  assert.deepEqual([edge, corner, fill, whole], ["border", 8, "background", true]);

  const cx = context();
  make("pipeline").see().ids.get("pipeline-card-/trees/a").click({}, cx);
  assert.equal(cx.notified, 1, "the window is drawn again");
  assert.deepEqual(says(), [...HEAD_A, ["Looking…", "muted"]]);
  assert.deepEqual(asked(), [asks("a")]);
  await answer(prints({ lines: LINES }));
  assert.deepEqual(says(), [
    ...HEAD_A,
    ...figures("1h 42m", "12m", "1", "$5.58", "son␛net · build"),
    ...COLUMNS,
    ...row("14:00", "build", "22m", "–", "running", "accent"),
    ...row("13:07", "build", "2m", "$2.00", "sent back", "ansi1", "to plan"),
    ...row("13:06", "build", "–", "–", "stopped", "muted"),
    ...row("13:04", "build", "1m", "–", "crashed", "ansi1", "The API␛ gave no answer"),
    ...row("13:01", "plan", "3m", "$0.11", "done", "foreground", "to bu␛ild"),
    ...row("12:49", "–", "12m", "–", "waited for you", "blocked"),
    ...row("12:40", "plan", "9m", "$1.00", "asked you", "blocked"),
  ]);
  const { ids } = see();
  const sums = ids.get("card-timeline-figures");
  assert.deepEqual([...its(sums, "fixed", "wraps"), ...sums.kids.map(({ kids: [first] }: any) => first.textSize)], [true, true, 18, 18, 18, 18, 18], "none is cut in a narrow tile");
  assert.deepEqual(its(ids.get("card-timeline-then-3"), "cut", "tip"), [true, "The API␛\n  gave no answer"]);
  assert.deepEqual(its(ids.get("card-timeline-step-4"), "cut", "tip"), [true, "plan"]);
  const tints = Array.from({ length: 7 }, (_, i) => ids.get(`card-timeline-row-${i}`)).map(({ holds, kids: [first] }) => (its(first, "apartFromFlow")[0] ? [holds, ...its(first, "whole", "fill", "alpha")] : null));
  assert.deepEqual(tints, [[true, true, "accent", 0.06], null, null, null, null, null, null], "only the row of the step that runs is tinted, behind what it says");
  assert.deepEqual(its(ids.get("card-timeline-title"), "cut", "tip"), [true, "Rate-limit␛ the export"]);
  assert.deepEqual(its(ids.get("card-timeline-status"), "edge", "edgeWide"), ["working", 1]);
  const [behind, on, ahead] = ids.get("card-timeline-steps").kids;
  assert.deepEqual([behind, on, ahead].map((chip) => its(chip, "fill", "edge")), [[null, null], ["accent", null], [null, "border"]]);
  assert.deepEqual(its(behind.kids[0], "fill", "alpha", "apartFromFlow", "whole"), ["foreground", 0.2, true, true], "one behind it is filled");
});

/** The parts of the tile that have figures, a chart and a table, from the top down. */
const PARTS = ["card-timeline-head", "card-timeline-figures","card-timeline-title-of-chart", "card-timeline-chart", "card-timeline-columns", "card-timeline-rows"];
/** What is in the tile, with what is in its body in place of that, in the order they are drawn. */
const partsIn = (ids: Map<string, any>) => ids.get("tile").kids.flatMap((kid: any) => (kid.elementId === "card-timeline-body" ? kid.kids : [kid]));
/** Those of PARTS that are there, in that order. */
const partsOf = (ids: Map<string, any>) => partsIn(ids).flatMap((kid: any) => (PARTS.includes(kid.elementId) ? [kid.elementId] : []));

test("a table of 60 rows in the Card timeline tile has them all, and scrolls, under the chart, and keeps room for 3 where the tile is too low, whose parts under the head row then scroll together", async (t) => {
  const { see, answer } = await timeline(t, { pick: "a", width: WIDE });
  see();
  await answer(prints({ lines: Array.from({ length: 60 }, (_, i) => line(at(9, i), "plan", "started")) }));
  const { ids } = see();
  assert.deepEqual(partsOf(ids), PARTS);
  assert.deepEqual(its(ids.get("card-timeline-chart"), "fixed"), [true]);
  const rows = ids.get("card-timeline-rows");
  assert.deepEqual([rows.kids.length, ...its(rows, "scrollsY", "grows", "leastHigh")], [60, true, true, 3 * rows.kids[0].high]);
  assert.ok(rows.kids.every((one: any) => its(one, "fixed")[0]), "no row gives up its height");
  const body = ids.get("card-timeline-body");
  assert.deepEqual(its(body, "scrollsY", "grows", "leastHigh"), [true, true, 0], "it is as high as the tile has room for, and not as what it holds");
  assert.deepEqual([body.kids.at(-1).elementId, ids.get("tile").kids.map(({ elementId }: any) => elementId)], ["card-timeline-rows", ["card-timeline-head", "card-timeline-body"]]);
  assert.ok(body.kids.slice(0, -1).every((one: any) => its(one, "fixed")[0]), "no other part gives up its height");
});

/** The words in an element, and the elements of a kind in the chart, the first first. */
const wordsIn = (el: any) => drawn(el).texts.map(({ text }) => text);
const allOf = (ids: Map<string, any>, kind: string) => [...ids].filter(([id]) => new RegExp(`^card-timeline-${kind}-\\d+$`).test(id)).map(([, el]) => el);

/** What is drawn of LINES at that width. */
async function charted(t: TestContext) {
  const { see, answer } = await timeline(t, { pick: "a", width: WIDE });
  see();
  await answer(prints({ lines: LINES }));
  return see().ids;
}

/** The line that is painted in an element, as its colour, its dashes and its points in pixels, once it is over the whole of the element. */
function lineIn(el: any) {
  const [{ painted, path, whole }] = el.kids;
  assert.deepEqual([whole, ...its(el, "apartFromFlow", "atLeft", "atTop")], [true, true, 0, 0]);
  const part = (share: string, of: number) => Math.round((Number(share.replace(/%$/, "")) * of) / 100);
  return [painted, ...its(path, "dashes"), path.through.map(([x, y]: [string, string]) => [part(x, el.wide), part(y, el.high)])];
}

test("the legend of the chart in the Card timeline tile goes under the chart's title where there is no room beside it, and onto more lines, so that no key is cut off", async (t) => {
  const ids = await charted(t);
  assert.deepEqual(its(ids.get("card-timeline-title-of-chart"), "wraps"), [true]);
  const legend = ids.get("card-timeline-legend");
  assert.deepEqual(its(legend, "wraps", "fixed", "leastWide"), [true, null, 0], "it gets no wider than the tile");
  assert.ok(legend.kids.every((key: any) => its(key, "fixed")[0]), "a key goes to the next line as a whole");
});

test("the legend of the chart in the Card timeline tile has the colours of a step's bar, of a wait, and of tests that passed and failed, with red for a send-back too", async (t) => {
  const ids = await charted(t);
  assert.deepEqual(wordsIn(ids.get("card-timeline-title-of-chart")), ["Its steps over time", "a step worked", "working now", "waited for you", "tests passed", "tests failed, or sent back"]);
  const keys = ids.get("card-timeline-legend").kids.map(({ kids: [key] }: any) => its(key, "fill", "alpha", "edge", "edgeDashed", "wide", "high", "corner"));
  assert.deepEqual(keys, [
    ["accent", 0.5, null, null, 12, 8, 2], ["accent", null, null, null, 12, 8, 2], [null, null, "blocked", true, 12, 8, 2],
    ["ansi2", null, null, null, 12, 8, 2], ["ansi1", null, null, null, 12, 8, 2],
  ]);
});

test("the Card timeline tile draws each run of the tests under the bar of its step, as a thin bar or, when it was stopped, a short mark, in a colour and with a tooltip that say how it went", async (t) => {
  const { see, answer } = await timeline(t, { pick: "a", width: WIDE });
  see();
  await answer(prints({ lines: [
    line(at(12, 40), "plan", "started"), line(at(12, 42), "plan/tests", "started"), line(at(12, 50), "plan", "done", { seconds: 600, next: "build" }),
    line(at(12, 50), "build", "started"), line(at(13, 0), "build/tests", "started"), line(at(13, 3), "build/tests", "failed", { seconds: 180 }),
    line(at(13, 10), "build/tests", "started"), line(at(13, 20), "build/tests", "passed"), line(at(13, 30), "build", "done", { seconds: 2400, next: "review" }),
    line(at(13, 30), "review", "started"), line(at(14, 2), "review/tests", "started"),
  ] }));
  const { ids } = see();
  const runs = allOf(ids, "tests").map((el) => its(el, "atLeft", "atTop", "wide", "high", "fill", "corner", "tip"));
  assert.deepEqual(runs, [
    [20, 34, 3, 4, "muted", null, "tests stopped"],
    [200, 54, 29, 4, "ansi1", 2, "tests failed · 3m"],
    [300, 54, 99, 4, "ansi2", 2, "tests passed"],
    [820, 74, 199, 4, "foreground", 2, "tests running · 20m"],
  ]);
  const [last, lastRun, mark] = [allOf(ids, "bar").at(-1), allOf(ids, "tests").at(-1), allOf(ids, "mark")[0]];
  assert.equal(lastRun.atTop - (last.atTop + last.high), 3, "it starts 3 below the bar of its step");
  assert.ok(lastRun.atTop + lastRun.high <= mark.atTop, "it doesn't touch the times below the last lane");
});

test("the lines between the bars in the Card timeline tile go from the end of each to the start of the next, dashed and red where the card was sent back", async (t) => {
  const joins = allOf(await charted(t), "join");
  assert.deepEqual(joins.map((el) => its(el, "wide", "high")), Array(3).fill([1020, 72]), "each over all the lanes");
  assert.deepEqual(joins.map(lineIn), [["dim", null, [[240, 22], [240, 42]]], ["dim", null, [[250, 42], [270, 42]]], ["ansi1", [3, 3], [[290, 42], [800, 42]]]]);
});

test("the names of the lanes and the words in the chart of the Card timeline tile are as in the design", async (t) => {
  const ids = await charted(t);
  assert.deepEqual(allOf(ids, "lane").map((lane) => its(lane, "color", "bold")), [["foreground", true], ["foreground", true], ["dim", true]], "a step that the run hasn't reached is fainter");
  const [bars, [wait]] = [allOf(ids, "bar"), allOf(ids, "wait")];
  const words = [bars[0], bars[4], wait].map((el) => its(el.kids.at(-1), "color", "heavy", "bold", "padLeft"));
  assert.deepEqual(words, [["foreground", true, null, 7], ["background", true, null, 7], ["blocked", null, true, 4]], "those of a wait start 5 from its edge, with its border of 1");
  assert.deepEqual(its(ids.get("card-timeline-now"), "color", "heavy", "bold"), ["accent", true, null]);
});

test("the Card timeline tile draws the steps of the picked card over time, over its table, with a line at now", async (t) => {
  const ids = await charted(t);
  assert.deepEqual(partsOf(ids), PARTS);
  assert.deepEqual(allOf(ids, "lane").map((lane) => [wordsIn(lane), ...its(lane, "tip"), ...its(lane.kids[0], "cut"), ...its(lane, "atTop")]), [[["plan"], "plan", true, 12], [["build"], "build", true, 32], [["review"], "review", true, 52]]);
  const placed = (kind: string) => allOf(ids, kind).map((el) => [...its(el, "atLeft", "atTop", "wide", "high"), wordsIn(el).join()]);
  assert.deepEqual(placed("bar"), [[0, 13, 89, 18, "9m"], [210, 13, 29, 18, ""], [240, 33, 9, 18, ""], [270, 33, 19, 18, ""], [800, 33, 219, 18, "22m · now"]]);
  const bars = allOf(ids, "bar");
  const fills = bars.map(({ kids: [fill] }) => its(fill, "whole", "fill", "alpha"));
  assert.deepEqual(fills, [...Array(4).fill([true, "accent", 0.5]), [true, "accent", 1]], "the one that runs is in the full accent");
  assert.deepEqual(placed("wait"), [[90, 13, 119, 18, "12m"]]);
  assert.deepEqual(its(allOf(ids, "wait")[0], "edge", "edgeWide", "edgeDashed", "fill"), ["blocked", 1, true, null], "it is hollow");
  const stops = allOf(ids, "stop");
  assert.deepEqual(stops.map((el) => its(el, "atLeft", "fill")), [[260, "muted"]]);
  assert.deepEqual([wordsIn(ids.get("card-timeline-now")), ...its(ids.get("card-timeline-now-line"), "atLeft", "fill")], [["now 14:22"], 1020, "accent"]);
  const marks = allOf(ids, "mark");
  assert.deepEqual([marks.length, wordsIn(marks[0]), wordsIn(marks[8]), ...its(marks[8], "atRight")], [9, ["12:40"], ["14:22"], 0], "the last one's words end at the chart's edge");
});

test("the names of the steps in the chart of the Card timeline tile have signs for their control characters", async (t) => {
  const { see, answer } = await timeline(t, { pick: "a", width: WIDE });
  see();
  await answer(prints({ lines: [line(at(14, 0), "sh\u001bip", "started")] }));
  const lane = allOf(see().ids, "lane")[3];
  assert.deepEqual([wordsIn(lane), ...its(lane, "tip", "color")], [["sh␛ip"], "sh␛ip", "foreground"]);
});

/** Each row is what is picked, how wide the tile is, what card-timeline-log.ts says, or null before it has, and whether the tile then has the chart. */
const CHARTED: [what: string, pick: string | null, width: number | null, said: object | null, isThere: boolean][] = [
  ["with lines", "a", WIDE, prints({ lines: LINES }), true],
  ["with no card picked", null, WIDE, null, false],
  ["before the first read", "a", WIDE, null, false],
  ["with no line of the card", "a", WIDE, prints({ lines: [] }), false],
  ["when the log can't be read", "a", WIDE, prints({ problem: "EISDIR" }), false],
  ["before Herdr has said how wide it is", "a", null, prints({ lines: LINES }), false],
  ["in a tile with no room for it", "a", 120, prints({ lines: LINES }), false],
];
for (const [what, pick, width, said, isThere] of CHARTED) {
  test(`the Card timeline tile ${what} has ${isThere ? "its" : "no"} chart`, async (t) => {
    const { see, answer } = await timeline(t, { pick, width });
    see();
    if (said !== null) await answer(said);
    const { ids, texts } = see();
    assert.deepEqual([ids.has("card-timeline-chart"), texts.some(({ text }) => text === "Its steps over time")], [isThere, isThere]);
  });
}

test("the chart of the Card timeline tile moves on with the time, with the same lines and after a later read", async (t) => {
  const { see, answer, tick } = await timeline(t, { pick: "a", width: WIDE });
  const last = () => {
    const { ids } = see();
    const bar = allOf(ids, "bar").at(-1);
    return { wide: bar.wide, says: [...wordsIn(bar), ...wordsIn(ids.get("card-timeline-now"))], high: bar.atTop };
  };
  see();
  await answer(prints({ lines: LINES }));
  const first = last();
  assert.deepEqual(first.says, ["22m · now", "now 14:22"]);

  t.mock.timers.setTime(NOW + MINUTE);
  const later = last();
  assert.deepEqual(later.says, ["23m · now", "now 14:23"], "with no read");
  assert.ok(later.wide > first.wide, `${later.wide} is longer than ${first.wide}`);

  t.mock.timers.setTime(NOW + 2 * MINUTE);
  const cx = context();
  tick(cx);
  await answer(prints({ lines: LINES }));
  assert.equal(cx.later.notified, 1, "a read asks for a redraw when now has a new time");
  const read = last();
  assert.deepEqual(read.says, ["24m · now", "now 14:24"]);
  assert.ok(read.wide > later.wide);

  t.mock.timers.setTime(NOW + 10 * MINUTE);
  tick();
  await answer(prints({ lines: [...LINES, line(at(14, 23), "build", "done", { seconds: 1380, next: "review" }), line(at(14, 23), "review", "started")] }));
  assert.deepEqual([last().says, last().high], [["9m · now", "now 14:32"], 53], "in the lane of the next step");
});

test("the Card timeline tile is drawn again for the time of now also when no row or figure changes with it", async (t) => {
  const { see, answer, tick } = await timeline(t, { pick: "a", width: WIDE });
  const lines = [line(at(-12, 1), "plan", "started"), line(at(-12, 4), "plan", "done", { seconds: 180, next: "build" })]; // From 12:01 the day before, so that "in all" is 1d 2h both now and a minute later.
  see();
  await answer(prints({ pid: null, lines }));
  see();
  t.mock.timers.setTime(NOW + MINUTE);
  const cx = context();
  tick(cx);
  await answer(prints({ pid: null, lines }));
  assert.equal(cx.later.notified, 1);
});

/** Each row is what the panel has read, what card-timeline-log.ts then says of the card, or null before it has, and what the tile says. */
const DRAWN: [what: string, seen: object, asked: string[], said: object | null, texts: Said[]][] = [
  ["before the first read", API, asks("a"), null, [...HEAD_A, ["Looking…", "muted"]]],
  ["with no line of the card", API, asks("a"), prints({ lines: [] }), [...HEAD_A, ["Nothing is logged for this card yet.", "muted"]]],
  ["with only the end of a step, which has no row", API, asks("a"), prints({ lines: [line(at(13, 4), "plan", "done", { seconds: 180, next: "build" })] }), [...HEAD_A, ...figures("1h 18m", "0m", "0", "$5.58", "son␛net · build"), ...COLUMNS]],
  ["when the log can't be read", API, asks("a"), prints({ problem: "EISDIR: a\u001b directory" }), [...HEAD_A, ["Couldn't read the log: EISDIR: a␛ directory", "ansi1"]]],
  ["when card-timeline-log.ts fails", API, asks("a"), { code: 1, stdout: "", stderr: "file:///x.ts:1\n\nError: it broke\n    at read" }, [...HEAD_A, ["Couldn't read the log: it broke", "ansi1"]]],
  ["in a space with several repos", ACROSS, asks("a", "/code/web"), prints({ lines: [] }), [...HEAD_A, ["Nothing is logged for this card yet.", "muted"]]],
  ["when the cards of a space couldn't be read last", { ...ACROSS, repos: undefined, problem: "it broke" }, asks("a", "/code/web"), prints({ lines: [] }), [...HEAD_A, ["Nothing is logged for this card yet.", "muted"]]],
  ["of a card whose answer is on its way", { ...API, cards: [{ ...A, status: "Asking", pid: null, asks: { key: "q1" } }] }, asks("a"), prints({ lines: [] }), [...HEAD_A, ["Nothing is logged for this card yet.", "muted"]]],
  ["of a stuck card whose resume is on its way", { ...API, cards: [{ ...A, status: "Stuck", pid: null, resume: { key: "r1" } }] }, asks("a"), prints({ lines: [] }), [...HEAD_A, ["Nothing is logged for this card yet.", "muted"]]],
  ["of a card whose name and steps have control characters", { ...API, cards: [{ ...A, id: "L\u001bAB", steps: ["pl\u001ban"], at: 0 }] }, asks("a"), prints({ lines: [line(at(14, 0), "pl\u001ban", "started")] }), [["L␛AB", "muted"], ...HEAD_A.slice(1, 3), ["pl␛an", "background"], ...figures("22m", "0m", "0", "$5.58", "son␛net · pl␛an"), ...COLUMNS, ...row("14:00", "pl␛an", "22m", "–", "running", "accent")]],
  ["of a card with no steps", { ...API, cards: [{ ...A, steps: [], at: 0 }] }, asks("a"), prints({ lines: [] }), [...HEAD_A.slice(0, 3), ["Nothing is logged for this card yet.", "muted"]]],
  ["of a card past its last step", { ...API, cards: [{ ...A, status: "See PR", at: 3 }] }, asks("a"), prints({ lines: [] }), [...HEAD_A.slice(0, 2), ["See PR", "blocked"], ...["plan", "build", "review"].map((step): Said => [step, "foreground"]), ["Nothing is logged for this card yet.", "muted"]]],
];
for (const [what, seen, asked, said, texts] of DRAWN) {
  test(`the Card timeline tile ${what} has the card's head row and says so`, async (t) => {
    const tile = await timeline(t, { seen, pick: "a" });
    tile.see();
    assert.deepEqual(tile.asked(), [asked]);
    if (said !== null) await tile.answer(said);
    assert.deepEqual(tile.says(), texts);
  });
}

const LINK = "https://linear.app/acme/issue/LAB-140";
/** Each row is the link of the card's issue, and the pages that a click on Issue opens, or null when the button is missing. */
const ISSUES: [what: string, issue: string | null, opens: string[] | null][] = [
  ["a web page", LINK, [LINK]],
  ["a web page on plain http", "http://tracker.local/140", ["http://tracker.local/140"]],
  ["missing", null, null],
  ["no web page", "file:///Applications/Calculator.app", null],
];
for (const [what, issue, opens] of ISSUES) {
  test(`with a link of the card's issue that is ${what}, the Card timeline tile has ${opens === null ? "no Issue" : "Issue, which opens it in the browser"}`, async (t) => {
    const { see } = await timeline(t, { seen: { ...API, cards: [{ ...A, issue }] }, pick: "a" });
    const cx = context();
    const button = see().ids.get("card-timeline-issue");
    button?.click({}, cx);
    assert.deepEqual(button === undefined ? null : cx.opened, opens);
  });
}

const STOP = { key: "/trees/a", command: ["node", "cli.ts", "stop"] };
/** Ends the first `hive stop` as one that failed. */
async function failStop() {
  world.reads[world.asked.findIndex(([, args]: [string, string[]]) => args.includes("stop"))]({ code: 1, stdout: "", stderr: "Its agent\u001b is still at work.\n" });
  await new Promise(setImmediate);
}

test("Stop in the Card timeline tile runs hive stop in the card's folder once, and says why under the head row of that card alone when it fails, and can then be pressed again", async (t) => {
  // The same hive runs both, as a watch does, so only the key of its stop tells whose a press is.
  const other = { ...B, status: "Working", pid: A.pid, stop: { ...STOP, key: "/trees/b" } };
  const { see, says, picks } = await timeline(t, { seen: { ...API, cards: [{ ...A, issue: LINK, stop: STOP }, other] }, pick: "a" });
  const button = () => see().ids.get("card-timeline-stop");
  const why = () => see().ids.get("card-timeline-stop-why");
  const stops = () => world.asked.filter(([, args]: [string, string[]]) => args.includes("stop")).map(([file, args, { cwd }]: any[]) => [file, args, cwd]);
  const ONCE = ["node", ["cli.ts", "stop"], "/trees/a"];
  const row = see().ids.get("card-timeline-head");
  const [about, buttons] = row.kids;
  assert.deepEqual(drawn(buttons).texts.map(({ text }) => text), ["Issue", "Stop"]);
  assert.deepEqual([its(about, "grows", "leastWide", "clips"), its(buttons, "fixed")], [[true, 0, true], [true]], "in a narrow tile the buttons keep their room");
  assert.deepEqual(its(buttons, "textSize", "medium"), [11, true], "as the design system has a small Button");

  const before = button();
  const cx = context();
  before.click({}, cx);
  assert.equal(cx.notified, 1, "the click draws the button again");
  before.click({}, context()); // It can come before the button is drawn as dimmed.
  assert.deepEqual(its(button(), "click", "alpha"), [null, 0.6], "it is dimmed");
  assert.deepEqual([stops(), why()], [[ONCE], undefined]);

  await failStop();
  assert.equal(cx.later.notified, 1, "the end of hive stop draws the tile again");
  assert.deepEqual(says(), [...HEAD_A, ["Issue", "foreground"], ["Stop", "foreground"], ["Its agent␛ is still at work.", "ansi1"], ["Looking…", "muted"]]);
  assert.deepEqual(see().ids.get("tile").kids.map(({ elementId }: any) => elementId), ["card-timeline-head", "card-timeline-stop-why", "card-timeline-body"], "it is in view also when what is under it is scrolled down");
  assert.deepEqual(its(why(), "fixed", "mostHigh", "scrollsY"), [true, 90, true], "a long one scrolls by itself, and leaves room for what is under it");
  picks("b");
  assert.deepEqual([why(), its(button(), "alpha"), "click" in button()], [undefined, [null], true], "another card has none of it, and can be stopped");
  picks("a");
  assert.notEqual(why(), undefined);
  button().click({}, context());
  assert.deepEqual([stops(), why(), its(button(), "click")], [[ONCE, ONCE], undefined, [null]]);
});

/** A card that can be stopped, and in each row what the panel reads after a press of Stop, and whether the tile then says why that failed. */
const STOPPABLE = { ...A, issue: LINK, stop: STOP };
const NO_STOP: [what: string, reads: object, says: boolean][] = [
  ["its answer is on its way", { ...API, cards: [{ ...STOPPABLE, status: "Asking", pid: null, asks: { key: "q1" } }] }, false],
  ["the panel no longer has the card, as in another space", { ...API, space: "s2", repo: "/code/web", cards: [] }, true],
  ["the panel couldn't read the cards, and has those of an earlier read", { ...API, cards: [STOPPABLE], problem: "it broke" }, true],
];
for (const [what, reads, says] of NO_STOP) {
  test(`the Card timeline tile keeps Issue and has no Stop while ${what}, and ${says ? "still says" : "doesn't say"} why a stop failed`, async (t) => {
    const { see } = await timeline(t, { seen: { ...API, cards: [STOPPABLE] }, pick: "a" });
    const has = () => ["issue", "stop", "stop-why"].filter((name) => see().ids.has(`card-timeline-${name}`));
    assert.deepEqual(has(), ["issue", "stop"]);
    see().ids.get("card-timeline-stop").click({}, context());
    world.kept["hive-seen"] = reads;
    assert.deepEqual(has(), ["issue"], "while hive stop runs");
    await failStop();
    assert.deepEqual(has(), says ? ["issue", "stop-why"] : ["issue"]);
    world.kept["hive-seen"] = { ...API, cards: [STOPPABLE] };
    assert.deepEqual(has(), ["issue", "stop", "stop-why"], "once the panel reads the card as running again");
  });
}

test("the Card timeline tile reads at once when a card is picked, and then every 15 seconds, only while one is picked, Cards shows and the window can be seen", async (t) => {
  const { see, start, asked, answer, picks, tick, lookAtPick, says } = await timeline(t);
  assert.deepEqual(start.timers.map(({ ms }: { ms: number }) => ms), [15_000]);
  see();
  tick();
  assert.deepEqual(asked(), [], "no card is picked");
  picks("a");
  see();
  see();
  tick();
  assert.deepEqual(asked(), [asks("a")], "at once, and one read at a time");
  await answer(prints({ lines: LINES }));
  see();
  assert.equal(asked().length, 1, "it only draws again");
  tick();
  assert.equal(asked().length, 2, "15 seconds later");
  await answer(prints({ lines: LINES }));
  const cards = { layout: world.layout, visible: true };
  for (const [i, away] of [{ layout: layoutOf("hive-v3", "overview") }, { visible: false }].entries()) {
    Object.assign(world, away);
    tick();
    see();
    tick();
    assert.equal(asked().length, 2 + i, "Cards can't be seen");
    Object.assign(world, cards);
    see();
    assert.equal(asked().length, 3 + i, "it can be seen again");
    await answer(prints({ lines: LINES }));
  }
  tick();
  assert.equal(asked().length, 5);
  lookAtPick({ ...API, cards: [B] }, context());
  assert.deepEqual(says(), NOTHING_PICKED);
  await answer(prints({ lines: LINES }));
  tick();
  assert.deepEqual([says(), asked().length], [NOTHING_PICKED, 5], "the pick has ended, while a read went on");
  picks("b");
  see();
  assert.deepEqual(asked().slice(5), [asks("b")], "and it still reads");
});

test("the Card timeline tile reads at once when the panel finds that a hive has let go of the card or taken it up, and says that a step was stopped only by a read of the log that knows it", async (t) => {
  const { says, asked, answer, tick } = await timeline(t, { pick: "a" });
  const LAST = LINES.slice(-1);
  const rowsSaid = () => says().slice(HEAD_A.length + figures("", "", "", "", "").length + COLUMNS.length);
  const finds = (more: object) => (world.kept["hive-seen"] = { ...API, cards: [{ ...A, ...more }, B] });
  const running = row("14:00", "build", "22m", "–", "running", "accent");
  const asking = [...row("14:10", "–", "12m", "–", "waited for you", "blocked"), ...row("14:00", "build", "10m", "–", "asked you", "blocked")];
  const ASKED = [...LAST, line(at(14, 10), "build", "needs-human", { seconds: 600 })];
  says();
  await answer(prints({ lines: LAST }));
  assert.deepEqual([rowsSaid(), asked().length], [running, 1]);

  finds({ status: "Asking", pid: null, since: NOW + 1 });
  assert.deepEqual([rowsSaid(), asked().length], [running, 2], "it says what it knew until the read ends");
  await answer(prints({ pid: null, lines: ASKED }));
  assert.deepEqual([rowsSaid(), asked().length], [asking, 2]);

  tick();
  finds({ pid: 8, since: NOW + 2 });
  assert.deepEqual([rowsSaid(), asked().length], [asking, 3], "while a read goes on, which may be from before that");
  await answer(prints({ pid: null, lines: ASKED }));
  assert.equal(asked().length, 4, "so it reads again");
  await answer(prints({ pid: 8, lines: LAST }));
  assert.deepEqual([rowsSaid(), asked().length], [running, 4]);

  finds({ status: "Stuck", pid: null, since: NOW + 2 });
  says();
  await answer(prints({ pid: null, lines: LAST }));
  assert.deepEqual([rowsSaid(), asked().length], [row("14:00", "build", "–", "–", "stopped", "muted"), 5]);
  tick();
  await answer(prints({ pid: 9, lines: LAST }));
  assert.deepEqual(rowsSaid(), running, "also before the panel finds the hive that has taken it up");
});

test("what the Card timeline tile read of one card never shows for another, also when the read ends after that one was picked, which is then read at once", async (t) => {
  const { says, asked, answer, picks } = await timeline(t, { pick: "a" });
  assert.deepEqual(says(), [...HEAD_A, ["Looking…", "muted"]]);
  picks("b");
  const looking = [...HEAD_B, ["Looking…", "muted"]];
  assert.deepEqual([says(), asked()], [looking, [asks("a")]], "while the read of the first goes on");
  await answer(prints({ lines: LINES }));
  assert.deepEqual([says(), asked()], [looking, [asks("a"), asks("b")]]);
  await answer(prints({ lines: LINES.slice(0, 2) }));
  assert.deepEqual(says(), [...HEAD_B, ...figures("1h 42m", "1h 33m", "0", "–", "plan"), ...COLUMNS, ...row("12:49", "–", "1h 33m", "–", "waited for you", "blocked"), ...row("12:40", "plan", "9m", "$1.00", "asked you", "blocked")]);
  picks("a");
  assert.deepEqual([says(), asked().slice(2)], [[...HEAD_A, ["Looking…", "muted"]], [asks("a")]]);
});

test("the Card timeline tile is drawn again after a read only when that changes what it says, as when a minute has passed for a step that runs, or a run of the tests has started or ended", async (t) => {
  const { see, answer, tick } = await timeline(t, { pick: "a" });
  see();
  await answer(prints({ lines: LINES }));
  see();
  const redraws = async (later: number, lines: object[]) => {
    t.mock.timers.setTime(NOW + later);
    const cx = context();
    tick(cx);
    await answer(prints({ lines }));
    see();
    return cx.later.notified;
  };
  assert.deepEqual([await redraws(15_000, LINES), await redraws(MINUTE, LINES), await redraws(MINUTE, LINES.slice(2))], [0, 1, 1]);
  const testing = [...LINES.slice(2), line(at(14, 20), "build/tests", "started")];
  const tested = [...testing, line(at(14, 22), "build/tests", "passed", { seconds: 120 })];
  assert.deepEqual([await redraws(MINUTE, testing), await redraws(MINUTE, testing), await redraws(MINUTE, tested)], [1, 0, 1], "within the same minute");
});

test("a picked card that the panel no longer has among its cards, as in another space, stays in the Card timeline tile as it was last read, with its log still read, and a tile made anew there has none until the panel has the card again", async (t) => {
  const { see, says, answer, asked, tick, make } = await timeline(t, { pick: "a" });
  see();
  await answer(prints({ lines: [] }));
  const before = says();
  world.kept["hive-seen"] = { ...API, space: "s2", repo: "/code/web", cards: [] };
  assert.deepEqual(says(), before);
  tick();
  assert.deepEqual(asked(), [asks("a"), asks("a")]);
  await answer(prints({ lines: LINES.slice(-1) }));
  assert.deepEqual(says(), [...HEAD_A, ...figures("22m", "0m", "0", "$5.58", "son␛net · build"), ...COLUMNS, ...row("14:00", "build", "22m", "–", "running", "accent")]);

  const anew = make("card-timeline");
  const saysAnew = () => anew.see().texts.map(({ text, color }) => [text, color]);
  assert.deepEqual([saysAnew(), asked().length], [NOTHING_PICKED, 2]);
  world.kept["hive-seen"] = API;
  assert.deepEqual([saysAnew(), asked().length], [[...HEAD_A, ["Looking…", "muted"]], 3]);
});
