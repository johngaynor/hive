// Starts hive: none
// The Test balance tile of hive-v3: what balance.ts prints of the lines and the rent
// level that the dispatcher keeps, and of what hive rent shards is set to, what the
// tile draws of that in each of its views and at each width, how its switch picks a
// view, when it reads, how a pick from the dropdown in its Scaler column sets the
// level, how the button Spike under that runs spike.ts, how a pick from the dropdown
// under Shards runs rent-shards.ts, and what that saves.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { isDeepStrictEqual, promisify } from "node:util";
import { balanceChart } from "../../herdr/mods/hive/balance-chart.js";
import { plain } from "../../src/plain.ts";
import { LEVELS } from "../../src/runner/figures.ts";
import { momentOf } from "../../src/runner/prices.ts";
import { dispatcherFile } from "../../src/runner/reach.ts";
import { setEnv } from "../fake-claude.ts";
import { THEME, context, fakeHerdr, newWorld, read as drawn, world } from "../fake-herdr.ts";

const ROOT = path.join(import.meta.dirname, "../..");
const layoutOf = () => JSON.parse(readFileSync(path.join(ROOT, "herdr/layouts/hive-v3.json"), "utf8"));

/** The tile's views, in the order of its switch: what that calls each, its time in words, and how many bars it has. */
const VIEWS = {
  "30m": { word: "30 m", span: "30 minutes", bars: 30 },
  "1h": { word: "1 h", span: "hour", bars: 60 },
  "2h": { word: "2 h", span: "2 hours", bars: 120 },
  "8h": { word: "8 h", span: "8 hours", bars: 96 },
};
type View = keyof typeof VIEWS;
const EVERY = Object.keys(VIEWS) as View[];
/** What `of` gives for each view, by its name. */
const byView = <T>(of: (view: View) => T) => Object.fromEntries(EVERY.map((view) => [view, of(view)])) as Record<View, T>;

/** How a script of the mod ends with those arguments, and what it prints, with ~ for the home folder that it runs in, which is the test's own, in which `fill` has put what the dispatcher keeps. The folder's name has a control character, so one that is printed as it is keeps its ~ away. */
async function ran(t: TestContext, fill: () => void, script: string, ...args: string[]): Promise<{ code: unknown; stdout: string; stderr: string }> {
  const home = mkdtempSync(path.join(tmpdir(), "hive-\u001bhome-"));
  t.after(() => rmSync(home, { recursive: true }));
  setEnv(t, "HOME", home);
  mkdirSync(path.dirname(dispatcherFile("load.jsonl")), { recursive: true });
  fill();
  const { code = 0, stdout, stderr } = await promisify(execFile)(process.execPath, [path.join(ROOT, "herdr/mods/hive", script), ...args], { timeout: 60_000, killSignal: "SIGKILL" }).catch((error) => error);
  return { code, stdout: stdout.replaceAll(plain(home), "~"), stderr: stderr.replaceAll(plain(home), "~") };
}

/** What balance.ts prints in such a home folder. `fill` is given the file of the dispatcher's lines. */
async function printed(t: TestContext, fill: (file: string) => void) {
  const { code, stdout, stderr } = await ran(t, () => fill(dispatcherFile("load.jsonl")), "balance.ts");
  assert.equal(code, 0, stderr);
  return JSON.parse(stdout);
}

/** Lines from so many minutes before `now`, each with its figures, the last of which, how many runs were shards, an older line lacks. */
const linesAt = (now: number, figures: number[][]) => figures.map(([ago, own, rented, running, waiting, shards]) => ({ time: new Date(now - ago! * 60_000).toISOString(), own: own!, rented: rented!, running: running!, waiting: waiting!, ...(shards === undefined ? {} : { shards }) }));
const textOfLines = (lines: object[]) => lines.map((line) => `${JSON.stringify(line)}\n`).join("");

/** Each row is the lines that are kept, as `linesAt` takes them, the mean of each view's chart, or null for a view with no chart, and how many percent of its runs were shards, where a line says so. */
const PRINTED: [what: string, figures: number[][], means: Record<View, string | null>, inShards?: Record<View, number>][] = [
  ["the charts of all views, each from the lines of its own time, also of those from before the shards were counted", [[300, 1, 0, 1, 0], [60, 1, 3, 1, 0, 0], [45, 1, 5, 1, 0, 1], [20, 4, 6, 7, 2], [1, 2, 1, 3, 9, 1]], { "30m": "3.5", "1h": "4.0", "2h": "3.8", "8h": "3.0" }, { "30m": 33, "1h": 50, "2h": 40, "8h": 40 }],
  ["null for the 30 minutes alone, when all the lines are older than those", [[300, 1, 0, 1, 0], [45, 4, 3, 7, 2]], { "30m": null, "1h": "3.0", "2h": "3.0", "8h": "1.5" }],
  ["null for the 30 minutes and the hour, when all the lines are older than the hour", [[300, 1, 0, 1, 0], [60, 4, 3, 7, 2]], { "30m": null, "1h": null, "2h": "3.0", "8h": "1.5" }],
  ["the chart of the 8 hours, and null for the others, when all the lines are older than 2 hours", [[300, 1, 0, 1, 0], [180, 4, 3, 7, 2]], { "30m": null, "1h": null, "2h": null, "8h": "1.5" }],
];
for (const [what, figures, means, inShards = byView(() => null)] of PRINTED) {
  test(`balance.ts prints ${what}, without a damaged line`, async (t) => {
    const before = Date.now();
    const lines = linesAt(before, figures);
    const said = await printed(t, (file) => writeFileSync(file, `${textOfLines(lines)}{"time":"20`));
    const settings = { level: { level: "off", most: 0, ends: null }, max: 32, shards: { number: "auto", ends: null } }; // As for a hive that never had a level set, nor a figure, nor the shards.
    const either = [before, Date.now()].map((now) => ({ ...byView((view) => balanceChart(lines, now, view)), ...settings })); // Another minute may have begun meanwhile.
    assert.ok(either.some((one) => isDeepStrictEqual(one, said)), JSON.stringify(said));
    assert.deepEqual(byView((view) => said[view]?.mean ?? null), means);
    assert.deepEqual(byView((view) => said[view]?.inShards ?? null), inShards);
  });
}

for (const [what, fill] of [
  ["no file", () => {}],
  ["only a line older than the 8 hours", (file: string) => writeFileSync(file, textOfLines(linesAt(Date.now(), [[600, 1, 0, 1, 0]])))],
] as const) {
  test(`balance.ts prints null with ${what}`, async (t) => assert.equal(await printed(t, fill), null));
}

test("balance.ts prints why the file can't be read", async (t) => {
  const { problem } = await printed(t, (file) => mkdirSync(file)); // Which no one can read as a file.
  assert.match(problem, /^EISDIR/);
});

const says = (data: unknown) => ({ code: 0, stdout: JSON.stringify(data), stderr: "" });
/** What pointing at each of the last four bars says, which are from these times on. */
const tipsAt = (...times: [string, string, string, string]) => ["2 running (1 in shards), 1 waiting · 4 machines up (3 rented) · 2 idle", "5 running (5 in shards), 2 waiting · 4 machines up (1 rented)", "4 running, 0 waiting · 4 machines up (1 rented)", "1 running, 0 waiting · 4 machines up (1 rented) · 3 idle"].map((tip, i) => `${times[i]} · ${tip}`);
const TIPS = {
  "30m": tipsAt("13:47", "13:48", "13:49", "13:50"),
  "1h": tipsAt("13:47", "13:48", "13:49", "13:50"),
  "2h": tipsAt("13:47", "13:48", "13:49", "13:50"),
  "8h": tipsAt("13:45", "13:50", "13:55", "14:00"),
};
/** The bars of a chart, with 4 machines up in each of the last four, 1 of them rented, but for 3 in the first of those: 3 are idle now, with the rented one, none was in the bar before, 2 runs waited before that, 2 of the 3 rented ones were idle in the first while a run waited, and there is no line for the `before` bars. One of the two runs in the first was a shard, all were in the next, and the last two are of lines that don't count the shards. */
const barsOf = (before: number, tips: string[]) => [
  ...Array.from({ length: before }, () => null),
  { shards: 25, others: 25, ownIdle: 0, rentedIdle: 50, waiting: 25, tip: tips[0] },
  { shards: 100, others: 0, ownIdle: 0, rentedIdle: 0, waiting: 50, tip: tips[1] },
  { shards: 0, others: 100, ownIdle: 0, rentedIdle: 0, waiting: 0, tip: tips[2] },
  { shards: 0, others: 25, ownIdle: 50, rentedIdle: 25, waiting: 0, tip: tips[3] },
];
const MARKS = ["+4", "+2", "0", "−2", "−4"];
/** What balance.ts prints: the chart of each view, whose bars, times, mean, waiting time and share of shards differ, the level, how many machines are rented at most at max, and what hive rent shards is set to. */
const SAID = {
  "30m": { bars: barsOf(26, TIPS["30m"]), marks: MARKS, times: ["13:21", "13:31", "13:41", "now"], rented: 1, mean: "1.2", waited: 7, inShards: 100 as number | null },
  "1h": { bars: barsOf(56, TIPS["1h"]), marks: MARKS, times: ["12:51", "13:06", "13:21", "13:36", "now"], rented: 1, mean: "1.1", waited: 9, inShards: 0 },
  "2h": { bars: barsOf(116, TIPS["2h"]), marks: MARKS, times: ["11:51", "12:21", "12:51", "13:21", "now"], rented: 1, mean: "0.9", waited: 12, inShards: 31 },
  "8h": { bars: barsOf(92, TIPS["8h"]), marks: MARKS, times: ["06:05", "08:05", "10:05", "12:05", "now"], rented: 1, mean: "0.6", waited: 135, inShards: 8 },
  level: { level: "moderate", most: 8, ends: null as number | null },
  max: 10,
  shards: { number: 16, ends: null },
};
/** The switch's texts while that view shows, each with its colour. */
const switchOf = (view: View): [text: string, color: string][] => EVERY.map((each) => [VIEWS[each].word, each === view ? "background" : "muted"]);
/** The Scaler column's texts while SAID's level holds, each with its colour. */
const SCALER: [text: string, color: string][] = [["Scaler", "muted"], ["Moderate", "foreground"], ["Spike", "foreground"], ["up to 8 rented", "dim"]];
/** The texts under it while hive rent shards is set as SAID has it, which has no end. */
const SHARDS: [text: string, color: string][] = [["Shards", "muted"], ["16", "foreground"]];

/** The tile as the layout hive-v3 has it, in a world of its own, in which Herdr has `kept` what was shared before. */
async function tile(kept: object = {}) {
  fakeHerdr();
  newWorld({ layout: layoutOf(), props: { part: "balance" }, kept });
  const Hive = (await import("../../herdr/mods/hive/main.js")).default;
  const start = context();
  const view: any = new Hive();
  view.init({}, start);
  const see = () => drawn(view.render(context()));
  /** What it draws once it is that wide. Until then it hasn't been told how wide it is. */
  const seeAt = (width: number) => {
    view.width = width;
    return see();
  };
  const answer = async (said: object) => {
    world.reads.shift()(said);
    await new Promise(setImmediate);
  };
  /** Ends what was started last. */
  const endLast = async (said: object) => {
    world.reads.pop()(said);
    await new Promise(setImmediate);
  };
  /** A choice of the switch, as it is drawn now. */
  const side = (view: View) => see().ids.get(`balance-view-${view}`);
  /** Has the tile show that view, for this test only, since the mod keeps the choice for as long as it runs, so for the next test too. */
  const show = (t: TestContext, view: View) => {
    const pick = (one: View) => {
      const el = side(one);
      if ("click" in el) el.click({}, context());
    };
    t.after(() => pick("2h"));
    pick(view);
  };
  return { Hive, see, seeAt, answer, endLast, side, show, start, timer: start.timers[0]! };
}

/** The entries of the key under the chart, each with the colour of its square, which is that of its part of a bar. */
const KEY: [words: string, color: string][] = [["shards", "#5fafff"], ["other runs", "accent"], ["yours, idle", "dim"], ["rented, idle", "#ffd787"]];
/** The texts of a view's chart with those over it, the switch, the Scaler column, the shards under that and the key. */
const chartTexts = (view: View, mean: string, waited: string, inShards: string): [text: string, color: string][] => [
  ["1", "foreground"], [mean, "dim"], [`rented · ${VIEWS[view].word} avg`, "muted"], [waited, "blocked"], ["runs spent waiting", "muted"], [inShards, "#5fafff"], ["in shards", "muted"],
  ...switchOf(view), ...[...MARKS, ...SAID[view].times].map((text): [string, string] => [text, "dim"]), ...SCALER, ...SHARDS,
  ...KEY.map(([words]): [string, string] => [words, "muted"]),
];
const UNREADABLE = says({ problem: "EACCES: permission denied" });
/** Each row is how balance.ts ended, the view that shows, and all that the tile says then, the switch with it, with the colour of each. */
type Drawn = [what: string, said: object, view: View, texts: [text: string, color: string][]];
const DRAWN: Drawn[] = [
  ["there is a chart", says(SAID), "30m", chartTexts("30m", "/ 1.2", "7 min", "100%")],
  ["there is a chart", says(SAID), "1h", chartTexts("1h", "/ 1.1", "9 min", "0%")],
  ["there is a chart", says(SAID), "2h", chartTexts("2h", "/ 0.9", "12 min", "31%")],
  ["there is a chart", says(SAID), "8h", chartTexts("8h", "/ 0.6", "135 min", "8%")],
  ["there is a chart, with no run in a line that has the shards", says({ ...SAID, "2h": { ...SAID["2h"], inShards: null } }), "2h", chartTexts("2h", "/ 0.9", "12 min", "–")],
  ...EVERY.map((view): Drawn => ["no dispatcher ran", says(null), view, [[`No dispatcher ran in the last ${VIEWS[view].span}.`, "muted"], ...switchOf(view)]]),
  ["one ran only before the 30 minutes", says({ ...SAID, "30m": null }), "30m", [["No dispatcher ran in the last 30 minutes.", "muted"], ...switchOf("30m")]],
  ["one ran only before the 30 minutes", says({ ...SAID, "30m": null }), "1h", chartTexts("1h", "/ 1.1", "9 min", "0%")],
  ["one ran only before the hour", says({ ...SAID, "30m": null, "1h": null }), "1h", [["No dispatcher ran in the last hour.", "muted"], ...switchOf("1h")]],
  ["one ran only before the hour", says({ ...SAID, "30m": null, "1h": null }), "2h", chartTexts("2h", "/ 0.9", "12 min", "31%")],
  ["one ran only before the 2 hours", says({ ...SAID, "30m": null, "1h": null, "2h": null }), "2h", [["No dispatcher ran in the last 2 hours.", "muted"], ...switchOf("2h")]],
  ["one ran only before the 2 hours", says({ ...SAID, "30m": null, "1h": null, "2h": null }), "8h", chartTexts("8h", "/ 0.6", "135 min", "8%")],
  ...EVERY.map((view): Drawn => ["the file can't be read", UNREADABLE, view, [[`Couldn't read the last ${VIEWS[view].span}: EACCES: permission denied`, "ansi1"], ...switchOf(view)]]),
  ["balance.ts fails", { code: 1, stdout: "", stderr: "file:///load.ts:1\n\nError: it broke\n    at readLoads" }, "2h", [["Couldn't read the last 2 hours: it broke", "ansi1"], ...switchOf("2h")]],
  ["balance.ts ends without a word", { code: 137, stdout: "", stderr: "" }, "2h", [["Couldn't read the last 2 hours: node ended with 137", "ansi1"], ...switchOf("2h")]],
];
for (const [what, said, view, texts] of DRAWN) {
  test(`the Test balance tile says only what is so now, in the frame of the other tiles, when ${what} and ${view} shows`, async (t) => {
    const { see, answer, show, timer } = await tile();
    show(t, view);
    const all = () => see().texts.map(({ text, color }) => [text, color]);
    assert.deepEqual(all(), [["Looking…", "muted"], ...switchOf(view)]);
    await answer(says({ ...SAID, ...byView((each) => ({ ...SAID[each], rented: 7 })) }));
    timer.tick(context());
    await answer(said);
    assert.deepEqual(all(), texts);
    const { ids } = see();
    const { edge, corner } = ids.get("balance");
    assert.deepEqual([edge, corner], ["border", 8]);
    const [left, right, ...more] = ids.get("balance-head").kids;
    assert.deepEqual([its(left, "grows", "leastWide"), right.elementId, its(right, "fixed"), more], [[true, 0], "balance-view", [true], []], "the switch keeps its room at the right end");
  });
}

/** What those are of the element, or null for one that it wasn't given, since any name that isn't there reads as a method of the kit's. */
const its = (el: any, ...names: string[]) => names.map((name) => (name in el ? el[name] : null));

const textOf = (el: any) => drawn(el).texts.map(({ text }) => text).join(" ");

/** Whether a choice has the mark. It fails when it is marked only in part, so that the others are known to have nothing of the mark. */
function isMarked(choice: any): boolean {
  const look = its(choice, "fill", "color", "bold");
  if (isDeepStrictEqual(look, ["foreground", "background", true])) return true;
  assert.deepEqual(look, [null, "muted", null], `${textOf(choice)} has nothing of the mark`);
  return false;
}

test("the Test balance tile shows the last 2 hours when Herdr starts, before any click on its switch", async () => {
  fakeHerdr();
  newWorld({ layout: layoutOf() });
  const file: string = "../../herdr/mods/hive/balance.js?as-herdr-starts"; // Loaded anew, since the other tests click the switch of the one that main.js has.
  const { BalanceTile } = await import(file);
  const start = context();
  const fresh = new BalanceTile(start);
  world.reads.shift()(says(SAID));
  await new Promise(setImmediate);
  const { texts } = drawn(fresh.draw(THEME, false, 480, 232,context()));
  assert.deepEqual(texts.map(({ text, color }) => [text, color]), chartTexts("2h", "/ 0.9", "12 min", "31%"));
});

test("a click on a choice of the Test balance tile's switch that isn't marked shows its view at once, with no read, and one on the marked choice does nothing", async (t) => {
  const { see, answer, side, show, start } = await tile();
  show(t, "2h"); // It starts from there, whatever another test left, and is put back there.
  await answer(says(SAID));
  const [asked, drawnAgain] = [world.asked.length, start.later.notified];
  /** Which view the tile shows, by its switch, its figures and its bars. */
  const shows = () => {
    const { ids, texts } = see();
    const frame = ids.get("balance-view");
    assert.deepEqual(its(frame, "edge", "corner", "apart"), ["input", 7, 2]);
    for (const choice of frame.kids) assert.deepEqual([its(choice, "corner", "textSize"), takesClick(choice)], [[5, 11], !isMarked(choice)]);
    return { choices: frame.kids.map(textOf), marked: frame.kids.filter(isMarked).map(textOf), words: texts[2]!.text, bars: ids.get("balance-places").kids.length };
  };
  const whole = (view: View) => ({ choices: EVERY.map((each) => VIEWS[each].word), marked: [VIEWS[view].word], words: `rented · ${VIEWS[view].word} avg`, bars: VIEWS[view].bars });
  assert.deepEqual(shows(), whole("2h"));

  for (const view of [...EVERY.filter((each) => each !== "2h"), "2h"] as const) {
    const other = side(view);
    const click = context();
    other.click({}, click);
    assert.equal(click.notified, 1);
    assert.deepEqual(shows(), whole(view));

    const again = context();
    other.click({}, again); // As it was drawn before its view showed.
    assert.equal(again.notified, 0);
    assert.deepEqual(shows(), whole(view));
  }
  assert.deepEqual([world.asked.length, start.later.notified], [asked, drawnAgain], "nothing was read");
});

test("the Test balance tile keeps the view that was chosen while it is drawn again, once it has read again, and when Herdr makes the tile anew", async (t) => {
  const { see, answer, show, timer } = await tile();
  await answer(says(SAID));
  show(t, "8h");
  const marked = (drawnNow: ReturnType<typeof see>) => drawnNow.ids.get("balance-view").kids.filter(isMarked).map(textOf);
  assert.deepEqual([marked(see()), marked(see())], [["8 h"], ["8 h"]]);
  timer.tick(context());
  await answer(says(SAID));
  assert.deepEqual(marked(see()), ["8 h"], "it has read again");
  assert.deepEqual(marked((await tile()).see()), ["8 h"], "a new tile");
});

/** The Scaler column that the tile draws: the word over the dropdown, the level on its face, and the caption, which is under Spike. */
function scaler(ids: Map<string, any>) {
  const [word, dropdown, spike, caption, ...more] = ids.get("balance-scaler").kids;
  assert.deepEqual([spike.elementId, more], ["balance-scaler-spike", []]);
  return { word: textOf(word), level: textOf(dropdown), caption: textOf(caption) };
}
/** What the tile says of hive rent shards: the number at the right of the word Shards, and the caption under them with its colour, whether it is cut, and its tooltip, or null when there is none. */
function shards(ids: Map<string, any>) {
  const { texts } = drawn(ids.get("balance-shards"));
  const caption = ids.get("balance-shards-caption");
  const [word, number, ...more] = texts.map(({ text }) => text);
  assert.deepEqual([word, more], ["Shards", caption === undefined ? [] : [textOf(caption)]]);
  return { number, caption: caption === undefined ? null : [textOf(caption), ...its(caption, "color", "cut", "tip")] };
}
const CHOICES = ["Off", "Low", "Moderate", "Aggressive", "Max"];
const SOON = new Date(2026, 11, 22, 16, 2).getTime();
/** The tooltip of a caption that says until when something holds, for SOON. It has the day, which can be another one than today. */
const SOON_TIP = "until 22 Dec 16:02";

/** Each row is a level that the test gives, or null for none that can be read, when it ends, the word on the dropdown's face, and the caption. */
const FACES: [level: string | null, ends: number | null, word: string, caption: string][] = [
  ["off", null, "Off", "up to 7 rented"],
  ["low", null, "Low", "up to 7 rented"],
  ["moderate", null, "Moderate", "up to 7 rented"],
  ["aggressive", null, "Aggressive", "up to 7 rented"],
  ["low", SOON, "Low", "until 16:02"],
  ["max", SOON, "Max", "until 16:02"],
  [null, null, "–", "No level set"],
];
for (const [level, ends, shown, said] of FACES) {
  test(`the Scaler column beside the Test balance tile's chart is one dropdown that says ${shown}, and a click on it opens the menu of the levels, while ${level ?? "no known level"} holds${ends === null ? "" : " for a while"}`, async () => {
    const it = await setting(level, ends);
    const { ids } = it.see();
    assert.deepEqual(scaler(ids), { word: "Scaler", level: shown, caption: said });

    const column = ids.get("balance-scaler");
    const row = ids.get("balance-body");
    assert.deepEqual(row.kids.map((kid: any) => kid.elementId), ["balance-chart", "balance-side"]);
    assert.deepEqual([...its(row, "apart"), ...its(column, "wide", "fixed", "apart")], [12, 110, true, 4]);
    assert.deepEqual(its(ids.get("balance-chart"), "grows", "leastWide", "fixed"), [true, 0, null], "the chart takes the room that is left");
    const [word, dropdown, spike, caption] = column.kids;
    assert.deepEqual([word, dropdown, spike, caption].flatMap((el) => its(el, "textSize")), [11, 11, 11, 10]);
    assert.deepEqual(its(caption, "tip"), [ends === null ? null : SOON_TIP]);
    assert.deepEqual(its(dropdown, "spans", "high", "corner", "edge", "fill"), [true, 24, 6, "input", "raised"], "it has the look of the space selector");
    const [face, ...beside] = dropdown.kids;
    const [value, chevron, ...more] = face.kids;
    assert.deepEqual([beside, more], [[], []]);
    assert.deepEqual([textOf(value), ...its(value, "grows", "cut")], [shown, true, null], "the level isn't cut");
    assert.deepEqual(its(chevron, "file", "side", "color"), ["mods/hive/chevron.svg", 10, "muted"]);
    assert.equal(isLit(dropdown), true);
    for (const el of [row, column, word, caption]) assert.equal(takesClick(el), false);

    const asked = world.asked.length;
    const { texts, ids: lines } = drawn(it.open());
    const [{ props, ...dialog }, ...others] = world.overlays;
    assert.deepEqual([dialog, props, others], [{ mod: "hive", kind: "dialog", width: 160, height: 130 }, { part: "level-menu", level }, []]);
    assert.deepEqual(texts.map(({ text }) => text), CHOICES.flatMap((choice) => (choice === shown ? ["✓", choice] : [choice])));
    assert.deepEqual(lines.get("level-menu-lines").kids.map(takesClick), CHOICES.map(() => true));
    assert.deepEqual([world.asked.length, world.closed], [asked, []], "it reads nothing, and nothing is picked yet");
  });
}

/** Whether the dropdown or Spike takes a click, with the hand, and the hover on its face, that say so. It fails when it has only a part of that, or is dimmed though it takes one, or the other way round. */
function isLit(control: any): boolean {
  const [click, pointer, alpha, ...rest] = its(control, "click", "pointer", "alpha", "press", "hover");
  const [hovered] = its(control.kids[0], "hovered");
  assert.deepEqual(rest, [null, null]);
  if (click === null) {
    assert.deepEqual([pointer, alpha, hovered], [null, 0.45, null], "it is dimmed");
    return false;
  }
  assert.deepEqual([pointer, alpha, hovered({ bg: (color: string) => color })], [true, null, "hover"]);
  return true;
}

/** Whether the element takes a click, with the hand and the hover that say so. It fails when it has only a part of that, or takes the mouse in another way. */
function takesClick(el: any): boolean {
  const [click, pointer, hovered, ...rest] = its(el, "click", "pointer", "hovered", "press", "hover");
  assert.deepEqual(rest, [null, null]);
  if (click === null) {
    assert.deepEqual([pointer, hovered], [null, null], "nothing looks as if it took a click");
    return false;
  }
  assert.deepEqual([pointer, hovered({ bg: (color: string) => color })], [true, "hover"]);
  return true;
}

/** What balance.ts prints of hive rent shards: the number, or auto or off, and when it ends, or why that can't be told. */
type Shards = { number: number | "auto" | "off"; ends: number | null } | { problem: string };
const AUTO: Shards = { number: "auto", ends: null };
const OFF: Shards = { number: "off", ends: null };
const forGood = (number: number): Shards => ({ number, ends: null });

/** What balance.ts prints with the chart while that level holds, or with none that can be read. `most` is how many machines are rented at most there, and `max` how many at max, each null when it can't be told, and `shards` what hive rent shards is set to. */
const holding = (level: string | null, ends: number | null = null, { most = 7, max = SAID.max, shards = SAID.shards }: { most?: number | null; max?: number | null; shards?: Shards } = {}) => says({ ...SAID, level: level === null ? null : { level, most, ends }, max, shards });

/** The tile once it has read that this level holds, and that hive rent shards is set so, with each of its two dropdowns, what is on it, its caption, and a pick from its menu. */
async function setting(level: string | null = "moderate", ends: number | null = null, set?: Shards) {
  const it = await tile();
  await it.answer(holding(level, ends, { shards: set }));
  const dropdown = () => it.see().ids.get("balance-scaler").kids[1];
  const shown = () => scaler(it.see().ids).level;
  /** The caption's text and its colour, whether it is cut, and its tooltip. */
  const caption = () => {
    const el = it.see().ids.get("balance-scaler-caption");
    return [drawn(el).texts.map(({ text }) => text).join(" "), ...its(el, "color", "cut", "tip")];
  };
  const shardsDropdown = () => it.see().ids.get("balance-shards-number");
  const shardsShown = () => shards(it.see().ids).number;
  /** The same of the caption under Shards, or null when there is none. */
  const shardsCaption = () => shards(it.see().ids).caption;
  /** Clicks that dropdown, and gives the menu as Herdr then draws it, which is the mod once more with the props that it was opened with. */
  const opened = (control: any) => {
    const { Hive } = it;
    control.click({}, context());
    world.props = { ...world.overlays.at(-1).props, overlay: `o${world.overlays.length}` };
    const menu: any = new Hive();
    menu.init({}, context());
    return menu.render(context());
  };
  const open = () => opened(dropdown());
  const openShards = () => opened(shardsDropdown());
  /** Clicks the line of that menu, by its part, with that word. It has to close the menu. */
  const clickLine = (menu: any, word: string, part = "level-menu") => {
    const closed = world.closed.length;
    drawn(menu).ids.get(`${part}-${word.toLowerCase()}`).click({}, context());
    assert.equal(world.closed.length, closed + 1);
  };
  /** Has the tile look for a pick, as it does on its short timer. */
  const look = () => {
    const cx = context();
    it.start.timers[1]!.tick(cx);
    cx.open = false; // The call has returned, as it does before level.ts ends.
    return cx;
  };
  const pick = (word: string) => {
    clickLine(open(), word);
    return look();
  };
  const pickShards = (word: string) => {
    clickLine(openShards(), word, "shards-menu");
    return look();
  };
  /** What each script but balance.ts was run with, each time. */
  const runs = () => world.asked.filter(([, [script]]: [string, string[]]) => !script!.endsWith("/balance.ts"));
  /** What level.ts was run with, each time. */
  const sets = () => world.asked.filter(([, [script]]: [string, string[]]) => script!.endsWith("/level.ts"));
  const spike = () => it.see().ids.get("balance-scaler-spike");
  /** Runs what a click on Spike does, as it is drawn now, or as it was drawn then. */
  const clickSpike = (element = spike()) => {
    const cx = context();
    element.click({}, cx);
    cx.open = false; // The call has returned, as it does before spike.ts ends.
    return cx;
  };
  /** What spike.ts was run with, each time. */
  const spikes = () => world.asked.filter(([, [script]]: [string, string[]]) => script!.endsWith("/spike.ts"));
  /** Has the timer read this, and gives how often the tile was drawn again for it. */
  const reads = async (said: object) => {
    const cx = context();
    it.timer.tick(cx);
    await it.endLast(said);
    return cx.later.notified;
  };
  return { ...it, dropdown, shown, caption, open, shardsDropdown, shardsShown, shardsCaption, openShards, clickLine, look, pick, pickShards, runs, sets, spike, clickSpike, spikes, reads };
}
type Tile = Awaited<ReturnType<typeof setting>>;
/** What starts each script from the column beside the chart. */
const STARTS = { "level.ts": (it: Tile) => it.pick("Low"), "spike.ts": (it: Tile) => it.clickSpike(), "rent-shards.ts": (it: Tile) => it.pickShards("8") };
const SCRIPTS = Object.keys(STARTS) as (keyof typeof STARTS)[];
/** The caption that says why a script did nothing. */
const captionOf = (it: Tile, script: keyof typeof STARTS) => (script === "rent-shards.ts" ? it.shardsCaption() : it.caption());
const DONE = { code: 0, stdout: "The level is set.\n", stderr: "" };
const WHY = "The level can't be saved to /Users/you/.hive/dispatcher/rent-level: EACCES: permission denied";
const REFUSED = { code: 1, stdout: "", stderr: `${WHY}\n` };
const WHY_SHARDS = "What hive rent shards is to be set to can't be saved to /Users/you/.hive/dispatcher/rent-shards: EACCES: permission denied";
const SHARDS_REFUSED = { code: 1, stdout: "", stderr: `${WHY_SHARDS}\n` };
const RED_SHARDS = [WHY_SHARDS, "ansi1", true, WHY_SHARDS];
/** Why the setting of hive rent shards can't be read. */
const PROBLEM = "What hive rent shards is set to can't be read from /Users/you/.hive/dispatcher/rent-shards: EACCES: permission denied";
/** Why Spike is refused, as spike.ts says it. */
const NO_SPIKE = "No dispatcher is running, so nothing was rented. Start it, then spike again.";
const SPIKE_REFUSED = { code: 1, stdout: "", stderr: `${NO_SPIKE}\n` };
const RED = [NO_SPIKE, "ansi1", true, NO_SPIKE];
const SPIKED = ["Spiked to 10", "dim", null, null];
const USUAL = ["up to 7 rented", "dim", null, null];

/** Each row is the level that holds, or null for none that can be read, when it ends, the line of the menu that is clicked, and what level.ts is then given, or null when it isn't run. */
const CLICKED: [holds: string | null, ends: number | null, word: string, args: string[] | null][] = [
  ["moderate", null, "Low", ["low"]],
  ["low", SOON, "Aggressive", ["aggressive"]],
  ["max", SOON, "Off", ["off"]],
  ["max", SOON, "Low", ["low"]],
  ["max", SOON, "Moderate", ["moderate"]],
  ["max", SOON, "Aggressive", ["aggressive"]],
  [null, null, "Off", ["off"]],
  ["moderate", null, "Max", ["max", "10m"]],
  [null, null, "Max", ["max", "10m"]],
  ["moderate", null, "Moderate", null],
  ["low", SOON, "Low", null],
  ["max", SOON, "Max", null],
];
for (const [holds, ends, word, args] of CLICKED) {
  test(`a click on ${word} in the menu of the Scaler column closes it and runs ${args === null ? "nothing" : `level.ts with exactly ${args.join(" ")}`} while ${holds ?? "no known level"} holds${ends === null ? "" : " for a while"}`, async () => {
    const it = await setting(null);
    const before = it.open(); // As it was opened before the read that gives it its tick.
    it.timer.tick(context());
    await it.answer(holding(holds, ends));
    it.pick(word);
    assert.deepEqual(world.closed, ["o2"]);
    if (args === null) {
      it.clickLine(before, word);
      it.look();
      assert.deepEqual(it.sets(), []);
      return;
    }
    const sets = [["node", ["/home/herdr/mods/hive/level.ts", ...args]]];
    assert.deepEqual(it.sets(), sets);
    await it.endLast(DONE);
    it.look();
    assert.deepEqual(it.sets(), sets, "a pick is taken once");
  });
}

/** Each row is what hive rent shards is set to, as balance.ts has it, the word on the dropdown under Shards, and the lines of the menu that a click on it opens, with the tick. */
const SHARDS_MENUS: [what: string, set: Shards, word: string, lines: string[]][] = [
  ["it is auto", AUTO, "Auto", ["✓", "Auto", "Off", "4", "8", "16", "32"]],
  ["it is off", OFF, "Off", ["Auto", "✓", "Off", "4", "8", "16", "32"]],
  ["it is 8", forGood(8), "8", ["Auto", "Off", "4", "✓", "8", "16", "32"]],
  ["it is 8 for a while", { number: 8, ends: SOON }, "8", ["Auto", "Off", "4", "✓", "8", "16", "32"]],
  ["it is 2", forGood(2), "2", ["Auto", "Off", "✓", "2", "4", "8", "16", "32"]],
  ["it is 12", forGood(12), "12", ["Auto", "Off", "4", "8", "✓", "12", "16", "32"]],
  ["it can't be read", { problem: PROBLEM }, "–", ["Auto", "Off", "4", "8", "16", "32"]],
];
for (const [what, set, word, lines] of SHARDS_MENUS) {
  test(`a click on the dropdown under Shards, which says ${word}, opens a menu with ${lines.join(" ")} when ${what}`, async () => {
    const it = await setting("moderate", null, set);
    assert.equal(it.shardsShown(), word);
    const asked = world.asked.length;
    const { texts, ids } = drawn(it.openShards());
    const [{ props, ...dialog }, ...others] = world.overlays;
    const words = lines.filter((line) => line !== "✓");
    assert.deepEqual([dialog, props.part, others], [{ mod: "hive", kind: "dialog", width: 160, height: words.length === 6 ? 155 : 180 }, "shards-menu", []]);
    assert.deepEqual(texts.map(({ text }) => text), lines);
    assert.deepEqual(ids.get("shards-menu-lines").kids.map((line: any) => [line.elementId, takesClick(line)]), words.map((line) => [`shards-menu-${line.toLowerCase()}`, true]));
    assert.deepEqual([world.asked.length, world.closed], [asked, []], "it reads nothing, and nothing is picked yet");
  });
}

/** Each row is the level that holds, or null for none that can be read, when it ends, and the tooltip of the dropdown under Shards then. The level before an Off that ends holds again by itself, so its tooltip can't say that nothing is rented until you set another. */
const SHARDS_TIPS: [level: string | null, ends: number | null, tip: string | null][] = [
  ["off", null, "The level is off, so nothing is rented until you set another."],
  ["off", SOON, "The level is off until 22 Dec 16:02, so nothing is rented before that, unless you set another."],
  ["low", null, null],
  ["low", SOON, null],
  ["moderate", null, null],
  ["aggressive", null, null],
  ["max", SOON, null],
  [null, null, null],
];
for (const [level, ends, tip] of SHARDS_TIPS) {
  test(`the dropdown under Shards says the number, takes a click and ${tip === null ? "has no tooltip" : "says in its tooltip that nothing is rented"} while ${level ?? "no known level"} holds${ends === null ? "" : " for a while"}, also while a pick is saved`, async () => {
    const it = await setting(level, ends, forGood(8));
    assert.deepEqual([it.shardsShown(), isLit(it.shardsDropdown()), ...its(it.shardsDropdown(), "tip")], ["8", true, tip]);
    it.pickShards("16");
    assert.deepEqual([it.runs().length, isLit(it.shardsDropdown()), ...its(it.shardsDropdown(), "tip")], [1, false, tip]);
  });
}

/** Each row is what hive rent shards is set to, as balance.ts has it, the line of the menu that is clicked, and what rent-shards.ts is then given, or null when it isn't run. */
const PICKED: [what: string, set: Shards, word: string, args: string[] | null][] = [
  ["it is off", OFF, "4", ["4"]],
  ["it is 8", forGood(8), "16", ["16"]],
  ["it is 8", forGood(8), "32", ["32"]],
  ["it is 12 for a while", { number: 12, ends: SOON }, "8", ["8"]],
  ["it is 8", forGood(8), "Off", ["off"]],
  ["it can't be read", { problem: PROBLEM }, "Off", ["off"]],
  ["it can't be read", { problem: PROBLEM }, "8", ["8"]],
  ["it is off", OFF, "Auto", ["auto"]],
  ["it is auto", AUTO, "Off", ["off"]],
  ["it is auto", AUTO, "Auto", null],
  ["it is off", OFF, "Off", null],
  ["it is 8", forGood(8), "8", null],
  ["it is 12", forGood(12), "12", null],
  ["it is 8 for a while", { number: 8, ends: SOON }, "8", null],
];
for (const [what, set, word, args] of PICKED) {
  test(`a click on ${word} in the menu of the dropdown under Shards closes it and runs ${args === null ? "nothing" : `rent-shards.ts with exactly ${args.join(" ")}`} when ${what}`, async () => {
    const it = await setting("moderate", null, { problem: PROBLEM });
    const before = it.openShards(); // As it was opened before the read that gives it its tick.
    it.timer.tick(context());
    await it.answer(holding("moderate", null, { shards: set }));
    it.pickShards(word);
    assert.deepEqual(world.closed, ["o2"]);
    if (args === null) {
      if (drawn(before).ids.has(`shards-menu-${word.toLowerCase()}`)) it.clickLine(before, word, "shards-menu"); // It has none for 12.
      it.look();
      assert.deepEqual(it.runs(), []);
      return;
    }
    const runs = [["node", ["/home/herdr/mods/hive/rent-shards.ts", ...args]]];
    assert.deepEqual(it.runs(), runs);
    await it.endLast(DONE);
    it.look();
    assert.deepEqual(it.runs(), runs, "a pick is taken once");
  });
}

for (const [what, menu, word, part, kept] of [["a level", "open", "Low", "level-menu", "low"], ["a number of shards", "openShards", "8", "shards-menu", "8"]] as const) {
  test(`a pick of ${what} that Herdr kept from before the Test balance tile was made sets nothing`, async () => {
    const it = await setting();
    it.clickLine(it[menu](), word, part);
    const shared = { ...world.kept };
    assert.deepEqual(Object.values(shared), [kept]);
    const { answer, start } = await tile(shared);
    await answer(holding("moderate"));
    start.timers[1]!.tick(context());
    assert.deepEqual(world.asked, [["node", ["/home/herdr/mods/hive/balance.ts"]]]);
  });
}

test("the Test balance tile sets the level, and drops the number of shards, when it finds a pick of another level than it last read and one of a number at once", async () => {
  const it = await setting();
  const [levels, numbers] = [it.open(), it.openShards()];
  it.clickLine(numbers, "8", "shards-menu");
  it.clickLine(levels, "Low");
  it.look();
  const runs = [["node", ["/home/herdr/mods/hive/level.ts", "low"]]];
  assert.deepEqual(it.runs(), runs);
  await it.endLast(DONE);
  it.look();
  assert.deepEqual(it.runs(), runs);
});

/** Each row is the script that a pick runs, how it ended, and what the two dropdowns and their captions say once the tile has read again, when it finds low and 8 set. */
const ENDED: [script: "level.ts" | "rent-shards.ts", what: string, ended: object, caption: unknown[], shardsCaption: unknown[] | null][] = [
  ["level.ts", "worked", DONE, ["up to 7 rented", "dim", null, null], null],
  ["level.ts", "failed", REFUSED, [WHY, "ansi1", true, WHY], null],
  ["rent-shards.ts", "worked", DONE, ["up to 7 rented", "dim", null, null], null],
  ["rent-shards.ts", "failed", SHARDS_REFUSED, ["up to 7 rented", "dim", null, null], RED_SHARDS],
];
for (const [script, what, ended, caption, shardsCaption] of ENDED) {
  test(`both dropdowns of the Test balance tile and Spike are dimmed and take no click while ${script} runs, and the tile reads at once when it has ${what}`, async () => {
    const it = await setting();
    const [dropdowns, levels, numbers] = [[it.dropdown(), it.shardsDropdown()], it.open(), it.openShards()]; // As they were drawn before the pick.
    const lit = () => [it.dropdown(), it.spike(), it.shardsDropdown()].map(isLit);
    assert.deepEqual(lit(), [true, true, true]);
    const set = STARTS[script](it);
    assert.equal(set.notified, 1);
    assert.deepEqual(lit(), [false, false, false]);
    assert.deepEqual([it.shown(), it.shardsShown()], ["Moderate", "16"], "until the new ones are read");
    const opened = world.overlays.length;
    for (const dropdown of dropdowns) dropdown.click({}, context());
    assert.equal(world.overlays.length, opened);
    it.clickLine(levels, "Max");
    it.clickLine(numbers, "32", "shards-menu");
    it.look();
    assert.equal(it.runs().length, 1);

    const asked = world.asked.length;
    await it.endLast(ended);
    assert.deepEqual(world.asked.slice(asked), [["node", ["/home/herdr/mods/hive/balance.ts"]]], "with no tick of the timer");
    assert.equal(set.later.notified, 1, "it is drawn again, whatever the read then gives");
    assert.deepEqual(lit(), [true, true, true]);
    it.look();
    assert.equal(it.runs().length, 1, "a pick from while it ran is gone");
    await it.endLast(holding("low", null, { shards: forGood(8) }));
    assert.deepEqual([it.shown(), it.caption(), it.shardsShown(), it.shardsCaption()], ["Low", caption, "8", shardsCaption]);
  });
}

/** Each row is the script that runs, whether the old read began before the click that ran it, or else while it ran, and whether it ends before the new one. */
const OLD_READS = SCRIPTS.flatMap((script) => [[true, true], [true, false], [false, true], [false, false]].map(([isBefore, isOldFirst]) => [script, isBefore!, isOldFirst!] as const));
for (const [script, isBefore, isOldFirst] of OLD_READS) {
  test(`neither dropdown of the Test balance tile ever shows what a read gives that began ${isBefore ? "before the click that ran" : "during"} ${script}, when it ends ${isOldFirst ? "before" : "after"} the one that follows ${script}`, async () => {
    const it = await setting();
    const shown = () => [it.shown(), it.shardsShown()];
    const [old, now] = [holding("aggressive", null, { shards: forGood(32) }), holding("low", null, { shards: forGood(8) })];
    if (isBefore) it.timer.tick(context());
    STARTS[script](it);
    if (!isBefore) it.timer.tick(context());
    assert.deepEqual(world.asked.slice(1).map(([, [asked]]: [string, string[]]) => path.basename(asked!)), isBefore ? ["balance.ts", script] : [script, "balance.ts"]);
    if (isBefore) await it.endLast(DONE);
    else await it.answer(DONE);
    assert.equal(world.reads.length, 2, "the new one doesn't wait for the old one");
    if (isOldFirst) {
      await it.answer(old);
      assert.deepEqual(shown(), ["Moderate", "16"]);
      it.timer.tick(context());
      assert.equal(world.reads.length, 1, "the new one still goes on");
    }
    await it.endLast(now);
    if (!isOldFirst) await it.answer(old);
    assert.deepEqual(shown(), ["Low", "8"]);
    it.timer.tick(context());
    assert.equal(world.reads.length, 1, "it goes on reading");
  });
}

test("why the level wasn't set is the Scaler column's caption, in red and cut short, until the next set or the next read of the level but the one that follows at once", async () => {
  const it = await setting();
  const { reads } = it;
  const red = [WHY, "ansi1", true, WHY];
  it.pick("Low");
  await it.endLast(REFUSED);
  assert.deepEqual(it.caption(), red);
  await it.endLast(holding("moderate"));
  assert.deepEqual(it.caption(), red, "the read that follows at once leaves it there");
  assert.equal(await reads(holding("moderate")), 1, "it is drawn again, though the level is the same");
  assert.deepEqual(it.caption(), ["up to 7 rented", "dim", null, null]);

  it.pick("Low");
  await it.endLast(REFUSED);
  await it.endLast(holding("moderate"));
  for (const said of [holding(null), says(null), says({ problem: "EACCES: permission denied" }), holding(null)]) await reads(said);
  assert.deepEqual(it.caption(), red, "none of these read the level");
  it.pick("Low");
  assert.deepEqual(it.caption(), ["No level set", "dim", null, null], "the next set takes it away");
});

/** Each row is what hive rent shards is set to, as balance.ts has it, the word on the dropdown, and the caption under it before a pick fails, and again once why that failed is gone. */
const UNSAVED: [what: string, set: Shards, word: string, caption: unknown[] | null][] = [
  ["it is 12", forGood(12), "12", null],
  ["it is 12 for a while", { number: 12, ends: SOON }, "12", ["until 16:02", "dim", null, SOON_TIP]],
  ["it is off", OFF, "Off", null],
  ["it can't be read", { problem: PROBLEM }, "–", [PROBLEM, "ansi1", true, PROBLEM]],
];
for (const [what, set, word, caption] of UNSAVED) {
  test(`why a pick wasn't saved is the one caption under Shards, in red and cut short, over what held before, when ${what}, until the next pick`, async () => {
    const it = await setting("moderate", null, set);
    const said = () => [it.shardsShown(), it.shardsCaption()];
    assert.deepEqual(said(), [word, caption]);
    it.pickShards("16");
    assert.deepEqual(said(), [word, caption], "nothing has failed yet");
    await it.endLast(SHARDS_REFUSED);
    assert.deepEqual(said(), [word, RED_SHARDS]);
    await it.endLast(holding("moderate", null, { shards: set }));
    assert.deepEqual(said(), [word, RED_SHARDS], "the read that follows at once leaves it there");
    assert.deepEqual(it.caption(), USUAL, "it isn't under Spike");
    assert.deepEqual(its(it.see().ids.get("balance-shards-caption"), "high", "cut"), [14, true], "it is as low as any line of the column");
    it.pickShards("16");
    assert.deepEqual(said(), [word, caption], "the next pick takes it away");
  });
}

test("why a pick of a number of shards wasn't saved stays until the next read of that setting but the one that follows at once, whatever becomes of the level", async () => {
  const it = await setting("moderate", null, forGood(12));
  const fails = async () => {
    it.pickShards("16");
    await it.endLast(SHARDS_REFUSED);
    await it.endLast(holding("moderate", null, { shards: forGood(12) }));
    assert.deepEqual(it.shardsCaption(), RED_SHARDS);
  };
  await fails();
  assert.equal(await it.reads(holding("moderate", null, { shards: forGood(12) })), 1, "it is drawn again, though the setting is the same");
  assert.equal(it.shardsCaption(), null);

  await fails();
  const unread = holding("moderate", null, { shards: { problem: PROBLEM } });
  for (const said of [unread, says(null), says({ problem: "EACCES: permission denied" }), unread]) await it.reads(said);
  assert.deepEqual([it.shardsShown(), it.shardsCaption()], ["–", RED_SHARDS], "none of these read the setting");
  await it.reads(holding(null, null, { shards: forGood(12) }));
  assert.deepEqual([it.shardsCaption(), it.caption()], [null, ["No level set", "dim", null, null]], "a read with no level is one of the setting");
});

/** Each row is a script, how it ended, and the captions under Spike and under Shards that it then leaves, also once the tile has read again. */
const LEFT: [script: keyof typeof STARTS, what: string, ended: object, left: unknown[]][] = [
  ["level.ts", "failed", REFUSED, [[WHY, "ansi1", true, WHY], null]],
  ["spike.ts", "failed", SPIKE_REFUSED, [RED, null]],
  ["spike.ts", "worked", DONE, [SPIKED, null]],
  ["rent-shards.ts", "failed", SHARDS_REFUSED, [USUAL, RED_SHARDS]],
];
for (const [script, what, ended, left] of LEFT) {
  for (const next of SCRIPTS) {
    test(`the start of ${next} takes away what the Test balance tile says under both dropdowns once ${script} has ${what}`, async () => {
      const it = await setting();
      const captions = () => [it.caption(), it.shardsCaption()];
      STARTS[script](it);
      await it.endLast(ended);
      await it.endLast(holding("moderate"));
      assert.deepEqual(captions(), left);
      STARTS[next](it);
      assert.deepEqual(captions(), [USUAL, null]);
    });
  }
}

/** Each row is a script, how it ended without a word of hive's, and why the tile then says that nothing was done. */
const UNSAID = SCRIPTS.flatMap((script): [script: typeof script, what: string, ended: () => object, why: string][] => [
  [script, "is killed", () => ({ code: 137, stdout: "", stderr: "" }), "node ended with 137"],
  [script, "can't be started", () => Promise.reject(new Error("No such program: node")), "No such program: node"],
]);
for (const [script, what, ended, why] of UNSAID) {
  test(`the Test balance tile says why nothing was done, and can run it again, when ${script} ${what}`, async () => {
    const it = await setting();
    STARTS[script](it);
    await it.endLast(ended());
    assert.deepEqual(captionOf(it, script), [why, "ansi1", true, why]);
    STARTS[script](it);
    assert.equal(it.runs().length, 2);
  });
}

for (const level of ["low", "moderate", "aggressive"]) {
  test(`Spike under the Scaler dropdown is a button as wide as that while ${level} holds, and a click on it runs spike.ts with nothing more`, async () => {
    const it = await setting(level);
    const spike = it.spike();
    const looks = ["spans", "high", "corner", "edge", "fill", "textSize"];
    assert.deepEqual(its(spike, ...looks), [true, 24, 6, "input", "raised", 11]);
    assert.deepEqual(its(spike, ...looks), its(it.dropdown(), ...looks));
    assert.deepEqual(its(spike, "medium", "color", "tip"), [true, "foreground", null]);
    const [face, ...beside] = spike.kids;
    assert.deepEqual([its(face, "spans", "centred"), face.kids, beside], [[true, true], ["Spike"], []], "its label is in the middle, and the hover is over all of it");
    assert.equal(isLit(spike), true);
    assert.deepEqual(it.spikes(), []);
    it.clickSpike();
    assert.deepEqual(it.spikes(), [["node", ["/home/herdr/mods/hive/spike.ts"]]]);
    assert.deepEqual(it.sets(), [], "the level stays");
  });
}

/** Each row is how spike.ts ended, and the caption then. */
for (const [what, ended, caption] of [["worked", DONE, SPIKED], ["was refused", SPIKE_REFUSED, RED]] as const) {
  test(`Spike is busy and neither it nor either dropdown takes a click while spike.ts runs, and the tile reads at once when it ${what}`, async () => {
    const it = await setting();
    const [spike, dropdowns, levels, numbers] = [it.spike(), [it.dropdown(), it.shardsDropdown()], it.open(), it.openShards()]; // As they were drawn before the click.
    const click = it.clickSpike();
    assert.equal(click.notified, 1);
    const busy = it.spike();
    const [square, label, ...more] = busy.kids[0].kids;
    assert.deepEqual([its(square, "side", "fill", "alpha"), label, more], [[6, "accent", 1], "Spiking…", []]);
    assert.deepEqual([its(busy, "click", "pointer", "alpha", "color", "tip", "spans", "textSize"), its(busy.kids[0], "hovered", "spans", "centred")], [[null, null, null, "muted", null, true, 11], [null, true, true]]);
    assert.deepEqual([it.dropdown(), it.shardsDropdown()].map(isLit), [false, false]);
    assert.deepEqual(it.caption(), USUAL);

    const opened = world.overlays.length;
    for (const dropdown of dropdowns) dropdown.click({}, context());
    assert.equal(world.overlays.length, opened);
    assert.equal(it.clickSpike(spike).notified, 0);
    it.clickLine(levels, "Low");
    it.look();
    it.clickLine(numbers, "8", "shards-menu");
    it.look();
    assert.deepEqual([it.spikes().length, it.runs().length], [1, 1]);

    const asked = world.asked.length;
    await it.endLast(ended);
    assert.deepEqual(world.asked.slice(asked), [["node", ["/home/herdr/mods/hive/balance.ts"]]], "with no tick of the timer");
    assert.equal(click.later.notified, 1, "it is drawn again, whatever the read then gives");
    assert.deepEqual([...[it.spike(), it.dropdown(), it.shardsDropdown()].map(isLit), it.caption()], [true, true, true, caption]);
    it.look();
    assert.equal(it.runs().length, 1, "a pick from while it ran is gone");
  });
}

for (const script of ["level.ts", "rent-shards.ts"] as const) {
  test(`Spike is dimmed and takes no click while ${script} runs, and says nothing of it`, async () => {
    const it = await setting();
    const before = it.spike();
    STARTS[script](it);
    assert.deepEqual([isLit(it.spike()), textOf(it.spike()), ...its(it.spike(), "tip")], [false, "Spike", null]);
    assert.equal(it.clickSpike(before).notified, 0);
    assert.deepEqual(it.spikes(), []);
    await it.endLast(DONE);
    assert.equal(isLit(it.spike()), true);
  });
}

/** Each row is a level at which a spike is of no use, or null for none that can be read, when it ends, what the tooltip of Spike says, and how many machines are rented at most there, or null when that can't be told. */
const USELESS: [level: string | null, ends: number | null, tip: string, most?: number | null][] = [
  ["off", null, "Off gives each machine back at once. Set a level first."],
  ["max", SOON, "Max holds 7 machines already."],
  ["max", SOON, "Max holds 1 machine already.", 1],
  ["max", SOON, "Max holds – machines already.", null],
  [null, null, "The level can't be read."],
];
for (const [level, ends, tip, most] of USELESS) {
  test(`Spike is dimmed, takes no click and says "${tip}" while ${level ?? "no known level"} holds`, async () => {
    const it = await setting("low");
    const before = it.spike(); // As it was drawn while it took a click.
    await it.reads(holding(level, ends, { most }));
    assert.deepEqual([isLit(it.spike()), textOf(it.spike()), ...its(it.spike(), "tip")], [false, "Spike", tip]);
    assert.equal(it.clickSpike(before).notified, 0);
    assert.deepEqual(it.spikes(), []);
    assert.equal(isLit(it.dropdown()), true, "a level can be set");
  });

  test(`Spike stays busy, with no "${tip}", when a read that ends while spike.ts runs has ${level ?? "no known level"}`, async () => {
    const it = await setting("low");
    it.clickSpike();
    await it.reads(holding(level, ends, { most }));
    assert.deepEqual([it.shown(), textOf(it.spike()), ...its(it.spike(), "tip", "click", "alpha")], [FACES.find(([one]) => one === level)![2], "Spiking…", null, null, null]);
  });
}

for (const [max, said] of [[1, "1"], [null, "–"]] as const) {
  test(`the caption of the Scaler column says "Spiked to ${said}" once a spike worked while max ${max === null ? "has a most that can't be told" : `rents ${max} at most`}, and the newer one that the read after it has`, async () => {
    const it = await setting();
    await it.reads(holding("moderate", null, { max }));
    it.clickSpike();
    await it.endLast(DONE);
    assert.deepEqual(it.caption(), [`Spiked to ${said}`, "dim", null, null]);
    await it.endLast(holding("moderate", null, { max: 20 }));
    assert.deepEqual(it.caption(), ["Spiked to 20", "dim", null, null]);
  });
}

test("the caption of the Scaler column says that a spike worked until the next read but the one that follows at once, the next spike or the next level that is set", async () => {
  const it = await setting();
  const works = async () => {
    it.clickSpike();
    await it.endLast(DONE);
    assert.deepEqual(it.caption(), SPIKED);
    await it.endLast(holding("moderate"));
    assert.deepEqual(it.caption(), SPIKED, "the read that follows at once leaves it there");
  };
  await works();
  assert.equal(await it.reads(holding("moderate")), 1, "it is drawn again, though the level is the same");
  assert.deepEqual(it.caption(), USUAL);
  await works();
  const lit = it.spike();
  it.clickSpike();
  assert.deepEqual(it.caption(), USUAL, "the next spike takes it away");
  await it.reads(holding("moderate"));
  assert.equal(textOf(it.spike()), "Spiking…", "a read that ends meanwhile leaves it busy");
  assert.equal(it.clickSpike(lit).notified, 0);
  await it.answer(DONE);
  assert.deepEqual(it.caption(), SPIKED);
  await it.endLast(holding("moderate"));
  it.pick("Low");
  assert.deepEqual(it.caption(), USUAL, "the next set takes it away");
  await it.endLast(REFUSED);
  await it.endLast(holding("moderate"));
  await works();
  await it.reads(holding(null));
  assert.deepEqual(it.caption(), ["No level set", "dim", null, null], "also a read with no level");
});

test("why a spike was refused is the Scaler column's caption, in red and cut short, until the next spike, the next set or the next read of the level but the one that follows at once", async () => {
  const it = await setting();
  const isRefused = async () => {
    it.clickSpike();
    assert.deepEqual(it.caption(), USUAL, "a new spike takes the last reason away");
    await it.endLast(SPIKE_REFUSED);
    assert.deepEqual(it.caption(), RED);
    await it.endLast(holding("moderate"));
    assert.deepEqual(it.caption(), RED, "the read that follows at once leaves it there");
  };
  await isRefused();
  await isRefused();
  assert.equal(await it.reads(holding("moderate")), 1, "it is drawn again, though the level is the same");
  assert.deepEqual(it.caption(), USUAL);

  await isRefused();
  it.pick("Low");
  assert.deepEqual(it.caption(), USUAL, "the next set takes it away");
  await it.endLast(REFUSED);
  await it.endLast(holding("moderate"));
  assert.deepEqual(it.caption(), [WHY, "ansi1", true, WHY]);

  await isRefused(); // Which takes away why the set failed, too.
  for (const said of [holding(null), says(null), says({ problem: "EACCES: permission denied" }), holding(null)]) await it.reads(said);
  assert.deepEqual(it.caption(), RED, "none of these read the level");
  await it.reads(holding("moderate"));
  assert.deepEqual(it.caption(), USUAL);
});

test("the square before Spiking… blinks while spike.ts runs and the tile can be seen, and nothing is drawn again for it else", async () => {
  const it = await setting();
  /** How often the timer has the tile drawn again. */
  const blink = () => {
    const cx = context();
    it.start.timers[2]!.tick(cx);
    return cx.notified;
  };
  /** The same, and how strong the square is then. */
  const blinks = () => [blink(), it.spike().kids[0].kids[0].alpha];
  assert.equal(blink(), 0);
  it.clickSpike();
  assert.deepEqual([blinks(), blinks(), blinks()], [[1, 0.25], [1, 1], [1, 0.25]]);
  world.visible = false;
  assert.equal(blink(), 0, "the window is hidden");
  world.visible = true;
  const compute = layoutOf();
  const find = (node: any): any => (node.id === "v3-views" ? node : (node.children ?? []).map(find).find(Boolean));
  find(compute).active = "v3-compute";
  world.layout = compute;
  assert.equal(blink(), 0, "another view shows");
  world.layout = layoutOf();
  assert.deepEqual(blinks(), [1, 1]);
  await it.endLast(DONE);
  assert.equal(blink(), 0);
  it.pick("Low");
  assert.equal(blink(), 0, "nor while a level is set");
});

/** A moment 2 hours from now, and one an hour ago, as the file has them. */
const [LATER, OVER] = [2, -1].map((hours) => new Date(Date.now() + hours * 60 * 60_000)) as [Date, Date];
const UNTIL = `until ${[LATER.getHours(), LATER.getMinutes()].map((part) => String(part).padStart(2, "0")).join(":")}`;
const forever = (level: keyof typeof LEVELS) => ({ level, most: LEVELS[level].most, ends: null });
const BAD_FIGURES = '{"low":{"wait":61}}';
/** What hive rent shards says when its file can't be read, as with a folder in its place, and when it can't be understood. */
const UNREAD = "What hive rent shards is set to can't be read from ~/.hive/dispatcher/rent-shards: EISDIR: illegal operation on a directory, read";
const UNKNOWN = "~/.hive/dispatcher/rent-shards can't be understood, since it isn't as hive rent shards saves it. Set it again with hive rent shards auto, off or a number.";
/** The text of the dispatcher's file rent-shards, or null for none, or a folder in its place, what balance.ts prints of it, and what the tile then says of it, as `shards` gives that. */
type SetShards = [text: string | null | "a folder", prints: object, number: string, caption: unknown[] | null];
const NEVER_SET: SetShards = [null, { number: "auto", ends: null }, "Auto", null];
/** Each row is the text of the dispatcher's file rent-level, or null for none, or a folder in its place, what balance.ts prints of it, and the level that the dropdown then says, with its caption. The row can go on with the text of the file of the figures that are set, or a folder in its place, how many machines balance.ts prints that are rented at most at max, or null when that can't be told, and what hive rent shards is set to, which is nothing yet in a row that doesn't say. */
const FILES: [what: string, text: string | null | "a folder", level: object | null, shown: string, caption: string, figures?: string, max?: number | null, set?: SetShards][] = [
  ["there is no file", null, forever("off"), "Off", `up to ${LEVELS.off.most} rented`],
  ...(["off", "low", "moderate", "aggressive"] as const).map((level, i): [string, string, object, string, string] => [`${level} has no end`, `${level}\n`, forever(level), CHOICES[i]!, `up to ${LEVELS[level].most} rented`]),
  ["low holds for a while", `low ${LATER.toISOString()}\nmoderate\n`, { level: "low", most: LEVELS.low.most, ends: LATER.getTime() }, "Low", UNTIL],
  ["the time of low is over", `low ${OVER.toISOString()}\nmoderate\n`, forever("moderate"), "Moderate", `up to ${LEVELS.moderate.most} rented`],
  ["max holds", `max ${LATER.toISOString()}\nlow\n`, { level: "max", most: LEVELS.max.most, ends: LATER.getTime() }, "Max", UNTIL],
  ["the file has no level that hive knows", "fast\n", null, "–", "No level set"],
  ["the file can't be read", "a folder", null, "–", "No level set"],
  ["10 are set for low and 20 for max", "low\n", { level: "low", most: 10, ends: null }, "Low", "up to 10 rented", '{"low":{"most":10},"max":{"most":20}}', 20],
  ["max holds and 10 are set for it", `max ${LATER.toISOString()}\nlow\n`, { level: "max", most: 10, ends: LATER.getTime() }, "Max", UNTIL, '{"low":{"most":9},"max":{"most":10}}', 10],
  ["20 are set for max and the file has no level that hive knows", "fast\n", null, "–", "No level set", '{"max":{"most":20}}', 20],
  ["low has no end and a figure that is set isn't allowed", "low\n", { level: "low", most: null, ends: null }, "Low", "up to – rented", BAD_FIGURES, null],
  ["low has no end and the file of the figures can't be read", "low\n", { level: "low", most: null, ends: null }, "Low", "up to – rented", "a folder", null],
  ["off has no end and a figure that is set isn't allowed", "off\n", forever("off"), "Off", "up to 0 rented", BAD_FIGURES, null],
  ...([
    ["hive rent shards is auto", ["auto\n", { number: "auto", ends: null }, "Auto", null]],
    ["hive rent shards is off", ["off\n", { number: "off", ends: null }, "Off", null]],
    ["hive rent shards is 8", ["8\n", { number: 8, ends: null }, "8", null]],
    ["hive rent shards is 12 over 10 minutes", ["12 over 10m\n", { number: 12, ends: null }, "12", null]],
    ["hive rent shards is 12 for a while, and then 8", [`12 until ${LATER.toISOString()}\n8\n`, { number: 12, ends: LATER.getTime() }, "12", [UNTIL, "dim", null, `until ${momentOf(LATER.getTime())}`]]],
    ["the time of 12 for hive rent shards is over, and 8 holds again", [`12 until ${OVER.toISOString()}\n8\n`, { number: 8, ends: null }, "8", null]],
    ["the file of hive rent shards can't be understood", ["soon\n", { problem: UNKNOWN }, "–", [UNKNOWN, "ansi1", true, UNKNOWN]]],
    ["the file of hive rent shards can't be read", ["a folder", { problem: UNREAD }, "–", [UNREAD, "ansi1", true, UNREAD]]],
  ] as [string, SetShards][]).map(([what, set]): (typeof FILES)[number] => [`low has no end and ${what}`, "low\n", forever("low"), "Low", `up to ${LEVELS.low.most} rented`, undefined, undefined, set]),
  ["hive rent shards is 8 and the file has no level that hive knows", "fast\n", null, "–", "No level set", undefined, undefined, ["8\n", { number: 8, ends: null }, "8", null]],
];
for (const [what, text, level, shown, caption, figures, max = 32, [setting, prints, number, under] = NEVER_SET] of FILES) {
  test(`balance.ts prints the level and what hive rent shards is set to with the chart, and the tile says "${caption.replace(UNTIL, "until <HH:MM>")}" and "Shards ${number}", when ${what}`, async (t) => {
    const said = await printed(t, (file) => {
      writeFileSync(file, `${JSON.stringify({ time: new Date().toISOString(), own: 2, rented: 1, running: 3, waiting: 0 })}\n`);
      if (text === "a folder") mkdirSync(dispatcherFile("rent-level"));
      else if (text !== null) writeFileSync(dispatcherFile("rent-level"), text);
      if (figures === "a folder") mkdirSync(dispatcherFile("rent-figures.json"));
      else if (figures !== undefined) writeFileSync(dispatcherFile("rent-figures.json"), figures);
      if (setting === "a folder") mkdirSync(dispatcherFile("rent-shards"));
      else if (setting !== null) writeFileSync(dispatcherFile("rent-shards"), setting);
    });
    assert.deepEqual([said.level, said.max, said.shards], [level, max, prints]);
    assert.deepEqual(byView((view) => said[view]?.bars.length), byView((view) => VIEWS[view].bars), "the charts are there");

    const { see, answer } = await tile();
    await answer(says(said));
    const { ids } = see();
    assert.deepEqual(scaler(ids), { word: "Scaler", level: shown, caption });
    assert.deepEqual(shards(ids), { number, caption: under });
    assert.equal(ids.get("balance-places").kids.length, 120, "the chart is drawn");
  });
}

/** What hive rent shards says of a number at the level low, and of auto and off, with no dispatcher running. */
const onNow = (number: number, over: string) => `A run of all the tests goes as ${number} shards when it took longer than ${over} before or hive has counted no run of it that passed, and the dispatcher rents a machine for each shard that has none, up to the level's most.\nNo dispatcher is running, so this counts once one runs.\n`;
const SAID_AUTO = "hive rent shards is auto, so a run goes as shards by how long its tests took and how many machines could take it.\nNo dispatcher is running, so this counts once one runs.\n";
const SAID_OFF = "hive rent shards is off, so no run is split into shards.\nNo dispatcher is running, so this counts once one runs.\n";
const UNSAVABLE = "What hive rent shards is to be set to can't be saved to ~/.hive/dispatcher/rent-shards: EISDIR: illegal operation on a directory, rename '~/.hive/dispatcher/rent-shards.new' -> '~/.hive/dispatcher/rent-shards'\n";
const NOT_ALLOWED = "hive rent shards takes a whole number from 2 to 32, auto or off, as in hive rent shards 8.\n";
const ONE_WORD = "Give a number of shards, auto or off, as in 8.\n";
/** Each row is the text of the dispatcher's file rent-shards, or null for none, or a folder in its place, what rent-shards.ts is given, that file then, and what it says: on stdout, or on stderr where it `fails`. */
const SAVED: [what: string, before: string | null, args: string[], after: string, says: string, fails?: "fails"][] = [
  ["with no file", null, ["8"], "8\n", onNow(8, "5 minutes")],
  ["over a number for longer runs, whose time it keeps", "8 over 10m\n", ["16"], "16 over 10m\n", onNow(16, "10 minutes")],
  ["over a number for a while, whose time it keeps, from now on", `12 over 2m until ${LATER.toISOString()}\n8 over 10m\n`, ["16"], "16 over 2m\n", onNow(16, "2 minutes")],
  ["over a number for a while that is over, with the time of the one that holds", `12 over 2m until ${OVER.toISOString()}\n8 over 10m\n`, ["16"], "16 over 10m\n", onNow(16, "10 minutes")],
  ["over a number for longer runs", "8 over 10m\n", ["auto"], "auto\n", SAID_AUTO],
  ["over a number for longer runs", "8 over 10m\n", ["off"], "off\n", SAID_OFF],
  ["over a number for a while, from now on", `12 until ${LATER.toISOString()}\n8\n`, ["off"], "off\n", SAID_OFF],
  ["over off, which has no time", "off\n", ["4"], "4\n", onNow(4, "5 minutes")],
  ["over a file that can't be understood", "soon\n", ["32"], "32\n", onNow(32, "5 minutes")],
  ["over a file that can't be understood", "soon\n", ["off"], "off\n", SAID_OFF],
  ["when it can't be saved", "a folder", ["16"], "a folder", UNSAVABLE, "fails"],
  ["that isn't allowed", "8 over 10m\n", ["33"], "8 over 10m\n", NOT_ALLOWED, "fails"],
  ["with no word", "8\n", [], "8\n", ONE_WORD, "fails"],
  ["with more than one word", "8\n", ["16", "10m"], "8\n", ONE_WORD, "fails"],
];
for (const [what, before, args, after, says, fails] of SAVED) {
  test(`rent-shards.ts ${fails ? "refuses" : "saves"} ${JSON.stringify(args)} ${what}, and says ${fails ? "why" : "what holds then, as hive rent shards does"}`, async (t) => {
    const ended = await ran(t, () => {
      writeFileSync(dispatcherFile("rent-level"), "low\n");
      if (before === "a folder") mkdirSync(dispatcherFile("rent-shards"));
      else if (before !== null) writeFileSync(dispatcherFile("rent-shards"), before);
    }, "rent-shards.ts", ...args);
    assert.deepEqual(ended, fails ? { code: 1, stdout: "", stderr: says } : { code: 0, stdout: says, stderr: "" });
    const file = dispatcherFile("rent-shards");
    assert.equal(statSync(file).isDirectory() ? "a folder" : readFileSync(file, "utf8"), after);
  });
}

/** How wide the tile can be. Shards is under the Scaler column at each of these. */
const WIDTHS = [480, 440, 439, 300];
/** Each row is what hive rent shards is set to, as balance.ts prints it, and what the tile says of it, as `shards` gives that. */
const SETTINGS: [what: string, prints: object, number: string, caption: unknown[] | null][] = [
  ["it is auto", { number: "auto", ends: null }, "Auto", null],
  ["it is off", { number: "off", ends: null }, "Off", null],
  ["it is 12 for a while", { number: 12, ends: SOON }, "12", ["until 16:02", "dim", null, SOON_TIP]],
  ["it can't be read", { problem: UNREAD }, "–", [UNREAD, "ansi1", true, UNREAD]],
];
for (const width of WIDTHS) {
  for (const [what, prints, number, caption] of SETTINGS) {
    test(`the Test balance tile says what hive rent shards is set to on a dropdown under the Scaler column, with neither the level nor the number cut, when it is ${width} wide and ${what}`, async () => {
      const it = await tile();
      await it.answer(says({ ...SAID, level: { level: "aggressive", most: 32, ends: null }, shards: prints }));
      const { ids } = it.seeAt(width);
      assert.deepEqual([scaler(ids), shards(ids)], [{ word: "Scaler", level: "Aggressive", caption: "up to 32 rented" }, { number, caption }]);

      const named = (el: any) => el.kids.map((kid: any) => kid.elementId);
      const [row, side, column, block] = ["body", "side", "scaler", "shards"].map((end) => ids.get(`balance-${end}`));
      assert.deepEqual(its(row, "stacked", "apart"), ["across", 12]);
      assert.deepEqual(its(ids.get("balance-chart"), "grows", "leastWide", "fixed"), [true, 0, null], "the chart takes the room that is left");
      assert.deepEqual(its(column, "stacked", "wide", "fixed", "apart"), ["down", 110, true, 4]);
      assert.deepEqual(its(block, "stacked", "wide", "fixed", "apart"), ["down", 110, true, 4]);
      const [over, dropdown, spike, under] = column.kids;
      const highs = (...els: any[]) => els.flatMap((el) => its(el, "high"));
      const shown = ids.get("balance-shards-number");
      const last = caption === null ? [] : [ids.get("balance-shards-caption")];
      assert.deepEqual([named(row), named(side)], [["balance-chart", "balance-side"], ["balance-scaler", "balance-shards"]]);
      assert.deepEqual(its(side, "stacked", "fixed", "apart"), ["down", true, 4]);
      const [line, ...below] = block.kids;
      const [word, end, ...others] = line.kids;
      assert.deepEqual([textOf(word), end === shown, others.length, below.length], ["Shards", true, 0, last.length]);
      assert.deepEqual([its(line, "stacked", "middled", "spans"), its(word, "grows")], [["across", true, true], [true]], "the dropdown is at the right end");
      const all = highs(over, dropdown, spike, under, line, ...last);
      assert.deepEqual(all, [14, 24, 24, 14, 24, ...last.map(() => 14)]);
      const [marks, times] = ["marks", "times"].map((end) => ids.get(`balance-${end}`).high);
      const chart = ids.get("balance-chart").padTop + marks + 4 + times;
      assert.ok(all.reduce((sum, high) => sum + high, 0) + 4 * (all.length - 1) <= chart, "it is no higher than the chart, so the key stays in the tile");

      const [level, set] = [dropdown, shown].map((control) => control.kids[0].kids[0]);
      assert.deepEqual([level, set].flatMap((word) => [textOf(word), ...its(word, "cut")]), ["Aggressive", null, number, null]);
      assert.deepEqual([isLit(dropdown), isLit(shown), takesClick(block)], [true, true, false]);
      // It has 30 for the word, of which "Auto" is the widest: 68 less its edges, the room at both sides, the gap and the chevron.
      assert.deepEqual(its(shown, "wide", "high", "fixed", "edgeWide", "textSize", "color"), [68, 24, true, 1, 11, "foreground"]);
      const [face, ...beside] = shown.kids;
      const [, chevron, ...more] = face.kids;
      assert.deepEqual([beside, more], [[], []]);
      assert.deepEqual([its(face, "spans", "padAcross", "apart"), its(set, "grows", "medium"), its(chevron, "file", "side", "fixed")], [[true, 10, 6], [true, true], ["mods/hive/chevron.svg", 10, true]]);
      const looks = ["high", "corner", "edge", "fill", "textSize"];
      assert.deepEqual(its(shown, ...looks), its(dropdown, ...looks), "it has the look of the other dropdown");
    });
  }
}

/** Where the times of a chart with five of them stand, but for the first and the last: their middles are at 25%, 50% and 75%. */
const QUARTERS: [left: string, wide: string][] = [["12.5%", "25%"], ["37.5%", "25%"], ["62.5%", "25%"]];
/** Each row is a view, and where its times between the first and the last stand, and how wide each is, to a hundredth. Those of the 30 minutes have their middles at a third and two thirds. */
const PLACED: [view: View, between: [left: string, wide: string][]][] = [["30m", [["16.67%", "33.33%"], ["50%", "33.33%"]]], ["1h", QUARTERS], ["2h", QUARTERS], ["8h", QUARTERS]];
for (const [view, between] of PLACED) {
  test(`the Test balance tile has each time where its bar starts, and the design's room between the figures and the chart, when ${view} shows`, async (t) => {
    const { see, answer, show } = await tile();
    show(t, view);
    await answer(says(SAID));
    const { ids } = see();
    const rounded = (place: unknown) => (typeof place === "string" ? `${Number(Number.parseFloat(place).toFixed(2))}%` : place);
    const times = ids.get("balance-times").kids.map((time: any) => its(time, "atLeft", "wide", "centred", "atRight").map(rounded));
    assert.deepEqual({ times, room: [...its(ids.get("balance"), "apart"), ...its(ids.get("balance-chart"), "padTop")] }, {
      // The first is at the left edge, and the last ends at the right one.
      times: [[0, null, null, null], ...between.map((place) => [...place, true, null]), [null, null, null, 0]],
      room: [8, 8],
    });
  });
}

for (const view of EVERY) test(`the Test balance tile has a key in one line under the chart, with a square in the colour of each part of a bar, in their order from the middle up, when ${view} shows`, async (t) => {
  const { see, answer, show } = await tile();
  show(t, view);
  await answer(says(SAID));
  const { ids } = see();
  assert.deepEqual(ids.get("balance").kids.map((kid: any) => kid.elementId), ["balance-head", "balance-body", "balance-key"]);
  const key = ids.get("balance-key");
  assert.deepEqual(its(key, "stacked", "wraps", "fixed", "high", "textSize", "apart"), ["across", null, true, 14, 9, 13]);
  assert.deepEqual(key.kids.map((entry: any) => {
    const [square, words, ...more] = entry.kids;
    return [words, ...its(square, "fill", "side", "corner", "alpha"), ...its(entry, "stacked", "middled", "apart"), more];
  }), KEY.map(([words, color]) => [words, color, 7, null, null, "across", true, 4, []]));
});

for (const view of EVERY) test(`the Test balance tile's bars go up for the machines that are up, with the shards first, then the other runs, and on them your own idle ones and the rented idle ones, and down for runs that wait, also beside idle machines, fill the chart's width, and each says its figures under the pointer, when ${view} shows`, async (t) => {
  const { see, answer, show } = await tile();
  show(t, view);
  await answer(says(SAID));
  const { ids } = see();
  /** Which way each bar with something in it goes, and its parts from the middle on: how high each is, its colour, and what it leaves free below and above that, so that the line at zero shows and the parts don't touch. */
  const parts = (id: string) => ids.get(id).kids.map((bar: any) => (bar.kids.length === 0 ? null : [bar.stacked, ...bar.kids.map((part: any) => [part.high, part.kids[0]?.fill, ...its(part, "padBottom", "padTop")])]));
  const none = Array.from({ length: VIEWS[view].bars - 4 }, () => null);
  const someRentedIdle = ["up", ["25%", "#5fafff", 1, null], ["25%", "accent", 1, null], ["50%", "#ffd787", 1, null]];
  const allIn = (color: string) => ["up", ["100%", color, 1, null]];
  assert.deepEqual(parts("balance-up"), [...none, someRentedIdle, allIn("#5fafff"), allIn("accent"),["up", ["25%", "accent", 1, null], ["50%", "dim", 1, null], ["25%", "#ffd787", 1, null]]], "from the middle up");
  assert.deepEqual(parts("balance-down"), [...none, ["down", ["25%", "blocked", null, 1]], ["down", ["50%", "blocked", null, 1]], null, null], "from the middle down");
  assert.equal(ids.get("balance-up").kids.at(-1).kids[0].kids[0].leastHigh, 1, "a part that is lower than what it leaves free still shows");
  assert.deepEqual(["balance-up", "balance-down"].map((id) => [ids.get(id).atTop, ids.get(id).high]), [[0, "50%"], ["50%", "50%"]]);

  const lines = ids.get("balance-lines").kids.map((line: any) => [line.atTop, line.fill]);
  assert.deepEqual(lines, [["0%", "border"], ["25%", "border"], ["50%", "input"], ["75%", "border"], ["100%", "border"]]);
  assert.deepEqual(ids.get("balance-marks").kids.map((mark: any) => mark.atTop), ["0%", "25%", "50%", "75%", "100%"]);

  const places = ids.get("balance-places").kids.map((place: any) => ("tip" in place ? [place.tip, place.high, place.hovered({ bg: (color: string) => color })] : null));
  assert.deepEqual(places, [...none.map(() => null), ...TIPS[view].map((tip) => [tip, "100%", "hover"])], "the whole height takes the pointer, also at zero, and nothing where there is no line");

  /** The different widths that the children of that row have: whether each grows, from how wide on, and its own width, if it has one. */
  const widths = (id: string) => [...new Set(ids.get(id).kids.map((kid: any) => JSON.stringify(its(kid, "grows", "leastWide", "wide"))))];
  const share = [JSON.stringify([true, 0, null])];
  assert.deepEqual({ up: widths("balance-up"), down: widths("balance-down"), places: widths("balance-places") }, { up: share, down: share, places: share }, "each bar has the same share of the width, also one with no line");
  assert.deepEqual([...["balance-up", "balance-down", "balance-times"].map((id) => ids.get(id).spans), ids.get("balance-places").whole], [true, true, true, true], "the bars fill the chart's width, which is that of the times");
});

test("the Test balance tile reads as it starts and once a minute, one read at a time", async () => {
  const { see, answer, start, timer } = await tile();
  const tick = () => timer.tick(context());
  assert.deepEqual(start.timers.map(({ ms }: { ms: number }) => ms), [60_000, 300, 440], "the second looks for a pick and the third is for the square of Spike, and neither reads");
  see();
  tick();
  assert.deepEqual(world.asked, [["node", ["/home/herdr/mods/hive/balance.ts"]]], "one read at a time");
  await answer(says(SAID));
  assert.equal(start.later.notified, 1);
  see();
  assert.equal(world.asked.length, 1, "it only draws again");
  tick();
  assert.equal(world.asked.length, 2);
});

test("the Test balance tile is drawn again only when what it read has changed", async () => {
  const { answer, timer } = await tile();
  await answer(says(SAID));
  const cx = context();
  timer.tick(cx);
  await answer(says(SAID));
  assert.equal(cx.later.notified, 0);
  timer.tick(cx);
  await answer(says(null));
  assert.equal(cx.later.notified, 1);

  const other = await tile();
  await other.answer(says(null));
  assert.equal(other.start.later.notified, 1, "it said Looking… until then");
});
