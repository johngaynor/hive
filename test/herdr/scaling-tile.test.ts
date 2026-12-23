// Starts hive: none
// The Scaling trends tile of hive-v3's Compute: what scaling.ts prints of the lines
// that the dispatcher keeps, what the tile draws of that, and when it reads.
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

/** What scaling.ts prints, and in how many milliseconds, in a home folder of the test's own, in which `fill` has put what the dispatcher keeps. */
async function printed(t: TestContext, fill: (file: string, machines: { rented: string; up: string }) => void) {
  const home = mkdtempSync(path.join(tmpdir(), "hive-home-"));
  t.after(() => rmSync(home, { recursive: true }));
  setEnv(t, "HOME", home);
  mkdirSync(path.dirname(dispatcherFile("load.jsonl")), { recursive: true });
  fill(dispatcherFile("load.jsonl"), { rented: path.join(home, ".hive/rented.jsonl"), up: dispatcherFile("up") });
  const start = performance.now();
  const { stdout } = await promisify(execFile)(process.execPath, [path.join(ROOT, "herdr/mods/hive/scaling.ts")], { timeout: 60_000, killSignal: "SIGKILL" });
  return { said: JSON.parse(stdout), took: performance.now() - start };
}

/** The file's text for a line at each of these minutes before `now`. */
const linesOf = (now: number, minutes: number[]) => minutes.map((ago) => ({ time: new Date(now - ago * MINUTE).toISOString(), own: 4, rented: ago % 7, running: ago % 5, waiting: ago % 3 }));
const textOf = (lines: object[]) => lines.map((line) => `${JSON.stringify(line)}\n`).join("");

test("scaling.ts prints the chart of the lines that are kept, without a damaged one", async (t) => {
  const before = Date.now();
  const lines = linesOf(before, [9000, 300, 20, 1]);
  const { said } = await printed(t, (file) => writeFileSync(file, `${textOf(lines)}{"time":"20`));
  const charts = [before, Date.now()].map((now) => Object.fromEntries(RANGES.map((range) => [range, scalingChart(lines, now, range)]))); // Another bar may have begun meanwhile.
  assert.ok(charts.some((one) => isDeepStrictEqual(one, said.chart)), JSON.stringify(said));
});

/** What each part has at each range with nothing to go by. */
const NO_CHART = Object.fromEntries(RANGES.map((range) => [range, null]));
const noCost = (uncounted: boolean) => ({ share: "–", idle: "–", bars: null, uncounted });
const NO_COST = Object.fromEntries(RANGES.map((range) => [range, noCost(false)]));

/** A moment so many hours before `now`. */
const hoursAgo = (now: number, hours: number) => now - hours * 60 * MINUTE;
/** A line of rented.jsonl, for a machine that was up from so many hours before `now` to so many. `more` is what hive keeps of its runs. */
const ended = (now: number, name: string, from: number, to: number, price: number, more: object) => ({ name, from: new Date(hoursAgo(now, from)).toISOString(), to: new Date(hoursAgo(now, to)).toISOString(), price, cost: (from - to) * price, ...more });
/** The same of a machine in the file `up`, which was last heard from so many hours before `now`. */
const stillUp = (now: number, name: string, from: number, heard: number, price: number, more: object) => ({ name, since: hoursAgo(now, from), heard: hoursAgo(now, heard), price, from: hoursAgo(now, from), before: 0, ...more });

test("scaling.ts prints charts that are null and figures that are dashes with no file", async (t) => assert.deepEqual((await printed(t, () => {})).said, { chart: NO_CHART, cost: NO_COST }));

/** Each row is the file that can't be read, the part of the tile that says so, and how it does. */
const UNREADABLE: [file: "load" | "rented" | "up", part: "chart" | "cost", why: RegExp][] = [
  ["load", "chart", /^EISDIR/],
  ["rented", "cost", /^What the rented machines cost can't be read from .*EISDIR/],
  ["up", "cost", /^Since when the rented machines are up can't be read from .*EISDIR/],
];
for (const [file, part, why] of UNREADABLE) {
  test(`scaling.ts prints why the file ${file} can't be read, as the problem of the ${part} alone`, async (t) => {
    const before = Date.now();
    const lines = linesOf(before, [300, 20, 1]);
    const left = ended(before, "rent-1", 10, 8, 1, { busy: 3600, runs: 1, level: "low" });
    const { said } = await printed(t, (load, machines) => {
      const files = { load, ...machines };
      writeFileSync(files.load, textOf(lines));
      writeFileSync(files.rented, textOf([left]));
      writeFileSync(files.up, JSON.stringify([stillUp(before, "rent-2", 2, 0, 2, { busy: 30 * MINUTE, runs: 1, level: "low", run: null })]));
      rmSync(files[file]);
      mkdirSync(files[file]); // Which no one can read as a file.
    });
    assert.match(said[part].problem, why);
    const stretches = [left, ended(before, "rent-2", 2, 0, 2, { busy: 1800 })] as (typeof left & { busy: number })[];
    const others = [before, Date.now()].map((now) => ({ // Another bar may have begun meanwhile.
      chart: Object.fromEntries(RANGES.map((range) => [range, scalingChart(lines, now, range)])),
      cost: Object.fromEntries(RANGES.map((range) => [range, rentedCost(stretches, now, range, [])])),
    }));
    assert.ok(others.some((other) => isDeepStrictEqual({ ...other, [part]: { problem: said[part].problem } }, said)), `the other part has all that its files say: ${JSON.stringify(said)}`);
  });
}

/** Each row is what is in rented.jsonl and in the file `up` at `now`, all from before hive kept the runs, and the ranges that have some of it. */
const UNCOUNTED: [what: string, rented: (now: number) => object[], up: (now: number) => object[], ranges: Range[]][] = [
  ["a machine that has left", (now) => [ended(now, "rent-1", 5, 4, 5, {})], () => [], ["24 hours", "7 days", "30 days"]],
  ["a machine that left 3 days ago", (now) => [ended(now, "rent-1", 73, 72, 5, {})], () => [], ["7 days", "30 days"]],
  ["a machine that is still up", () => [], (now) => [stillUp(now, "rent-1", 3, 0, 5, {})], ["24 hours", "7 days", "30 days"]],
];
for (const [what, rented, up, ranges] of UNCOUNTED) {
  test(`scaling.ts says that there is rented time that isn't counted, in the ranges that have it, with only ${what}, from before hive kept the runs`, async (t) => {
    const now = Date.now();
    const { said } = await printed(t, (_load, files) => {
      writeFileSync(files.rented, textOf(rented(now)));
      writeFileSync(files.up, JSON.stringify(up(now)));
    });
    assert.deepEqual(said.cost, Object.fromEntries(RANGES.map((range) => [range, noCost(ranges.includes(range))])));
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
  for (const range of RANGES) {
    const { share, idle, bars } = said.cost[range];
    assert.deepEqual([share, idle, bars.length], ["50%", "$4.00", range === "30 days" ? 30 : 7], `2.5 of 5 hours at ${range}`);
  }
});

test("scaling.ts prints the chart and the costs of each range from 30 days of lines, one for each minute and a machine that left every 10, within 2 seconds", async (t) => {
  const { said, took } = await printed(t, (file, { rented }) => {
    const now = Date.now();
    writeFileSync(file, textOf(linesOf(now, Array.from({ length: 30 * 24 * 60 }, (_, i) => 30 * 24 * 60 - 1 - i))));
    writeFileSync(rented, textOf(Array.from({ length: 30 * 24 * 6 }, (_, i) => ({ name: `rent-${i}`, from: new Date(now - (i + 6) * 10 * MINUTE).toISOString(), to: new Date(now - i * 10 * MINUTE).toISOString(), price: 1, cost: 1, busy: 1800, runs: 1, level: "low" }))));
  });
  assert.deepEqual(RANGES.map((range) => [said.cost[range].share, said.cost[range].bars.length]), [["50%", 7], ["50%", 7], ["50%", 30]]);
  for (const [range, count] of [["24 hours", 144], ["7 days", 168], ["30 days", 180]] as const) {
    const { bars } = said.chart[range];
    assert.equal(bars.length, count, range);
    assert.ok(bars.slice(0, -1).every((bar: object | null) => bar !== null), `${range} has all its bars, but maybe for the last, which may have begun after the newest line`);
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
const DAYS = ["Wed", "Thu", "Fri", "Sat", "Sun", "Mon", "Tue"];
const SUMS = ["$8.00", "$0.00", "$4.00", "$10.00", "$0.00", "$0.00", "$2.00"];
/** The bars of Cost a day for 7 days: both parts, nothing, only a run, the dearest, and only idle. */
const COST_BARS = [[60, 20], [0, 0], [40, 0], [50, 50], [0, 0], [0, 0], [0, 20]].map(([running, idle], i) => ({ running: running!, idle: idle!, sum: SUMS[i]!, day: DAYS[i]!, tip: `${DAYS[i]} ${16 + i} · ${SUMS[i]}` }));
const MONTH_BARS = Array.from({ length: 30 }, (_, i) => ({ running: 50, idle: 25, sum: `$${i}.50`, day: "Mon", tip: `Mon ${i + 1} · $${i}.50` }));
/** What the rented machines did in each range, as scaling.ts prints it. */
const COSTS = {
  "24 hours": { share: "40%", idle: "$1.20", bars: COST_BARS, uncounted: false },
  "7 days": { share: "85%", idle: "$7.28", bars: COST_BARS, uncounted: false },
  "30 days": { share: "61%", idle: "$30.55", bars: MONTH_BARS, uncounted: true },
};
/** What scaling.ts prints of them all. */
const CHARTS = { chart: { "24 hours": DAY, "7 days": WEEK, "30 days": MONTH }, cost: COSTS };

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

/** All that the head row says with that range picked, with the colour of each: the title, the range, the two figures, which are dashes when they aren't given, and the choices, of which the picked one is dark on its fill. */
const headOf = (range: Range, cost?: { share: string; idle: string }): [string, string][] => [["Scaling trends", "foreground"], [range, "muted"], [cost?.share ?? "–", cost ? "accent" : "dim"], ["rented time with a run", "muted"], [cost?.idle ?? "–", "dim"], ["idle cost", "muted"], ...RANGES.map((one): [string, string] => [one, one === range ? "background" : "muted"])];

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
  /** What shows: how the choices look, all that the head row says, what the chart's heading says, what is under the bars, how many bars there are and what pointing at the last one says. */
  const shows = ({ ids, texts } = see()) => {
    const said = texts.map(({ text }) => text);
    const places = ids.get("scaling-places").kids;
    return {
      looks: choicesOf(ids).map(lookOf),
      head: said.slice(0, 9),
      heading: said[9],
      costs: ids.get("scaling-cost-places").kids.map((place: any) => place.tip),
      ticks: ids.get("scaling-ticks").kids.map((tick: any) => tick.kids[0]),
      bars: places.length,
      last: places.at(-1).tip,
    };
  };
  const of = (range: Range, heading: string, chart: typeof WEEK | typeof DAY) => ({ looks: RANGES.map((one) => (one === range ? PICKED : OTHER)), head: headOf(range, COSTS[range]).map(([text]) => text), heading: `Machines and waiting runs, ${heading}`, costs: COSTS[range].bars.map(({ tip }) => tip), ticks: chart.ticks.map(({ name }) => name), bars: chart.bars.length, last: chart.bars.at(-1)!.tip });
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
/** What the chart of 7 days says, and what Cost a day says at 7 bars and at 30. */
const CHART_SAYS = [
  ...inColor("dim", "Machines and waiting runs, each hour"),
  ...inColor("muted", "with a run", "idle", "waiting"),
  ...inColor("dim", "10", "5", "0", "4", "8"),
  ...inColor("muted", "Wed 16", "Thu 17", "Tue 22"),
];
const MONTH_COST_SAYS = [...inColor("dim", "Cost a day"), ...inColor("muted", "with a run", "idle")];
const COST_SAYS = [...MONTH_COST_SAYS, ...inColor("foreground", ...SUMS), ...inColor("muted", ...DAYS)];
const costSays = (range: Range) => (range === "30 days" ? MONTH_COST_SAYS : COST_SAYS);
/** Why a file of the rented machines can't be read, as scaling.ts prints it. */
const NO_RENTED = "What the rented machines cost can't be read from /Users/you/.hive/rented.jsonl: EACCES: permission denied";
/** Each row is the range that is picked, how scaling.ts ended, the figures, or undefined for dashes, and all that the tile says then under its head row, with the colour of each. */
const DRAWN: [what: string, range: Range, said: object, figures: { share: string; idle: string } | undefined, texts: [text: string, color: string][]][] = [
  ["there is a chart and rented time", "7 days", says(CHARTS), COSTS["7 days"], [...CHART_SAYS, ...COST_SAYS]],
  ...RANGES.flatMap((range): typeof DRAWN => [
    ["no dispatcher ran in that range alone", range, says({ ...CHARTS, chart: { ...CHARTS.chart, [range]: null } }), COSTS[range], [...inColor("muted", `No dispatcher ran in the last ${range}.`), ...costSays(range)]],
    ["the dispatcher's counts can't be read", range, says({ ...CHARTS, chart: { problem: "EACCES: permission denied" } }), COSTS[range], [...inColor("ansi1", `Couldn't read the last ${range}: EACCES: permission denied`), ...costSays(range)]],
    ["nothing was rented in that range alone", range, says({ chart: { ...CHARTS.chart, [range]: WEEK }, cost: { ...COSTS, [range]: noCost(false) } }), undefined, [...CHART_SAYS.with(0, [`Machines and waiting runs, ${{ "24 hours": "each 10 minutes", "7 days": "each hour", "30 days": "each 4 hours" }[range]}`, "dim"]), ...inColor("muted", `Nothing was rented in the last ${range}.`)]],
    ["all that was rented in that range alone is from before hive kept the runs", range, says({ chart: { problem: "EACCES: permission denied" }, cost: { ...COSTS, [range]: noCost(true) } }), undefined, [...inColor("ansi1", `Couldn't read the last ${range}: EACCES: permission denied`), ...inColor("muted", `The rented time in the last ${range} isn't counted: how long it had a run isn't known.`)]],
  ]),
  ["a file of the rented machines can't be read", "7 days", says({ ...CHARTS, cost: { problem: NO_RENTED } }), undefined, [...CHART_SAYS, ...inColor("ansi1", NO_RENTED)]],
  ["scaling.ts fails", "7 days", { code: 1, stdout: "", stderr: "file:///load.ts:1\n\nError: it broke\n    at readLoads" }, undefined, inColor("ansi1", "Couldn't read the last 7 days: it broke")],
];
for (const [what, range, said, figures, under] of DRAWN) {
  test(`the Scaling trends tile at ${range} says only what is so now, under its title and in the design's frame, when ${what}`, async (t) => {
    const { see, answer, pick, timer } = await tile();
    t.after(() => pick("7 days"));
    pick(range);
    const texts = [...headOf(range, figures), ...under];
    const all = () => see().texts.map(({ text, color }) => [text, color]);
    assert.deepEqual(all(), [...headOf(range), ["Looking…", "muted"]]);
    await answer(says({ chart: Object.fromEntries(RANGES.map((one) => [one, { ...WEEK, up: [98, 49, 0] }])), cost: Object.fromEntries(RANGES.map((one) => [one, { share: "99%", idle: "$9.99", bars: COST_BARS.map((bar) => ({ ...bar, sum: "$99.99", day: "Day" })) }])) }));
    timer.tick(context());
    await answer(said);
    assert.deepEqual(all(), texts);
    const { edge, corner, kids: [head] } = see().ids.get("scaling");
    assert.deepEqual([edge, corner, head.kids[0].textSize, head.kids[0].bold], ["border", 8, 13, true]);
  });
}

/** What those are of the element, or null for one that it wasn't given, since any name that isn't there reads as a method of the kit's. */
const its = (el: any, ...names: string[]) => names.map((name) => (name in el ? el[name] : null));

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

test("the Scaling trends tile's Cost a day is 400 wide beside the chart, with the idle part fainter on top of each bar, its sum right over it and its day under it at 7 bars, and both only under the pointer at 30", async (t) => {
  const { see, answer, pick } = await tile();
  t.after(() => pick("7 days"));
  await answer(says(CHARTS));
  /** What is in each place of the bars: the parts from the bottom up, with how high each is, its colour and its opacity. */
  const parts = (ids: Map<string, any>) => ids.get("scaling-cost-bars").kids.map((place: any) => {
    const [bar] = place.kids[0].kids;
    return bar.kids.length === 0 ? [] : [bar.stacked, ...bar.kids.map((part: any) => [part.high, ...its(part.kids[0], "fill", "alpha")])];
  });
  const tips = (ids: Map<string, any>) => ids.get("scaling-cost-places").kids.map((place: any) => [place.tip, place.high]);
  const { ids } = see();
  assert.deepEqual([...its(ids.get("scaling-cost"), "wide", "fixed"), ...its(ids.get("scaling-machines"), "grows", "leastWide")], [400, true, true, 0], "the chart has the width that is left");
  assert.deepEqual(ids.get("scaling-cost-key").kids.map((one: any) => its(one.kids[0], "fill", "alpha")), [["accent", 1], ["accent", 0.5]]);
  assert.deepEqual(parts(ids), [["up", ["60%", "accent", 1], ["20%", "accent", 0.5]], [], ["up", ["40%", "accent", 1]], ["up", ["50%", "accent", 1], ["50%", "accent", 0.5]], [], [], ["up", ["20%", "accent", 0.5]]]);
  assert.deepEqual(tips(ids), COST_BARS.map(({ tip }) => [tip, "100%"]));
  assert.deepEqual(ids.get("scaling-cost-sums").kids.map(({ kids: [sum] }: any) => [sum.kids[0], sum.atTop]), SUMS.map((sum, i) => [sum, ["20%", "100%", "60%", "0%", "100%", "100%", "80%"][i]]));
  const [bars, sums] = [ids.get("scaling-cost-bars"), ids.get("scaling-cost-sums")];
  assert.deepEqual([sums.atTop, sums.high, bars.atTop - sums.kids[0].kids[0].high], [0, bars.high, 0], "a sum ends where its bar starts");
  assert.deepEqual(ids.get("scaling-cost-days").kids.map((day: any) => day.kids[0]), DAYS);

  pick("30 days");
  const month = see().ids;
  assert.deepEqual(parts(month), MONTH_BARS.map(() => ["up", ["50%", "accent", 1], ["25%", "accent", 0.5]]));
  assert.deepEqual(tips(month), MONTH_BARS.map(({ tip }) => [tip, "100%"]));
  assert.deepEqual([month.has("scaling-cost-sums"), month.has("scaling-cost-days")], [false, false]);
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
  await answer(says({ ...CHARTS, cost: { ...COSTS, "7 days": COSTS["24 hours"] } }));
  assert.equal(cx.later.notified, 1);
});
