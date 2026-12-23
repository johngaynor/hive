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
import { scalingChart } from "../../herdr/mods/hive/scaling-chart.js";
import { dispatcherFile } from "../../src/runner/reach.ts";
import { setEnv } from "../fake-claude.ts";
import { context, fakeHerdr, newWorld, read as drawn, world } from "../fake-herdr.ts";

const ROOT = path.join(import.meta.dirname, "../..");
const MINUTE = 60_000;

/** The layout `name`, with `view` of hive-v3 active when that is given. */
function layoutOf(name: string, view?: string) {
  const layout = JSON.parse(readFileSync(path.join(ROOT, `herdr/layouts/${name}.json`), "utf8"));
  const nodes = (node: any): any[] => [node, ...(node.children ?? []).flatMap(nodes)];
  if (view !== undefined) nodes(layout).find(({ id }) => id === "v3-views").active = `v3-${view}`;
  return layout;
}

/** What scaling.ts prints, and in how many milliseconds, in a home folder of the test's own, in which `fill` has put what the dispatcher keeps. */
async function printed(t: TestContext, fill: (file: string) => void) {
  const home = mkdtempSync(path.join(tmpdir(), "hive-home-"));
  t.after(() => rmSync(home, { recursive: true }));
  setEnv(t, "HOME", home);
  mkdirSync(path.dirname(dispatcherFile("load.jsonl")), { recursive: true });
  fill(dispatcherFile("load.jsonl"));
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
  const charts = [before, Date.now()].map((now) => ({ chart: scalingChart(lines, now) })); // Another hour may have begun meanwhile.
  assert.ok(charts.some((one) => isDeepStrictEqual(one, said)), JSON.stringify(said));
});

test("scaling.ts prints a chart that is null with no file", async (t) => assert.deepEqual((await printed(t, () => {})).said, { chart: null }));

test("scaling.ts prints why the file can't be read, as the chart's own problem", async (t) => {
  const { said } = await printed(t, (file) => mkdirSync(file)); // Which no one can read as a file.
  assert.deepEqual(Object.keys(said), ["chart"]);
  assert.match(said.chart.problem, /^EISDIR/);
});

test("scaling.ts prints the chart of 30 days of lines, one for each minute, within 2 seconds", async (t) => {
  const { said, took } = await printed(t, (file) => writeFileSync(file, textOf(linesOf(Date.now(), Array.from({ length: 30 * 24 * 60 }, (_, i) => 30 * 24 * 60 - 1 - i)))));
  assert.equal(said.chart.bars.filter((bar: object | null) => bar !== null).length, 168);
  t.diagnostic(`it took ${Math.round(took)} ms`);
  assert.ok(took < 2000, `it took ${Math.round(took)} ms`);
});

const says = (data: unknown) => ({ code: 0, stdout: JSON.stringify(data), stderr: "" });
const TIPS = ["Tue 22 12:00 · 4.0 machines up, 1.0 with a run · 0.0 runs waiting", "Tue 22 13:00 · 4.0 machines up, 4.0 with a run · 3.0 runs waiting", "Tue 22 14:00 · 0.0 machines up, 0.0 with a run · 0.0 runs waiting"];
/** A chart as scaling.ts prints it: 1 of 4 machines with a run, then all of them with 3 runs waiting, then nothing up, and no line before. */
const CHART = {
  bars: [
    ...Array.from({ length: 165 }, () => null),
    { running: 25, idle: 75, waiting: 0, tip: TIPS[0] },
    { running: 100, idle: 0, waiting: 75, tip: TIPS[1] },
    { running: 0, idle: 0, waiting: 0, tip: TIPS[2] },
  ],
  up: [10, 5, 0],
  down: [0, 4, 8],
  days: [{ name: "Wed 16", at: 0 }, { name: "Thu 17", at: 50 }, { name: "Tue 22", at: 99 }],
};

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
  return { see, answer, start, timer: start.timers[0]! };
}

const HEAD: [string, string][] = [["Scaling trends", "foreground"], ["7 days", "muted"]];
/** Each row is how scaling.ts ended, and all that the tile says then, with the colour of each. */
const DRAWN: [what: string, said: object, texts: [text: string, color: string][]][] = [
  ["there is a chart", says({ chart: CHART }), [
    ...HEAD,
    ["Machines and waiting runs, each hour", "dim"],
    ...["with a run", "idle", "waiting"].map((text): [string, string] => [text, "muted"]),
    ...["10", "5", "0", "4", "8"].map((text): [string, string] => [text, "dim"]),
    ...["Wed 16", "Thu 17", "Tue 22"].map((text): [string, string] => [text, "muted"]),
  ]],
  ["no dispatcher ran", says({ chart: null }), [...HEAD, ["No dispatcher ran in the last 7 days.", "muted"]]],
  ["the file can't be read", says({ chart: { problem: "EACCES: permission denied" } }), [...HEAD, ["Couldn't read the last 7 days: EACCES: permission denied", "ansi1"]]],
  ["scaling.ts fails", { code: 1, stdout: "", stderr: "file:///load.ts:1\n\nError: it broke\n    at readLoads" }, [...HEAD, ["Couldn't read the last 7 days: it broke", "ansi1"]]],
];
for (const [what, said, texts] of DRAWN) {
  test(`the Scaling trends tile says only what is so now, under its title and in the design's frame, when ${what}`, async () => {
    const { see, answer, timer } = await tile();
    const all = () => see().texts.map(({ text, color }) => [text, color]);
    assert.deepEqual(all(), [...HEAD, ["Looking…", "muted"]]);
    await answer(says({ chart: { ...CHART, up: [98, 49, 0] } }));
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
  await answer(says({ chart: CHART }));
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
  await answer(says({ chart: CHART }));
  const { ids } = see();
  /** Ninths of the plot's height. */
  const ninths = (percent: string) => Number(((Number.parseFloat(percent) * 9) / 100).toFixed(6));
  assert.deepEqual(["scaling-up", "scaling-down"].map((id) => [ids.get(id).atTop, ids.get(id).high].map((place) => ninths(String(place)))), [[0, 5], [5, 4]]);
  assert.deepEqual(ids.get("scaling-marks").kids.map((mark: any) => ninths(mark.atTop)), [0, 2.5, 5, 7, 9]);
  assert.deepEqual(ids.get("scaling-lines").kids.map((line: any) => [ninths(line.atTop), line.fill]), [[0, "border"], [2.5, "border"], [5, "input"], [7, "border"], [9, "border"]]);
  assert.deepEqual(ids.get("scaling-day-lines").kids.map((line: any) => its(line, "atLeft", "fill")), [["0%", "border"], ["50%", "border"], ["99%", "border"]]);
  assert.deepEqual(ids.get("scaling-days").kids.map((day: any) => its(day, "atLeft", "padLeft", "atRight")), [["0%", 4, null], ["50%", 4, null], [null, null, 0]], "each is 4 right of its line, as in the design, but for the last, which would be cut off there");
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
  await answer(says({ chart: CHART }));
  see();
  assert.equal(world.asked.length, 1, "it only draws again");
  tick();
  assert.equal(world.asked.length, 2, "a minute later");
  await answer(says({ chart: CHART }));
  for (const [i, away] of [layoutOf("hive-v3", "overview"), layoutOf("hive")].entries()) {
    world.layout = away;
    tick();
    see();
    tick();
    assert.equal(world.asked.length, 2 + i, "Compute doesn't show");
    world.layout = layoutOf("hive-v3", "compute");
    see();
    assert.equal(world.asked.length, 3 + i, "it is on again");
    await answer(says({ chart: CHART }));
  }
});

test("the Scaling trends tile is drawn again only when what it read has changed", async () => {
  const { answer, start, timer } = await tile();
  await answer(says({ chart: CHART }));
  assert.equal(start.later.notified, 1);
  const cx = context();
  timer.tick(cx);
  await answer(says({ chart: CHART }));
  assert.equal(cx.later.notified, 0);
  timer.tick(cx);
  await answer(says({ chart: null }));
  assert.equal(cx.later.notified, 1);
});
