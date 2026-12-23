// Starts hive: none
// The Rented tab: what rented.ts says of each kind of dispatcher, what the tab
// draws of that, to the character, when it reads, and how it sets the level at
// which hive rents, through level.ts.

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { isDeepStrictEqual, promisify } from "node:util";
import { machinesChart } from "../../herdr/mods/hive/rented-chart.js";
import { rentedNow } from "../../herdr/mods/hive/rented.ts";
import { LEVELS } from "../../src/runner/level.ts";
import { momentOf } from "../../src/runner/prices.ts";
import { OWN, dispatcherFile } from "../../src/runner/reach.ts";
import type { WorkerState } from "../../src/runner/reach.ts";
import { fakeAws } from "../fake-aws.ts";
import type { AwsAnswer } from "../fake-aws.ts";
import { setEnv } from "../fake-claude.ts";
import { fakeDispatcher } from "../fake-dispatcher.ts";
import { THEME, context, fakeHerdr, newWorld, read as drawn, world } from "../fake-herdr.ts";

const worker = (name: string, more: Partial<WorkerState> = {}): WorkerState => ({ name, state: "idle", why: null, since: 5, checkout: null, isConnected: true, ...more });
/** Up since another moment than the one since when the worker stands as it does. */
const RENTED = { price: 0.357, since: 3, cost: 0.77 };
const COST = { today: 4.2, week: 11.05 };
/** What rented.ts gives of a rented machine, which is idle unless `more` says otherwise. */
const row = (name: string, more: object = {}) => ({ name, state: "idle", text: "idle", more: null, since: 5, tests: null, isOff: false, tier: 1, rented: RENTED, ...more });

/** Each row is the status and the state that the dispatcher answers with, and what rented.ts gives then, or the reason it fails with. */
const DISPATCHERS: [what: string, status: number, state: object, gives: object | RegExp][] = [
  ["has a rented machine, one with no price, and a rented one that has gone", 200, { workers: [worker(OWN), worker("mini-2", { rented: RENTED }), worker("mini-1"), worker("mini-3", { state: "unreachable", isConnected: false })], waiting: [], rentedCost: COST }, { machines: [row("mini-2")], cost: COST }],
  ["has rented machines that run tests, are switched off and can't take runs, all connected, and not in the order of their names", 200, { workers: [worker(OWN), worker("mini-3", { state: "unreachable", why: "just isn't installed", rented: RENTED }), worker("mini-1", { state: "busy", checkout: "/code/a", rented: RENTED }), worker("mini-2", { state: "off", isOff: true, rented: RENTED })], waiting: [], rentedCost: COST }, {
    machines: [
      row("mini-1", { state: "busy", text: "a", more: "a, in /code/a" }),
      row("mini-2", { state: "off", text: "off", more: "switched off for test runs", isOff: true }),
      row("mini-3", { state: "unreachable", text: "unreachable", more: "can't run the tests: just isn't installed" }),
    ],
    cost: COST,
  }],
  ["has rented machines with numbers in their names, one of them with a user in front", 200, { workers: [worker(OWN), worker("rent-11", { rented: RENTED }), worker("you@rent-2", { rented: RENTED })], waiting: [], rentedCost: COST }, { machines: [row("you@rent-2"), row("rent-11")], cost: COST }],
  ["has no rented machine", 200, { workers: [worker(OWN), worker("mini-1")], waiting: [], rentedCost: COST }, { machines: [], cost: COST }],
  ["is of an older hive, which doesn't say what they cost", 200, { workers: [worker(OWN)], waiting: [] }, { machines: [], cost: null }],
  ["is of an older hive, which says what one costs, and not what all do", 200, { workers: [worker(OWN), worker("rented-1", { rented: RENTED })], waiting: [] }, { machines: [row("rented-1")], cost: null }],
  ["is of a hive so old that it can't say how its machines stand", 404, {}, /^The dispatcher is of an older hive, so it can't say which machines run the tests\./],
  ["refuses the token", 401, {}, /^The dispatcher didn't say how its machines stand\. It answered with 401\.$/],
];
for (const [what, status, state, gives] of DISPATCHERS) {
  test(`rented.ts gives ${gives instanceof RegExp ? "the reason" : "what it says of the rented machines"} when the dispatcher ${what}`, async (t) => {
    await fakeDispatcher(t, (to) => to.writeHead(status).end(JSON.stringify(state)));
    if (gives instanceof RegExp) await assert.rejects(rentedNow(), (error: Error) => gives.test(error.message));
    else assert.deepEqual(await rentedNow(), gives);
  });
}

/** Gives the test a home folder of its own, with a dispatcher's folder, and no dispatcher that runs. */
function noDispatcher(t: TestContext): void {
  const home = mkdtempSync(path.join(tmpdir(), "hive-home-"));
  t.after(() => rmSync(home, { recursive: true }));
  setEnv(t, "HOME", home);
  mkdirSync(path.dirname(dispatcherFile("rent-level")), { recursive: true });
}

test("rented.ts gives no cost while no dispatcher runs", async (t) => {
  noDispatcher(t);
  assert.deepEqual(await rentedNow(), { machines: [], cost: null });
});

const LOW = ": the dispatcher rents a machine for each run that has waited 10 minutes, 5 at most, and gives each back after 3 minutes with no run. A run that no busy machine could take doesn't wait.";
const LOW_UNTIL = `The level is low until 22 Dec 16:02, and then off${LOW}\n1 machine is rented.`;
const OFF = "The level is off: the dispatcher rents no machines, and gives each one that is rented back once it has no run and no run waits for it.\nNo machine is rented.\nNo dispatcher is running, so this counts once one runs.";
const NO_LEVEL = "~/.hive/dispatcher/rent-level has no level that hive knows. The levels are low, moderate, aggressive, max and off. Set one with hive rent level <level>.";
const NO_AWS = "hive can't reach AWS with this computer's sign-in: Unable to locate credentials. Sign in, such as with aws sso login or aws configure, and run this again.";
const ANSWERED_500 = "The dispatcher didn't say how its machines stand. It answered with 500.";
/** What a dispatcher with a rented machine answers, when that is how it rents. */
const renting = (rented: number | null, why: string | null) => ({ workers: [worker(OWN), worker("mini-1", { rented: RENTED })], waiting: [], rentedCost: COST, renting: { rented, why } });
const ONE_UP = { machines: [row("mini-1")], cost: COST };

/** Each row is the file with the level, or null for none, what the dispatcher answers, or 500 for an error, or null when none runs, what aws answers, what rented.ts prints, with ~ for the test's home folder, and how often it calls aws. */
const PRINTS: [what: string, file: string | null, dispatcher: object | 500 | null, aws: AwsAnswer, prints: object, calls: number][] = [
  ["off when none was set and no dispatcher runs", null, null, "never", { level: { level: "off", text: OFF }, machines: [], cost: null }, 0],
  ["until when a level for a while holds, and which one is next", "low 2099-12-22T10:32:00.000Z\noff\n", renting(1, null), "never", { level: { level: "low", text: LOW_UNTIL }, ...ONE_UP }, 0],
  ["why the dispatcher can't reach AWS", "low\n", renting(null, NO_AWS), "never", { level: { level: "low", text: `The level is low${LOW}\nHow many machines are rented can't be told.\n${NO_AWS}` }, ...ONE_UP }, 0],
  ["why it can't reach AWS itself when no dispatcher runs", "low\n", null, { says: "Unable to locate credentials" }, { level: { level: "low", text: `The level is low${LOW}\nHow many machines are rented can't be told.\n${NO_AWS}\nNo dispatcher is running, so this counts once one runs.` }, machines: [], cost: null }, 1],
  ["the level beside why the dispatcher can't say how its machines stand", "low\n", 500, { prints: { Reservations: [] } }, { level: { level: "low", text: `The level is low${LOW}\nNo machine is rented.\n${ANSWERED_500}` }, problem: ANSWERED_500 }, 1],
  ["a sign for each control character in what aws says", "low\n", null, { says: "\u001b[31mNo\u0007 sign-in\u001b[0m" }, { level: { level: "low", text: `The level is low${LOW}\nHow many machines are rented can't be told.\n${NO_AWS.replace("Unable to locate credentials", "␛[31mNo␇ sign-in␛[0m")}\nNo dispatcher is running, so this counts once one runs.` }, machines: [], cost: null }, 1],
  ["a sign for each control character in what the dispatcher says, of AWS and of a machine", "low\n", { ...renting(null, "\u001b[31mNo sign-in"), workers: [worker(OWN), worker("mini-1", { state: "unreachable", why: "\u001b[31mno just", rented: RENTED })] }, "never", { level: { level: "low", text: `The level is low${LOW}\nHow many machines are rented can't be told.\n␛[31mNo sign-in` }, machines: [row("mini-1", { state: "unreachable", text: "unreachable", more: "can't run the tests: ␛[31mno just" })], cost: COST }, 0],
  ["why the level can't be read, beside the machines", "fast\n", renting(1, null), "never", { level: { level: null, text: NO_LEVEL }, ...ONE_UP }, 0],
];
for (const [what, file, dispatcher, aws, prints, calls] of PRINTS) {
  test(`rented.ts prints ${what}`, async (t) => {
    await answering(t, dispatcher);
    if (file !== null) writeFileSync(dispatcherFile("rent-level"), file);
    setEnv(t, "TZ", "Asia/Kolkata");
    const called = fakeAws(t, aws);
    assert.deepEqual(await printed(), { ...prints, chart: null }, "no line is kept of the last 24 hours");
    assert.equal(called().length, calls);
  });
}

/** Gives the test a home folder of its own, with a dispatcher that answers that, or 500 for an error, or with none for null. */
async function answering(t: TestContext, dispatcher: object | 500 | null): Promise<void> {
  if (dispatcher === null) noDispatcher(t);
  else await fakeDispatcher(t, (to) => to.writeHead(dispatcher === 500 ? 500 : 200).end(JSON.stringify(dispatcher === 500 ? {} : dispatcher)));
}

/** What rented.ts prints, with ~ for the test's home folder. */
async function printed() {
  // Not execFileSync, since the dispatcher answers from this process.
  const { stdout } = await promisify(execFile)(process.execPath, [path.join(import.meta.dirname, "../../herdr/mods/hive/rented.ts")], { timeout: 60_000, killSignal: "SIGKILL" });
  return JSON.parse(stdout.replaceAll(process.env.HOME!, "~"));
}

/** Each row is what the dispatcher answers, or 500 for an error, or null when none runs. */
const WITH_CHART: [what: string, dispatcher: object | 500 | null][] = [
  ["a dispatcher answers", renting(1, null)],
  ["the dispatcher can't say how its machines stand", 500],
  ["no dispatcher runs", null],
];
for (const [what, dispatcher] of WITH_CHART) {
  test(`rented.ts prints the chart of the lines that are kept, without a damaged one, when ${what}`, async (t) => {
    await answering(t, dispatcher);
    fakeAws(t, "never");
    const before = Date.now();
    const lines = [[300, 1, 0, 1, 0], [20, 4, 6, 7, 2], [1, 2, 1, 3, 0]].map(([ago, own, rented, running, waiting]) => ({ time: new Date(before - ago! * 60_000).toISOString(), own: own!, rented: rented!, running: running!, waiting: waiting! }));
    writeFileSync(dispatcherFile("load.jsonl"), `${lines.map((line) => JSON.stringify(line)).join("\n")}\n{"time":"20`);
    const { chart } = await printed();
    const charts = [before, Date.now()].map((now) => machinesChart(lines, now)); // Another quarter hour may have begun meanwhile.
    assert.ok(charts.some((one) => isDeepStrictEqual(one, chart)), JSON.stringify(chart));
    assert.deepEqual(chart.scale, [0, 3, 6, 9, 12]);
  });
}

test("rented.ts prints why the file of the last 24 hours can't be read, beside the rest", async (t) => {
  await answering(t, renting(1, null));
  mkdirSync(dispatcherFile("load.jsonl")); // Which no one can read as a file.
  const { chart, machines, level } = await printed();
  assert.match(chart.problem, /^EISDIR/);
  assert.deepEqual([machines, level.level], [ONE_UP.machines, "off"]);
});

const MAX_REFUSED = "Max holds 32 machines, at about $4.20 an hour, so it needs a time.";
/** What hive says that a level does, by its name. */
const DOES: Record<string, string> = { low: LOW, max: ": the dispatcher rents 32 machines at once, on spot only, and gives none back for being idle." };
/** Each row is what level.ts is given while moderate holds, and for how long that level then holds, with null for no end, or why it is refused. */
const SETS: [args: string[], gives: number | null | string][] = [
  [["low"], null],
  [["low", "30m"], 30 * 60_000],
  [["low", "1h"], 60 * 60_000],
  [["low", "2h"], 120 * 60_000],
  [["low", "4h"], 240 * 60_000],
  [["max", "2h"], 120 * 60_000],
  [["max", "10m"], 10 * 60_000],
  [["low", "3h"], "A level can be set for 10m, 30m, 1h, 2h or 4h here, and not for 3h."],
  [["fast"], "There is no level called fast. The levels are low, moderate, aggressive, max and off."],
  [["\u001b[31mfast"], "There is no level called ␛[31mfast. The levels are low, moderate, aggressive, max and off."],
  [["max"], MAX_REFUSED],
  [[], "Give a level, and a time or none, as in low 2h."],
  [["low", "2h", "more"], "Give a level, and a time or none, as in low 2h."],
];
for (const [args, gives] of SETS) {
  test(`level.ts ${typeof gives === "string" ? "refuses" : "sets"} ${JSON.stringify(args)}, and says ${typeof gives === "string" ? "why" : "what the level does"}`, async (t) => {
    noDispatcher(t);
    const called = fakeAws(t, "never");
    const file = dispatcherFile("rent-level");
    writeFileSync(file, "moderate\n");
    const before = Date.now();
    const { code = 0, stdout, stderr } = await promisify(execFile)(process.execPath, [path.join(import.meta.dirname, "../../herdr/mods/hive/level.ts"), ...args], { timeout: 60_000, killSignal: "SIGKILL" }).catch((error) => error);
    const after = Date.now();
    const kept = readFileSync(file, "utf8");
    assert.equal(called().length, 0);
    if (typeof gives === "string") return assert.deepEqual([code, stdout, stderr, kept], [1, "", `${gives}\n`, "moderate\n"]);
    const [level] = args;
    let until = "";
    if (gives === null) assert.equal(kept, `${level}\n`);
    else {
      const ends = Date.parse(new RegExp(`^${level} (\\S+)\\nmoderate\\n$`).exec(kept)?.[1] ?? assert.fail(kept));
      assert.ok(ends >= before + gives && ends <= after + gives, kept);
      until = ` until ${momentOf(ends)}, and then moderate`;
    }
    assert.deepEqual([code, stdout, stderr], [0, `The level is ${level}${until}${DOES[level!]}\nNo dispatcher is running, so this counts once one runs.\n`, ""]);
  });
}

const stack = (active: string) => ({ id: "right-body", active, children: [] });
const says = (data: object) => ({ code: 0, stdout: JSON.stringify(data), stderr: "" });

const MINUTE = 60_000;
/** The moment at which the tab is drawn, by the local time. */
const NOW = new Date(2026, 11, 21, 19, 35).getTime();

/** The tab in a world of its own, at NOW, with the terminals showing. */
async function tab(t: TestContext) {
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  fakeHerdr();
  (globalThis as any).window = { paint_path: (path: object, color: string) => ({ size_full: () => ({ kids: [], painted: color, path }) }) }; // Herdr's own, for the light of one that is unreachable and the chart's line.
  newWorld({ layout: stack("work"), tabs: [{ id: "t1", active: true }] });
  const { RentedView }: any = await import("../../herdr/mods/hive/rented.js"); // TypeScript takes it for rented.ts, which is beside it.
  const start = context();
  const view = new RentedView(start);
  const see = (width = 800) => drawn(view.draw(THEME, false, width, 600, context()));
  const texts = () => see().texts.map(({ text }) => text);
  /** Ends the read that goes on. */
  const answer = async (said: object) => {
    world.reads.shift()(said);
    await new Promise(setImmediate);
  };
  /** Ends what was started last. */
  const endLast = async (said: object) => {
    world.reads.pop()(said);
    await new Promise(setImmediate);
  };
  return { see, texts, answer, endLast, timer: start.timers[0]!, blinks: start.timers[1]!, timers: start.timers.length };
}

/** What rented.ts gives of a machine that is up since 17:25 and idle for 9 minutes at NOW, with what `rented` and `more` change. */
const up = (name: string, rented: object = {}, more: object = {}) => row(name, { since: NOW - 9 * MINUTE, ...more, rented: { ...RENTED, since: NOW - 130 * MINUTE, ...rented } });
const HEADS = ["Machine", "Doing", "An hour", "Up since", "Cost"];
/** What the table's row of that machine says. */
const cells = (name: string, price = "$0.357") => [name, "idle · 9m", price, "since 17:25, 2 h 10 min", "at least $0.77"];

const GOOD = says({ machines: [up("mini-1"), up("mini-2")], cost: COST });
const CANT = "The dispatcher doesn't say what rented machines cost. Start it, or start it again.";
const REASON = "The dispatcher didn't say how its machines stand. It answered with 401.";
/** What node says of what isn't JSON. */
const NOT_JSON = (() => {
  try {
    return JSON.parse("not json");
  } catch (error) {
    return (error as Error).message;
  }
})();

/** What the last three bars of the chart say under the pointer, and what the one alone before them does. */
const TIPS = ["13:45 to 14:00 · 0 own machines · 0 rented · 0 runs, 0 of them waiting", "14:00 to 14:15 · 1 own machine · 0 rented · 1 run, 0 of them waiting", "14:15 to 14:30 · 4 own machines · 6 rented · 9 runs, 3 of them waiting"];
const TIP_ALONE = "13:00 to 13:15 · 0 own machines · 0 rented · 3 runs, 3 of them waiting";
/** A chart as rented.ts prints it: of 4 own machines, 6 rented ones and 9 runs now, one own one and one run before that, no machine and no run before that, and no line before, but for one quarter hour with 3 runs. */
const CHART = {
  bars: [...Array.from({ length: 90 }, () => null), { own: 0, rented: 0, tip: TIP_ALONE }, null, null, { own: 0, rented: 0, tip: TIPS[0] }, { own: 8, rented: 0, tip: TIPS[1] }, { own: 32, rented: 48, tip: TIPS[2] }],
  line: [[[94.25, 75]], [[97.5, 100], [98.5, 92], [99.5, 25]]],
  scale: [0, 3, 6, 9, 12],
};
const CHART_HEAD = "Runs and machines, last 24 hours";
const CHART_SAYS = ["0", "3", "6", "9", "12", "own machines", "rented machines", "runs, running and waiting"];

const FOREVER = "until I change it";
/** What the dropdowns and the button say when that level holds and nothing was picked. */
const controls = (level: string) => [level, FOREVER, "Set"];

/** Each row is how rented.ts ended, all that the tab says then, and the tooltip of the line with the totals, or of what is there in place of it, if any. */
const DRAWN: [what: string, said: object, texts: string[], tip?: string][] = [
  ["two machines at 0.357 are up", GOOD, ["2 up · $0.71 an hour · today at least $4.20 · 7 days at least $11.05", ...HEADS, ...cells("mini-1"), ...cells("mini-2")]],
  ["one is up", says({ machines: [up("mini-1", { price: 2 })], cost: { today: 0, week: 1234.5 } }), ["1 up · $2.00 an hour · today at least $0.00 · 7 days at least $1234.50", ...HEADS, ...cells("mini-1", "$2")]],
  ["none is up", says({ machines: [], cost: COST }), ["0 up · $0.00 an hour · today at least $4.20 · 7 days at least $11.05", "No rented machine is up."]],
  ["the dispatcher doesn't say", says({ machines: [], cost: null }), [CANT]],
  ["the dispatcher says what one costs, and not what all do", says({ machines: [up("mini-1")], cost: null }), [CANT]],
  ["rented.ts fails", { code: 1, stdout: "", stderr: `file:///stands.ts:51\n\nError: ${REASON}\n    at standsHere` }, [CANT], REASON],
  ["rented.ts ends without a word, as when it is killed", { code: 137, stdout: "", stderr: "" }, [CANT], "node ended with 137"],
  ["rented.ts prints no JSON", { code: 0, stdout: "not json", stderr: "" }, [CANT], NOT_JSON],
  ["node can't be started", Promise.reject(new Error("No such program: node")), [CANT], "No such program: node"],
  ["a level is set for a while", says({ level: { level: "low", text: LOW_UNTIL }, machines: [up("mini-1")], cost: COST }), [LOW_UNTIL, ...controls("low"), "1 up · $0.36 an hour · today at least $4.20 · 7 days at least $11.05", ...HEADS, ...cells("mini-1")]],
  ["no dispatcher runs, and the level is off", says({ level: { level: "off", text: OFF }, machines: [], cost: null }), [OFF, ...controls("off"), CANT]],
  ["the level is known, and the dispatcher can't say how its machines stand", says({ level: { level: "low", text: LOW_UNTIL }, problem: REASON }), [LOW_UNTIL, ...controls("low"), CANT], REASON],
  ["the level can't be read", says({ level: { level: null, text: NO_LEVEL }, machines: [up("mini-1")], cost: COST }), [NO_LEVEL, ...controls("–"), "1 up · $0.36 an hour · today at least $4.20 · 7 days at least $11.05", ...HEADS, ...cells("mini-1")]],
  ["there is a chart, and none is up", says({ machines: [], cost: COST, chart: CHART }), ["0 up · $0.00 an hour · today at least $4.20 · 7 days at least $11.05", "No rented machine is up.", CHART_HEAD, ...CHART_SAYS]],
  ["there is a chart, and the dispatcher can't say how its machines stand", says({ problem: REASON, chart: CHART }), [CANT, CHART_HEAD, ...CHART_SAYS], REASON],
  ["nothing is kept of the last 24 hours", says({ machines: [up("mini-1", { price: 2 })], cost: COST, chart: null }), ["1 up · $2.00 an hour · today at least $4.20 · 7 days at least $11.05", ...HEADS, ...cells("mini-1", "$2"), CHART_HEAD, "Nothing is kept of the last 24 hours yet."]],
  ["the last 24 hours can't be read", says({ machines: [], cost: null, chart: { problem: "EACCES: permission denied" } }), [CANT, CHART_HEAD, "Couldn't read the last 24 hours: EACCES: permission denied"]],
];
for (const [what, said, texts, tip] of DRAWN) {
  if (said instanceof Promise) said.catch(() => {}); // It is only awaited once its test runs.
  test(`the Rented tab says only what is so now, after a read with two machines up, when ${what}, and has ${texts.includes("Set") ? "only the level" : "nothing"} to click`, async (t) => {
    const it = await tab(t);
    world.layout = stack("rented");
    assert.deepEqual(it.texts(), ["Looking…"]);
    await it.answer(GOOD);
    it.timer.tick(context());
    await it.answer(said);
    assert.deepEqual(it.texts(), texts);
    const { ids } = it.see();
    const line = ids.get("rented-line");
    assert.equal("tip" in line ? line.tip : undefined, tip); // Any name that isn't there reads as a method of the kit's.
    // With no level that could be read, there is nothing to set until one is picked.
    const clicks = !texts.includes("Set") ? [] : ["rented-set-level", "rented-set-time", ...(texts.includes("–") ? [] : ["rented-set"])];
    assert.deepEqual([...ids].filter(([, element]) => "click" in element).map(([id]) => id), clicks);
    if (texts.includes("Set")) assert.equal(alphaOf(ids.get("rented-set")), texts.includes("–") ? 0.45 : 1, "dimmed with nothing to set, as the design's opacity-waiting has it");
    assert.deepEqual(world.asked, Array.from({ length: 2 }, () => ["node", ["/home/herdr/mods/hive/rented.ts"], { timeout: 40_000 }]));
  });
}

/** An element's opacity, which is 1 when it was given none. */
const alphaOf = (element: any) => ("alpha" in element ? element.alpha : 1);
/** The background that the pointer lays over what a control has in it, or null for none. */
const lights = (control: any): string | null => ("hovered" in control.kids[0] ? control.kids[0].hovered({ bg: (color: string) => color }) : null);

/** What rented.ts gives while that level holds, or none that can be read. */
const holding = (level: string | null) => says({ level: { level, text: `Now ${level}.` }, machines: [], cost: COST });
const DONE = { code: 0, stdout: "The level is set.\n", stderr: "" };

/** The open tab once it has read that this level holds, with what its controls say and a click on one, by the end of its id. */
async function setting(t: TestContext, level: string | null = "moderate") {
  const it = await tab(t);
  world.layout = stack("rented");
  it.see();
  await it.answer(holding(level));
  const says = () => ["level", "time"].map((which) => textsOf(it.see().ids.get(`rented-set-${which}`))[0]).concat(textsOf(it.see().ids.get("rented-set")));
  const click = (which: string) => {
    const cx = context();
    it.see().ids.get(`rented-set${which}`).click({}, cx);
    cx.open = false; // The call has returned, as it does before level.ts ends.
    assert.equal(cx.notified > 0, true, "it is drawn again");
    return cx;
  };
  const has = (which: string) => it.see().ids.has(`rented-set${which}`);
  /** What level.ts was run with, each time. */
  const sets = () => world.asked.filter(([, [script]]: [string, string[]]) => script!.endsWith("/level.ts"));
  return { ...it, says, click, has, sets };
}

/** Each row is the level that holds, or null for none that can be read, what is picked, what the dropdowns then say, and what Set gives level.ts. */
const PICKS: [holds: string | null, picks: string[], says: string[], args: string[]][] = [
  ["moderate", [], ["moderate", FOREVER], ["moderate"]],
  ["moderate", ["level-off"], ["off", FOREVER], ["off"]],
  [null, ["level-low"], ["low", FOREVER], ["low"]],
  ["off", ["level-low", "time-30m"], ["low", "30 minutes"], ["low", "30m"]],
  ["off", ["time-1h", "level-aggressive"], ["aggressive", "1 hour"], ["aggressive", "1h"]],
  ["off", ["level-max", "time-2h"], ["max", "2 hours"], ["max", "2h"]],
  ["low", ["time-4h"], ["low", "4 hours"], ["low", "4h"]],
  ["low", ["time-4h", "time-forever"], ["low", FOREVER], ["low"]],
];
for (const [holds, picks, says, args] of PICKS) {
  test(`Set runs level.ts with ${args.join(" ")} once ${picks.join(" and ") || "nothing"} is picked while ${holds ?? "no known level"} holds`, async (t) => {
    const it = await setting(t, holds);
    for (const pick of picks) {
      it.click(`-${pick.split("-")[0]}`);
      it.click(`-${pick}`);
      assert.equal(it.has(`-${pick}`), false, "a click on a choice closes the menu");
    }
    assert.deepEqual(it.says(), [...says, "Set"]);
    it.click("");
    assert.deepEqual(it.sets(), [["node", ["/home/herdr/mods/hive/level.ts", ...args]]]);
  });
}

test("each dropdown opens right under itself with its choices, the one that is set marked, and only one is open at a time", async (t) => {
  const it = await setting(t);
  const menu = (which: string) => {
    const { kids } = it.see().ids.get(`rented-set-${which}-menu`);
    return kids.map((choice: any) => [textsOf(choice)[0], "fill" in choice.kids[0] ? choice.kids[0].fill : null]);
  };
  const lit = (which: string) => drawn(it.see().ids.get(`rented-set-${which}`)).fills.includes("selected");
  /** What is drawn right under that dropdown, by its id. */
  const under = (which: string) => {
    const above = (tree: any): any => (typeof tree !== "object" ? undefined : tree.kids.some((kid: any) => kid.elementId === `rented-set-${which}`) ? tree : tree.kids.map(above).find(Boolean));
    const ids = above(it.see().ids.get("rented")).kids.map((kid: any) => kid.elementId);
    return ids.slice(ids.indexOf(`rented-set-${which}`) + 1);
  };
  const lighten = () => ["-level", "-time", ""].map((which) => lights(it.see().ids.get(`rented-set${which}`)));
  assert.deepEqual(lighten(), ["hover", "hover", "hover"]);
  assert.deepEqual(["-level", "-time", ""].map((which) => it.see().ids.get(`rented-set${which}`).fill), ["raised", "raised", "raised"], "the hover is laid over this");
  it.click("-level");
  assert.deepEqual([under("level"), under("time"), lighten()], [["rented-set-level-menu"], [], [null, "hover", "hover"]], "one that is open stays selected under the pointer");
  assert.deepEqual(menu("level"), [["off", null], ["low", null], ["moderate", "accent"], ["aggressive", null], ["max", null]]);
  assert.deepEqual(menu("level").map(([level]: string[]) => level).sort(), Object.keys(LEVELS).sort(), "all that hive has");
  assert.deepEqual([lit("level"), lit("time"), it.has("-time-menu")], [true, false, false]);
  it.click("-time");
  assert.deepEqual(menu("time"), [[FOREVER, "accent"], ["30 minutes", null], ["1 hour", null], ["2 hours", null], ["4 hours", null]]);
  assert.deepEqual([lit("level"), lit("time"), it.has("-level-menu")], [false, true, false]);
  assert.deepEqual([under("level"), under("time")], [[], ["rented-set-time-menu"]]);
  it.click("-time");
  assert.deepEqual([it.has("-level-menu"), it.has("-time-menu")], [false, false]);
});

test("while level.ts runs, Set says so and nothing takes a click, and then the picks are forgotten and the tab reads the new level at once", async (t) => {
  const it = await setting(t);
  it.click("-level");
  it.click("-level-low");
  it.click("-time");
  const { ids: before } = it.see(); // As they were drawn before the click.
  const set = it.click("");
  assert.deepEqual(it.says(), ["low", FOREVER, "Setting…"]);
  const { ids } = it.see();
  assert.deepEqual([...ids].filter(([, element]) => "click" in element), []);
  const three = ["rented-set-level", "rented-set-time", "rented-set"].map((id) => ids.get(id));
  assert.deepEqual([three.map(alphaOf), three.map(lights)], [[0.45, 0.45, 1], [null, null, null]], "the dropdowns wait");
  for (const id of ["rented-set", "rented-set-level", "rented-set-time", "rented-set-time-2h"]) before.get(id).click({}, context());
  assert.equal(it.sets().length, 1);
  assert.deepEqual([it.says(), it.has("-time-menu")], [["low", FOREVER, "Setting…"], false]);
  assert.equal(world.asked.length, 2);
  assert.equal(set.later.notified, 0);
  await it.endLast(DONE);
  assert.equal(set.later.notified, 1, "it is drawn again, whatever the read then gives");
  assert.deepEqual(it.says(), ["moderate", FOREVER, "Set"], "until the read has ended");
  assert.equal(world.asked.length, 3, "it reads at once");
  await it.endLast(holding("low"));
  assert.deepEqual(it.texts().slice(0, 4), ["Now low.", "low", FOREVER, "Set"]);
});

test("the square before Setting… blinks while level.ts runs and the tab can be seen, and nothing is drawn again for it else", async (t) => {
  const it = await setting(t);
  /** Whether the timer has the tab drawn again, and how strong the square is then, or null for none. */
  const blink = () => {
    const cx = context();
    it.blinks.tick(cx);
    const [square] = it.see().ids.get("rented-set").kids[0].kids;
    return [cx.notified, typeof square === "string" ? null : alphaOf(square)];
  };
  assert.equal(it.blinks.ms, 440, "4 of the design's frames, so that it is back after 8");
  assert.deepEqual(blink(), [0, null]);
  it.click("");
  assert.equal(alphaOf(it.see().ids.get("rented-set").kids[0].kids[0]), 1);
  assert.deepEqual([blink(), blink(), blink()], [[1, 0.25], [1, 1], [1, 0.25]]);
  world.visible = false;
  assert.equal(blink()[0], 0, "the window is hidden");
  world.visible = true;
  world.layout = stack("work");
  assert.equal(blink()[0], 0, "another tab shows");
  world.layout = stack("rented");
  await it.endLast(DONE);
  assert.deepEqual(blink(), [0, null]);
});

test("closing the tab forgets what was picked and the open menu, and not that level.ts runs", async (t) => {
  const it = await setting(t);
  const reopen = () => {
    world.layout = stack("work");
    it.see();
    world.layout = stack("rented");
  };
  it.click("-level");
  it.click("-level-low");
  it.click("-time");
  reopen();
  assert.deepEqual([it.says(), it.has("-time-menu")], [["moderate", FOREVER, "Set"], false]);
  await it.endLast(holding("moderate"));
  it.click("");
  reopen();
  assert.deepEqual([it.says()[2], "click" in it.see().ids.get("rented-set")], ["Setting…", false]);
  assert.equal(it.sets().length, 1);
});

for (const isOldFirst of [true, false]) {
  test(`what a read gives that began before Set ended is dropped, when it ends ${isOldFirst ? "before" : "after"} the one that Set started`, async (t) => {
    const it = await setting(t);
    it.timer.tick(context());
    it.click("");
    await it.endLast(DONE);
    assert.equal(world.reads.length, 2, "it doesn't wait for the old one");
    if (isOldFirst) {
      await it.answer(holding("aggressive"));
      assert.equal(it.says()[0], "moderate");
      it.timer.tick(context());
      assert.equal(world.reads.length, 1, "the new one still goes on");
    }
    await it.endLast(holding("low"));
    if (!isOldFirst) await it.answer(holding("aggressive"));
    assert.equal(it.says()[0], "low");
    it.timer.tick(context());
    assert.equal(world.reads.length, 1, "it goes on reading");
  });
}

test("why Set was refused is said in red beside the level that holds, until the next Set or until the tab is closed", async (t) => {
  const it = await setting(t);
  const why = () => {
    const line = it.see().ids.get("rented-why");
    return line === undefined ? null : [textsOf(line)[0], line.color];
  };
  /** Clicks Set with max picked, and has level.ts refuse it. */
  const refused = async () => {
    it.click("-level");
    it.click("-level-max");
    it.click("");
    assert.equal(why(), null, "a new Set takes the last reason away");
    await it.endLast({ code: 1, stdout: "", stderr: `${MAX_REFUSED}\n` });
  };
  await refused();
  assert.deepEqual([why(), it.says()], [[MAX_REFUSED, "ansi1"], ["moderate", FOREVER, "Set"]]);
  await it.endLast(holding("moderate"));
  assert.deepEqual(why(), [MAX_REFUSED, "ansi1"], "the read after it leaves it there");
  await refused();
  await it.endLast({ code: 1, stdout: "", stderr: "" });
  assert.deepEqual(why(), [MAX_REFUSED, "ansi1"], "also when the read fails, so that no level is there");
  world.layout = stack("work");
  it.see();
  world.layout = stack("rented");
  assert.equal(why(), null);
  await it.endLast(holding("moderate"));

  it.click("-level");
  it.click("-level-low");
  it.click("");
  world.layout = stack("work");
  await it.endLast({ code: 137, stdout: "", stderr: "" });
  world.layout = stack("rented");
  assert.deepEqual([why(), it.says()[0]], [null, "moderate"], "it was closed as Set ended");
});

/** Each row is how level.ts ended without a word of hive's, and why the tab then says that nothing was set. */
const UNSAID: [what: string, ended: () => object, why: string][] = [
  ["is killed", () => ({ code: 137, stdout: "", stderr: "" }), "node ended with 137"],
  ["can't be started", () => Promise.reject(new Error("No such program: node")), "No such program: node"],
];
for (const [what, ended, why] of UNSAID) {
  test(`the tab says why nothing was set, and can set again, when level.ts ${what}`, async (t) => {
    const it = await setting(t);
    it.click("");
    await it.endLast(ended());
    const line = it.see().ids.get("rented-why");
    assert.deepEqual([textsOf(line), line.color, it.says()], [[why], "ansi1", ["moderate", FOREVER, "Set"]]);
    it.click("");
    assert.equal(it.sets().length, 2);
  });
}

/** What the open tab draws at that width once rented.ts has given those machines, by id. */
async function idsOver(t: TestContext, machines: object[], width?: number) {
  const it = await tab(t);
  world.layout = stack("rented");
  it.see();
  await it.answer(says({ machines, cost: COST }));
  return it.see(width).ids;
}

const textsOf = (element: object) => drawn(element).texts.map(({ text }) => text);
/** An element's tooltip, or undefined for none, since any name that isn't there reads as a method of the kit's. */
const tipOf = (element: any) => ("tip" in element ? element.tip : undefined);

/** Each light is as the Machines tab has it: a square in the accent colour, a hollow one, and a red diamond. */
const LIGHTS = {
  filled: (light: any) => assert.deepEqual([light.fill, light.kids.length], ["accent", 0]),
  hollow: (light: any) => assert.deepEqual(["fill" in light, light.edge, light.kids.length], [false, "dim", 0]),
  alert: (light: any) => assert.equal(light.kids[0].painted, "ansi1"),
};

/** Each row is a machine's name and how it stands, and the name, the line of what it does, its tooltip and the light that its row of the table has. */
const STATES: [what: string, name: string, stands: object, short: string, about: string, tip: string, light: keyof typeof LIGHTS][] = [
  ["runs a card's tests", "you@mini-1", { state: "busy", text: "a-card · build", more: "a-card · build, in /code/a-card", since: NOW - 4 * MINUTE }, "mini-1", "a-card · build · 4m", "a-card · build · 4m. a-card · build, in /code/a-card", "filled"],
  ["is idle", "mini-1", {}, "mini-1", "idle · 9m", "idle · 9m", "hollow"],
  ["is idle, with a long name,", "ip-172-31-20-158.eu-central-1", {}, "ip-172-31-20-158.eu-central-1", "idle · 9m", "idle · 9m", "hollow"],
  ["is switched off", "mini-1", { state: "off", text: "off", more: "switched off for test runs", isOff: true }, "mini-1", "off · 9m", "off · 9m. switched off for test runs", "hollow"],
  ["can't take runs", "mini-1", { state: "unreachable", text: "unreachable", more: "can't run the tests: just isn't installed" }, "mini-1", "unreachable · 9m", "unreachable · 9m. can't run the tests: just isn't installed", "alert"],
];
for (const [what, name, stands, short, about, tip, light] of STATES) {
  test(`the Rented tab's row of a machine that ${what} has its name, its light and ${about}`, async (t) => {
    const ids = await idsOver(t, [up(name, {}, stands)]);
    const id = `rented-${name}`;
    assert.deepEqual([textsOf(ids.get(`${id}-name`)), textsOf(ids.get(`${id}-about`)), ids.get(`${id}-about`).tip], [[short], [about], tip]);
    assert.equal(tipOf(ids.get(`${id}-name`)), name, "the whole name, also when it is cut off");
    assert.equal("color" in ids.get(`${id}-about`), light === "alert", "only what can't take runs is in red");
    LIGHTS[light](ids.get(id).kids[0].kids[0]);
  });
}

/** Each row is a price, since when the machine is up and what it has cost, what the row says of them, and whether that is too long for its columns, so that each has it whole in a tooltip. */
const FIGURES: [price: number, since: number, cost: number, says: [price: string, since: string, cost: string], isCut?: boolean][] = [
  [0.357, NOW - 130 * MINUTE, 0.7735, ["$0.357", "since 17:25, 2 h 10 min", "at least $0.77"]],
  [2, NOW - 59_999, 0, ["$2", "since 19:34, 0 min", "at least $0.00"]],
  [0.0125, NOW - 10 * MINUTE, 0.0021, ["$0.0125", "since 19:25, 10 min", "at least $0.00"]],
  [2, NOW - 60 * MINUTE, 1.996, ["$2", "since 18:35, 1 h 0 min", "at least $2.00"]],
  [0.5, new Date(2026, 11, 19, 17, 30).getTime(), 25.04, ["$0.5", "since 17:30, 50 h 5 min", "at least $25.04"]],
  [2, NOW + MINUTE, 0, ["$2", "since 19:36, 0 min", "at least $0.00"]],
  [12.3456, new Date(2026, 11, 14, 9, 0).getTime(), 1234.5, ["$12.3456", "since 09:00, 178 h 35 min", "at least $1234.50"]],
  [123.4567, new Date(2024, 11, 21, 19, 35).getTime(), 12345.67, ["$123.4567", "since 19:35, 17520 h 0 min", "at least $12345.67"], true],
];
for (const [price, since, cost, says, isCut = false] of FIGURES) {
  test(`the Rented tab's row of a machine says ${says.join(" · ")}`, async (t) => {
    const ids = await idsOver(t, [up("mini-1", { price, since, cost })]);
    const figures = ["price", "since", "cost"].map((which) => ids.get(`rented-mini-1-${which}`));
    assert.deepEqual(figures.map(textsOf), says.map((text) => [text]));
    assert.deepEqual(figures.map(({ font, color }) => [font, color]), says.map(() => ["JetBrains Mono", "foreground"]));
    assert.deepEqual(figures.map(tipOf), says.map((text) => (isCut ? text : undefined)));
  });
}

/** Each row is a width of the tab and the longest name of a machine, which of the table's columns show then, how wide each is, with null for Doing, which takes what is left, and the least that the table is wide, below which it scrolls. */
const WIDTHS: [width: number, longest: string, columns: number[], wide: (number | null)[], least: number][] = [
  [600, "rent-11", [0, 1, 2, 3, 4], [84, null, 60, 184, 128], 564],
  [599, "rent-11", [0, 1, 4], [84, null, 128], 296],
  [600, "ip-172-31-20-158", [0, 1, 2, 3, 4], [142, null, 60, 184, 128], 622],
  [599, "ip-172-31-20-158.eu-central-1", [0, 1, 4], [200, null, 128], 412],
];
for (const [width, longest, columns, wide, least] of WIDTHS) {
  test(`the Rented tab's table has ${columns.length} columns, with room for ${longest}, and its rows in the order of rented.ts, when it is ${width} wide`, async (t) => {
    const names = ["rent-2", longest, "rent-1"];
    const ids = await idsOver(t, names.map((name) => up(name)), width);
    const shown = (texts: string[]) => columns.map((i) => texts[i]);
    const table = ids.get("rented-table");
    assert.deepEqual(textsOf(table), [HEADS, ...names.map((name) => cells(name))].flatMap(shown));
    const [lines] = table.kids;
    assert.deepEqual(lines.kids.map((line: any) => line.kids.map((cell: any) => ("wide" in cell ? cell.wide : null))), [wide, wide, wide, wide]);
    assert.deepEqual([table.scrollsX, lines.leastWide], [true, least]);
  });
}

test("the Rented tab's chart is under the table, with its own machines at the bottom of each bar, the rented ones on them, no bar where there is no line, the figures of each other one under the pointer, 0 at the bottom of the scale, and a key for each colour", async (t) => {
  const it = await tab(t);
  world.layout = stack("rented");
  it.see();
  await it.answer(says({ machines: [up("mini-1")], cost: COST, chart: CHART }));
  const { ids } = it.see(300);
  const under = ids.get("rented").kids.map((kid: any) => kid.elementId);
  assert.ok(under.indexOf("rented-chart") > under.indexOf("rented-table") && under.includes("rented-table"), under.join(" "));

  const bars = ids.get("rented-chart-bars").kids;
  assert.equal(bars.length, 96);
  const parts = bars.map((bar: any) => bar.kids.map((part: any) => [part.fill, part.high]));
  assert.deepEqual(parts.slice(-3), [[], [["muted", "8%"]], [["muted", "32%"], ["accent", "48%"]]], "from the bottom up");
  assert.ok(parts.slice(0, -3).every((its: unknown[]) => its.length === 0));
  const pointed = ids.get("rented-chart-places").kids.map((place: any) => [tipOf(place), "hovered" in place ? place.hovered({ bg: (color: string) => color }) : undefined, "high" in place ? place.high : undefined]);
  assert.equal(pointed.length, 96);
  assert.deepEqual(pointed.slice(-3), TIPS.map((tip) => [tip, "hover", "100%"]), "the whole height takes the pointer, also with no machine");
  assert.deepEqual(pointed[90], [TIP_ALONE, "hover", "100%"]);
  assert.ok(pointed.slice(0, -3).filter((_: unknown, i: number) => i !== 90).every(([tip, color]: unknown[]) => tip === undefined && color === undefined), "nothing where there is no line");

  const figures = ids.get("rented-chart-scale").kids.map((figure: any) => [textsOf(figure)[0], figure.atTop]);
  assert.deepEqual(figures, [["0", "100%"], ["3", "75%"], ["6", "50%"], ["9", "25%"], ["12", "0%"]]);
  const well = ids.get("rented-chart-well");
  assert.deepEqual([well.fill, well.corner, well.clips], ["surface", 4, true], "as the design's radius-well has it");
  const plot = ids.get("rented-chart-plot");
  assert.deepEqual([plot.scrollsX, plot.kids[0].leastWide], [true, 24 + 8 + 96 * 4], "each bar has 3 pixels and a gap of 1, also in a narrow tab");
  const legend = ids.get("rented-chart-legend");
  assert.deepEqual(legend.kids.map((key: any) => [key.kids[0].fill, ...textsOf(key)]), [["muted", "own machines"], ["accent", "rented machines"], ["foreground", "runs, running and waiting"]]);
  assert.deepEqual([legend.apart, ...legend.kids.map((key: any) => [key.apart, key.kids[0].side])], [10, [6, 6], [6, 6], [6, 6]], "as the design's space-2_5, space-1_5 and light have them");
});

test("the Rented tab's chart has a line for the runs over its bars, through the points of each stretch, and a square for a point alone", async (t) => {
  const it = await tab(t);
  world.layout = stack("rented");
  it.see();
  await it.answer(says({ machines: [], cost: COST, chart: CHART }));
  const { ids } = it.see();
  const line = ids.get("rented-chart-line");
  const over = ids.get("rented-chart-plot").kids[0].kids[1].kids;
  assert.deepEqual(over.map((kid: any) => kid.elementId), ["rented-chart-well", "rented-chart-line", "rented-chart-places"], "what is later is drawn over what is before it, and what takes the pointer is the last");
  assert.ok(!("clips" in line), "a line at the top or at 0 has its whole width");
  const [alone, stretch, ...more] = line.kids;
  assert.deepEqual([alone.fill, alone.side, alone.atLeft, alone.atTop], ["foreground", 4, "94.25%", "75%"]);
  assert.deepEqual([stretch.kids[0].painted, stretch.kids[0].path.through], ["foreground", [["97.5%", "100%"], ["98.5%", "92%"], ["99.5%", "25%"]]]);
  assert.equal(more.length, 0);
});

test("the Rented tab reads as it is opened and then every 15 seconds, but not while another shows or the window is hidden", async (t) => {
  const { see, answer, timer, timers } = await tab(t);
  const tick = () => timer.tick(context());
  assert.deepEqual([timers, timer.ms], [2, 15_000], "the other one only blinks");
  see();
  tick();
  assert.equal(world.asked.length, 0, "the terminals show");
  world.layout = stack("rented");
  see();
  see();
  assert.equal(world.asked.length, 1, "it was opened");
  tick();
  assert.equal(world.asked.length, 1, "it waits for the read that goes on");
  await answer(GOOD);
  see();
  assert.equal(world.asked.length, 1, "it only draws again");
  world.visible = false;
  tick();
  assert.equal(world.asked.length, 1, "the window is hidden");
  world.visible = true;
  tick();
  assert.equal(world.asked.length, 2);
  await answer(GOOD);
  world.layout = stack("work");
  see();
  tick();
  assert.equal(world.asked.length, 2, "it was closed");
  world.layout = stack("rented");
  see();
  assert.equal(world.asked.length, 3, "it was opened again");
});
