// Starts hive: none
// The Scaling trends tile of hive-v3's Compute: what scaling.ts prints of the lines
// that hive keeps, what the tile draws of that, and when it reads.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { isDeepStrictEqual, promisify } from "node:util";
import { scalingChart, waitsGrid } from "../../herdr/mods/hive/scaling-chart.js";
import { dispatcherFile } from "../../src/runner/reach.ts";
import { setEnv } from "../fake-claude.ts";
import { context, fakeHerdr, newWorld, read as drawn, world } from "../fake-herdr.ts";

const ROOT = path.join(import.meta.dirname, "../..");
const MINUTE = 60_000;
/** The choices, in the tile's order. */
const RANGES = ["24 hours", "7 days", "30 days"] as const;
type Range = (typeof RANGES)[number];

/** The layout `name`, with `view` of hive-v3 active when that is given. */
function layoutOf(name: string, view?: string) {
  const layout = JSON.parse(readFileSync(path.join(ROOT, `herdr/layouts/${name}.json`), "utf8"));
  const nodes = (node: any): any[] => [node, ...(node.children ?? []).flatMap(nodes)];
  if (view !== undefined) nodes(layout).find(({ id }) => id === "v3-views").active = `v3-${view}`;
  return layout;
}

/** The keys of what scaling.ts prints from each file that it reads. Each file goes by the first of its keys. */
const KEYS = { chart: ["chart", "waits"], median: ["median"], scaled: ["scaled"] } as const;
/** Where each of those files is. */
type Files = Record<keyof typeof KEYS, string>;

/** What scaling.ts prints, and in how many milliseconds, in a home folder of the test's own, in which `fill` has put what hive keeps. */
async function printed(t: TestContext, fill: (files: Files) => void) {
  const home = mkdtempSync(path.join(tmpdir(), "hive-home-"));
  t.after(() => rmSync(home, { recursive: true }));
  setEnv(t, "HOME", home);
  mkdirSync(path.dirname(dispatcherFile("load.jsonl")), { recursive: true });
  fill({ chart: dispatcherFile("load.jsonl"), median: path.join(home, ".hive/compute.jsonl"), scaled: dispatcherFile("scaler.jsonl") });
  const start = performance.now();
  const { stdout } = await promisify(execFile)(process.execPath, [path.join(ROOT, "herdr/mods/hive/scaling.ts")], { timeout: 60_000, killSignal: "SIGKILL" });
  return { said: JSON.parse(stdout), took: performance.now() - start };
}

/** The file's text for a line at each of these minutes before `now`. */
const linesOf = (now: number, minutes: number[]) => minutes.map((ago) => ({ time: new Date(now - ago * MINUTE).toISOString(), own: 4, rented: ago % 7, running: ago % 5, waiting: ago % 3 }));
const textOf = (lines: object[]) => lines.map((line) => `${JSON.stringify(line)}\n`).join("");

/** A run of a repo's tests at each of these minutes before `now`, with how many seconds it waited. */
const usesOf = (now: number, runs: [ago: number, waited: number, repo?: string][]) => runs.map(([ago, waited, repo = "hive"]) => ({ time: new Date(now - ago * MINUTE).toISOString(), repo, seconds: 60, cpu: 90, waited }));
/** What the scaler did at each of these minutes before `now`. */
const didOf = (now: number, all: [ago: number, did: string, machines: string[]][]) => all.map(([ago, did, machines]) => ({ time: new Date(now - ago * MINUTE).toISOString(), did, machines, why: "2 runs waited" }));

/** What scaling.ts prints with lines in each of its files, the last one damaged, but with a folder in place of the file of `unread`. `isKept` says whether that is what those lines give, whatever it is for `unread`. */
async function printedOfLines(t: TestContext, unread?: keyof Files) {
  const before = Date.now();
  const lines = linesOf(before, [9000, 300, 20, 1]);
  const texts: Files = {
    chart: textOf(lines),
    median: textOf(usesOf(before, [[20_000, 600], [9000, 125], [20, 48], [1, 50, "api"]])),
    scaled: textOf(didOf(before, [[20_000, "refused", []], [9000, "rented", ["rent-1", "rent-2"]], [20, "rented", ["rent-3"]]])),
  };
  const { said } = await printed(t, (files) => {
    for (const key of ["chart", "median", "scaled"] as const) {
      if (key === unread) mkdirSync(files[key]); // Which no one can read as a file.
      else writeFileSync(files[key], `${texts[key]}{"time":"20`);
    }
  });
  const figures = {
    median: { "24 hours": "49s", "7 days": "50s", "30 days": "1m 28s" },
    scaled: { "24 hours": { rents: 1, refused: 0 }, "7 days": { rents: 3, refused: 0 }, "30 days": { rents: 3, refused: 1 } },
  };
  const but = unread === undefined ? {} : Object.fromEntries(KEYS[unread].map((key) => [key, said[key]]));
  const each = (work: typeof scalingChart | typeof waitsGrid, now: number) => Object.fromEntries(RANGES.map((range) => [range, work(lines, now, range)]));
  const all = [before, Date.now()].map((now) => ({ chart: each(scalingChart, now), waits: each(waitsGrid, now), ...figures, ...but })); // Another bar may have begun meanwhile.
  return { said, isKept: all.some((one) => isDeepStrictEqual(one, said)) };
}

test("scaling.ts prints the chart, the grid and the figures of the lines that are kept, of all repos, without a damaged one", async (t) => {
  const { said, isKept } = await printedOfLines(t);
  assert.ok(isKept, JSON.stringify(said));
});

const NOTHING = { "24 hours": null, "7 days": null, "30 days": null };
test("scaling.ts prints charts, grids and figures that are null with no file", async (t) => assert.deepEqual((await printed(t, () => {})).said, { chart: NOTHING, waits: NOTHING, median: NOTHING, scaled: NOTHING }));

for (const unread of ["chart", "median", "scaled"] as const) {
  test(`scaling.ts prints why the file of ${KEYS[unread].join(" and ")} can't be read, as the problem of that alone, and what the others give`, async (t) => {
    const { said, isKept } = await printedOfLines(t, unread);
    for (const key of KEYS[unread]) assert.match(said[key].problem, /^EISDIR/);
    assert.ok(isKept, JSON.stringify(said));
  });
}

test("scaling.ts prints the chart, the grid and the figures of each range from 30 days of lines, one for each minute, within 2 seconds", async (t) => {
  const minutes = Array.from({ length: 30 * 24 * 60 }, (_, i) => 30 * 24 * 60 - 1 - i);
  const { said, took } = await printed(t, (files) => {
    const now = Date.now();
    writeFileSync(files.chart, textOf(linesOf(now, minutes)));
    writeFileSync(files.median, textOf(usesOf(now, minutes.map((ago) => [ago, 48]))));
    writeFileSync(files.scaled, textOf(didOf(now, minutes.filter((ago) => ago % 60 === 30).map((ago) => [ago, "rented", ["rent-1"]]))));
  });
  assert.deepEqual([said.median, said.scaled["30 days"]], [{ "24 hours": "48s", "7 days": "48s", "30 days": "48s" }, { rents: 30 * 24, refused: 0 }]);
  for (const [range, count] of [["24 hours", 144], ["7 days", 168], ["30 days", 180]] as const) {
    const { bars } = said.chart[range];
    assert.equal(bars.length, count, range);
    assert.ok(bars.slice(0, -1).every((bar: object | null) => bar !== null), `${range} has all its bars, but maybe for the last, which may have begun after the newest line`);
    const cells = said.waits[range].flatMap((row: { cells: (object | null)[] }) => row.cells);
    assert.equal(cells.length, 7 * 24, range);
    // The hours of today that are still to come have none, nor one that the clock leaves out on its day.
    assert.ok(cells.slice(0, range === "30 days" ? undefined : 6 * 24).filter((cell: object | null) => cell === null).length <= 1, `${range} has a line in each cell`);
  }
  t.diagnostic(`it took ${Math.round(took)} ms`);
  assert.ok(took < 2000, `it took ${Math.round(took)} ms`);
});

const says = (data: unknown) => ({ code: 0, stdout: JSON.stringify(data), stderr: "" });
const TIPS = ["Tue 22 12:00 · 4.0 machines up, 1.0 with a run · 0.0 runs waiting", "Tue 22 13:00 · 4.0 machines up, 4.0 with a run · 3.0 runs waiting", "Tue 22 14:00 · 0.0 machines up, 0.0 with a run · 0.0 runs waiting"];
/** The chart of 7 days as scaling.ts prints it: 1 of 4 machines with a run, then all of them with 3 runs waiting, then nothing up, and no line before. */
const WEEK = {
  bars: [
    ...Array.from({ length: 165 }, () => null),
    { running: 25, idle: 75, waiting: 0, tip: TIPS[0] },
    { running: 100, idle: 0, waiting: 75, tip: TIPS[1] },
    { running: 0, idle: 0, waiting: 0, tip: TIPS[2] },
  ],
  up: [10, 5, 0],
  down: [0, 4, 8],
  ticks: [{ name: "Wed 16", at: 0 }, { name: "Thu 17", at: 50 }, { name: "Tue 22", at: 99 }],
};
/** A chart of another range, with this many bars, of which only the last has a line. */
const other = (count: number, tip: string, tick: string) => ({ bars: [...Array.from({ length: count - 1 }, () => null), { running: 50, idle: 50, waiting: 0, tip }], up: [2, 1, 0], down: [0, 6, 12], ticks: [{ name: tick, at: 50 }] });
const DAY = other(144, "Tue 22 14:00 · 2.0 machines up, 1.0 with a run · 0.0 runs waiting", "02:00");
const MONTH = other(180, "Tue 22 12:00 · 2.0 machines up, 1.0 with a run · 0.0 runs waiting", "Mon 7");
const DATES = ["Wed 16", "Thu 17", "Fri 18", "Sat 19", "Sun 20", "Mon 21", "Tue 22"];
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
type Cell = { opacity: number; tip: string };
/** A grid with these rows, in which only the second has cells with a line: 09:00, when no run waited, 10:00 and 11:00. */
const gridOf = (names: string[]) => names.map((name, i) => ({
  name,
  cells: Array.from({ length: 24 }, (_, hour): Cell | null => {
    const had = i === 1 ? ({ 9: [0, "0.0"], 10: [1, "4.2"], 11: [0.65, "2.1"] } as Record<number, [number, string]>)[hour] : undefined;
    return had === undefined ? null : { opacity: had[0], tip: `${name} ${String(hour).padStart(2, "0")}:00 · ${had[1]} runs waiting on average` };
  }),
}));
/** What scaling.ts prints of them all, with the grid of each range, and figures that differ by it. */
const CHARTS = {
  chart: { "24 hours": DAY, "7 days": WEEK, "30 days": MONTH },
  waits: { "24 hours": gridOf(DATES), "7 days": gridOf(DATES), "30 days": gridOf(WEEKDAYS) },
  median: { "24 hours": "12s", "7 days": "48s", "30 days": "2m 05s" },
  scaled: { "24 hours": { rents: 5, refused: 0 }, "7 days": { rents: 74, refused: 3 }, "30 days": { rents: 310, refused: 9 } },
};

/** The choices of range, in the order in which they are drawn. */
const choicesOf = (ids: Map<string, any>): any[] => ids.get("scaling-ranges").kids;

/** The tile as the layout hive-v3 has it, in a world of its own, with `view` showing. */
async function tile(view = "compute") {
  fakeHerdr();
  newWorld({ layout: layoutOf("hive-v3", view), props: { part: "scaling-trends" } });
  const Hive = (await import("../../herdr/mods/hive/main.js")).default;
  const start = context();
  const shown: any = new Hive();
  shown.init({}, start);
  const see = () => drawn(shown.render(context()));
  const answer = async (said: object) => {
    world.reads.shift()(said);
    await new Promise(setImmediate);
  };
  /** Clicks on that choice, unless it is the picked one, which takes no click, and gives how often that asked for the tile to be drawn again. */
  const pick = (range: Range) => {
    const cx = context();
    const [click] = its(choicesOf(see().ids)[RANGES.indexOf(range)], "click");
    click?.({}, cx);
    return cx.notified;
  };
  return { see, answer, pick, start, timer: start.timers[0]! };
}

/** A text of the tile and its colour. */
type Said = [text: string, color: string];
/** The three figures of the head row: the median wait, the rents and the refusals. */
type Figures = [median: Said, rents: Said, refused: Said];
/** The figures of CHARTS. */
const FIGURES: Record<Range, Figures> = {
  "24 hours": [["12s", "blocked"], ["5", "foreground"], ["0", "foreground"]],
  "7 days": [["48s", "blocked"], ["74", "foreground"], ["3", "ansi1"]],
  "30 days": [["2m 05s", "blocked"], ["310", "foreground"], ["9", "ansi1"]],
};
const DASH: Said = ["–", "muted"];
const DASHES: Figures = [DASH, DASH, DASH];

/** All that the head row says with that range picked, with the colour of each: the title, the range, each figure with its words, and the choices, of which the picked one is dark on its fill. */
const headOf = (range: Range, figures = FIGURES[range]): Said[] => [
  ["Scaling trends", "foreground"],
  [range, "muted"],
  ...["median wait", "rents", "refused"].flatMap((words, i): Said[] => [figures[i]!, [words, "muted"]]),
  ...RANGES.map((one): Said => [one, one === range ? "background" : "muted"]),
];

// The first test that draws the tile, since the choice lasts while the module does.
test("the Scaling trends tile has 7 days picked when Herdr starts, and a click on another range shows that at once with no read, also after Overview and Vibe and when Herdr makes the tile anew", async (t) => {
  const { see, answer, pick } = await tile();
  t.after(() => {
    world.layout = layoutOf("hive-v3", "compute");
    pick("7 days");
  });
  /** Whether the element or anything in it is bold. */
  const isBold = (el: any): boolean => typeof el !== "string" && (its(el, "bold")[0] === true || el.kids.some(isBold));
  /** What a choice looks like: its fill, whether it is bold, whether it takes a click, with the hand that says so, and its fill under the pointer. */
  const lookOf = (choice: any) => {
    const [fill, click, pointer, hovered] = its(choice, "fill", "click", "pointer", "hovered");
    return { fill, bold: isBold(choice), click: click !== null, pointer, hovered: hovered?.({ bg: (color: string) => color, text_color: () => "no fill" }) ?? null };
  };
  const PICKED = { fill: "foreground", bold: true, click: false, pointer: null, hovered: null };
  const OTHER = { fill: null, bold: false, click: true, pointer: true, hovered: "hover" };
  /** What shows: how the choices look, all that the head row says, what the chart's heading says, what is under the bars, how many bars there are, what pointing at the last one says, and the names of the grid's rows. */
  const shows = ({ ids, texts } = see()) => {
    const said = texts.map(({ text }) => text);
    const places = ids.get("scaling-places").kids;
    return {
      looks: choicesOf(ids).map(lookOf),
      head: said.slice(0, 11),
      heading: said[11],
      ticks: ids.get("scaling-ticks").kids.map((tick: any) => tick.kids[0]),
      bars: places.length,
      last: places.at(-1).tip,
      rows: ids.get("scaling-waits-rows").kids.map((row: any) => row.kids[0].kids[0]),
    };
  };
  const of = (range: Range, heading: string, chart: typeof WEEK | typeof DAY) => ({ looks: RANGES.map((one) => (one === range ? PICKED : OTHER)), head: headOf(range).map(([text]) => text), heading: `Machines and waiting runs, ${heading}`, ticks: chart.ticks.map(({ name }) => name), bars: chart.bars.length, last: chart.bars.at(-1)!.tip, rows: range === "30 days" ? WEEKDAYS : DATES });
  await answer(says(CHARTS));
  assert.deepEqual(shows(), of("7 days", "each hour", WEEK), "at the start");
  for (const [range, heading, chart] of [["24 hours", "each 10 minutes", DAY], ["7 days", "each hour", WEEK], ["30 days", "each 4 hours", MONTH]] as const) {
    assert.equal(pick(range), 1, "it is drawn again");
    assert.deepEqual(shows(), of(range, heading, chart));
  }
  assert.equal(world.asked.length, 1, "no click reads");
  for (const away of [layoutOf("hive-v3", "overview"), layoutOf("hive")]) {
    world.layout = away;
    see();
    world.layout = layoutOf("hive-v3", "compute");
    see();
    await answer(says(CHARTS));
    assert.deepEqual(shows(), of("30 days", "each 4 hours", MONTH), "after a visit elsewhere");
  }
  const anew = await tile();
  await anew.answer(says(CHARTS));
  assert.deepEqual(shows(anew.see()), of("30 days", "each 4 hours", MONTH), "a tile made anew");
});

/** What scaling.ts prints of a file that can't be read. */
const DENIED = { problem: "EACCES: permission denied" };
/** What the tile says of the chart of 7 days, and of its grid. */
const CHART_TEXTS: Said[] = [
  ["Machines and waiting runs, each hour", "dim"],
  ...["with a run", "idle", "waiting"].map((text): Said => [text, "muted"]),
  ...["10", "5", "0", "4", "8"].map((text): Said => [text, "dim"]),
  ...["Wed 16", "Thu 17", "Tue 22"].map((text): Said => [text, "muted"]),
];
const WAITS: Said = ["When runs wait", "dim"];
const GRID_TEXTS: Said[] = [
  WAITS,
  ...["brighter is more", "00:00", "06:00", "12:00", "18:00"].map((text): Said => [text, "dim"]),
  ...DATES.map((text): Said => [text, "muted"]),
];
const BOTH = [...CHART_TEXTS, ...GRID_TEXTS];
/** The same words of the chart and, under its heading, of the grid. */
const twice = (text: string, color: string): Said[] => [[text, color], WAITS, [text, color]];
const [MEDIAN, RENTS, REFUSED] = FIGURES["7 days"];
/** Each row is the range that is picked, how scaling.ts ended, all that the tile says then under its head row, with the colour of each, and the figures in that, when they aren't those of CHARTS. */
const DRAWN: [what: string, range: Range, said: object, texts: Said[], figures?: Figures][] = [
  ["there is a chart and a grid", "7 days", says(CHARTS), BOTH],
  ["there is a grid and no chart", "7 days", says({ ...CHARTS, chart: { ...CHARTS.chart, "7 days": null } }), [["No dispatcher ran in the last 7 days.", "muted"], ...GRID_TEXTS]],
  ["there is a chart and no grid", "7 days", says({ ...CHARTS, waits: { ...CHARTS.waits, "7 days": null } }), [...CHART_TEXTS, WAITS, ["No dispatcher ran in the last 7 days.", "muted"]]],
  ...RANGES.flatMap((range): typeof DRAWN => [
    ["no dispatcher ran in that range alone", range, says({ ...CHARTS, chart: { ...CHARTS.chart, [range]: null }, waits: { ...CHARTS.waits, [range]: null } }), twice(`No dispatcher ran in the last ${range}.`, "muted")],
    ["the dispatcher's counts can't be read", range, says({ ...CHARTS, chart: DENIED, waits: DENIED }), twice(`Couldn't read the last ${range}: EACCES: permission denied`, "ansi1")],
  ]),
  ["no run says how long it waited", "7 days", says({ ...CHARTS, median: { ...CHARTS.median, "7 days": null } }), BOTH, [DASH, RENTS, REFUSED]],
  ["nothing was kept of the scaler", "7 days", says({ ...CHARTS, scaled: { "24 hours": null, "7 days": null, "30 days": null } }), BOTH, [MEDIAN, DASH, DASH]],
  ["nothing was rented or refused", "7 days", says({ ...CHARTS, scaled: { ...CHARTS.scaled, "7 days": { rents: 0, refused: 0 } } }), BOTH, [MEDIAN, ["0", "foreground"], ["0", "foreground"]]],
  ["the runs can't be read", "7 days", says({ ...CHARTS, median: DENIED }), [["Couldn't read the median wait: EACCES: permission denied", "ansi1"], ...BOTH], [DASH, RENTS, REFUSED]],
  ["what the scaler did can't be read", "7 days", says({ ...CHARTS, scaled: DENIED }), [["Couldn't read the rents: EACCES: permission denied", "ansi1"], ...BOTH], [MEDIAN, DASH, DASH]],
  ["neither can be read", "7 days", says({ ...CHARTS, median: DENIED, scaled: { problem: "EISDIR: a directory" } }), [["Couldn't read the median wait: EACCES: permission denied · Couldn't read the rents: EISDIR: a directory", "ansi1"], ...BOTH], DASHES],
  ["scaling.ts fails", "7 days", { code: 1, stdout: "", stderr: "file:///load.ts:1\n\nError: it broke\n    at readLoads" }, twice("Couldn't read the last 7 days: it broke", "ansi1"), DASHES],
];
for (const [what, range, said, under, figures] of DRAWN) {
  test(`the Scaling trends tile at ${range} says only what is so now, under its title and in the design's frame, when ${what}`, async (t) => {
    const { see, answer, pick, timer } = await tile();
    t.after(() => pick("7 days"));
    pick(range);
    const texts = [...headOf(range, figures), ...under];
    const all = () => see().texts.map(({ text, color }) => [text, color]);
    assert.deepEqual(all(), [...headOf(range, DASHES), ...twice("Looking…", "muted")]);
    const each = (value: unknown) => Object.fromEntries(RANGES.map((one) => [one, value]));
    await answer(says({ ...CHARTS, chart: each({ ...WEEK, up: [98, 49, 0] }), median: each("59m 59s"), scaled: each({ rents: 97, refused: 96 }) }));
    timer.tick(context());
    await answer(said);
    assert.deepEqual(all(), texts);
    const { edge, corner, kids: [head] } = see().ids.get("scaling");
    assert.deepEqual([edge, corner, head.kids[0].textSize, head.kids[0].bold], ["border", 8, 13, true]);
  });
}

/** What those are of the element, or null for one that it wasn't given, since any name that isn't there reads as a method of the kit's. */
const its = (el: any, ...names: string[]) => names.map((name) => (name in el ? el[name] : null));

test("the Scaling trends tile's figures are large over their words, and why one can't be read is one line, cut to fit, with the whole of it in its tooltip", async () => {
  const { see, answer, timer } = await tile();
  await answer(says(CHARTS));
  const { ids } = see();
  assert.deepEqual(ids.get("scaling-figures").kids.map(({ stacked, kids: [figure, words] }: any) => [stacked, ...its(figure, "textSize", "font", "bold"), words.textSize]), Array.from({ length: 3 }, () => ["down", 16, "JetBrains Mono", true, 11]));
  assert.equal(ids.has("scaling-unread"), false, "it takes no room while all can be read");
  timer.tick(context());
  await answer(says({ ...CHARTS, median: { problem: "it broke\n  here" }, scaled: { problem: "so did this" } }));
  const why = see().ids.get("scaling-unread");
  assert.deepEqual([why.kids, ...its(why, "cut", "tip")], [["Couldn't read the median wait: it broke here · Couldn't read the rents: so did this"], true, "Couldn't read the median wait: it broke\n  here · Couldn't read the rents: so did this"]);
});

test("the Scaling trends tile's bars go up for the machines, with the idle ones fainter on top, and down for the runs that wait, and each says its figures under the pointer", async () => {
  const { see, answer } = await tile();
  await answer(says(CHARTS));
  const { ids } = see();
  /** Which way each bar with something in it goes, and its parts from the middle on: how high each is, its colour and its opacity. */
  const parts = (id: string) => ids.get(id).kids.map((bar: any) => (bar.kids.length === 0 ? null : [bar.stacked, ...bar.kids.map((part: any) => [part.high, ...its(part.kids[0], "fill", "alpha")])]));
  const none = Array.from({ length: 165 }, () => null);
  assert.deepEqual(parts("scaling-up"), [...none, ["up", ["25%", "accent", 1], ["75%", "accent", 0.5]], ["up", ["100%", "accent", 1]], null]);
  assert.deepEqual(parts("scaling-down"), [...none, null, ["down", ["75%", "blocked", 1]], null]);
  assert.deepEqual(ids.get("scaling-key").kids.map((one: any) => its(one.kids[0], "fill", "alpha")), [["accent", 1], ["accent", 0.5], ["blocked", 1]], "the key has the colours of the bars");

  const places = ids.get("scaling-places").kids.map((place: any) => ("tip" in place ? [place.tip, place.high] : null));
  assert.deepEqual(places, [...none, ...TIPS.map((tip) => [tip, "100%"])], "the whole height takes the pointer, also at zero, and nothing where there is no line");
});

test("the Scaling trends tile has 5 parts of 9 above its middle line, a mark and a line at each side's scale, half and 0, and a line and a name where each day starts", async () => {
  const { see, answer } = await tile();
  await answer(says(CHARTS));
  const { ids } = see();
  /** Ninths of the plot's height. */
  const ninths = (percent: string) => Number(((Number.parseFloat(percent) * 9) / 100).toFixed(6));
  assert.deepEqual(["scaling-up", "scaling-down"].map((id) => [ids.get(id).atTop, ids.get(id).high].map((place) => ninths(String(place)))), [[0, 5], [5, 4]]);
  assert.deepEqual(ids.get("scaling-marks").kids.map((mark: any) => ninths(mark.atTop)), [0, 2.5, 5, 7, 9]);
  assert.deepEqual(ids.get("scaling-lines").kids.map((line: any) => [ninths(line.atTop), line.fill]), [[0, "border"], [2.5, "border"], [5, "input"], [7, "border"], [9, "border"]]);
  assert.deepEqual(ids.get("scaling-tick-lines").kids.map((line: any) => its(line, "atLeft", "fill")), [["0%", "border"], ["50%", "border"], ["99%", "border"]]);
  assert.deepEqual(ids.get("scaling-ticks").kids.map((tick: any) => its(tick,"atLeft", "padLeft", "atRight")), [["0%", 4, null], ["50%", 4, null], [null, null, 0]], "each is 4 right of its line, as in the design, but for the last, which would be cut off there");
});

test("the Scaling trends tile's grid is 456 wide at the right of the chart, after a line, with its marks over the hours they name, and its cells are orange by how many runs waited, or faint, and say their figures under the pointer", async () => {
  const { see, answer } = await tile();
  await answer(says(CHARTS));
  const { ids } = see();
  const { apart, grows, kids: [chart, divider, grid] } = ids.get("scaling-parts");
  assert.deepEqual([apart, grows, ...its(divider, "fixed", "wide", "fill")], [18, true, true, 1, "border"], "a line stands between the two, down to the tile's end, with 18 on each side");
  assert.deepEqual([its(chart, "grows", "leastWide"), its(grid, "elementId", "fixed", "wide")], [[true, 0], ["scaling-waits", true, 456]]);
  const [beside, ...marks] = ids.get("scaling-waits-marks").kids;
  const rows = ids.get("scaling-waits-rows").kids;
  assert.deepEqual(marks.map((mark: any) => [mark.grows, mark.kids[0]]), ["00:00", "06:00", "12:00", "18:00"].map((mark) => [true, mark]), "each has a quarter of the width, which is 6 cells");
  for (const row of rows) {
    const [name, ...cells] = row.kids;
    assert.deepEqual([name.wide, row.apart], [beside.wide, ids.get("scaling-waits-marks").apart], "the cells start where the marks do");
    assert.ok(cells.length === 24 && cells.every((cell: any) => cell.grows === true));
  }
  /** Each cell as its colour, its opacity and what pointing at it says. */
  const looks = rows.map((row: any) => row.kids.slice(1).map((cell: any) => its(cell, "fill", "alpha", "tip")));
  const FAINT: [color: string, opacity: number | null, tip: string | null] = ["border", null, null];
  const second = Array.from({ length: 24 }, () => FAINT);
  second[9] = ["border", null, "Thu 17 09:00 · 0.0 runs waiting on average"];
  second[10] = ["blocked", 1, "Thu 17 10:00 · 4.2 runs waiting on average"];
  second[11] = ["blocked", 0.65, "Thu 17 11:00 · 2.1 runs waiting on average"];
  assert.deepEqual(looks, DATES.map((_, i) => (i === 1 ? second : Array.from({ length: 24 }, () => FAINT))));
});

test("the Scaling trends tile reads once a minute only while Compute shows, and at once when that comes on, also after Vibe", async () => {
  const { see, answer, start, timer } = await tile("overview");
  const tick = () => timer.tick(context());
  assert.deepEqual(start.timers.map(({ ms }: { ms: number }) => ms), [MINUTE]);
  see();
  tick();
  assert.deepEqual(world.asked, [], "Overview shows");
  world.layout = layoutOf("hive-v3", "compute");
  see();
  see();
  tick();
  assert.deepEqual(world.asked, [["node", ["/home/herdr/mods/hive/scaling.ts"]]], "at once, and one read at a time");
  await answer(says(CHARTS));
  see();
  assert.equal(world.asked.length, 1, "it only draws again");
  tick();
  assert.equal(world.asked.length, 2, "a minute later");
  await answer(says(CHARTS));
  for (const [i, away] of [layoutOf("hive-v3", "overview"), layoutOf("hive")].entries()) {
    world.layout = away;
    tick();
    see();
    tick();
    assert.equal(world.asked.length, 2 + i, "Compute doesn't show");
    world.layout = layoutOf("hive-v3", "compute");
    see();
    assert.equal(world.asked.length, 3 + i, "it is on again");
    await answer(says(CHARTS));
  }
});

test("the Scaling trends tile is drawn again only when what it read has changed", async () => {
  const { answer, start, timer } = await tile();
  await answer(says(CHARTS));
  assert.equal(start.later.notified, 1);
  const cx = context();
  timer.tick(cx);
  await answer(says(CHARTS));
  assert.equal(cx.later.notified, 0);
  timer.tick(cx);
  await answer(says({ ...CHARTS, median: { ...CHARTS.median, "7 days": "49s" } }));
  assert.equal(cx.later.notified, 1, "a figure is another");
  timer.tick(cx);
  await answer(says({ ...CHARTS, median: { ...CHARTS.median, "7 days": "49s" }, chart: { ...CHARTS.chart, "7 days": null } }));
  assert.equal(cx.later.notified, 2, "the chart is another");
});
