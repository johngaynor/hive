// Starts hive: none
// The Test balance tile of hive-v3: what balance.ts prints of the lines and the rent
// level that the dispatcher keeps, what the tile draws of that, and when it reads.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { isDeepStrictEqual, promisify } from "node:util";
import { balanceChart } from "../../herdr/mods/hive/balance-chart.js";
import { LEVELS } from "../../src/runner/level.ts";
import { dispatcherFile } from "../../src/runner/reach.ts";
import { setEnv } from "../fake-claude.ts";
import { THEME, context, fakeHerdr, newWorld, read as drawn, world } from "../fake-herdr.ts";

const ROOT = path.join(import.meta.dirname, "../..");
const layoutOf = (name: string) => JSON.parse(readFileSync(path.join(ROOT, `herdr/layouts/${name}.json`), "utf8"));

/** What balance.ts prints, in a home folder of the test's own, in which `fill` has put what the dispatcher keeps. */
async function printed(t: TestContext, fill: (file: string) => void) {
  const home = mkdtempSync(path.join(tmpdir(), "hive-home-"));
  t.after(() => rmSync(home, { recursive: true }));
  setEnv(t, "HOME", home);
  mkdirSync(path.dirname(dispatcherFile("load.jsonl")), { recursive: true });
  fill(dispatcherFile("load.jsonl"));
  const { stdout } = await promisify(execFile)(process.execPath, [path.join(ROOT, "herdr/mods/hive/balance.ts")], { timeout: 60_000, killSignal: "SIGKILL" });
  return JSON.parse(stdout);
}

test("balance.ts prints the chart of the lines that are kept, without a damaged one", async (t) => {
  const before = Date.now();
  const lines = [[300, 1, 0, 1, 0], [20, 4, 6, 7, 2], [1, 2, 1, 3, 9]].map(([ago, own, rented, running, waiting]) => ({ time: new Date(before - ago! * 60_000).toISOString(), own: own!, rented: rented!, running: running!, waiting: waiting! }));
  const chart = await printed(t, (file) => writeFileSync(file, `${lines.map((line) => JSON.stringify(line)).join("\n")}\n{"time":"20`));
  const level = { level: "off", most: 0, ends: null }; // As for a hive that never had one set.
  const charts = [before, Date.now()].map((now) => ({ ...balanceChart(lines, now), level })); // Another 5 minutes may have begun meanwhile.
  assert.ok(charts.some((one) => isDeepStrictEqual(one, chart)), JSON.stringify(chart));
  assert.equal(chart.waited, 11);
});

test("balance.ts prints null with no file", async (t) => assert.equal(await printed(t, () => {}), null));

test("balance.ts prints why the file can't be read", async (t) => {
  const { problem } = await printed(t, (file) => mkdirSync(file)); // Which no one can read as a file.
  assert.match(problem, /^EISDIR/);
});

const says = (data: unknown) => ({ code: 0, stdout: JSON.stringify(data), stderr: "" });
const TIPS = ["13:45 · 2 running, 0 in the queue · 4 machines up (3 rented) · 2 idle", "13:50 · 5 running, 2 in the queue · 4 machines up (1 rented) · 3 waiting", "13:55 · 4 running, 0 in the queue · 4 machines up (1 rented)", "14:00 · 1 running, 0 in the queue · 4 machines up (1 rented) · 3 idle"];
/** A chart as balance.ts prints it, with 4 machines up in each bar, 1 of them rented, but for 3 in the first: 3 are idle now, with the rented one, none was 5 minutes ago, 3 runs waited before that, 2 of the 3 rented ones were idle in the first, and there is no line before. */
const CHART = {
  bars: [
    ...Array.from({ length: 92 }, () => null),
    { ownBusy: 25, ownIdle: 0, rentedBusy: 25, rentedIdle: 50, waiting: 0, tip: TIPS[0] },
    { ownBusy: 75, ownIdle: 0, rentedBusy: 25, rentedIdle: 0, waiting: 75, tip: TIPS[1] },
    { ownBusy: 75, ownIdle: 0, rentedBusy: 25, rentedIdle: 0, waiting: 0, tip: TIPS[2] },
    { ownBusy: 25, ownIdle: 50, rentedBusy: 0, rentedIdle: 25, waiting: 0, tip: TIPS[3] },
  ],
  marks: ["+4", "+2", "0", "−2", "−4"],
  times: ["06:05", "08:05", "10:05", "12:05", "now"],
  rented: 1,
  mean: "0.6",
  waited: 135,
  level: { level: "moderate", most: 8, ends: null as number | null },
};
const HEAD = ["1", "/ 0.6", "rented · 8 h avg", "135 min", "runs spent waiting"];
/** The Scaler column's texts while CHART's level holds, each with its colour. */
const SCALER: [text: string, color: string][] = [["Scaler", "muted"], ["Off", "muted"], ["Low", "muted"], ["Moderate", "background"], ["Aggressive", "muted"], ["up to 8 rented", "dim"]];

/** The tile as the layout hive-v3 has it, in a world of its own. */
async function tile() {
  fakeHerdr();
  newWorld({ layout: layoutOf("hive-v3"), props: { part: "balance" } });
  const Hive = (await import("../../herdr/mods/hive/main.js")).default;
  const start = context();
  const view: any = new Hive();
  view.init({}, start);
  const see = () => drawn(view.render(context()));
  const answer = async (said: object) => {
    world.reads.shift()(said);
    await new Promise(setImmediate);
  };
  return { see, answer, start, timer: start.timers[0]! };
}

/** Each row is how balance.ts ended, and all that the tile says then, with the colour of each. */
const DRAWN: [what: string, said: object, texts: [text: string, color: string][]][] = [
  ["there is a chart", says(CHART), [...HEAD.map((text, i): [string, string] => [text, ["foreground", "dim", "muted", "blocked", "muted"][i]!]), ...[...CHART.marks, ...CHART.times].map((text): [string, string] => [text, "dim"]), ...SCALER]],
  ["no dispatcher ran", says(null), [["No dispatcher ran in the last 8 hours.", "muted"]]],
  ["the file can't be read", says({ problem: "EACCES: permission denied" }), [["Couldn't read the last 8 hours: EACCES: permission denied", "ansi1"]]],
  ["balance.ts fails", { code: 1, stdout: "", stderr: "file:///load.ts:1\n\nError: it broke\n    at readLoads" }, [["Couldn't read the last 8 hours: it broke", "ansi1"]]],
  ["balance.ts ends without a word", { code: 137, stdout: "", stderr: "" }, [["Couldn't read the last 8 hours: node ended with 137", "ansi1"]]],
];
for (const [what, said, texts] of DRAWN) {
  test(`the Test balance tile says only what is so now, in the frame of the other tiles, when ${what}`, async () => {
    const { see, answer, timer } = await tile();
    const all = () => see().texts.map(({ text, color }) => [text, color]);
    assert.deepEqual(all(), [["Looking…", "muted"]]);
    await answer(says({ ...CHART, rented: 7 }));
    timer.tick(context());
    await answer(said);
    assert.deepEqual(all(), texts);
    const { edge, corner } = see().ids.get("balance");
    assert.deepEqual([edge, corner], ["border", 8]);
  });
}

/** What those are of the element, or null for one that it wasn't given, since any name that isn't there reads as a method of the kit's. */
const its = (el: any, ...names: string[]) => names.map((name) => (name in el ? el[name] : null));

/** The Scaler column that the tile draws: the word over the frame, the choices in their order, those of them that are marked, and the caption. It fails when a choice is marked only in part, so that the others are known to have nothing of the mark. */
function scaler(ids: Map<string, any>) {
  const textOf = (el: any) => drawn(el).texts.map(({ text }) => text).join(" ");
  const [word, frame, caption] = ids.get("balance-scaler").kids;
  const isMarked = (choice: any) => {
    const look = its(choice, "fill", "color", "bold");
    if (isDeepStrictEqual(look, ["foreground", "background", true])) return true;
    assert.deepEqual(look, [null, "muted", null], `${textOf(choice)} has nothing of the mark`);
    return false;
  };
  return { word: textOf(word), choices: frame.kids.map(textOf), marked: frame.kids.filter(isMarked).map(textOf), caption: textOf(caption) };
}
const CHOICES = ["Off", "Low", "Moderate", "Aggressive"];

/** Each row is a level that the test gives, and the choice that is marked for it. */
const MARKED: [level: string, ends: number | null, marked: string][] = [["off", null, "Off"], ["low", null, "Low"], ["moderate", null, "Moderate"], ["aggressive", null, "Aggressive"], ["low", new Date(2026, 11, 22, 16, 2).getTime(), "Low"]];
for (const [level, ends, marked] of MARKED) {
  test(`the Test balance tile marks ${marked} in the Scaler column beside the chart, and no choice takes a click, while ${level} holds ${ends === null ? "with no end" : "for a while"}`, async () => {
    const { see, answer } = await tile();
    await answer(says({ ...CHART, level: { level, most: 7, ends } }));
    const { ids } = see();
    assert.deepEqual(scaler(ids), { word: "Scaler", choices: CHOICES, marked: [marked], caption: ends === null ? "up to 7 rented" : "until 16:02" });

    const column = ids.get("balance-scaler");
    const row = ids.get("balance-body");
    assert.deepEqual(row.kids.map((kid: any) => kid.elementId), ["balance-chart", "balance-scaler"]);
    assert.deepEqual([...its(row, "apart"), ...its(column, "wide", "fixed", "apart")], [12, 82, true, 4]);
    assert.deepEqual(its(ids.get("balance-chart"), "grows", "leastWide", "fixed"), [true, 0, null], "the chart takes the room that is left");
    const [word, frame, caption] = column.kids;
    assert.deepEqual([...its(word, "textSize"), ...its(frame, "edge", "corner", "apart"), ...its(caption, "textSize")], [11, "input", 6, 1, 10]);
    for (const choice of frame.kids) assert.deepEqual(its(choice, "high", "corner", "textSize"), [21, 4, 11]);
    for (const el of [row, column, word, frame, caption, ...frame.kids]) assert.deepEqual(its(el, "click", "press", "pointer", "hover", "hovered"), [null, null, null, null, null], "nothing takes a click, or looks as if it did");
  });
}

/** A moment 2 hours from now, and one an hour ago, as the file has them. */
const [LATER, OVER] = [2, -1].map((hours) => new Date(Date.now() + hours * 60 * 60_000)) as [Date, Date];
const UNTIL = `until ${[LATER.getHours(), LATER.getMinutes()].map((part) => String(part).padStart(2, "0")).join(":")}`;
const forever = (level: keyof typeof LEVELS) => ({ level, most: LEVELS[level].most, ends: null });
/** Each row is the text of the dispatcher's file rent-level, or null for none, or a folder in its place, what balance.ts prints of it, and the choice that the tile then marks, with its caption. */
const FILES: [what: string, text: string | null | "a folder", level: object | null, marked: string[], caption: string][] = [
  ["there is no file", null, forever("off"), ["Off"], `up to ${LEVELS.off.most} rented`],
  ...(["off", "low", "moderate", "aggressive"] as const).map((level, i): [string, string, object, string[], string] => [`${level} has no end`, `${level}\n`, forever(level), [CHOICES[i]!], `up to ${LEVELS[level].most} rented`]),
  ["low holds for a while", `low ${LATER.toISOString()}\nmoderate\n`, { level: "low", most: LEVELS.low.most, ends: LATER.getTime() }, ["Low"], UNTIL],
  ["the time of low is over", `low ${OVER.toISOString()}\nmoderate\n`, forever("moderate"), ["Moderate"], `up to ${LEVELS.moderate.most} rented`],
  ["max holds", `max ${LATER.toISOString()}\nlow\n`, { level: "max", most: LEVELS.max.most, ends: LATER.getTime() }, [], `Max ${UNTIL}`],
  ["the file has no level that hive knows", "fast\n", null, [], "No level set"],
  ["the file can't be read", "a folder", null, [], "No level set"],
];
for (const [what, text, level, marked, caption] of FILES) {
  test(`balance.ts prints the level with the chart, and the tile says "${caption.replace(UNTIL, "until <HH:MM>")}", when ${what}`, async (t) => {
    const said = await printed(t, (file) => {
      writeFileSync(file, `${JSON.stringify({ time: new Date().toISOString(), own: 2, rented: 1, running: 3, waiting: 0 })}\n`);
      if (text === "a folder") mkdirSync(dispatcherFile("rent-level"));
      else if (text !== null) writeFileSync(dispatcherFile("rent-level"), text);
    });
    assert.deepEqual(said.level, level);
    assert.equal(said.bars.length, 96, "the chart is there");

    const { see, answer } = await tile();
    await answer(says(said));
    const { ids } = see();
    assert.deepEqual(scaler(ids), { word: "Scaler", choices: CHOICES, marked, caption });
    assert.equal(ids.get("balance-places").kids.length, 96, "the chart is drawn");
  });
}

test("the Test balance tile has each time where its bar starts, and the design's room between the figures and the chart", async () => {
  const { see, answer } = await tile();
  await answer(says(CHART));
  const { ids } = see();
  const times = ids.get("balance-times").kids.map((time: any) => its(time, "atLeft", "wide", "centred", "atRight"));
  assert.deepEqual({ times, room: [...its(ids.get("balance"), "apart"), ...its(ids.get("balance-chart"), "padTop")] }, {
    // The first is at the left edge, the last ends at the right one, and the others have their middle at 25%, 50% and 75%.
    times: [[0, null, null, null], ["12.5%", "25%", true, null], ["37.5%", "25%", true, null], ["62.5%", "25%", true, null], [null, null, null, 0]],
    room: [8, 8],
  });
});

test("the Test balance tile's bars go up for the machines that are up, yours and on them the rented ones, each with the idle ones in a lighter colour, and down for runs that wait, and each says its figures under the pointer", async () => {
  const { see, answer } = await tile();
  await answer(says(CHART));
  const { ids } = see();
  /** Which way each bar with something in it goes, and its parts from the middle on: how high each is, its colour, and what it leaves free below and above that, so that the line at zero shows and the parts don't touch. */
  const parts = (id: string) => ids.get(id).kids.map((bar: any) => (bar.kids.length === 0 ? null : [bar.stacked, ...bar.kids.map((part: any) => [part.high, part.kids[0]?.fill, ...its(part, "padBottom", "padTop")])]));
  const none = Array.from({ length: 92 }, () => null);
  const someRentedIdle = ["up", ["25%", "#5a5342", 1, null], ["25%", "accent", 1, null], ["50%", "#ffd787", 1, null]];
  const allBusy = ["up", ["75%", "#5a5342", 1, null], ["25%", "accent", 1, null]];
  assert.deepEqual(parts("balance-up"), [...none, someRentedIdle, allBusy, allBusy, ["up", ["25%", "#5a5342", 1, null], ["50%", "dim", 1, null], ["25%", "#ffd787", 1, null]]], "from the middle up");
  assert.deepEqual(parts("balance-down"), [...none, null, ["down", ["75%", "blocked", null, 1]], null, null], "from the middle down");
  assert.equal(ids.get("balance-up").kids.at(-1).kids[0].kids[0].leastHigh, 1, "a part that is lower than what it leaves free still shows");
  assert.deepEqual(["balance-up", "balance-down"].map((id) => [ids.get(id).atTop, ids.get(id).high]), [[0, "50%"], ["50%", "50%"]]);

  const lines = ids.get("balance-lines").kids.map((line: any) => [line.atTop, line.fill]);
  assert.deepEqual(lines, [["0%", "border"], ["25%", "border"], ["50%", "input"], ["75%", "border"], ["100%", "border"]]);
  assert.deepEqual(ids.get("balance-marks").kids.map((mark: any) => mark.atTop), ["0%", "25%", "50%", "75%", "100%"]);

  const places = ids.get("balance-places").kids.map((place: any) => ("tip" in place ? [place.tip, place.high, place.hovered({ bg: (color: string) => color })] : null));
  assert.deepEqual(places, [...none.map(() => null), ...TIPS.map((tip) => [tip, "100%", "hover"])], "the whole height takes the pointer, also at zero, and nothing where there is no line");
});

test("the Test balance tile reads as it starts and once a minute, only while hive-v3 is on, and at once when it is on again", async () => {
  const { see, answer, start, timer } = await tile();
  const tick = () => timer.tick(context());
  assert.deepEqual(start.timers.map(({ ms }: { ms: number }) => ms), [60_000]);
  see();
  tick();
  assert.deepEqual(world.asked, [["node", ["/home/herdr/mods/hive/balance.ts"]]], "one read at a time");
  await answer(says(CHART));
  assert.equal(start.later.notified, 1);
  see();
  assert.equal(world.asked.length, 1, "it only draws again");
  tick();
  assert.equal(world.asked.length, 2);
  await answer(says(CHART));
  world.layout = layoutOf("hive");
  tick();
  see();
  tick();
  assert.equal(world.asked.length, 2, "Vibe is on");
  world.layout = layoutOf("hive-v3");
  see();
  see();
  assert.equal(world.asked.length, 3, "hive-v3 is on again");
});

test("the Test balance tile is drawn again only when what it read has changed", async () => {
  const { answer, timer } = await tile();
  await answer(says(CHART));
  const cx = context();
  timer.tick(cx);
  await answer(says(CHART));
  assert.equal(cx.later.notified, 0);
  timer.tick(cx);
  await answer(says(null));
  assert.equal(cx.later.notified, 1);
});
