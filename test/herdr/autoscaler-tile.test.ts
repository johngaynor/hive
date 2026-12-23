// Starts hive: none
// The Autoscaler tile of hive-v3's Compute: what autoscaler.ts says that each level
// does, what it prints of that, of the level that holds and of the dispatcher, with
// no question to AWS, what the tile draws of it all, and when it reads.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { promisify } from "node:util";
import { levelRows } from "../../herdr/mods/hive/autoscaler.ts";
import { plain } from "../../src/plain.ts";
import { LEVELS } from "../../src/runner/level.ts";
import { OWN, dispatcherFile } from "../../src/runner/reach.ts";
import type { WorkerState } from "../../src/runner/reach.ts";
import { fakeAws } from "../fake-aws.ts";
import { setEnv } from "../fake-claude.ts";
import { fakeDispatcher } from "../fake-dispatcher.ts";
import { THEME, context, fakeHerdr, newWorld, read as drawn, world } from "../fake-herdr.ts";

const ROOT = path.join(import.meta.dirname, "../..");

const worker = (name: string, price?: number): WorkerState => ({ name, state: "idle", why: null, since: 5, checkout: null, isConnected: true, ...(price === undefined ? {} : { rented: { price, since: 3, cost: 0.77 } }) });
/** What a dispatcher answers that has a machine of its own, one with no price, and one with each of `prices`. */
const having = (...prices: number[]) => ({ workers: [worker(OWN), worker("mini-1"), ...prices.map((price, i) => worker(`rent-${i + 1}`, price))], waiting: [], rentedCost: { today: 4.2, week: 11.05 } });
const { rentedCost: _, ...OLDER } = having(0.5);
const NO_LEVEL = "~/.hive/dispatcher/rent-level has no level that hive knows. The levels are low, moderate, aggressive, max and off. Set one with hive rent level <level>.";
const ANSWERED_500 = "The dispatcher didn't say how its machines stand. It answered with 500.";

const MINUTE = 60_000;
type Row = [level: string, rents: string, most: string, idle: string];
/** What each level does, as the table is to say it. */
const TABLE: Row[] = [
  ["off", "nothing", "0", "at once"],
  ["low", "each run that waits 10 min", "5", "3 min"],
  ["moderate", "each run that waits 5 min, or at once when 5 wait", "8", "10 min"],
  ["aggressive", "each waiting run, plus 1 spare", "32", "10 min"],
  ["max", "nothing: all at once, for a set time", "32", "never"],
];
/** The same as autoscaler.ts prints it. */
const ROWS = TABLE.map(([level, rents, most, idle]) => ({ level, rents, most, idle }));
/** The same for a hive with other figures. */
const CHANGED: Row[] = [
  ["off", "nothing", "0", "2 min"],
  ["low", "each waiting run", "6", "at once"],
  ["moderate", "each run that waits 4 min, or at once when 7 wait, plus 1 spare", "9", "never"],
  ["aggressive", "each run that waits 1 min, plus 2 spares", "40", "15 min"],
  ["max", "nothing: all at once, for a set time", "50", "20 min"],
];
const OTHER: typeof LEVELS = {
  low: { ...LEVELS.low, most: 6, idle: 0, wait: 0 },
  moderate: { ...LEVELS.moderate, most: 9, spares: 1, idle: Infinity, wait: 4 * MINUTE, burst: 7 },
  aggressive: { ...LEVELS.aggressive, most: 40, spares: 2, idle: 15 * MINUTE, wait: MINUTE },
  max: { ...LEVELS.max, most: 50, idle: 20 * MINUTE },
  off: { ...LEVELS.off, idle: 2 * MINUTE },
};
for (const [what, levels, rows] of [["hive's levels", LEVELS, TABLE], ["levels with other figures", OTHER, CHANGED]] as const) {
  test(`autoscaler.ts says in words what each level does, off first, from ${what}`, () => {
    assert.deepEqual(levelRows(levels).map(({ level, rents, most, idle }) => [level, rents, most, idle]), rows);
  });
}

/** Each row is the file with the level, or null for none, what the dispatcher answers, or 500 for an error, or null when none runs, and what autoscaler.ts prints beside what each level does, with ~ for the test's home folder. */
const PRINTS: [what: string, file: string | null, dispatcher: object | 500 | null, prints: object][] = [
  ["a level with no end, and the sum of the prices", "moderate\n", having(0.5, 0.25), { level: { level: "moderate", until: null }, dispatcher: { state: "running", hour: 0.75 } }],
  ["until when a level for a while holds", "low 2099-12-22T10:32:00.000Z\noff\n", having(), { level: { level: "low", until: "22 Dec 16:02" }, dispatcher: { state: "running", hour: 0 } }],
  ["the last level once the one for a while is over", "low 2020-12-22T10:32:00.000Z\nmoderate\n", having(), { level: { level: "moderate", until: null }, dispatcher: { state: "running", hour: 0 } }],
  ["off when no level was set", null, having(), { level: { level: "off", until: null }, dispatcher: { state: "running", hour: 0 } }],
  ["the level while no dispatcher runs", "low\n", null, { level: { level: "low", until: null }, dispatcher: { state: "off" } }],
  ["why the level can't be read, beside the dispatcher", "fast\n", having(0.5), { level: { level: null, problem: NO_LEVEL }, dispatcher: { state: "running", hour: 0.5 } }],
  ["why the dispatcher can't answer, beside the level", "low\n", 500, { level: { level: "low", until: null }, dispatcher: { state: "unknown", problem: ANSWERED_500 } }],
  ["no sum from a dispatcher of an older hive, which doesn't say what machines cost", "low\n", OLDER, { level: { level: "low", until: null }, dispatcher: { state: "running", hour: null } }],
  ["a sign for each control character", "fast\n", null, { level: { level: null, problem: NO_LEVEL }, dispatcher: { state: "off" } }],
];
for (const [what, file, dispatcher, prints] of PRINTS) {
  test(`autoscaler.ts prints ${what}, and doesn't call aws`, async (t) => {
    if (dispatcher !== null) await fakeDispatcher(t, (to) => to.writeHead(dispatcher === 500 ? 500 : 200).end(JSON.stringify(dispatcher === 500 ? {} : dispatcher)));
    else {
      const home = mkdtempSync(path.join(tmpdir(), "hive-\u001bhome-")); // Which is in why the level can't be read.
      t.after(() => rmSync(home, { recursive: true }));
      setEnv(t, "HOME", home);
      mkdirSync(path.dirname(dispatcherFile("rent-level")), { recursive: true });
    }
    if (file !== null) writeFileSync(dispatcherFile("rent-level"), file);
    setEnv(t, "TZ", "Asia/Kolkata");
    const called = fakeAws(t, "never");
    // Not execFileSync, since the dispatcher answers from this process.
    const { stdout } = await promisify(execFile)(process.execPath, [path.join(ROOT, "herdr/mods/hive/autoscaler.ts")], { timeout: 60_000, killSignal: "SIGKILL" });
    assert.deepEqual(JSON.parse(stdout.replaceAll(plain(process.env.HOME!), "~")), { levels: ROWS, ...prints });
    assert.equal(called().length, 0);
  });
}

const layoutOf = (name: string) => JSON.parse(readFileSync(path.join(ROOT, `herdr/layouts/${name}.json`), "utf8"));
/** The layout hive-v3 with that view of its two showing. */
function v3(view: "overview" | "compute") {
  const layout = layoutOf("hive-v3");
  const find = (node: any): any => (node.id === "v3-views" ? node : (node.children ?? []).map(find).find(Boolean));
  find(layout).active = `v3-${view}`;
  return layout;
}

/** The tile as the layout has it, in a world of its own with that layout on. */
async function tile(layout: object) {
  fakeHerdr();
  (globalThis as any).window = { paint_path: (_path: object, color: string) => ({ size_full: () => ({ kids: [], painted: color }) }) }; // Herdr's own, for the light that is unknown.
  newWorld({ layout, props: { part: "autoscaler" } });
  const Hive = (await import("../../herdr/mods/hive/main.js")).default;
  const start = context();
  const view: any = new Hive();
  view.init({}, start);
  /** Draws the tile, with a `cx` that a read which that starts goes on with. */
  const see = (cx = context()) => drawn(view.render(cx));
  const answer = async (said: object) => {
    world.reads.shift()(said);
    await new Promise(setImmediate);
  };
  return { see, answer, timers: start.timers };
}

/** How autoscaler.ts ends when it prints `data` beside what each level does. */
const says = (data: object) => ({ code: 0, stdout: JSON.stringify({ levels: ROWS, ...data }), stderr: "" });
const MODERATE = { level: "moderate", until: null };
const running = (hour: number | null) => ({ state: "running", hour });
type Text = [text: string, color: string];
const TITLE: Text = ["Autoscaler", "foreground"];
const HOLDS: Text[] = [["Moderate", "accent"], ["from now on", "muted"]];
const RUNNING: Text = ["Running", "ansi2"];
const costs = (sum: string): Text[] => [[sum, "foreground"], ["an hour now", "muted"]];
/** How the light is drawn: its fill, the colour of its border, and that of the diamond in it, each null for none. */
type Light = [fill: string | null, edge: string | null, diamond: string | null];
const ON: Light = ["ansi2", null, null];
const HOLLOW: Light = [null, "muted", null];
const DIAMOND: Light = [null, null, "ansi1"];

/** All that the section Level says, with the row of the level `marked` in the colour of a filled one. */
const section = (marked: string): Text[] => [
  ...["Level", "Level", "Rents a machine for", "Most", "Idle for"].map((text): Text => [text, "dim"]),
  ...TABLE.flatMap(([level, rents, most, idle]): Text[] => {
    const name = `${level[0]!.toUpperCase()}${level.slice(1)}`;
    if (level === marked) return [name, rents, most, idle].map((text) => [text, "background"]);
    return [[name, "foreground"], [rents, "muted"], [most, "foreground"], [idle, "muted"]];
  }),
];

/** Each row is how autoscaler.ts ended, all that the tile says then over the section Level, with the colour of each, how the light is drawn, or null for none, the tooltips of the end and of the light, or null, and the level whose row is marked, or "none", or null when there are no rows. */
const DRAWN: [what: string, said: object, texts: Text[], light: Light | null, tips: [until: string | null, state: string | null], marked: string | null][] = [
  ["a level has no end, and two machines are rented", says({ level: MODERATE, dispatcher: running(0.357 + 1) }), [TITLE, ...HOLDS, RUNNING, ...costs("$1.36")], ON, [null, null], "moderate"],
  ["a level is set for a while, and none is rented", says({ level: { level: "low", until: "22 Dec 16:02" }, dispatcher: running(0) }), [TITLE, ["Low", "accent"], ["until 16:02", "muted"], RUNNING, ...costs("$0.00")], ON, ["until 22 Dec 16:02", null], "low"],
  ["no dispatcher runs", says({ level: MODERATE, dispatcher: { state: "off" } }), [TITLE, ...HOLDS, ["Not running", "muted"], ...costs("–")], HOLLOW, [null, null], "moderate"],
  ["the dispatcher is of an older hive, which doesn't say what machines cost", says({ level: MODERATE, dispatcher: running(null) }), [TITLE, ...HOLDS, RUNNING, ...costs("–")], ON, [null, null], "moderate"],
  ["the dispatcher can't answer", says({ level: MODERATE, dispatcher: { state: "unknown", problem: ANSWERED_500 } }), [TITLE, ...HOLDS, ["Unknown", "ansi1"], ...costs("–")], DIAMOND, [null, ANSWERED_500], "moderate"],
  ["the level can't be read", says({ level: { level: null, problem: NO_LEVEL }, dispatcher: running(0.5) }), [TITLE, ["–", "accent"], RUNNING, ...costs("$0.50"), [NO_LEVEL, "ansi1"]], ON, [null, null], "none"],
  ["autoscaler.ts fails", { code: 1, stdout: "", stderr: "file:///level.ts:1\n\nError: it broke\n    at readLevels" }, [TITLE, ["it broke", "ansi1"]], null, [null, null], null],
  ["autoscaler.ts ends without a word", { code: 137, stdout: "", stderr: "" }, [TITLE, ["node ended with 137", "ansi1"]], null, [null, null], null],
];
for (const [what, said, texts, light, tips, marked] of DRAWN) {
  test(`the Autoscaler tile says only what is so now, in the frame of the other tiles, when ${what}`, async () => {
    const { see, answer, timers } = await tile(v3("compute"));
    const all = () => see().texts.map(({ text, color }) => [text, color]);
    assert.deepEqual(all(), [TITLE, ["Looking…", "muted"]]);
    await answer(says({ level: { level: "max", until: "1 Jan 09:07" }, dispatcher: running(7) }));
    const cx = context();
    timers[0]!.tick(cx);
    await answer(said);
    assert.equal(cx.later.notified, 1, "Herdr is asked to draw it again");
    assert.deepEqual(all(), [...texts, ...(marked === null ? [] : section(marked))]);
    const { ids } = see();
    // Any name that isn't there reads as a method of the kit's.
    const its = (el: any, name: string) => (el !== undefined && name in el ? el[name] : null);
    const drawnLight = ids.get("autoscaler-light");
    assert.deepEqual(drawnLight === undefined ? null : [its(drawnLight, "fill"), its(drawnLight, "edge"), its(drawnLight.kids[0], "painted")], light);
    assert.deepEqual(["autoscaler-until", "autoscaler-state"].map((id) => its(ids.get(id), "tip")), tips);
    const looks = TABLE.map(([level]) => [its(ids.get(`autoscaler-level-${level}`), "fill"), its(ids.get(`autoscaler-rents-${level}`), "tip")]);
    assert.deepEqual(looks, TABLE.map(([level, rents]) => [level === marked ? "foreground" : null, marked === null ? null : rents]), "only the row of the level that holds is filled, and each has the whole of what it rents for in a tooltip");
    if (light !== null) assert.ok(ids.get("autoscaler-level").textSize > ids.get("autoscaler-title").textSize, "the level is in large letters");
    assert.deepEqual([ids.get("tile").edge, ids.get("tile").corner], ["border", 8]);
  });
}

test("the Autoscaler tile is drawn again after the first read, and then only when what it read has changed", async () => {
  const { see, answer, timers } = await tile(v3("compute"));
  const first = context();
  see(first);
  await answer(says({ level: MODERATE, dispatcher: running(0) }));
  assert.equal(first.later.notified, 1, "or it would stay at Looking…");
  const cx = context();
  timers[0]!.tick(cx);
  await answer(says({ level: MODERATE, dispatcher: running(0) }));
  assert.equal(cx.later.notified, 0);
  timers[0]!.tick(cx);
  await answer(says({ level: MODERATE, dispatcher: running(0.5) }));
  assert.equal(cx.later.notified, 1);
});

test("the Autoscaler tile reads as Compute comes on and then every 15 seconds, but not while Overview or Vibe shows or the window is hidden", async () => {
  const { see, answer, timers } = await tile(v3("overview"));
  assert.deepEqual(timers.map(({ ms }: { ms: number }) => ms), [15_000]);
  const tick = () => timers[0]!.tick(context());
  const GOOD = says({ level: MODERATE, dispatcher: running(0) });
  const asked = () => world.asked.length;
  see();
  tick();
  assert.equal(asked(), 0, "Overview shows");
  world.layout = v3("compute");
  see();
  see();
  assert.deepEqual(world.asked, [["node", ["/home/herdr/mods/hive/autoscaler.ts"]]], "Compute has come on");
  tick();
  assert.equal(asked(), 1, "it waits for the read that goes on");
  await answer(GOOD);
  see();
  assert.equal(asked(), 1, "it only draws again");
  tick();
  assert.equal(asked(), 2);
  await answer(GOOD);
  world.visible = false;
  tick();
  assert.equal(asked(), 2, "the window is hidden");
  world.visible = true;
  tick();
  assert.equal(asked(), 3);
  await answer(GOOD);
  for (const [layout, count] of [[v3("overview"), 4], [layoutOf("hive"), 5]] as const) {
    world.layout = layout;
    see();
    tick();
    assert.equal(asked(), count - 1, "another view shows");
    world.layout = v3("compute");
    see();
    assert.equal(asked(), count, "Compute has come on again");
    await answer(GOOD);
  }
});
