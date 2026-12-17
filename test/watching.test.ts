import assert from "node:assert/strict";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { dispatcherLine, dispatcherTip, heightOf, tipOf, watchLine, whenOf } from "../herdr/mods/hive/watching.js";
import { THEME, context, fakeHerdr, newWorld, read, world } from "./fake-herdr.ts";

const API = "/code/api";
const SINCE = new Date(2026, 0, 5, 14, 2).getTime();
const running = { since: SINCE };

// How high the Watch section is, for each state it can be in. It is one row in all of them, so that it never changes height.
const STATES: [what: string, at: object | null, narrow: boolean][] = [
  ["runs in a tab", { repo: API, running, tab: "t1" }, false],
  ["runs in a tab and is being stopped", { repo: API, running, tab: "t1", stopping: true }, false],
  ["runs outside Herdr", { repo: API, running, tab: null }, false],
  ["runs outside Herdr and is being stopped", { repo: API, running, tab: null, stopping: true }, false],
  ["is not known yet", null, false],
  ["has no repo", { repo: null }, false],
  ["is off", { repo: API, running: null }, false],
  ["is starting", { repo: API, running: null, starting: true }, false],
  ["is unknown", { repo: API, problem: "this space is on another computer" }, false],
  ["runs, in the narrow panel", { repo: API, running, tab: "t1" }, true],
  ["is off, in the narrow panel", { repo: API, running: null }, true],
];
for (const [what, at, narrow] of STATES) {
  test(`the Watch section is 36px high while the watch ${what}`, () => assert.equal(heightOf(at, narrow), 36));
}

/** The states of the Dispatcher section, which knows of no repo, and what hovering its status says in each. */
const UNTIL = "hive test runs the tests at once on this Mac until it runs.";
const UNTIL_NAMED = "hive test runs the tests at once on john-ms-m5m until it runs.";
const DISPATCHER: [what: string, at: object | null, tip: string, name?: string][] = [
  ["is not known yet", null, ""],
  ["is unknown", { problem: "node ended with 1" }, "node ended with 1"],
  ["is off", { running: null }, UNTIL],
  ["is starting", { running: null, starting: true }, UNTIL],
  ["runs in a tab", { running, tab: "t1" }, "Since 14:02"],
  ["runs outside Herdr", { running, tab: null }, "Since 14:02, outside Herdr"],
  ["is off, on a computer with a name", { running: null }, UNTIL_NAMED, "john-ms-m5m"],
  ["is starting, on a computer with a name", { running: null, starting: true }, UNTIL_NAMED, "john-ms-m5m"],
];
for (const [what, at, tip, name] of DISPATCHER) {
  test(`the Dispatcher section is 36px high and says "${tip}" on hover while the dispatcher ${what}`, () => {
    assert.deepEqual([heightOf(at, false), heightOf(at, true)], [36, 36]);
    assert.equal(dispatcherTip(at, name), tip);
  });
}

const NOW = new Date(2026, 0, 5, 18, 0).getTime();
const PID = { pid: 7, since: SINCE };
const KEY = `7 ${SINCE}`;
const runs = (looked: number | null) => ({ repo: API, watch: { running: PID, looked, needs: [] } });
const off = (looked: number | null) => ({ repo: API, watch: { running: null, looked, needs: [] } });
const ago = (seconds: number) => NOW - seconds * 1000;
const RUNNING = "running since 14:02 · looked 20s ago";
const OFF = "off, so pull requests aren't looked at";

/** Each row is the repo as the panel read it, what was pressed, and then the words of the Watch tab's status, its button, whether that can be pressed, and what is below. */
const LINES: [what: string, at: object, presses: object, words: string, button?: string | null, can?: boolean, below?: RegExp][] = [
  ["runs and has looked", runs(ago(20)), {}, RUNNING, "Stop", true],
  ["looked minutes ago", runs(ago(190)), {}, "running since 14:02 · looked 3m ago", "Stop", true],
  ["has yet to look", runs(null), {}, "running since 14:02 · hasn't looked yet", "Stop", true],
  ["was read by an older panel", { repo: API, watch: { running: PID } }, {}, "running since 14:02 · hasn't looked yet", "Stop", true],
  ["was told to stop", runs(ago(20)), { stops: { [KEY]: { at: ago(19) } } }, "stopping…", "Stop", false],
  ["was told to stop a while ago", runs(ago(20)), { stops: { [KEY]: { at: ago(20) } } }, RUNNING, "Stop", true, /^It hasn't stopped yet.*without waiting for its sessions/],
  ["couldn't be stopped", runs(ago(20)), { stops: { [KEY]: { at: ago(1), why: "Couldn't stop it: no" } } }, RUNNING, "Stop", true, /^Couldn't stop it: no$/],
  ["runs, after another was stopped", runs(ago(20)), { stops: { "6 1": { at: ago(1) } } }, RUNNING, "Stop", true],
  ["is off", off(null), {}, OFF, "Start", true],
  ["is off, and the last one looked", off(ago(3 * 3600 + 300)), {}, `${OFF} · looked 3h 5m ago`, "Start", true],
  ["is off, after it was told to stop", off(null), { stops: { [KEY]: { at: ago(1), why: "no" } } }, OFF, "Start", true],
  ["was told to start", off(null), { starts: { [API]: ago(9) } }, "starting…", "Start", false],
  ["was told to start a while ago", off(null), { starts: { [API]: ago(10) } }, OFF, "Start", true],
  ["of another repo was told to start", off(null), { starts: { "/code/web": ago(1) } }, OFF, "Start", true],
  ["runs, just after it was told to start", runs(ago(20)), { starts: { [API]: ago(9) } }, RUNNING, "Stop", true],
  ["couldn't be read", { repo: API, watch: null, problem: "node ended with 1" }, {}, "unknown", null, false, /^Couldn't read the watch: node ended with 1$/],
  ["couldn't be read at the first look", { repo: null, watch: null, problem: "node ended with 1" }, {}, "unknown", null, false, /^Couldn't read the watch: node ended with 1$/],
  ["has no repo", { repo: null, watch: null }, {}, "no repo", null, false, /^Open a terminal in a repo to watch it\.$/],
  ["is not known yet", {}, {}, "Looking…"],
];
for (const [what, at, presses, words, button = null, can = false, below] of LINES) {
  test(`the Watch tab says "${words}" of a watch that ${what}`, () => {
    const line: any = watchLine(at, { starts: {}, stops: {}, ...presses }, NOW);
    assert.deepEqual([line.words, line.button, line.can], [words, button, can]);
    if (below === undefined) assert.equal(line.below, null);
    else assert.match(line.below, below);
  });
}

const DISPATCHES = { running: PID };
const IDLE = { running: null };
const AT_ONCE = "off, so hive test runs the tests at once on this Mac";
const ELSEWHERE = "Open a space on this computer to start it in.";

/** Each row is the dispatcher as the panel read it, what was pressed, and then the words of the Dispatcher tab's status, its button, whether that can be pressed, what is below, whether that is a fault, and what is so of this computer. */
const DISPATCHER_LINES: [what: string, at: object | undefined, presses: object, words: string, button?: string | null, can?: boolean, below?: string | null, fault?: boolean, here?: object][] = [
  ["is not known yet", undefined, {}, "Looking…"],
  ["couldn't be read", { problem: "node ended with 1" }, {}, "unknown", null, false, "Couldn't read the dispatcher: node ended with 1", true],
  ["is off", IDLE, {}, AT_ONCE, "Start", true],
  ["is off, on a computer with a name", IDLE, {}, "off, so hive test runs the tests at once on john-ms-m5m", "Start", true, null, false, { name: "john-ms-m5m" }],
  ["can't be started from here", IDLE, {}, AT_ONCE, "Start", false, ELSEWHERE, false, { cant: ELSEWHERE }],
  ["was told to start", IDLE, { starts: { dispatcher: ago(9) } }, "starting…", "Start", false],
  ["was told to start a while ago", IDLE, { starts: { dispatcher: ago(10) } }, AT_ONCE, "Start", true],
  ["is off, just after a watch was told to start", IDLE, { starts: { [API]: ago(1) } }, AT_ONCE, "Start", true],
  ["runs since today", DISPATCHES, {}, "running since 14:02", "Stop", true],
  ["runs since an earlier day", { running: { pid: 7, since: new Date(2026, 0, 4, 18, 0).getTime() } }, {}, "running since Jan 4 18:00", "Stop", true],
  ["was told to stop", DISPATCHES, { stops: { [KEY]: { at: ago(19) } } }, "stopping…", "Stop", false],
  ["was told to stop a while ago", DISPATCHES, { stops: { [KEY]: { at: ago(20) } } }, "running since 14:02", "Stop", true, "It hasn't stopped yet. Stop again ends it at once, without waiting for its tests to stop."],
  ["couldn't be stopped", DISPATCHES, { stops: { [KEY]: { at: ago(1), why: "Couldn't stop it: no" } } }, "running since 14:02", "Stop", true, "Couldn't stop it: no", true],
];
for (const [what, at, presses, words, button = null, can = false, below = null, fault = false, here] of DISPATCHER_LINES) {
  test(`the Dispatcher tab says "${words}" of a dispatcher that ${what}`, () => {
    const line: any = dispatcherLine(at, { starts: {}, stops: {}, ...presses }, NOW, here);
    assert.deepEqual([line.words, line.button, line.can, line.below, line.fault], [words, button, can, below, fault]);
  });
}

/** Each row is when a watch did something, here in this computer's time, and how the Watch tab says that at 18:00 on January 5. */
const WHENS: [at: Date, when: string][] = [
  [new Date(2026, 0, 5, 14, 2), "14:02"],
  [new Date(2026, 0, 5, 0, 0), "00:00"],
  [new Date(2026, 0, 4, 18, 0), "Jan 4 18:00"],
  [new Date(2025, 11, 14, 9, 5), "Dec 14 09:05"],
];
for (const [at, when] of WHENS) {
  test(`what a watch did has the time "${when}"`, () => assert.equal(whenOf(at.toISOString(), NOW), when));
}

// What hovering the status says, for each state.
const TIPS: [what: string, at: object | null, tip: string][] = [
  ["is not known yet", null, ""],
  ["has no repo", { repo: null }, "Open a terminal in a repo to watch it."],
  ["is unknown", { repo: API, problem: "this space is on another computer" }, "this space is on another computer"],
  ["is off", { repo: API, running: null }, "The pull requests of api wait until it runs."],
  ["is starting", { repo: API, running: null, starting: true }, "The pull requests of api wait until it runs."],
  ["runs in a tab", { repo: API, running, tab: "t1" }, "api, since 14:02"],
  ["runs outside Herdr", { repo: API, running, tab: null }, "api, since 14:02, outside Herdr"],
];
for (const [what, at, tip] of TIPS) {
  test(`hovering the status says "${tip}" while the watch ${what}`, () => assert.equal(tipOf(at), tip));
}

/** The Watch tab, or the Dispatcher tab as `part`, as it shows at 18:00 on January 5, with `seen` as what the panel last read. `draw` gives what is on it, `press` clicks its button as it was `drawn`, and `timer` is the one that draws it again. */
async function tab(t: TestContext, seen: object, part: "watches" | "dispatchers" = "watches") {
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  fakeHerdr();
  newWorld({ layout: { id: "right-body", active: part, children: [] }, tabs: [{ id: "t1", active: true }], kept: { "hive-seen": seen } });
  const start = context();
  const view = part === "watches" ? new (await import("../herdr/mods/hive/watches.js")).WatchView(start) : new (await import("../herdr/mods/hive/dispatchers.js")).DispatcherView(start);
  const draw = () => read((view as any).draw(THEME));
  return {
    draw,
    words: () => draw().texts.map(({ text }) => text),
    press: (drawn = draw()) => {
      const cx = context();
      drawn.ids.get(`${part}-button`).click({}, cx);
      cx.open = false;
      return cx;
    },
    timer: start.timers[0]!,
  };
}

const DID = [
  { time: new Date(2026, 0, 5, 14, 31).toISOString(), name: "LAB-2", text: "Merged, #29. Its worktree and branch are gone.", pull: "#29" },
  { time: new Date(2026, 0, 5, 14, 2).toISOString(), name: "api", text: "The watch started" },
];
const LISTED = ["14:31", "LAB-2", "Merged, ", "#29", ". Its worktree and branch are gone.", "14:02", "api", "The watch started"];

/** Each row is a watch or a dispatcher, the tab that it is in, what the panel read with `did` as what it did, and then what the tab says above its list, and how clear that is. */
const DREW: [what: string, part: "watches" | "dispatchers", seen: (did: object[]) => object, words: string[], opacity: number | undefined][] = [
  ["a watch runs", "watches", (did) => ({ ...runs(ago(20)), watch: { ...runs(ago(20)).watch, did } }), ["Watch", RUNNING, "Stop"], undefined],
  ["the watch is off", "watches", (did) => ({ ...off(null), watch: { ...off(null).watch, did } }), ["Watch", OFF, "Start"], 0.45],
  ["the dispatcher runs", "dispatchers", (did) => ({ dispatcher: { ...DISPATCHES, did } }), ["Dispatcher", "running since 14:02", "Stop"], undefined],
  ["the dispatcher is off", "dispatchers", (did) => ({ dispatcher: { ...IDLE, did } }), ["Dispatcher", AT_ONCE, "Start"], 0.45],
];
for (const [what, part, seen, words, opacity] of DREW) {
  test(`the tab lists what was done below the status, the newest first, ${opacity === undefined ? "and not dimmed" : "dimmed"} while ${what}, and has no list with nothing done`, async (t) => {
    const { draw, words: says } = await tab(t, seen(DID), part);
    assert.deepEqual(says(), [...words, ...LISTED]);
    const list = draw().ids.get(`${part}-did`);
    assert.equal("alpha" in list ? list.alpha : undefined, opacity);

    world.kept["hive-seen"] = seen([]);
    assert.deepEqual([says(), draw().ids.has(`${part}-did`)], [words, false]);
  });
}

/** Each row is what the panel read when there is nothing to start or stop, and all that the tab says then. */
const NOTHING: [what: string, at: object, words: string[]][] = [
  ["there is no repo", { repo: null, cards: [], watch: null }, ["no repo", "Open a terminal in a repo to watch it."]],
  ["the space is on another computer", { repo: null, cards: [], watch: null, problem: "this space is on another computer" }, ["unknown", "Couldn't read the watch: this space is on another computer"]],
  ["the panel has yet to look", {}, ["Looking…"]],
];
for (const [what, at, words] of NOTHING) {
  test(`the Watch tab says so and has no button when ${what}`, async (t) => {
    const { draw, words: says } = await tab(t, at);
    assert.deepEqual(says(), ["Watch", ...words]);
    assert.equal(draw().ids.has("watches-button"), false);
  });
}

test("Start in the Watch tab runs the watch in one new tab, however often it is clicked, and can be pressed again if none came to run", async (t) => {
  const { draw, words, press } = await tab(t, { repo: API, watch: { running: null, looked: null, start: ["node", "cli.ts", "watch"] } });
  const before = draw();
  const { timers } = press(before);
  press(before); // It can come before the button is drawn as dimmed.
  assert.deepEqual(world.runs, [["tab.new", { name: "hive watch", folder: API, argv: ["node", "cli.ts", "watch"], focus: false }]]);
  assert.deepEqual(words(), ["Watch", "starting…", "Start"]);
  assert.equal("click" in draw().ids.get("watches-button"), false);

  t.mock.timers.setTime(NOW + timers[0].ms);
  const later = context();
  timers[0].tick(later);
  assert.equal(later.notified, 1);
  assert.equal("click" in draw().ids.get("watches-button"), true);
});

test("Stop in the Watch tab interrupts the watch once, however often it is clicked, and says why when it couldn't", async (t) => {
  const { draw, words, press } = await tab(t, runs(ago(20)));
  const before = draw();
  const { spawned } = press(before);
  press(before); // A second Ctrl-C would end the watch without waiting for its sessions.
  assert.deepEqual(world.asked, [["node", ["/home/herdr/mods/hive/stop.ts", "7"]]]);
  assert.deepEqual(words(), ["Watch", "stopping…", "Stop"]);
  assert.equal("click" in draw().ids.get("watches-button"), false);

  world.reads.shift()({ code: 1, stdout: "", stderr: "Couldn't stop it: no" });
  await Promise.all(spawned);
  assert.deepEqual(words(), ["Watch", RUNNING, "Stop", "Couldn't stop it: no"]);
  assert.equal("click" in draw().ids.get("watches-button"), true);
});

for (const [name, part, seen] of [["Watch", "watches", runs(ago(20))], ["Dispatcher", "dispatchers", { dispatcher: DISPATCHES }]] as const) {
  test(`the ${name} tab is drawn again every 10 seconds only while it shows, and gives way to the terminals when you go to another of Herdr's tabs`, async (t) => {
    const { draw, timer } = await tab(t, seen, part);
    const ticks = () => {
      const cx = context();
      timer.tick(cx);
      return cx.notified;
    };
    assert.equal(timer.ms, 10_000);
    assert.equal(ticks(), 1);
    world.visible = false;
    assert.equal(ticks(), 0);
    world.visible = true;
    draw();
    assert.deepEqual(world.runs, []);
    world.tabs = [{ id: "t2", active: true }];
    draw();
    assert.deepEqual(world.runs, [["layout.select", { stack: "right-body", child: "work" }]]);
    world.layout.active = "work";
    assert.equal(ticks(), 0);
  });
}

test("the Dashboard has what the watch says needs you, and counts it, and nothing else of the watch", async (t) => {
  const needs = [{ kind: "repo", name: "api", text: "main is on mine" }, { kind: "machine", name: "mini-3", text: "timed out" }];
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  fakeHerdr();
  newWorld({ kept: { "hive-seen": { repo: API, cards: [], watch: { running: PID, looked: ago(20), needs, did: DID } } } });
  const { Dashboard } = await import("../herdr/mods/hive/dashboard.js");
  const { texts } = read((new Dashboard(context()) as any).draw(THEME));
  assert.deepEqual(texts.map(({ text }) => text), ["Also needs you", "api", "Can't be brought up to date", "Stuck", "main is on mine", "mini-3", "Can't run the tests", "Unreachable", "timed out"]);

  const { ViewsHead } = await import("../herdr/mods/hive/views.js");
  assert.deepEqual(read(read((new ViewsHead() as any).draw(THEME)).ids.get("view-dashboard")).texts.map(({ text }) => text), ["Dashboard", "2"]);
});
