// Starts hive: none
// The Autoscaler tile of hive-v3's Compute: what autoscaler.ts says that each level
// does, what it prints of that, of the level that holds, of the dispatcher and of
// what the scaler did, with no question to AWS, what the tile draws of it all, and
// when it reads.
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
/** Of the five rented machines, two are busy, one of them switched off meanwhile, one is idle, one can't be reached and one is switched off. The other busy one isn't rented. */
const MIXED = {
  ...having(),
  waiting: ["/code/export", "/code/totals", "/code/login"],
  workers: [worker(OWN), worker("mini-1"), { ...worker("mini-2"), state: "busy" }, worker("rent-1", 0.5), { ...worker("rent-2", 0.5), state: "busy" }, { ...worker("rent-3", 0.5), state: "busy", isOff: true }, { ...worker("rent-4", 0.5), state: "unreachable", why: "It has gone." }, { ...worker("rent-5", 0.5), state: "off", isOff: true }],
};
const REFUSED = "No machine was rented as rent-5. AWS said:\n  hive-rent-arm64: You have requested more vCPU capacity than your current limit";
/** What autoscaler.ts prints of a dispatcher that runs, with no run that waits and no rented machine but for what `more` has. */
const running = (hour: number | null, more: object = {}) => ({ state: "running", hour, waiting: 0, busy: 0, idle: 0, why: null, ...more });
const NO_LEVEL = "~/.hive/dispatcher/rent-level has no level that hive knows. The levels are low, moderate, aggressive, max and off. Set one with hive rent level <level>.";
const ANSWERED_500 = "The dispatcher didn't say how its machines stand. It answered with 500.";
const FOLDER = "EISDIR: illegal operation on a directory, read";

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

/** A home folder of its own with a dispatcher's folder, in which no dispatcher runs. Its name has a control character, which is in why the level can't be read. */
function homeAlone(t: TestContext): void {
  const home = mkdtempSync(path.join(tmpdir(), "hive-\u001bhome-"));
  t.after(() => rmSync(home, { recursive: true }));
  setEnv(t, "HOME", home);
  mkdirSync(path.dirname(dispatcherFile("rent-level")), { recursive: true });
}

/** What autoscaler.ts prints. Not by execFileSync, since a fake dispatcher answers from this process. */
async function printed(): Promise<string> {
  const { stdout } = await promisify(execFile)(process.execPath, [path.join(ROOT, "herdr/mods/hive/autoscaler.ts")], { timeout: 60_000, killSignal: "SIGKILL" });
  return stdout;
}

const asFile = (lines: object[]) => lines.map((line) => `${JSON.stringify(line)}\n`).join("");
/** What scaler.jsonl has of each kind, the oldest first, and one of a kind that the tile doesn't know. */
const KINDS = asFile([
  { time: "2026-12-22T14:05:41.000Z", did: "level", from: "low", to: "moderate", why: "you set it, from now on" },
  { time: "2026-12-22T14:21:02.000Z", did: "rented", machines: ["rent-15", "rent-16"], why: "2 runs waited, with 6 of 8 rented" },
  { time: "2026-12-22T14:22:00.000Z", did: "kept", machines: ["rent-4"], why: "a run waits" },
  { time: "2026-12-22T15:02:17.000Z", did: "gave-back", machines: ["rent-15"], why: "idle for 10 min, with no run waiting" },
  { time: "2026-12-22T17:05:47.000Z", did: "refused", machines: [], why: "AWS said:\n  \u001bno" },
]);
const KINDS_SAID = [
  { time: "2026-12-22T17:05:47.000Z", did: "refused", what: "", why: "AWS said:\n  ␛no" },
  { time: "2026-12-22T15:02:17.000Z", did: "gave-back", what: "rent-15", why: "idle for 10 min, with no run waiting" },
  { time: "2026-12-22T14:21:02.000Z", did: "rented", what: "rent-15, rent-16", why: "2 runs waited, with 6 of 8 rented" },
  { time: "2026-12-22T14:05:41.000Z", did: "level", what: "low → moderate", why: "you set it, from now on" },
];

/** Each row is the file with the level, or null for none, what the dispatcher answers, or 500 for an error, or null when none runs, and what autoscaler.ts prints beside what each level does, with ~ for the test's home folder. `scaler` is what scaler.jsonl has, or null for a folder in its place. With none there is no such file, and no line. */
const PRINTS: [what: string, file: string | null, dispatcher: object | 500 | null, prints: object, scaler?: string | null][] = [
  ["a level with no end, and the sum of the prices", "moderate\n", having(0.5, 0.25), { level: { level: "moderate", until: null }, dispatcher: running(0.75, { idle: 2 }) }],
  ["how many runs wait, and how many of the rented machines alone have a run and are idle", "low\n", MIXED, { level: { level: "low", until: null }, dispatcher: running(2.5, { waiting: 3, busy: 2, idle: 1 }) }],
  ["why a rent was refused", "low\n", { ...having(0.5), renting: { rented: 1, why: REFUSED } }, { level: { level: "low", until: null }, dispatcher: running(0.5, { idle: 1, why: REFUSED }) }],
  ["until when a level for a while holds", "low 2099-12-22T10:32:00.000Z\noff\n", having(), { level: { level: "low", until: "22 Dec 16:02" }, dispatcher: running(0) }],
  ["the last level once the one for a while is over", "low 2020-12-22T10:32:00.000Z\nmoderate\n", having(), { level: { level: "moderate", until: null }, dispatcher: running(0) }],
  ["off when no level was set", null, having(), { level: { level: "off", until: null }, dispatcher: running(0) }],
  ["the level while no dispatcher runs", "low\n", null, { level: { level: "low", until: null }, dispatcher: { state: "off" } }],
  ["why the level can't be read, beside the dispatcher", "fast\n", having(0.5), { level: { level: null, problem: NO_LEVEL }, dispatcher: running(0.5, { idle: 1 }) }],
  ["why the dispatcher can't answer, beside the level", "low\n", 500, { level: { level: "low", until: null }, dispatcher: { state: "unknown", problem: ANSWERED_500 } }],
  ["only how many runs wait from a dispatcher of an older hive, which doesn't say which machines are rented", "low\n", { ...OLDER, waiting: ["/code/export"] }, { level: { level: "low", until: null }, dispatcher: running(null, { waiting: 1, busy: null, idle: null }) }],
  ["a sign for each control character", "fast\n", null, { level: { level: null, problem: NO_LEVEL }, dispatcher: { state: "off" } }],
  ["what the scaler did of the four kinds, the newest first, while no dispatcher runs", "low\n", null, { level: { level: "low", until: null }, dispatcher: { state: "off" }, did: { lines: KINDS_SAID } }, KINDS],
  ["why what the scaler did can't be read, beside the level and the dispatcher", "low\n", having(0.5), { level: { level: "low", until: null }, dispatcher: running(0.5, { idle: 1 }), did: { lines: [], problem: FOLDER } }, null],
];
for (const [what, file, dispatcher, prints, scaler] of PRINTS) {
  test(`autoscaler.ts prints ${what}, and doesn't call aws`, async (t) => {
    if (dispatcher !== null) await fakeDispatcher(t, (to) => to.writeHead(dispatcher === 500 ? 500 : 200).end(JSON.stringify(dispatcher === 500 ? {} : dispatcher)));
    else homeAlone(t);
    if (file !== null) writeFileSync(dispatcherFile("rent-level"), file);
    if (scaler === null) mkdirSync(dispatcherFile("scaler.jsonl"));
    else if (scaler !== undefined) writeFileSync(dispatcherFile("scaler.jsonl"), scaler);
    setEnv(t, "TZ", "Asia/Kolkata");
    const called = fakeAws(t, "never");
    const stdout = await printed();
    assert.deepEqual(JSON.parse(stdout.replaceAll(plain(process.env.HOME!), "~")), { levels: ROWS, did: { lines: [] }, ...prints });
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

/** How autoscaler.ts ends when it prints `data` beside what each level does, in which the scaler did nothing unless it says so. */
const says = (data: object) => ({ code: 0, stdout: JSON.stringify({ levels: ROWS, did: { lines: [] }, ...data }), stderr: "" });
const MODERATE = { level: "moderate", until: null };
type Text = [text: string, color: string];
const TITLE: Text = ["Autoscaler", "foreground"];
const HOLDS: Text[] = [["Moderate", "accent"], ["from now on", "muted"]];
const RUNNING: Text = ["Running", "ansi2"];
const costs = (sum: string): Text[] => [[sum, "foreground"], ["an hour now", "muted"]];
/** The section Now, with the figures of its three cells, just after a read. */
const now = (waiting: string, busy: string, idle: string): Text[] => [["Now", "dim"], ["looked 0s ago", "dim"], [waiting, "blocked"], ["runs wait", "muted"], [busy, "accent"], ["with a run", "muted"], [idle, "foreground"], ["idle", "muted"]];
const START = 1_000_000_000_000;
const DID: Text = ["What it did, and why", "dim"];
const NOTHING: Text[] = [DID, ["Nothing yet.", "dim"]];
/** How the light is drawn: its fill, the colour of its border, and that of the diamond in it, each null for none. */
type Light = [fill: string | null, edge: string | null, diamond: string | null];
const ON: Light = ["ansi2", null, null];
const HOLLOW: Light = [null, "muted", null];
const DIAMOND: Light = [null, null, "ansi1"];
/** A time of January 5, on this computer's clock, as hive notes it. */
const at = (hour: number, minute: number, second: number) => new Date(2026, 0, 5, hour, minute, second).toISOString();
const SPARE = { time: at(14, 21, 2), did: "rented", what: "rent-15", why: "a spare, with 9 of 32 rented" };
const SPARE_DRAWN: Text[] = [["14:21:02", "dim"], ["Rented", "accent"], ["rent-15", "foreground"], ["a spare, with 9 of 32 rented", "muted"]];

/** All that the section Level says, with the row of the level `marked` in the colour of a filled one. */
const section = (marked: string): Text[] => [
  ...["Level", "Level", "Rents a machine for", "Most", "Idle for"].map((text): Text => [text, "dim"]),
  ...TABLE.flatMap(([level, rents, most, idle]): Text[] => {
    const name = `${level[0]!.toUpperCase()}${level.slice(1)}`;
    if (level === marked) return [name, rents, most, idle].map((text) => [text, "background"]);
    return [[name, "foreground"], [rents, "muted"], [most, "foreground"], [idle, "muted"]];
  }),
];

/** Each row is how autoscaler.ts ended, all that the tile says then but for the section Level, with the colour of each, how the light is drawn, or null for none, the tooltips of the end and of the light, or null, and the level whose row is marked, or "none", or null when there are no rows. The section comes before Now. */
const DRAWN: [what: string, said: object, texts: Text[], light: Light | null, tips: [until: string | null, state: string | null], marked: string | null][] = [
  ["a level has no end, runs wait, machines are rented, and the scaler did nothing", says({ level: MODERATE, dispatcher: running(0.357 + 1, { waiting: 9, busy: 5, idle: 1 }) }), [TITLE, ...HOLDS, RUNNING, ...costs("$1.36"), ...now("9", "5", "1"), ...NOTHING], ON, [null, null], "moderate"],
  ["a level is set for a while, and none is rented", says({ level: { level: "low", until: "22 Dec 16:02" }, dispatcher: running(0) }), [TITLE, ["Low", "accent"], ["until 16:02", "muted"], RUNNING, ...costs("$0.00"), ...now("0", "0", "0"), ...NOTHING], ON, ["until 22 Dec 16:02", null], "low"],
  ["no dispatcher runs, and the scaler did something before", says({ level: MODERATE, dispatcher: { state: "off" }, did: { lines: [SPARE] } }), [TITLE, ...HOLDS, ["Not running", "muted"], ...costs("–"), ...now("–", "–", "–"), DID, ...SPARE_DRAWN], HOLLOW, [null, null], "moderate"],
  ["the dispatcher is of an older hive, which doesn't say which machines are rented", says({ level: MODERATE, dispatcher: running(null, { waiting: 4, busy: null, idle: null }) }), [TITLE, ...HOLDS, RUNNING, ...costs("–"), ...now("4", "–", "–"), ...NOTHING], ON, [null, null], "moderate"],
  ["the dispatcher can't answer", says({ level: MODERATE, dispatcher: { state: "unknown", problem: ANSWERED_500 } }), [TITLE, ...HOLDS, ["Unknown", "ansi1"], ...costs("–"), ...now("–", "–", "–"), ...NOTHING], DIAMOND, [null, ANSWERED_500], "moderate"],
  ["the level can't be read", says({ level: { level: null, problem: NO_LEVEL }, dispatcher: running(0.5, { idle: 1 }) }), [TITLE, ["–", "accent"], RUNNING, ...costs("$0.50"), [NO_LEVEL, "ansi1"], ...now("0", "0", "1"), ...NOTHING], ON, [null, null], "none"],
  ["what the scaler did can't be read", says({ level: MODERATE, dispatcher: running(0.5, { idle: 1 }), did: { lines: [], problem: FOLDER } }), [TITLE, ...HOLDS, RUNNING, ...costs("$0.50"), ...now("0", "0", "1"), DID, [FOLDER, "ansi1"]], ON, [null, null], "moderate"],
  ["autoscaler.ts fails", { code: 1, stdout: "", stderr: "file:///level.ts:1\n\nError: it broke\n    at readLevels" }, [TITLE, ["it broke", "ansi1"]], null, [null, null], null],
  ["autoscaler.ts ends without a word", { code: 137, stdout: "", stderr: "" }, [TITLE, ["node ended with 137", "ansi1"]], null, [null, null], null],
];
for (const [what, said, texts, light, tips, marked] of DRAWN) {
  test(`the Autoscaler tile says only what is so now, in the frame of the other tiles, when ${what}`, async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: START });
    const { see, answer, timers } = await tile(v3("compute"));
    const all = () => see().texts.map(({ text, color }) => [text, color]);
    assert.deepEqual(all(), [TITLE, ["Looking…", "muted"]]);
    await answer(says({ level: { level: "max", until: "1 Jan 09:07" }, dispatcher: running(7) }));
    const cx = context();
    timers[0]!.tick(cx);
    await answer(said);
    assert.equal(cx.later.notified, 1, "Herdr is asked to draw it again");
    const before = texts.findIndex(([text]) => text === "Now");
    assert.deepEqual(all(), marked === null ? texts : [...texts.slice(0, before), ...section(marked), ...texts.slice(before)]);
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

test("each line of the Autoscaler tile's list has its time, what was done in its colour, the machines or the levels, and the reason on one line, cut to fit with the whole of it in its tooltip", async () => {
  const { see, answer } = await tile(v3("compute"));
  see();
  const REFUSED = "hive can't reach AWS:\n  Unable to locate credentials.";
  await answer(says({ level: MODERATE, dispatcher: running(0), did: { lines: [
    { time: at(14, 21, 2), did: "rented", what: "rent-15, rent-16", why: "2 runs waited, with 6 of 8 rented" },
    { time: at(14, 12, 11), did: "refused", what: "", why: REFUSED },
    { time: at(9, 2, 48), did: "gave-back", what: "rent-2", why: "idle for 10 min, with no run waiting" },
    { time: new Date(2025, 11, 30, 23, 58, 20).toISOString(), did: "level", what: "low → moderate", why: "you set it, for 2h" },
  ] } }));
  const { ids } = see();
  const rows = [0, 1, 2, 3].map((i) => drawn(ids.get(`autoscaler-did-${i}`)).texts.map(({ text, color }) => [text, color]));
  assert.deepEqual(rows, [
    [["14:21:02", "dim"], ["Rented", "accent"], ["rent-15, rent-16", "foreground"], ["2 runs waited, with 6 of 8 rented", "muted"]],
    [["14:12:11", "dim"], ["Refused", "ansi1"], ["hive can't reach AWS: Unable to locate credentials.", "muted"]],
    [["09:02:48", "dim"], ["Gave back", "foreground"], ["rent-2", "foreground"], ["idle for 10 min, with no run waiting", "muted"]],
    [["23:58:20", "dim"], ["Level", "accent"], ["low → moderate", "foreground"], ["you set it, for 2h", "muted"]],
  ]);
  const cutOf = (id: string) => [ids.get(id).cut, ids.get(id).tip];
  assert.deepEqual([cutOf("autoscaler-did-what-0"), cutOf("autoscaler-did-why-1")], [[true, "rent-15, rent-16"], [true, REFUSED]]);
});

test("the Autoscaler tile lists the newest 200 of 250 lines, the newest first whatever their order in the file, in a list that scrolls in the height that is left", async (t) => {
  homeAlone(t);
  const line = (second: number, why: string) => ({ time: new Date(Date.UTC(2026, 11, 22, 14) + second * 1000).toISOString(), did: "rented", machines: ["rent-1"], why });
  const lines = Array.from({ length: 248 }, (_, i) => line((i * 97) % 248, `second ${(i * 97) % 248}`)); // Each second once, since 97 and 248 share no factor.
  lines.splice(40, 0, line(300, "the earlier in the file"));
  lines.splice(200, 0, line(300, "the later in the file"));
  writeFileSync(dispatcherFile("scaler.jsonl"), asFile(lines));
  const stdout = await printed();
  const { see, answer } = await tile(v3("compute"));
  see();
  await answer({ code: 0, stdout, stderr: "" });
  const { ids } = see();
  const rows = ids.get("autoscaler-did-rows").kids;
  assert.deepEqual(rows.map((row: any) => drawn(row).texts.at(-1)!.text), ["the later in the file", "the earlier in the file", ...Array.from({ length: 198 }, (_, i) => `second ${247 - i}`)]);
  // Any name that isn't there reads as a method of the kit's.
  const has = (el: any, ...names: string[]) => Object.fromEntries(names.filter((name) => name in el).map((name) => [name, el[name]]));
  const fits = (id: string) => has(ids.get(id), "grows", "leastHigh", "scrollsY");
  const { leastHigh: least, ...list } = fits("autoscaler-did");
  assert.deepEqual({ body: fits("autoscaler-body"), list, rows: fits("autoscaler-did-rows"), shrink: rows.filter((row: any) => !("fixed" in row)).length }, {
    body: { grows: true, leastHigh: 0, scrollsY: true }, // As high as the tile has room for, and not as what it holds, so that it scrolls in a low window.
    list: { grows: true }, // All the height that is left in a tall one.
    rows: { grows: true, leastHigh: 0, scrollsY: true },
    shrink: 0, // Or they would all be squeezed in, with nothing to scroll.
  });
  assert.ok(least >= 3 * rows[0].high, "in a low window the list keeps room for a few lines");
});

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
  timers[0]!.tick(cx);
  await answer(says({ level: MODERATE, dispatcher: running(0.5), did: { lines: [SPARE] } }));
  assert.equal(cx.later.notified, 2);
});

test("the Autoscaler tile says how long ago it last read, which goes on between two reads, only while it can be seen", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: START });
  const { see, answer, timers } = await tile(v3("compute"));
  const GOOD = says({ level: MODERATE, dispatcher: running(0) });
  /** How often the timer that draws has Herdr draw the tile, `ms` after the start. */
  const drawnAt = (ms: number) => {
    t.mock.timers.setTime(START + ms);
    const cx = context();
    timers[1]!.tick(cx);
    return cx.notified;
  };
  const looked = () => see().texts.map(({ text }) => text).filter((text) => text.startsWith("looked "));
  see();
  assert.equal(drawnAt(2000), 0, "nothing was read yet");
  await answer(GOOD);
  assert.deepEqual(looked(), ["looked 0s ago"], "since the read has ended, not since it began");
  assert.equal(drawnAt(10_000), 1);
  assert.deepEqual(looked(), ["looked 8s ago"]);
  assert.equal(world.asked.length, 1, "without a read");
  timers[0]!.tick(context());
  assert.deepEqual(looked(), ["looked 8s ago"], "the read hasn't ended");
  await answer(GOOD);
  assert.equal(drawnAt(10_000), 1);
  assert.deepEqual(looked(), ["looked 0s ago"], "also when it read the same");
  world.visible = false;
  assert.equal(drawnAt(12_000), 0, "the window is hidden");
  world.visible = true;
  for (const layout of [v3("overview"), layoutOf("hive")]) {
    world.layout = layout;
    assert.equal(drawnAt(14_000), 0, "another view shows");
  }
  world.layout = v3("compute");
  assert.equal(drawnAt(16_000), 1);
  for (const dispatcher of [{ state: "off" }, { state: "unknown", problem: ANSWERED_500 }]) {
    timers[0]!.tick(context());
    await answer(says({ level: MODERATE, dispatcher }));
    assert.deepEqual(looked(), ["looked 0s ago"]);
    assert.equal(drawnAt(Date.now() - START + 4000), 1, `it goes on too when the dispatcher is ${dispatcher.state}`);
    assert.deepEqual(looked(), ["looked 4s ago"]);
  }
  timers[0]!.tick(context());
  await answer({ code: 1, stdout: "", stderr: "" });
  assert.equal(drawnAt(26_000), 0, "it couldn't read, so it says no time");
});

test("the Autoscaler tile says in red why a rent was refused, cut short, with the whole of it in the tooltip, only while there is a reason", async () => {
  const { see, answer, timers } = await tile(v3("compute"));
  see();
  await answer(says({ level: MODERATE, dispatcher: running(0.5, { idle: 1, why: REFUSED }) }));
  const { texts, ids } = see();
  assert.deepEqual(texts.slice(-5).map(({ text, color }) => [text, color]), [["idle", "muted"], ["Rent refused", "ansi1"], [REFUSED.replace("\n  ", " "), "foreground"], ...NOTHING], "between the cells and the list, on one line");
  assert.equal(ids.get("autoscaler-refused-edge").edge, "ansi1");
  assert.deepEqual([ids.get("autoscaler-refused-tint")?.fill, ids.get("autoscaler-refused-tint")?.alpha], ["ansi1", 0.05]);
  const why = ids.get("autoscaler-refused-why");
  assert.deepEqual([why.cut, why.tip], [true, REFUSED]);
  timers[0]!.tick(context());
  await answer(says({ level: MODERATE, dispatcher: running(0.5, { idle: 1 }) }));
  assert.equal(see().ids.has("autoscaler-refused"), false);
});

test("the Autoscaler tile reads as Compute comes on and then every 15 seconds, but not while Overview or Vibe shows or the window is hidden", async () => {
  const { see, answer, timers } = await tile(v3("overview"));
  assert.deepEqual(timers.map(({ ms }: { ms: number }) => ms), [15_000, 2000], "the second only draws it again");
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
