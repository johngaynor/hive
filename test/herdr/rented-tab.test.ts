// Starts hive: none
// The Rented tab: what rented.ts says of each kind of dispatcher, what the tab
// draws of that, to the character, and when it reads.

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { promisify } from "node:util";
import { rentedNow } from "../../herdr/mods/hive/rented.ts";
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

test("rented.ts gives no cost while no dispatcher runs", async (t) => {
  const home = mkdtempSync(path.join(tmpdir(), "hive-home-"));
  t.after(() => rmSync(home, { recursive: true }));
  setEnv(t, "HOME", home);
  assert.deepEqual(await rentedNow(), { machines: [], cost: null });
});

const LOW = ": the dispatcher rents a machine for each run that waits, 5 at most, and gives each back after 3 minutes with no run.";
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
    if (dispatcher === null) {
      const home = mkdtempSync(path.join(tmpdir(), "hive-home-"));
      t.after(() => rmSync(home, { recursive: true }));
      setEnv(t, "HOME", home);
      mkdirSync(path.dirname(dispatcherFile("rent-level")), { recursive: true });
    } else await fakeDispatcher(t, (to) => to.writeHead(dispatcher === 500 ? 500 : 200).end(JSON.stringify(dispatcher === 500 ? {} : dispatcher)));
    if (file !== null) writeFileSync(dispatcherFile("rent-level"), file);
    setEnv(t, "TZ", "Asia/Kolkata");
    const called = fakeAws(t, aws);
    // Not execFileSync, since the dispatcher answers from this process.
    const { stdout } = await promisify(execFile)(process.execPath, [path.join(import.meta.dirname, "../../herdr/mods/hive/rented.ts")], { timeout: 60_000, killSignal: "SIGKILL" });
    assert.deepEqual(JSON.parse(stdout.replaceAll(process.env.HOME!, "~")), prints);
    assert.equal(called().length, calls);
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
  (globalThis as any).window = { paint_path: (_path: object, color: string) => ({ size_full: () => ({ kids: [], painted: color }) }) }; // Herdr's own, for the light of one that is unreachable.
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
  return { see, texts, answer, timer: start.timers[0]!, timers: start.timers.length };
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
  ["a level is set for a while", says({ level: { level: "low", text: LOW_UNTIL }, machines: [up("mini-1")], cost: COST }), [LOW_UNTIL, "1 up · $0.36 an hour · today at least $4.20 · 7 days at least $11.05", ...HEADS, ...cells("mini-1")]],
  ["no dispatcher runs, and the level is off", says({ level: { level: "off", text: OFF }, machines: [], cost: null }), [OFF, CANT]],
  ["the level is known, and the dispatcher can't say how its machines stand", says({ level: { level: "low", text: LOW_UNTIL }, problem: REASON }), [LOW_UNTIL, CANT], REASON],
  ["the level can't be read", says({ level: { level: null, text: NO_LEVEL }, machines: [up("mini-1")], cost: COST }), [NO_LEVEL, "1 up · $0.36 an hour · today at least $4.20 · 7 days at least $11.05", ...HEADS, ...cells("mini-1")]],
];
for (const [what, said, texts, tip] of DRAWN) {
  if (said instanceof Promise) said.catch(() => {}); // It is only awaited once its test runs.
  test(`the Rented tab says only what is so now, after a read with two machines up, when ${what}, and has nothing to click`, async (t) => {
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
    assert.deepEqual([...ids].filter(([, element]) => "click" in element).map(([id]) => id), []);
    assert.deepEqual(world.asked, Array.from({ length: 2 }, () => ["node", ["/home/herdr/mods/hive/rented.ts"], { timeout: 40_000 }]));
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

test("the Rented tab reads as it is opened and then every 15 seconds, but not while another shows or the window is hidden", async (t) => {
  const { see, answer, timer, timers } = await tab(t);
  const tick = () => timer.tick(context());
  assert.deepEqual([timers, timer.ms], [1, 15_000]);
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
