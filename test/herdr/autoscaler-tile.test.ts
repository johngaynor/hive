// Starts hive: none
// The Autoscaler tile of hive-v3's Compute: what autoscaler.ts prints of the level
// and of the dispatcher, with no question to AWS, what the tile draws of that, and
// when it reads.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { promisify } from "node:util";
import { plain } from "../../src/plain.ts";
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

/** Each row is the file with the level, or null for none, what the dispatcher answers, or 500 for an error, or null when none runs, and what autoscaler.ts prints, with ~ for the test's home folder. */
const PRINTS: [what: string, file: string | null, dispatcher: object | 500 | null, prints: object][] = [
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
    assert.deepEqual(JSON.parse(stdout.replaceAll(plain(process.env.HOME!), "~")), prints);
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

const says = (data: object) => ({ code: 0, stdout: JSON.stringify(data), stderr: "" });
const MODERATE = { level: "moderate", until: null };
type Text = [text: string, color: string];
const TITLE: Text = ["Autoscaler", "foreground"];
const HOLDS: Text[] = [["Moderate", "accent"], ["from now on", "muted"]];
const RUNNING: Text = ["Running", "ansi2"];
const costs = (sum: string): Text[] => [[sum, "foreground"], ["an hour now", "muted"]];
/** The section Now, with the figures of its three cells, just after a read. */
const now = (waiting: string, busy: string, idle: string): Text[] => [["Now", "dim"], ["looked 0s ago", "dim"], [waiting, "blocked"], ["runs wait", "muted"], [busy, "accent"], ["with a run", "muted"], [idle, "foreground"], ["idle", "muted"]];
const START = 1_000_000_000_000;
/** How the light is drawn: its fill, the colour of its border, and that of the diamond in it, each null for none. */
type Light = [fill: string | null, edge: string | null, diamond: string | null];
const ON: Light = ["ansi2", null, null];
const HOLLOW: Light = [null, "muted", null];
const DIAMOND: Light = [null, null, "ansi1"];

/** Each row is how autoscaler.ts ended, all that the tile says then, with the colour of each, how the light is drawn, or null for none, and the tooltips of the end and of the light, or null. */
const DRAWN: [what: string, said: object, texts: Text[], light: Light | null, tips: [until: string | null, state: string | null]][] = [
  ["a level has no end, runs wait and machines are rented", says({ level: MODERATE, dispatcher: running(0.357 + 1, { waiting: 9, busy: 5, idle: 1 }) }), [TITLE, ...HOLDS, RUNNING, ...costs("$1.36"), ...now("9", "5", "1")], ON, [null, null]],
  ["a level is set for a while, and none is rented", says({ level: { level: "low", until: "22 Dec 16:02" }, dispatcher: running(0) }), [TITLE, ["Low", "accent"], ["until 16:02", "muted"], RUNNING, ...costs("$0.00"), ...now("0", "0", "0")], ON, ["until 22 Dec 16:02", null]],
  ["no dispatcher runs", says({ level: MODERATE, dispatcher: { state: "off" } }), [TITLE, ...HOLDS, ["Not running", "muted"], ...costs("–"), ...now("–", "–", "–")], HOLLOW, [null, null]],
  ["the dispatcher is of an older hive, which doesn't say which machines are rented", says({ level: MODERATE, dispatcher: running(null, { waiting: 4, busy: null, idle: null }) }), [TITLE, ...HOLDS, RUNNING, ...costs("–"), ...now("4", "–", "–")], ON, [null, null]],
  ["the dispatcher can't answer", says({ level: MODERATE, dispatcher: { state: "unknown", problem: ANSWERED_500 } }), [TITLE, ...HOLDS, ["Unknown", "ansi1"], ...costs("–"), ...now("–", "–", "–")], DIAMOND, [null, ANSWERED_500]],
  ["the level can't be read", says({ level: { level: null, problem: NO_LEVEL }, dispatcher: running(0.5, { idle: 1 }) }), [TITLE, ["–", "accent"], RUNNING, ...costs("$0.50"), [NO_LEVEL, "ansi1"], ...now("0", "0", "1")], ON, [null, null]],
  ["autoscaler.ts fails", { code: 1, stdout: "", stderr: "file:///level.ts:1\n\nError: it broke\n    at readLevels" }, [TITLE, ["it broke", "ansi1"]], null, [null, null]],
  ["autoscaler.ts ends without a word", { code: 137, stdout: "", stderr: "" }, [TITLE, ["node ended with 137", "ansi1"]], null, [null, null]],
];
for (const [what, said, texts, light, tips] of DRAWN) {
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
    assert.deepEqual(all(), texts);
    const { ids } = see();
    // Any name that isn't there reads as a method of the kit's.
    const its = (el: any, name: string) => (el !== undefined && name in el ? el[name] : null);
    const drawnLight = ids.get("autoscaler-light");
    assert.deepEqual(drawnLight === undefined ? null : [its(drawnLight, "fill"), its(drawnLight, "edge"), its(drawnLight.kids[0], "painted")], light);
    assert.deepEqual(["autoscaler-until", "autoscaler-state"].map((id) => its(ids.get(id), "tip")), tips);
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
  assert.deepEqual(texts.slice(-3).map(({ text, color }) => [text, color]), [["idle", "muted"], ["Rent refused", "ansi1"], [REFUSED.replace("\n  ", " "), "foreground"]], "under the cells, on one line");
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
