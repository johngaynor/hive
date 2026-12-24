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
import { rentedCost, scalingChart } from "../../herdr/mods/hive/scaling-chart.js";
import { dispatcherFile } from "../../src/runner/reach.ts";
import { setEnv } from "../fake-claude.ts";
import { THEME, context, fakeHerdr, newWorld, read as drawn, world } from "../fake-herdr.ts";

const ROOT = path.join(import.meta.dirname, "../..");
const MINUTE = 60_000;
/** The choices, in the tile's order. */
const RANGES = ["24 hours", "7 days", "30 days"] as const;
type Range = (typeof RANGES)[number];

/** The node of the layout with that id. */
function nodeOf(layout: any, id: string): any {
  const nodes = (node: any): any[] => [node, ...(node.children ?? []).flatMap(nodes)];
  return nodes(layout).find((node) => node.id === id);
}

/** The layout `name`, with `view` of hive-v3 active when that is given. */
function layoutOf(name: string, view?: string) {
  const layout = JSON.parse(readFileSync(path.join(ROOT, `herdr/layouts/${name}.json`), "utf8"));
  if (view !== undefined) nodeOf(layout, "v3-views").active = `v3-${view}`;
  return layout;
}

/** The files that scaling.ts reads, besides the dispatcher's counts. */
type Others = Record<"rented" | "up" | "compute" | "scaler", string>;

/** Has a node process write last, on stderr, how many milliseconds of processor time it took. */
const SAYS_CPU = `--import=data:text/javascript,${encodeURIComponent(`process.on("exit", () => {
  const { user, system } = process.cpuUsage();
  process.stderr.write("\\n" + (user + system) / 1000);
});`)}`;

/**
 * What scaling.ts prints, and in how many milliseconds of processor time, in a home folder of the test's own, in which
 * `fill` has put what hive keeps. It isn't the time on the clock, which also has the wait for a processor while other
 * test files keep them all busy.
 */
async function printed(t: TestContext, fill: (file: string, others: Others) => void) {
  const home = mkdtempSync(path.join(tmpdir(), "hive-home-"));
  t.after(() => rmSync(home, { recursive: true }));
  setEnv(t, "HOME", home);
  mkdirSync(path.dirname(dispatcherFile("load.jsonl")), { recursive: true });
  fill(dispatcherFile("load.jsonl"), { rented: path.join(home, ".hive/rented.jsonl"), up: dispatcherFile("up"), compute: path.join(home, ".hive/compute.jsonl"), scaler: dispatcherFile("scaler.jsonl") });
  const { stdout, stderr } = await promisify(execFile)(process.execPath, [SAYS_CPU, path.join(ROOT, "herdr/mods/hive/scaling.ts")], { timeout: 60_000, killSignal: "SIGKILL" });
  return { said: JSON.parse(stdout), took: Number(stderr.split("\n").at(-1)) };
}

/** The file's text for a line at each of these minutes before `now`. */
const linesOf = (now: number, minutes: number[]) => minutes.map((ago) => ({ time: new Date(now - ago * MINUTE).toISOString(), own: 4, rented: ago % 7, running: ago % 5, waiting: ago % 3 }));
const textOf = (lines: object[]) => lines.map((line) => `${JSON.stringify(line)}\n`).join("");

/** A run of a repo's tests at each of these minutes before `now`, with how many seconds it waited. */
const usesOf = (now: number, runs: [ago: number, waited: number, repo?: string][]) => runs.map(([ago, waited, repo = "hive"]) => ({ time: new Date(now - ago * MINUTE).toISOString(), repo, seconds: 60, cpu: 90, waited }));
/** What the scaler did at each of these minutes before `now`. */
const didOf = (now: number, all: [ago: number, did: string, machines: string[]][]) => all.map(([ago, did, machines]) => ({ time: new Date(now - ago * MINUTE).toISOString(), did, machines, why: "2 runs waited" }));

/** What is in compute.jsonl and scaler.jsonl at `now`, each with a damaged line at its end, and what scaling.ts prints of them. */
const keptOf = (now: number) => ({
  compute: `${textOf(usesOf(now, [[20_000, 600], [9000, 125], [20, 48], [1, 50, "api"]]))}{"time":"20`,
  scaler: `${textOf(didOf(now, [[20_000, "refused", []], [9000, "rented", ["rent-1", "rent-2"]], [20, "rented", ["rent-3"]]]))}{"time":"20`,
});
const MEDIAN_KEPT = { "24 hours": "49s", "7 days": "50s", "30 days": "1m 28s" };
const SCALED_KEPT = { "24 hours": { rents: 1, refused: 0 }, "7 days": { rents: 3, refused: 0 }, "30 days": { rents: 3, refused: 1 } };

test("scaling.ts prints the chart and the figures of the lines that are kept, of all repos, without a damaged one, and the same whether or not a line has how many runs were shards", async (t) => {
  const before = Date.now();
  const lines = linesOf(before, [9000, 301, 22, 1]);
  const { said } = await printed(t, (file, others) => {
    writeFileSync(file, `${textOf(lines.map((line, i) => (i < 2 ? line : { ...line, shards: 1 })))}{"time":"20`);
    writeFileSync(others.compute, keptOf(before).compute);
    writeFileSync(others.scaler, keptOf(before).scaler);
  });
  const both = [before, Date.now()].map((now) => ({ chart: chartOf(lines, now), cost: NO_COST, median: MEDIAN_KEPT, scaled: SCALED_KEPT })); // Another bar may have begun meanwhile.
  assert.ok(both.some((one) => isDeepStrictEqual(one, said)), JSON.stringify(said));
});

/** The chart of each range, of those lines. */
const chartOf = (lines: ReturnType<typeof linesOf>, now: number) => Object.fromEntries(RANGES.map((range) => [range, scalingChart(lines, now, range)]));

/** What each part has at each range with nothing to go by. */
const NO_CHART = Object.fromEntries(RANGES.map((range) => [range, null]));
const DASHED = { share: "–", idle: "–" };
const NO_COST = Object.fromEntries(RANGES.map((range) => [range, DASHED]));

/** A moment so many hours before `now`. */
const hoursAgo = (now: number, hours: number) => now - hours * 60 * MINUTE;
/** A line of rented.jsonl, for a machine that was up from so many hours before `now` to so many. `more` is what hive keeps of its runs. */
const ended = (now: number, name: string, from: number, to: number, price: number, more: object) => ({ name, from: new Date(hoursAgo(now, from)).toISOString(), to: new Date(hoursAgo(now, to)).toISOString(), price, cost: (from - to) * price, ...more });
/** The same of a machine in the file `up`, which was last heard from so many hours before `now`. */
const stillUp = (now: number, name: string, from: number, heard: number, price: number, more: object) => ({ name, since: hoursAgo(now, from), heard: hoursAgo(now, heard), price, from: hoursAgo(now, from), before: 0, ...more });

test("scaling.ts prints charts and figures that are null or dashes with no file", async (t) => assert.deepEqual((await printed(t, () => {})).said, { chart: NO_CHART, cost: NO_COST, median: NO_CHART, scaled: NO_CHART }));

/** Each row is the file that can't be read, the part of the tile that says so, and how it does. */
const UNREADABLE: [file: "load" | "rented" | "up" | "compute" | "scaler", part: "chart" | "cost" | "median" | "scaled", why: RegExp][] = [
  ["load", "chart", /^EISDIR/],
  ["compute", "median", /^EISDIR/],
  ["scaler", "scaled", /^EISDIR/],
  ["rented", "cost", /^What the rented machines cost can't be read from .*EISDIR/],
  ["up", "cost", /^Since when the rented machines are up can't be read from .*EISDIR/],
];
for (const [file, part, why] of UNREADABLE) {
  test(`scaling.ts prints why the file ${file} can't be read, as the problem of ${part} alone`, async (t) => {
    const before = Date.now();
    const lines = linesOf(before, [300, 20, 1]);
    const left = ended(before, "rent-1", 10, 8, 1, { busy: 3600, runs: 1, level: "low" });
    const { said } = await printed(t, (load, machines) => {
      const files = { load, ...machines };
      writeFileSync(files.load, textOf(lines));
      writeFileSync(files.rented, textOf([left]));
      writeFileSync(files.up, JSON.stringify([stillUp(before, "rent-2", 2, 0, 2, { busy: 30 * MINUTE, runs: 1, level: "low", run: null })]));
      writeFileSync(files.compute, keptOf(before).compute);
      writeFileSync(files.scaler, keptOf(before).scaler);
      rmSync(files[file]);
      mkdirSync(files[file]); // Which no one can read as a file.
    });
    assert.match(said[part].problem, why);
    const stretches = [left, ended(before, "rent-2", 2, 0, 2, { busy: 1800 })] as (typeof left & { busy: number })[];
    const others = [before, Date.now()].map((now) => ({ // Another bar may have begun meanwhile.
      chart: chartOf(lines, now),
      cost: Object.fromEntries(RANGES.map((range) => [range, rentedCost(stretches, now, range)])),
      median: MEDIAN_KEPT,
      scaled: SCALED_KEPT,
    }));
    assert.ok(others.some((other) => isDeepStrictEqual({ ...other, [part]: { problem: said[part].problem } }, said)), `the other parts have all that their files say: ${JSON.stringify(said)}`);
  });
}

/** Each row is what is in rented.jsonl and in the file `up` at `now`, all from before hive kept the runs. */
const UNCOUNTED: [what: string, rented: (now: number) => object[], up: (now: number) => object[]][] = [
  ["a machine that has left", (now) => [ended(now, "rent-1", 5, 4, 5, {})], () => []],
  ["a machine that is still up", () => [], (now) => [stillUp(now, "rent-1", 3, 0, 5, {})]],
];
for (const [what, rented, up] of UNCOUNTED) {
  test(`scaling.ts prints dashes for the rented machines with only ${what}, from before hive kept the runs`, async (t) => {
    const now = Date.now();
    const { said } = await printed(t, (_load, files) => {
      writeFileSync(files.rented, textOf(rented(now)));
      writeFileSync(files.up, JSON.stringify(up(now)));
    });
    assert.deepEqual(said.cost, NO_COST);
  });
}

test("scaling.ts counts each rented machine once, also one that is still up, and leaves out the time from before hive kept the runs", async (t) => {
  const now = Date.now();
  const kept = (hours: number) => ({ busy: hours * 3600, runs: 1, level: "low" });
  const { said } = await printed(t, (_load, files) => {
    writeFileSync(files.rented, textOf([ended(now, "rent-1", 10, 8, 1, kept(1)), ended(now, "rent-2", 6, 5, 1, kept(1)), ended(now, "rent-3", 9, 5, 5, {})]));
    writeFileSync(files.up, JSON.stringify([
      stillUp(now, "rent-4", 2, 0, 2, { busy: 30 * MINUTE, runs: 1, level: "low", run: null }),
      stillUp(now, "rent-2", 6, 5, 1, { busy: 60 * MINUTE, runs: 1, level: "low", run: null }), // Its line is there already.
      stillUp(now, "rent-5", 3, 0, 5, {}), // From before hive kept the runs.
    ]));
  });
  for (const range of RANGES) assert.deepEqual(said.cost[range], { share: "50%", idle: "$4.00" }, `2.5 of 5 hours at ${range}`);
});

test("scaling.ts prints the chart and the figures of each range from 30 days of lines, one for each minute and a machine that left every 10, within 2 seconds of processor time", async (t) => {
  const minutes = Array.from({ length: 30 * 24 * 60 }, (_, i) => 30 * 24 * 60 - 1 - i);
  const { said, took } = await printed(t, (file, { rented, compute, scaler }) => {
    const now = Date.now();
    writeFileSync(file, textOf(linesOf(now, minutes)));
    writeFileSync(compute, textOf(usesOf(now, minutes.map((ago) => [ago, 48]))));
    writeFileSync(scaler, textOf(didOf(now, minutes.filter((ago) => ago % 60 === 30).map((ago) => [ago, "rented", ["rent-1"]]))));
    writeFileSync(rented, textOf(Array.from({ length: 30 * 24 * 6 }, (_, i) => ({ name: `rent-${i}`, from: new Date(now - (i + 6) * 10 * MINUTE).toISOString(), to: new Date(now - i * 10 * MINUTE).toISOString(), price: 1, cost: 1, busy: 1800, runs: 1, level: "low" }))));
  });
  assert.deepEqual(RANGES.map((range) => said.cost[range].share), ["50%", "50%", "50%"]);
  assert.deepEqual([said.median, said.scaled["30 days"]], [{ "24 hours": "48s", "7 days": "48s", "30 days": "48s" }, { rents: 30 * 24, refused: 0 }]);
  for (const [range, count] of [["24 hours", 144], ["7 days", 168], ["30 days", 180]] as const) {
    const { bars } = said.chart[range];
    assert.equal(bars.length, count, range);
    assert.ok(bars.slice(0, -1).every((bar: object | null) => bar !== null), `${range} has all its bars, but maybe for the last, which may have begun after the newest line`);  }
  t.diagnostic(`it took ${Math.round(took)} ms of processor time`);
  assert.ok(took > 0 && took < 2000, `it took ${Math.round(took)} ms of processor time`);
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
/** What the rented machines did in each range, as scaling.ts prints it. */
const COSTS = {
  "24 hours": { share: "40%", idle: "$1.20" },
  "7 days": { share: "85%", idle: "$7.28" },
  "30 days": { share: "61%", idle: "$30.55" },
};
/** What scaling.ts prints of them all, with figures that differ by the range. */
const CHARTS = {
  chart: { "24 hours": DAY, "7 days": WEEK, "30 days": MONTH },
  cost: COSTS,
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
/** The last three figures of the head row: the median wait, the rents and the refusals. */
type Figures = [median: Said, rents: Said, refused: Said];
/** Those figures of CHARTS. */
const FIGURES: Record<Range, Figures> = {
  "24 hours": [["12s", "blocked"], ["5", "foreground"], ["0", "foreground"]],
  "7 days": [["48s", "blocked"], ["74", "foreground"], ["3", "ansi1"]],
  "30 days": [["2m 05s", "blocked"], ["310", "foreground"], ["9", "ansi1"]],
};
const DASH: Said = ["–", "dim"];
const DASHES: Figures = [DASH, DASH, DASH];

/** All that the head row says with that range picked, with the colour of each: the title, the range, the five figures, each with its words, of which the two of the rented machines are dashes when they aren't given, and the choices, of which the picked one is dark on its fill. */
const headOf = (range: Range, cost?: { share: string; idle: string }, figures: Figures = FIGURES[range]): Said[] => [
  ["Scaling trends", "foreground"],
  [range, "muted"],
  [cost?.share ?? "–", cost ? "accent" : "dim"],
  ["rented time with a run", "muted"],
  [cost?.idle ?? "–", "dim"],
  ["idle cost", "muted"],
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
  /** What shows: how the choices look, all that the head row says, what the chart's heading says, what is under the bars, how many bars there are, and what pointing at the last one says. */
  const shows = ({ ids, texts } = see()) => {
    const said = texts.map(({ text }) => text);
    const places = ids.get("scaling-places").kids;
    return {
      looks: choicesOf(ids).map(lookOf),
      head: said.slice(0, 15),
      heading: said[15],
      ticks: ids.get("scaling-ticks").kids.map((tick: any) => tick.kids[0]),
      bars: places.length,
      last: places.at(-1).tip,    };
  };
  const of = (range: Range, heading: string, chart: typeof WEEK | typeof DAY) => ({ looks: RANGES.map((one) => (one === range ? PICKED : OTHER)), head: headOf(range, COSTS[range]).map(([text]) => text), heading: `Machines and waiting runs, ${heading}`, ticks: chart.ticks.map(({ name }) => name), bars: chart.bars.length, last: chart.bars.at(-1)!.tip });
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

/** Those texts, each in that colour. */
const inColor = (color: string, ...texts: string[]) => texts.map((text): [string, string] => [text, color]);
/** What the chart of 7 days says, which is all that the tile says then under its head row. */
const CHART_SAYS = [
  ...inColor("dim", "Machines and waiting runs, each hour"),
  ...inColor("muted", "with a run", "idle", "waiting"),
  ...inColor("dim", "10", "5", "0", "4", "8"),
  ...inColor("muted", "Wed 16", "Thu 17", "Tue 22"),
];
/** Why the dispatcher's file can't be read, as scaling.ts prints it. */
const NO_LOAD = { problem: "EACCES: permission denied" };
const [MEDIAN, RENTS, REFUSED] = FIGURES["7 days"];
/** Why a file of the rented machines can't be read, as scaling.ts prints it. */
const NO_RENTED = "What the rented machines cost can't be read from /Users/you/.hive/rented.jsonl: EACCES: permission denied";
/** Each row is the range that is picked, how scaling.ts ended, the two figures of the rented machines, or undefined for dashes, all that the tile says then under its head row, with the colour of each, and the other three figures, when they aren't those of CHARTS. */
const DRAWN: [what: string, range: Range, said: object, cost: { share: string; idle: string } | undefined, texts: [text: string, color: string][], figures?: Figures][] = [
  ["there is a chart and rented time", "7 days", says(CHARTS), COSTS["7 days"], CHART_SAYS],
  ...RANGES.flatMap((range): typeof DRAWN => [
    ["no dispatcher ran in that range alone", range, says({ ...CHARTS, chart: { ...CHARTS.chart, [range]: null } }), COSTS[range], inColor("muted", `No dispatcher ran in the last ${range}.`)],
    ["the dispatcher's counts can't be read", range, says({ ...CHARTS, chart: NO_LOAD }), COSTS[range], inColor("ansi1", `Couldn't read the last ${range}: EACCES: permission denied`)],
    ["no rented time is counted in that range alone", range, says({ ...CHARTS, chart: { ...CHARTS.chart, [range]: WEEK }, cost: { ...COSTS, [range]: DASHED } }), undefined, CHART_SAYS.with(0, [`Machines and waiting runs, ${{ "24 hours": "each 10 minutes", "7 days": "each hour", "30 days": "each 4 hours" }[range]}`, "dim"])],
  ]),
  ["a file of the rented machines can't be read", "7 days", says({ ...CHARTS, cost: { problem: NO_RENTED } }), undefined, [...inColor("ansi1", NO_RENTED), ...CHART_SAYS]],
  ["no run says how long it waited", "7 days", says({ ...CHARTS, median: { ...CHARTS.median, "7 days": null } }), COSTS["7 days"], CHART_SAYS, [DASH, RENTS, REFUSED]],
  ["nothing was kept of the scaler", "7 days", says({ ...CHARTS, scaled: { "24 hours": null, "7 days": null, "30 days": null } }), COSTS["7 days"], CHART_SAYS, [MEDIAN, DASH, DASH]],
  ["nothing was rented or refused", "7 days", says({ ...CHARTS, scaled: { ...CHARTS.scaled, "7 days": { rents: 0, refused: 0 } } }), COSTS["7 days"], CHART_SAYS, [MEDIAN, ["0", "foreground"], ["0", "foreground"]]],
  ["the runs can't be read", "7 days", says({ ...CHARTS, median: NO_LOAD }), COSTS["7 days"], [...inColor("ansi1", "Couldn't read the median wait: EACCES: permission denied"), ...CHART_SAYS], [DASH, RENTS, REFUSED]],
  ["what the scaler did can't be read", "7 days", says({ ...CHARTS, scaled: NO_LOAD }), COSTS["7 days"], [...inColor("ansi1", "Couldn't read the rents: EACCES: permission denied"), ...CHART_SAYS], [MEDIAN, DASH, DASH]],
  ["neither the runs nor what the scaler did can be read", "7 days", says({ ...CHARTS, median: NO_LOAD, scaled: { problem: "EISDIR: a directory" } }), COSTS["7 days"], [...inColor("ansi1", "Couldn't read the median wait: EACCES: permission denied · Couldn't read the rents: EISDIR: a directory"), ...CHART_SAYS], DASHES],
  ["nothing that a figure goes by can be read", "7 days", says({ ...CHARTS, cost: { problem: NO_RENTED }, median: NO_LOAD, scaled: { problem: "EISDIR: a directory" } }), undefined, [...inColor("ansi1", `${NO_RENTED} · Couldn't read the median wait: EACCES: permission denied · Couldn't read the rents: EISDIR: a directory`), ...CHART_SAYS], DASHES],
  ["scaling.ts fails", "7 days", { code: 1, stdout: "", stderr: "file:///load.ts:1\n\nError: it broke\n    at readLoads" }, undefined, inColor("ansi1", "Couldn't read the last 7 days: it broke"), DASHES],
];
for (const [what, range, said, cost, under, figures] of DRAWN) {
  test(`the Scaling trends tile at ${range} says only what is so now, under its title and in the design's frame, when ${what}`, async (t) => {
    const { see, answer, pick, timer } = await tile();
    t.after(() => pick("7 days"));
    pick(range);
    const texts = [...headOf(range, cost, figures), ...under];
    const all = () => see().texts.map(({ text, color }) => [text, color]);
    assert.deepEqual(all(), [...headOf(range, undefined, DASHES), ...inColor("muted", "Looking…")]);
    const every = (value: unknown) => Object.fromEntries(RANGES.map((one) => [one, value]));
    await answer(says({ ...CHARTS, median: every("59m 59s"), scaled: every({ rents: 97, refused: 96 }), chart:Object.fromEntries(RANGES.map((one) => [one, { ...WEEK, up: [98, 49, 0] }])), cost: every({ share: "99%", idle: "$9.99" }) }));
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
  assert.deepEqual(ids.get("scaling-figures").kids.map(({ stacked, kids: [figure, words] }: any) => [stacked, ...its(figure, "textSize", "font", "bold"), words.textSize]), Array.from({ length: 5 }, () => ["down", 16, "JetBrains Mono", true, 11]));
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

test("the Scaling trends tile has only its head row and its chart, or what it says in its place, each at the tile's whole width", async () => {
  const { see, answer, timer } = await tile();
  const isWhole = (what: string) => {
    const { ids } = see();
    const { kids } = ids.get("scaling");
    assert.deepEqual(kids.map((kid: any) => its(kid, "elementId", "spans", "wide")), [[null, true, null], ["scaling-machines", true, null]], what);
    assert.deepEqual([...ids.keys()].filter((id) => /^scaling-(waits|cost|parts)/.test(id)), [], what);
  };
  isWhole("before the first read");
  await answer(says(CHARTS));
  isWhole("with a chart");
  assert.ok(see().ids.get("scaling-machines").kids.every((row: any) => row.spans === true), "its heading and its plot are as wide");
  timer.tick(context());
  await answer(says({ ...CHARTS, chart: NO_LOAD }));
  isWhole("with why there is none");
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

/** How high the tile is in the layout. */
const TILE = nodeOf(layoutOf("hive-v3"), "v3-scaling").size.px;
/** What the frame takes: 10 of padding and 1 of border, above and below. */
const FRAME = 22;
/** How high the chart's heading is: its text of 11 at the kit's own line height, which is taken to be about 1.618, since the stand-in doesn't have it. */
const HEADING = Math.ceil(11 * 1.618);
/** Each row is what scaling.ts prints and how high the bars are then. */
const HEIGHTS: [what: string, said: object, bars: number][] = [
  ["with no red line", CHARTS, 136],
  ["with the red line under its title", { ...CHARTS, median: NO_LOAD }, 114],
];
for (const [what, said, high] of HEIGHTS) {
  test(`the Scaling trends tile ${what} has bars ${high} high, and all of its chart fits in the 250 that the layout gives it`, async () => {
    const { see, answer } = await tile();
    await answer(says(said));
    const { ids } = see();
    const { apart, kids: rows } = ids.get("scaling");
    const [value, words] = ids.get("scaling-figures").kids[0].kids;
    const head = value.textSize + ids.get("scaling-figures").kids[0].apart + words.high; // The highest in the title's row. The figure's line is as high as its text.
    const machines = ids.get("scaling-machines");
    const [, plot] = machines.kids;
    const [bars, ticks] = plot.kids[1].kids;
    assert.deepEqual([ids.get("scaling-marks").high, bars.high], [high, high], "the marks are beside their lines");
    const unread = ids.get("scaling-unread")?.high ?? 0;
    const all = FRAME + head + unread + apart * (rows.length - 1) + HEADING + machines.apart + plot.padTop + bars.high + plot.kids[1].apart + ticks.high;
    assert.equal(TILE, 250);
    assert.ok(all <= TILE, `its parts are ${all} high together`);
  });
}

/** How wide a part of the title's row is with nothing cut: its texts, at 0.6 of their size for a character, which is more than most take, with the gaps between what is side by side. The stand-in doesn't have padding. */
function wideOf(el: any, size = 12): number {
  if (typeof el === "string") return el.length * size * 0.6;
  const [own, stacked, apart] = its(el, "textSize", "stacked", "apart");
  const each: number[] = el.kids.map((kid: any) => wideOf(kid, own ?? size));
  return stacked === "across" ? each.reduce((sum, wide) => sum + wide, 0) + (apart ?? 0) * (each.length - 1) : Math.max(0, ...each);
}
/** The padding and the border of the choice of range: 9 at both sides of each of the three, and 2 and 1 around them. */
const CHOICES_PAD = 3 * 18 + 6;
/** Each row is how wide the window is, how wide the tile is in it, which is 0.6 of all but 12 less 452, and whether all of the title's row fits. */
const ROOMS: [window: number, tile: number, fits: boolean][] = [
  [2600, 1100, true],
  [1920, 692, false],
  [1728, 577, false],
  [1512, 448, false],
];
for (const [window, wide, fits] of ROOMS) {
  test(`in a window ${window} wide, the Scaling trends tile has the whole choice of range in its title's row, ${fits ? "with all the figures" : "and leaves out the figures that don't fit"}`, async () => {
    const { see, answer } = await tile();
    await answer(says(CHARTS));
    const { ids } = see();
    const { apart, kids } = ids.get("scaling").kids[0];
    const figures = ids.get("scaling-figures");
    assert.equal(kids.at(-1), ids.get("scaling-ranges"), "the choice is the last of the row");
    /** How much of the row a part takes when there is no room to spare. */
    const least = (part: any): number => {
      const [fixed, grows, leastWide] = its(part, "fixed", "grows", "leastWide");
      return fixed ? wideOf(part) : grows ? 0 : (leastWide ?? wideOf(part));
    };
    const total = (width: (part: any) => number) => 26 + CHOICES_PAD + apart * (kids.length - 1) + kids.reduce((sum: number, part: any) => sum + width(part), 0); // The frame has 12 of padding and 1 of border on each side.
    const taken = total(least);
    assert.ok(taken <= wide, `the row takes at least ${Math.round(taken)} of ${wide}`);
    assert.equal(total(wideOf) <= wide, fits, `all of it takes ${Math.round(total(wideOf))} of ${wide}`);
    // A figure that doesn't fit goes to a second line, which isn't seen, so that none is cut to another number.
    const [value, words] = figures.kids[0].kids;
    assert.deepEqual(its(figures, "wraps", "clips", "high"), [true, true, value.textSize + figures.kids[0].apart + words.high]);
    assert.ok(figures.kids.every((one: any) => one.fixed === true), "a figure keeps its width");
  });
}

test("the samples of the Scaling trends tile are as high as the layout has it", async () => {
  await tile(); // main.js goes first, as in Herdr, since its files import each other.
  const { samples, daySamples, monthSamples } = await import("../../herdr/mods/hive/scaling-tile.js");
  const all: any[] = [samples, daySamples, monthSamples].flatMap((draw) => draw(THEME));
  assert.deepEqual(all.map(({ high }) => high), all.map(() => TILE));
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
  await answer(says({ ...CHARTS, chart: { ...CHARTS.chart, "7 days": null } }));
  assert.equal(cx.later.notified, 1);
  const then = context();
  timer.tick(then);
  await answer(says({ ...CHARTS, chart: { ...CHARTS.chart, "7 days": null }, cost: { ...COSTS, "7 days": COSTS["24 hours"] } }));
  assert.equal(then.later.notified, 1, "also when only the costs have");
  const last = context();
  timer.tick(last);
  await answer(says({ ...CHARTS, chart: { ...CHARTS.chart, "7 days": null }, cost: { ...COSTS, "7 days": COSTS["24 hours"] }, median: { ...CHARTS.median, "7 days": "49s" } }));
  assert.equal(last.later.notified, 1, "and when only a wait has");
});
