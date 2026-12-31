// Starts hive: none
// The Test balance tile of hive-v3: what balance.ts prints of the lines and the rent
// level that the dispatcher keeps, and of three figures of that level, what the tile
// draws of that in each of its views and at each width, how its switch picks a view,
// when it reads, and how a pick from the dropdown in its Scaler column sets the level.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { isDeepStrictEqual, promisify } from "node:util";
import { balanceChart } from "../../herdr/mods/hive/balance-chart.js";
import { plain } from "../../src/plain.ts";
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

/** What balance.ts prints, with ~ for the home folder that it runs in, which is the test's own, in which `fill`, which is given the file of the dispatcher's lines, has put what the dispatcher keeps. The folder's name has a control character, so one that is printed as it is keeps its ~ away. */
async function printed(t: TestContext, fill: (file: string) => void) {
  const home = mkdtempSync(path.join(tmpdir(), "hive-\u001bhome-"));
  t.after(() => rmSync(home, { recursive: true }));
  setEnv(t, "HOME", home);
  mkdirSync(path.dirname(dispatcherFile("load.jsonl")), { recursive: true });
  fill(dispatcherFile("load.jsonl"));
  const { stdout } = await promisify(execFile)(process.execPath, [path.join(ROOT, "herdr/mods/hive/balance.ts")], { timeout: 60_000, killSignal: "SIGKILL" });
  return JSON.parse(stdout.replaceAll(plain(home), "~"));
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
    const level = { level: "off", ends: null, most: "0", idle: "at once", shards: "Auto" }; // As for a hive that never had a level set.
    const either = [before, Date.now()].map((now) => ({ ...byView((view) => balanceChart(lines, now, view)), level })); // Another minute may have begun meanwhile.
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
/** What balance.ts prints: the chart of each view, whose bars, times, mean, waiting time and share of shards differ, and the level with its figures. */
const SAID = {
  "30m": { bars: barsOf(26, TIPS["30m"]), marks: MARKS, times: ["13:21", "13:31", "13:41", "now"], rented: 1, mean: "1.2", waited: 7, inShards: 100 as number | null },
  "1h": { bars: barsOf(56, TIPS["1h"]), marks: MARKS, times: ["12:51", "13:06", "13:21", "13:36", "now"], rented: 1, mean: "1.1", waited: 9, inShards: 0 },
  "2h": { bars: barsOf(116, TIPS["2h"]), marks: MARKS, times: ["11:51", "12:21", "12:51", "13:21", "now"], rented: 1, mean: "0.9", waited: 12, inShards: 31 },
  "8h": { bars: barsOf(92, TIPS["8h"]), marks: MARKS, times: ["06:05", "08:05", "10:05", "12:05", "now"], rented: 1, mean: "0.6", waited: 135, inShards: 8 },
  level: { level: "moderate", ends: null as number | null, most: "8", idle: "1 min", shards: "16" },
};
/** The switch's texts while that view shows, each with its colour. */
const switchOf = (view: View): [text: string, color: string][] => EVERY.map((each) => [VIEWS[each].word, each === view ? "background" : "muted"]);
/** The Scaler column's texts while SAID's level holds, which has no end, and those of the lines under it, each with its colour. */
const SCALER: [text: string, color: string][] = [["Scaler", "muted"], ["Moderate", "foreground"], ["Most", "muted"], ["8", "foreground"], ["Idle for", "muted"], ["1 min", "foreground"], ["Shards", "muted"], ["16", "foreground"]];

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
/** The texts of a view's chart with those over it, the switch, the Scaler column, the lines under that and the key. */
const chartTexts = (view: View, mean: string, waited: string, inShards: string): [text: string, color: string][] => [
  ["1", "foreground"], [mean, "dim"], [`rented · ${VIEWS[view].word} avg`, "muted"], [waited, "blocked"], ["runs spent waiting", "muted"], [inShards, "#5fafff"], ["in shards", "muted"],
  ...switchOf(view), ...[...MARKS, ...SAID[view].times].map((text): [string, string] => [text, "dim"]), ...SCALER,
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

/** The Scaler column that the tile draws: the word over the dropdown, the level on its face, and the caption right under that, or null when there is none. It fails when the column has anything else. */
function scaler(ids: Map<string, any>) {
  const [word, dropdown, ...under] = ids.get("balance-scaler").kids;
  assert.deepEqual([dropdown, ...under].map((el) => el.elementId), ["balance-scaler-level", ...(under.length === 0 ? [] : ["balance-scaler-caption"])]);
  return { word: textOf(word), level: textOf(dropdown), caption: under.length === 0 ? null : textOf(under[0]) };
}
/** What the three lines under the Scaler column say, each its word and its figure. */
const figures = (ids: Map<string, any>) => ids.get("balance-figures").kids.map((line: any) => line.kids.map(textOf));
/** What they say of a level with those figures. */
const lines = (most: string, idle: string, shards: string) => [["Most", most], ["Idle for", idle], ["Shards", shards]];
const CHOICES = ["Off", "Low", "Moderate", "Aggressive", "Max"];
const SOON = new Date(2026, 11, 22, 16, 2).getTime();
/** The tooltip of a caption that says until when something holds, for SOON. It has the day, which can be another one than today. */
const SOON_TIP = "until 22 Dec 16:02";

/** Each row is a level that the test gives, or null for none that can be read, when it ends, the word on the dropdown's face, and the caption, or null for none. */
const FACES: [level: string | null, ends: number | null, word: string, caption: string | null][] = [
  ["off", null, "Off", null],
  ["low", null, "Low", null],
  ["moderate", null, "Moderate", null],
  ["aggressive", null, "Aggressive", null],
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
    const [word, dropdown, ...under] = column.kids;
    assert.deepEqual([word, dropdown].flatMap((el) => its(el, "textSize")), [11, 11]);
    assert.deepEqual(under.map((el: any) => its(el, "textSize", "color", "tip")), said === null ? [] : [[10, "dim", ends === null ? null : SOON_TIP]]);
    assert.deepEqual(its(dropdown, "spans", "high", "corner", "edge", "fill"), [true, 24, 6, "input", "raised"], "it has the look of the space selector");
    const [face, ...beside] = dropdown.kids;
    const [value, chevron, ...more] = face.kids;
    assert.deepEqual([beside, more], [[], []]);
    assert.deepEqual([textOf(value), ...its(value, "grows", "cut")], [shown, true, null], "the level isn't cut");
    assert.deepEqual(its(chevron, "file", "side", "color"), ["mods/hive/chevron.svg", 10, "muted"]);
    assert.equal(isLit(dropdown), true);
    const block = ids.get("balance-figures");
    for (const el of [row, column, word, ...under, block, ...block.kids]) assert.equal(takesClick(el), false);

    const asked = world.asked.length;
    const { texts, ids: lines } = drawn(it.open());
    const [{ props, ...dialog }, ...others] = world.overlays;
    assert.deepEqual([dialog, props, others], [{ mod: "hive", kind: "dialog", width: 160, height: 130 }, { part: "level-menu", level }, []]);
    assert.deepEqual(texts.map(({ text }) => text), CHOICES.flatMap((choice) => (choice === shown ? ["✓", choice] : [choice])));
    assert.deepEqual(lines.get("level-menu-lines").kids.map(takesClick), CHOICES.map(() => true));
    assert.deepEqual([world.asked.length, world.closed], [asked, []], "it reads nothing, and nothing is picked yet");
  });
}

/** Whether a dropdown takes a click, with the hand, and the hover on its face, that say so. It fails when it has only a part of that, or is dimmed though it takes one, or the other way round. */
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

/** What balance.ts prints with the chart while that level holds, or with none that can be read. `most` is how many machines it rents at most. */
const holding = (level: string | null, ends: number | null = null, most = "7") => says({ ...SAID, level: level === null ? null : { ...SAID.level, level, ends, most } });

/** The tile once it has read that this level holds, with its dropdown, what is on it, its caption, the lines under it, and a pick from its menu. */
async function setting(level: string | null = "moderate", ends: number | null = null) {
  const it = await tile();
  await it.answer(holding(level, ends));
  const dropdown = () => it.see().ids.get("balance-scaler").kids[1];
  /** The level on the dropdown, and what the first line under the column says. */
  const shown = () => {
    const { ids } = it.see();
    return [scaler(ids).level, figures(ids)[0][1]];
  };
  /** The caption's text and its colour, whether it is cut, and its tooltip, or null when there is none. */
  const caption = () => {
    const el = it.see().ids.get("balance-scaler-caption");
    return el === undefined ? null : [textOf(el), ...its(el, "color", "cut", "tip")];
  };
  /** Clicks the dropdown, and gives the menu as Herdr then draws it, which is the mod once more with the props that it was opened with. */
  const open = () => {
    const { Hive } = it;
    dropdown().click({}, context());
    world.props = { ...world.overlays.at(-1).props, overlay: `o${world.overlays.length}` };
    const menu: any = new Hive();
    menu.init({}, context());
    return menu.render(context());
  };
  /** Clicks the line of the menu with that word. It has to close the menu. */
  const clickLine = (menu: any, word: string) => {
    const closed = world.closed.length;
    drawn(menu).ids.get(`level-menu-${word.toLowerCase()}`).click({}, context());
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
  /** What level.ts was run with, each time, or any other script but balance.ts, which would be wrong. */
  const sets = () => world.asked.filter(([, [script]]: [string, string[]]) => !script!.endsWith("/balance.ts"));
  /** Has the timer read this, and gives how often the tile was drawn again for it. */
  const reads = async (said: object) => {
    const cx = context();
    it.timer.tick(cx);
    await it.endLast(said);
    return cx.later.notified;
  };
  return { ...it, dropdown, shown, caption, open, clickLine, look, pick, sets, reads };
}
const DONE = { code: 0, stdout: "The level is set.\n", stderr: "" };
const WHY = "The level can't be saved to /Users/you/.hive/dispatcher/rent-level: EACCES: permission denied";
const REFUSED = { code: 1, stdout: "", stderr: `${WHY}\n` };
const RED = [WHY, "ansi1", true, WHY];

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

test("a pick of a level that Herdr kept from before the Test balance tile was made sets nothing", async () => {
  const it = await setting();
  it.clickLine(it.open(), "Low");
  const shared = { ...world.kept };
  assert.deepEqual(Object.values(shared), ["low"]);
  const { answer, start } = await tile(shared);
  await answer(holding("moderate"));
  start.timers[1]!.tick(context());
  assert.deepEqual(world.asked, [["node", ["/home/herdr/mods/hive/balance.ts"]]]);
});

/** Each row is how level.ts ended, and the caption once the tile has read again, when it finds low set. */
const ENDED: [what: string, ended: object, caption: unknown[] | null][] = [
  ["worked", DONE, null],
  ["failed", REFUSED, RED],
];
for (const [what, ended, caption] of ENDED) {
  test(`the dropdown of the Test balance tile is dimmed and takes no click while level.ts runs, and the tile reads at once when it has ${what}`, async () => {
    const it = await setting();
    const [dropdown, menu] = [it.dropdown(), it.open()]; // As they were drawn before the pick.
    assert.equal(isLit(it.dropdown()), true);
    const set = it.pick("Low");
    assert.equal(set.notified, 1);
    assert.equal(isLit(it.dropdown()), false);
    assert.deepEqual(it.shown(), ["Moderate", "7"], "until the new ones are read");
    const opened = world.overlays.length;
    dropdown.click({}, context());
    assert.equal(world.overlays.length, opened);
    it.clickLine(menu, "Max");
    it.look();
    assert.equal(it.sets().length, 1);

    const asked = world.asked.length;
    await it.endLast(ended);
    assert.deepEqual(world.asked.slice(asked), [["node", ["/home/herdr/mods/hive/balance.ts"]]], "with no tick of the timer");
    assert.equal(set.later.notified, 1, "it is drawn again, whatever the read then gives");
    assert.equal(isLit(it.dropdown()), true);
    it.look();
    assert.equal(it.sets().length, 1, "a pick from while it ran is gone");
    await it.endLast(holding("low", null, "5"));
    assert.deepEqual([it.shown(), it.caption()], [["Low", "5"], caption]);
  });
}

/** Each row is whether the old read began before the click that ran level.ts, or else while it ran, and whether it ends before the new one. */
const OLD_READS = [[true, true], [true, false], [false, true], [false, false]] as const;
for (const [isBefore, isOldFirst] of OLD_READS) {
  test(`the Test balance tile never shows a level or its figures from a read that began ${isBefore ? "before the click that ran" : "during"} level.ts, when it ends ${isOldFirst ? "before" : "after"} the one that follows level.ts`, async () => {
    const it = await setting();
    const [old, now] = [holding("aggressive", null, "32"), holding("low", null, "5")];
    if (isBefore) it.timer.tick(context());
    it.pick("Low");
    if (!isBefore) it.timer.tick(context());
    assert.deepEqual(world.asked.slice(1).map(([, [asked]]: [string, string[]]) => path.basename(asked!)), isBefore ? ["balance.ts", "level.ts"] : ["level.ts", "balance.ts"]);
    if (isBefore) await it.endLast(DONE);
    else await it.answer(DONE);
    assert.equal(world.reads.length, 2, "the new one doesn't wait for the old one");
    if (isOldFirst) {
      await it.answer(old);
      assert.deepEqual(it.shown(), ["Moderate", "7"]);
      it.timer.tick(context());
      assert.equal(world.reads.length, 1, "the new one still goes on");
    }
    await it.endLast(now);
    if (!isOldFirst) await it.answer(old);
    assert.deepEqual(it.shown(), ["Low", "5"]);
    it.timer.tick(context());
    assert.equal(world.reads.length, 1, "it goes on reading");
  });
}

test("why the level wasn't set is the Scaler column's caption, in red and cut short, until the next set or the next read of the level but the one that follows at once", async () => {
  const it = await setting();
  const { reads } = it;
  it.pick("Low");
  await it.endLast(REFUSED);
  assert.deepEqual(it.caption(), RED);
  await it.endLast(holding("moderate"));
  assert.deepEqual(it.caption(), RED, "the read that follows at once leaves it there");
  assert.equal(await reads(holding("moderate")), 1, "it is drawn again, though the level is the same");
  assert.equal(it.caption(), null);

  it.pick("Low");
  await it.endLast(REFUSED);
  await it.endLast(holding("moderate"));
  for (const said of [holding(null), says(null), says({ problem: "EACCES: permission denied" }), holding(null)]) await reads(said);
  assert.deepEqual(it.caption(), RED, "none of these read the level");
  it.pick("Low");
  assert.deepEqual(it.caption(), ["No level set", "dim", null, null], "the next set takes it away");
});

/** Each row is how level.ts ended without a word of hive's, and why the tile then says that nothing was done. */
const UNSAID: [what: string, ended: () => object, why: string][] = [
  ["is killed", () => ({ code: 137, stdout: "", stderr: "" }), "node ended with 137"],
  ["can't be started", () => Promise.reject(new Error("No such program: node")), "No such program: node"],
];
for (const [what, ended, why] of UNSAID) {
  test(`the Test balance tile says why nothing was done, and can run it again, when level.ts ${what}`, async () => {
    const it = await setting();
    it.pick("Low");
    await it.endLast(ended());
    assert.deepEqual(it.caption(), [why, "ansi1", true, why]);
    it.pick("Low");
    assert.equal(it.sets().length, 2);
  });
}

/** A moment 2 hours from now, and one an hour ago, as the file has them. */
const [LATER, OVER] = [2, -1].map((hours) => new Date(Date.now() + hours * 60 * 60_000)) as [Date, Date];
const UNTIL = `until ${[LATER.getHours(), LATER.getMinutes()].map((part) => String(part).padStart(2, "0")).join(":")}`;
const AT_MAX = `max ${LATER.toISOString()}\nlow\n`;
const BAD_FIGURES = '{"low":{"wait":61}}';
/** The texts of the dispatcher's files rent-level, rent-figures.json, and the older rent-idle and rent-shards, each with a folder in its place for "a folder". One that isn't given isn't there. */
type Put = { "rent-level"?: string; "rent-figures.json"?: string; "rent-idle"?: string; "rent-shards"?: string };
/** Each row is those files, the level that balance.ts then prints, or null, with what the three lines say of it, and the caption that the tile has, or null for none. */
const FILES: [what: string, put: Put, level: string | null, says: [most: string, idle: string, shards: string], caption: string | null][] = [
  ["there is no file", {}, "off", ["0", "at once", "Auto"], null],
  ["off has no end", { "rent-level": "off\n" }, "off", ["0", "at once", "Auto"], null],
  ["low has no end", { "rent-level": "low\n" }, "low", ["5", "1 min", "Auto"], null],
  ["moderate has no end", { "rent-level": "moderate\n" }, "moderate", ["8", "1 min", "Auto"], null],
  ["aggressive has no end", { "rent-level": "aggressive\n" }, "aggressive", ["32", "1 min", "Auto"], null],
  ["low holds for a while", { "rent-level": `low ${LATER.toISOString()}\nmoderate\n` }, "low", ["5", "1 min", "Auto"], UNTIL],
  ["the time of low is over", { "rent-level": `low ${OVER.toISOString()}\nmoderate\n` }, "moderate", ["8", "1 min", "Auto"], null],
  ["max holds", { "rent-level": AT_MAX }, "max", ["32", "never", "Auto"], UNTIL],
  ["the file has no level that hive knows", { "rent-level": "fast\n", "rent-shards": "8\n" }, null, ["–", "–", "–"], "No level set"],
  ["the file can't be read", { "rent-level": "a folder" }, null, ["–", "–", "–"], "No level set"],
  ["figures are set for low and others for max", { "rent-level": "low\n", "rent-figures.json": '{"low":{"most":10,"idle":5,"shards":4},"max":{"most":20,"shards":"off"}}' }, "low", ["10", "5 min", "4"], null],
  ["max holds and figures are set for it", { "rent-level": AT_MAX, "rent-figures.json": '{"low":{"most":9,"shards":4},"max":{"most":10,"shards":12}}' }, "max", ["10", "never", "12"], UNTIL],
  ["off has no end and its shards are off", { "rent-level": "off\n", "rent-figures.json": '{"off":{"shards":"off"}}' }, "off", ["0", "at once", "Off"], null],
  ["low has no end and its shards are set to auto", { "rent-level": "low\n", "rent-figures.json": '{"low":{"shards":"auto"}}', "rent-shards": "8\n" }, "low", ["5", "1 min", "Auto"], null],
  ["low has no end and a figure that is set isn't allowed", { "rent-level": "low\n", "rent-figures.json": BAD_FIGURES }, "low", ["–", "–", "–"], null],
  ["low has no end and the file of the figures can't be read", { "rent-level": "low\n", "rent-figures.json": "a folder" }, "low", ["–", "–", "–"], null],
  ["off has no end and a figure that is set isn't allowed", { "rent-level": "off\n", "rent-figures.json": BAD_FIGURES }, "off", ["0", "at once", "–"], null],
  ["low has no end and the older rent-idle has 7", { "rent-level": "low\n", "rent-idle": "7\n" }, "low", ["5", "7 min", "Auto"], null],
  ["low has no end and the older rent-idle can't be understood", { "rent-level": "low\n", "rent-idle": "soon\n" }, "low", ["5", "–", "Auto"], null],
  ["low has no end and the older rent-shards has 8", { "rent-level": "low\n", "rent-shards": "8\n" }, "low", ["5", "1 min", "8"], null],
  ["low has no end and the older rent-shards has 12 for a while and then off", { "rent-level": "low\n", "rent-shards": `12 until ${LATER.toISOString()}\noff\n` }, "low", ["5", "1 min", "Off"], null],
  ["low has no end and the older rent-shards can't be understood", { "rent-level": "low\n", "rent-shards": "soon\n" }, "low", ["5", "1 min", "–"], null],
  ["low has no end and the older rent-shards can't be read", { "rent-level": "low\n", "rent-shards": "a folder" }, "low", ["5", "1 min", "–"], null],
  ["low has shards of its own and the older rent-shards can't be understood", { "rent-level": "low\n", "rent-figures.json": '{"low":{"shards":4}}', "rent-shards": "soon\n" }, "low", ["5", "1 min", "4"], null],
];
for (const [what, put, level, [most, idle, shards], caption] of FILES) {
  test(`balance.ts prints the level and its figures with the chart, and the tile says ${most}, ${idle} and ${shards} with ${caption === null ? "no caption" : `"${caption.replace(UNTIL, "until <HH:MM>")}"`}, when ${what}`, async (t) => {
    const said = await printed(t, (file) => {
      writeFileSync(file, `${JSON.stringify({ time: new Date().toISOString(), own: 2, rented: 1, running: 3, waiting: 0 })}\n`);
      for (const [name, text] of Object.entries(put) as [keyof Put, string][]) {
        if (text === "a folder") mkdirSync(dispatcherFile(name));
        else writeFileSync(dispatcherFile(name), text);
      }
    });
    assert.deepEqual(said.level, level === null ? null : { level, ends: caption === UNTIL ? LATER.getTime() : null, most, idle, shards });
    assert.deepEqual(byView((view) => said[view]?.bars.length), byView((view) => VIEWS[view].bars), "the charts are there");

    const { see, answer } = await tile();
    await answer(says(said));
    const { ids } = see();
    assert.deepEqual(scaler(ids), { word: "Scaler", level: CHOICES.find((choice) => choice.toLowerCase() === level) ?? "–", caption });
    assert.deepEqual(figures(ids), lines(most, idle, shards));
    assert.equal(ids.get("balance-places").kids.length, 120, "the chart is drawn");
  });
}

/** How wide the tile can be. The figures are under the Scaler column at each of these. */
const WIDTHS = [480, 440, 439, 300];
/** Each row is when the level ends, and the caption that the Scaler column then has, or null for none. */
const CAPTIONS: [ends: number | null, caption: string | null][] = [[null, null], [SOON, "until 16:02"]];
for (const width of WIDTHS) {
  for (const [ends, caption] of CAPTIONS) {
    test(`the Test balance tile has a line for each of three figures of the level right under ${caption === null ? "the dropdown" : "the caption"} of the Scaler column, and is no higher for them, when it is ${width} wide`, async () => {
      const it = await tile();
      await it.answer(says({ ...SAID, level: { level: "aggressive", ends, most: "32", idle: "1 min", shards: "Auto" } }));
      const { ids } = it.seeAt(width);
      assert.deepEqual([scaler(ids), figures(ids)], [{ word: "Scaler", level: "Aggressive", caption }, lines("32", "1 min", "Auto")]);

      const named = (el: any) => el.kids.map((kid: any) => kid.elementId);
      const [row, side, column, block] = ["body", "side", "scaler", "figures"].map((end) => ids.get(`balance-${end}`));
      assert.deepEqual([named(row), named(side), named(block)], [["balance-chart", "balance-side"], ["balance-scaler", "balance-figures"], ["most", "idle", "shards"].map((figure) => `balance-figures-${figure}`)]);
      assert.deepEqual(its(row, "stacked", "apart"), ["across", 12]);
      assert.deepEqual(its(ids.get("balance-chart"), "grows", "leastWide", "fixed"), [true, 0, null], "the chart takes the room that is left");
      assert.deepEqual(its(side, "stacked", "fixed", "apart"), ["down", true, 4]);
      for (const part of [column, block]) assert.deepEqual(its(part, "stacked", "wide", "fixed", "apart"), ["down", 110, true, 4]);
      for (const line of block.kids) {
        const [word, value] = line.kids;
        assert.deepEqual(its(line, "stacked", "middled", "spans", "textSize", "fixed"), ["across", true, true, 11, true]);
        assert.deepEqual([its(word, "grows", "color"), its(value, "grows", "color", "cut")], [[true, "muted"], [null, "foreground", null]], "the figure is at the right end, and isn't cut");
      }
      const all = [...column.kids, ...block.kids].flatMap((el) => its(el, "high"));
      assert.deepEqual(all, [14, 24, ...(caption === null ? [] : [14]), 14, 14, 14]);
      const [marks, times] = ["marks", "times"].map((end) => ids.get(`balance-${end}`).high);
      const chart = ids.get("balance-chart").padTop + marks + 4 + times;
      assert.ok(all.reduce((sum, high) => sum + high, 0) + 4 * (all.length - 1) <= chart, "it is no higher than the chart, so the key stays in the tile");
      assert.deepEqual([textOf(column.kids[1].kids[0].kids[0]), ...its(column.kids[1].kids[0].kids[0], "cut")], ["Aggressive", null]);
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
  assert.deepEqual(start.timers.map(({ ms }: { ms: number }) => ms), [60_000, 300], "the second looks for a pick, and doesn't read");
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
