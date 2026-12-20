import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { THEME, context, fakeHerdr, newWorld, read as drawn, world } from "./fake-herdr.ts";

const layoutOf = (name: string) => JSON.parse(readFileSync(path.join(import.meta.dirname, "..", `herdr/layouts/${name}.json`), "utf8"));

/** The block of the bar, as both layouts have it. */
const BAR = { id: "hive-bar", type: "block", size: { px: 30 }, hidden: true, content: { mod: "hive", props: { part: "bar" } } };

/** Each row is a layout, and what its row over the bar holds, from the left. */
const LAYOUTS: [name: string, row: string[]][] = [
  ["hive", ["sidebar", "sheet-left-margin", "body"]],
  ["hive-v2", ["sidebar", "body"]],
];
for (const [name, row] of LAYOUTS) {
  test(`in ${name}, the bar is a hidden block 30 pixels high along the bottom of the whole window, under the row of the sidebar and the body`, () => {
    const layout = layoutOf(name);
    assert.equal(layout.id, "root");
    assert.equal(layout.type, "column");
    for (const key of ["titlebar", "traffic_lights", "theme", "colors", "background", "terminal_padding"]) assert.ok(key in layout, `${key} stays on the root`);
    const [window, bar] = layout.children;
    assert.equal(layout.children.length, 2);
    assert.equal(window.id, "window");
    assert.equal(window.type, "row");
    assert.deepEqual(window.children.map(({ id }: { id: string }) => id), row);
    assert.deepEqual(bar, BAR);
  });
}

/** What Herdr was asked to do with the bar's block. */
const barRuns = () => world.runs.filter(([, asked]: [string, { id?: string }]) => asked?.id === "hive-bar");

const ELSEWHERE = [{ id: "s1", name: "api", active: false, tabs: [] }, { id: "s2", name: "web", active: true, tabs: [] }];
const SHOW = ["layout.show", { id: "hive-bar" }];
const HIDE = ["layout.hide", { id: "hive-bar" }];
/** Each row is what Herdr kept over a restart, the spaces, what the word's view then asks Herdr to do with the bar, and the size that the settings mark. */
const STARTS: [what: string, kept: object, spaces: object[] | null, runs: unknown[][], size: "thin" | "regular"][] = [
  ["nothing kept, as it is the first time", {}, null, [HIDE], "thin"],
  ["the bar kept off", { "hive-bar": false }, null, [HIDE], "thin"],
  ["the bar kept on", { "hive-bar": true }, null, [SHOW], "thin"],
  ["the bar kept on, in another space", { "hive-bar": true }, ELSEWHERE, [SHOW], "thin"],
  ["the bar kept on at Regular", { "hive-bar": true, "hive-bar-size": "regular" }, null, [SHOW, ["layout.resize", { id: "hive-bar", px: 52 }]], "regular"],
  ["the bar kept off at Regular", { "hive-bar": false, "hive-bar-size": "regular" }, null, [HIDE], "regular"],
];
for (const [what, kept, spaces, runs, size] of STARTS) {
  test(`as Herdr starts with ${what}, the word's view applies it, and the settings mark it`, async () => {
    newWorld({ kept, spaces });
    fakeHerdr();
    const Hive = (await import("../herdr/mods/hive/main.js")).default;
    (new Hive() as any).init({}, context());
    assert.deepEqual(barRuns(), runs);
    const { Settings } = await import("../herdr/mods/hive/settings.js");
    const { ids } = drawn(new Settings(context()).draw(THEME));
    assert.equal(ids.get("settings-bar").fill, runs[0] === SHOW ? "accent" : "#3a3226");
    assert.equal(ids.get(`settings-bar-${size}`).fill, "accent", "the size kept is the one marked");
  });
}

const RUNNING = { pid: 7, since: 1 };
/** Each row is what the panel last read, as seen.js shares it, and the colour of the light of the watch, the dispatcher and the notifier. */
const SEEN: [what: string, seen: object | undefined, lights: string[]][] = [
  ["nothing has been read yet", undefined, ["dim", "dim", "dim"]],
  ["all three run", { watch: { running: RUNNING }, dispatcher: { running: RUNNING }, notifier: { running: RUNNING } }, ["ansi2", "ansi2", "ansi2"]],
  ["only the dispatcher runs", { watch: { running: null }, dispatcher: { running: RUNNING }, notifier: { running: null } }, ["dim", "ansi2", "dim"]],
  ["the watch can't be read", { watch: null, problem: "Error: broken", dispatcher: { running: null }, notifier: { running: null } }, ["dim", "dim", "dim"]],
];
for (const [what, seen, lights] of SEEN) {
  test(`when ${what}, the bar's Services widget has a light and a name for the watch, the dispatcher and the notifier, green for each that runs and grey else`, async () => {
    newWorld({ kept: { "hive-bar-off": ["machines"], ...(seen === undefined ? {} : { "hive-seen": seen }) } });
    fakeHerdr();
    const { BarSection }: any = await import("../herdr/mods/hive/bar.js");
    const { ids, fills } = drawn(new BarSection().draw(THEME));
    assert.equal(fills[0], "chrome", "the bar");
    const { texts } = drawn(ids.get("bar-services"));
    assert.deepEqual(texts.map(({ text, color }) => [text, color]), [["Watch", "muted"], ["Dispatcher", "muted"], ["Notifier", "muted"]]);
    const shown = ["watch", "dispatcher", "notifier"].map((name) => ids.get(`bar-${name}`));
    assert.deepEqual(shown.map(({ fill }) => fill), lights);
    for (const light of shown) assert.deepEqual([light.wide, light.high], [7, 7]);
  });
}

const NOW = new Date(2026, 0, 5, 18, 0).getTime();
const ago = (ms: number) => NOW - ms;
/** Each row is what the panel last read, then all that the Regular Services widget says, in order, each with its colour, and the colour of the light of the watch, the dispatcher and the notifier. */
const REGULAR: [what: string, seen: object | undefined, said: string[], lights: string[]][] = [
  ["all three run, and the watch looked 20s ago", { watch: { running: RUNNING, looked: ago(20_000) }, dispatcher: { running: RUNNING }, notifier: { running: RUNNING } }, ["Watch · 20s ago", "Dispatcher", "Notifier", "Stop"], ["ansi2", "ansi2", "ansi2"]],
  ["the notifier is off", { watch: { running: RUNNING, looked: ago(190_000) }, dispatcher: { running: RUNNING }, notifier: { running: null } }, ["Watch · 3m ago", "Dispatcher", "Notifier · off", "Stop"], ["ansi2", "ansi2", "dim"]],
  ["the dispatcher is off", { watch: { running: RUNNING, looked: ago(5_000) }, dispatcher: { running: null }, notifier: { running: RUNNING } }, ["Watch · 5s ago", "Dispatcher · off", "Notifier", "Start"], ["ansi2", "dim", "ansi2"]],
  ["the watch is off, and looked 3h 5m ago", { watch: { running: null, looked: ago((3 * 3600 + 300) * 1000) }, dispatcher: { running: RUNNING }, notifier: { running: RUNNING } }, ["Watch · 3h 5m ago", "Dispatcher", "Notifier", "Start"], ["dim", "ansi2", "ansi2"]],
  ["the watch hasn't looked yet", { watch: { running: RUNNING, looked: null }, dispatcher: { running: RUNNING }, notifier: { running: RUNNING } }, ["Watch", "Dispatcher", "Notifier", "Stop"], ["ansi2", "ansi2", "ansi2"]],
  ["the dispatcher can't be read", { watch: { running: RUNNING, looked: ago(20_000) }, dispatcher: { problem: "Error: broken" }, notifier: { running: RUNNING } }, ["Watch · 20s ago", "Dispatcher", "Notifier", "Stop"], ["ansi2", "dim", "ansi2"]],
  ["nothing has been read yet", undefined, ["Watch", "Dispatcher", "Notifier", "Start"], ["dim", "dim", "dim"]],
];
for (const [what, seen, said, lights] of REGULAR) {
  test(`at Regular, when ${what}, the Services widget has a line for the watch with when it last looked, one for the dispatcher and the notifier with "· off" for one that is off, and a Start or Stop button beside them`, async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: NOW });
    newWorld({ kept: { "hive-bar": true, "hive-bar-size": "regular", "hive-bar-off": ["machines"], ...(seen === undefined ? {} : { "hive-seen": { repo: "/code/api", ...seen } }) } });
    fakeHerdr();
    const { BarSection }: any = await import("../herdr/mods/hive/bar.js");
    const { ids, fills } = drawn(new BarSection().draw(THEME));
    assert.equal(fills[0], "chrome", "the bar");
    const { texts } = drawn(ids.get("bar-services"));
    assert.deepEqual(texts.map(({ text, color }) => [text, color]), said.map((text, i) => [text, i < 3 ? "muted" : "foreground"]));
    const shown = ["watch", "dispatcher", "notifier"].map((name) => ids.get(`bar-${name}`));
    assert.deepEqual(shown.map(({ fill }) => fill), lights);
    for (const light of shown) assert.deepEqual([light.wide, light.high], [7, 7]);
    assert.ok(ids.has(`bar-services-${said.at(-1)!.toLowerCase()}`), "the button");
  });
}

const SINCE = new Date(2026, 0, 5, 14, 2).getTime();
const WATCHING = { pid: 8, since: SINCE };
const DISPATCHING = { pid: 7, since: SINCE };
const NOTIFYING = { pid: 9, since: SINCE };
const service = (running: object | null, name: string) => ({ running, start: ["node", "cli.ts", name], folder: "/home" });
/** What the panel read in the repo api, with the watch, the dispatcher and the notifier that run, if any. */
const all = (watch: object | null, dispatcher: object | null, notifier: object | null) => ({ repo: "/code/api", watch: { running: watch, looked: null, start: ["node", "cli.ts", "watch"] }, dispatcher: service(dispatcher, "dispatcher"), notifier: service(notifier, "notifier") });
/** Each row is what the panel read, the word on the button, and the tabs that a click opens or the processes that it interrupts. */
const BUTTONS: [what: string, seen: object, word: "Start" | "Stop", does: unknown[]][] = [
  ["all three are off", all(null, null, null), "Start", ["hive watch", "hive dispatcher", "hive notifier"]],
  ["all three run", all(WATCHING, DISPATCHING, NOTIFYING), "Stop", [8, 7, 9]],
  // The notifier is for those who use Telegram, so one that is off doesn't keep the button from stopping the others.
  ["only the notifier is off", all(WATCHING, DISPATCHING, null), "Stop", [8, 7]],
  ["only the dispatcher is off", all(WATCHING, null, NOTIFYING), "Start", ["hive dispatcher"]],
];
for (const [what, seen, word, does] of BUTTONS) {
  test(`at Regular, while ${what}, the Services widget's button is ${word}, as the sidebar's is, and a click on it does what a click on the sidebar's does`, async () => {
    newWorld({ kept: { "hive-bar": true, "hive-bar-size": "regular", "hive-seen": seen } });
    fakeHerdr();
    const { BarSection }: any = await import("../herdr/mods/hive/bar.js");
    const { ServicesSection }: any = await import("../herdr/mods/hive/services.js");
    const id = word.toLowerCase();
    const bar = drawn(new BarSection().draw(THEME)).ids.get(`bar-services-${id}`);
    const sidebar = drawn(new ServicesSection().draw(THEME, false)).ids.get(`services-${id}`);
    assert.ok(bar !== undefined && sidebar !== undefined, `both say ${word}`);
    assert.deepEqual(["click" in bar, bar.tip], ["click" in sidebar, sidebar.tip]);
    assert.ok("click" in bar);
    /** What a click on `button` did: the names of the tabs it opened and the processes it interrupted. */
    const click = (button: any) => {
      Object.assign(world, { runs: [], asked: [], reads: [] });
      button.click({}, context());
      return [...world.runs.filter(([name]: string[]) => name === "tab.new").map(([, { name }]: any[]) => name), ...world.asked.map(([, [, pid]]: any[]) => Number(pid))];
    };
    const byBar = click(bar);
    assert.deepEqual(byBar, does);
    assert.deepEqual(click(sidebar), byBar);
  });
}

test("with every widget switched off, the bar draws none, and still shows", async () => {
  newWorld({ kept: { "hive-bar": true, "hive-bar-off": ["services", "machines", "usage"], "hive-seen": SEEN[1]![1] } });
  fakeHerdr();
  const { BarSection }: any = await import("../herdr/mods/hive/bar.js");
  const { texts, ids, fills } = drawn(new BarSection().draw(THEME));
  assert.deepEqual([texts, fills], [[], ["chrome"]]);
  assert.ok(ids.has("bar"));
  for (const name of ["watch", "dispatcher", "notifier", "machines", "gap", "usage"]) assert.ok(!ids.has(`bar-${name}`), name);
  assert.deepEqual(barRuns(), []);
});

/** Each row is the widgets switched off, and the ids of what the bar then holds, from the left: the widgets, a thin line between Services and Machines, and a gap before Usage unless Machines, which fills the room, comes before it. */
const ORDER: [off: string[], held: string[]][] = [
  [[], ["bar-services", "bar-sep-1", "bar-machines", "bar-usage"]],
  [["services"], ["bar-machines", "bar-usage"]],
  [["usage"], ["bar-services", "bar-sep-1", "bar-machines"]],
  [["machines"], ["bar-services", "bar-gap", "bar-usage"]],
  [["services", "machines"], ["bar-gap", "bar-usage"]],
  [["services", "usage"], ["bar-machines"]],
  [["machines", "usage"], ["bar-services"]],
];
for (const [off, held] of ORDER) {
  for (const size of ["thin", "regular"]) {
    test(`at ${size}, with ${off.length === 0 ? "every widget on" : `${off.join(" and ")} switched off`}, the bar holds ${held.join(", ")}`, async () => {
      newWorld({ kept: { "hive-bar": true, "hive-bar-size": size, "hive-bar-off": off } });
      fakeHerdr();
      const { BarSection }: any = await import("../herdr/mods/hive/bar.js");
      const tree = new BarSection().draw(THEME);
      assert.deepEqual(tree.kids.map(({ elementId }: { elementId: string }) => elementId), held);
      const sep = drawn(tree).ids.get("bar-sep-1");
      if (held.includes("bar-sep-1")) assert.deepEqual([sep.wide, sep.fill], [1, "border"]);
    });
  }
}

const reading = (cpu: number, memory: number, pressure: string | null = null) => ({ cpu, memory, pressure });
const row = (name: string, state = "idle", more: object = {}) => ({ name, state, text: state, more: null, since: null, id: null, tests: null, ...more });
/** This computer's readings as the grid shares them, with `now` the last. */
const mine = (...history: object[]) => ({ "hive-here-readings": { history, now: history.at(-1) ?? null, problem: null } });
/** Another machine's readings as tests.js keeps them, with `now` the last. */
const theirs = (name: string, ...history: object[]) => ({ [name]: { history, now: history.at(-1) ?? null } });

/** Each machine of the widget at Thin: its texts, each with its colour, and its square's colour. */
const thinOf = (ids: Map<string, any>) => [...ids.keys()].filter((id) => /^bar-machine-\d+$/.test(id)).map((id) => {
  const machine = drawn(ids.get(id));
  return [...machine.texts.map(({ text, color }) => `${text}:${color}`), `square:${ids.get(`${id}-square`).fill}`];
});
/** Each row is what is kept, and each machine at Thin, this computer first. */
const THIN: [what: string, kept: object, machines: string[][]][] = [
  ["this Mac, with no name of its own, is calm", mine(reading(9, 57)), [["Mac:muted", "9%:foreground", " / :dim", "57%:foreground", "square:accent"]]],
  ["this Mac runs high, and macOS says its memory is under critical pressure", mine(reading(80, 50, "critical")), [["Mac:muted", "80%:blocked", " / :dim", "50%:ansi1", "square:blocked"]]],
  ["this Mac has no reading yet", {}, [["Mac:muted", "–:dim", " / :dim", "–:dim", "square:dim"]]],
  ["this Mac has a name of its own, and so do the others, one of which can't be reached", {
    ...mine(reading(12, 40)),
    "hive-name": "john-ms-m5m",
    "hive-machines": [row("john-ms-m5m"), row("john@john-mini-1", "busy"), row("mini-2"), row("john-mini-3", "unreachable")],
    "hive-readings": { ...theirs("john@john-mini-1", reading(95, 76)), ...theirs("mini-2"), ...theirs("john-mini-3", reading(30, 88)) },
  }, [
    ["john-ms-m5m:muted", "12%:foreground", " / :dim", "40%:foreground", "square:accent"],
    ["mini-1:muted", "95%:ansi1", " / :dim", "76%:blocked", "square:ansi1"],
    ["mini-2:muted", "–:dim", " / :dim", "–:dim", "square:dim"],
    ["mini-3:muted", "–:dim", " / :dim", "88%:dim", "square:dim"],
  ]],
  ["this Mac has no name of its own, so the others keep theirs", {
    ...mine(reading(12, 40)),
    "hive-machines": [row("this Mac"), row("john-mini-1", "idle")],
    "hive-readings": theirs("john-mini-1", reading(20, 30)),
  }, [
    ["Mac:muted", "12%:foreground", " / :dim", "40%:foreground", "square:accent"],
    ["john-mini-1:muted", "20%:foreground", " / :dim", "30%:foreground", "square:accent"],
  ]],
];
for (const [what, kept, machines] of THIN) {
  test(`at Thin, when ${what}, the Machines widget has each machine's square, short name and CPU / memory, coloured as the grid colours them`, async () => {
    newWorld({ kept: { "hive-bar": true, "hive-bar-off": ["services", "usage"], ...kept } });
    fakeHerdr();
    const { BarSection }: any = await import("../herdr/mods/hive/bar.js");
    const { ids } = drawn(new BarSection().draw(THEME));
    assert.deepEqual(thinOf(ids), machines);
    for (const [i] of machines.entries()) assert.deepEqual([ids.get(`bar-machine-${i}-square`).wide, ids.get(`bar-machine-${i}-square`).high], [7, 7]);
  });
}

const NOW_MS = new Date(2026, 0, 5, 18, 0).getTime();
/** Each row is how the other machine stands, how many runs wait, and then what its run says, with its colour, how long it has run, and how much of its bar is filled, and what is said of the runs that wait. */
const REGULAR_RUNS: [what: string, other: { state: string; since: number; tests?: object | null }, waits: number, run: string, time: string, done: string, wait: string[]][] = [
  ["a run is part done", { state: "busy", since: NOW_MS - 106_000, tests: { ended: 143, failed: 0, all: 185 } }, 2, "143/185:foreground", "1m 46s", `${(100 * 143) / 185}%`, ["2:blocked", " runs wait:muted"]],
  ["a run hasn't said how many tests it has", { state: "busy", since: NOW_MS - 46_000, tests: { ended: 87, failed: 0, all: null } }, 1, "87 so far:dim", "46s", "0%", ["1:blocked", " run waits:muted"]],
  ["a run has no counts", { state: "busy", since: NOW_MS - (3600 + 300) * 1000, tests: null }, 0, "running tests:dim", "1h 5m", "0%", ["0:blocked", " runs wait:muted"]],
  ["the machine is idle", { state: "idle", since: NOW_MS - 60_000 }, 3, "No tests:dim", "", "0%", ["3:blocked", " runs wait:muted"]],
  ["the machine can't be reached", { state: "unreachable", since: NOW_MS - 60_000 }, 3, "unreachable:ansi1", "", "0%", ["3:blocked", " runs wait:muted"]],
];
for (const [what, other, waits, run, time, done, wait] of REGULAR_RUNS) {
  test(`at Regular, when ${what}, the Machines widget has each machine's name in full, its CPU / memory and chart, and how far its run is, and after them how many runs wait`, async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: NOW_MS });
    const history = [reading(20, 50), reading(80, 50), reading(95, 50)];
    newWorld({ kept: {
      "hive-bar": true, "hive-bar-size": "regular", "hive-bar-off": ["services", "usage"], "hive-name": "john-ms-m5m", "hive-waiting": waits,
      ...mine(reading(9, 57)),
      "hive-machines": [row("john-ms-m5m"), row("john-mini-1", "idle", other)],
      "hive-readings": theirs("john-mini-1", ...history),
    } });
    fakeHerdr();
    const { BarSection }: any = await import("../herdr/mods/hive/bar.js");
    const { ids } = drawn(new BarSection().draw(THEME));
    const said = (id: string) => drawn(ids.get(id)).texts.map(({ text, color }) => `${text}:${color}`);
    assert.deepEqual(said("bar-machine-0"), ["john-ms-m5m:muted", "9%:foreground", " / :dim", "57%:foreground", "No tests:dim", ":dim"]);
    const figures = other.state === "unreachable" ? ["–:dim", " / :dim", "50%:dim"] : ["95%:ansi1", " / :dim", "50%:foreground"];
    assert.deepEqual(said("bar-machine-1"), ["john-mini-1:muted", ...figures, run, `${time}:dim`]);
    assert.equal(ids.get("bar-machine-1-done").wide, done);
    assert.equal(ids.get("bar-machine-1-done").fill, "accent");
    const chart = ids.get("bar-machine-1-chart");
    assert.deepEqual([chart.wide, chart.high], [48, 30]);
    const levels = other.state === "unreachable" ? ["dim", "dim", "dim"] : ["accent", "blocked", "ansi1"];
    assert.deepEqual(chart.kids.map(({ wide, high, fill }: any) => [wide, high, fill]), history.map(({ cpu }, i) => [3, `${cpu}%`, levels[i]]));
    assert.deepEqual(said("bar-waits"), wait);
  });
}

const says = (data: unknown) => ({ code: 0, stdout: JSON.stringify(data), stderr: "" });
/** The scripts that were run, by their names, in the order they were asked for. */
const scripts = (): string[] => world.asked.map(([, [script]]: [string, [string]]) => path.basename(script));
/** Answers the script called `name`, the last time it was asked for. */
const answer = (name: string, data: unknown) => world.reads[scripts().lastIndexOf(name)](says(data));

test("the Machines widget shows the figures that the grid of Machines and the Tests section show, from what they read and share", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: NOW_MS });
  newWorld({ kept: { "hive-bar": true, "hive-bar-size": "regular", "hive-bar-off": ["services", "usage"] }, layout: layoutOf("hive") });
  fakeHerdr();
  const { MachinesGrid }: any = await import("../herdr/mods/hive/grid.js");
  const { TestsSection }: any = await import("../herdr/mods/hive/tests.js");
  const { BarSection }: any = await import("../herdr/mods/hive/bar.js");
  const tests = new TestsSection(context());
  const grid = new MachinesGrid(context());
  const bar = new BarSection(context());
  assert.deepEqual(scripts(), ["tests.ts", "macs.ts", "reading.ts"], "the bar reads nothing that a section reads");
  const busy = { name: "you@mini-1", state: "busy", text: "a-card · build", more: null, since: NOW_MS - 106_000, tests: { ended: 143, failed: 1, all: 185 } };
  answer("tests.ts", { name: null, dispatcher: true, waiting: 2, rows: [{ ...row("this Mac"), more: null }, busy] });
  answer("macs.ts", [{ name: "you@mini-1", reading: reading(77, 76) }]);
  answer("reading.ts", reading(9, 57));
  await new Promise(setImmediate);

  const inGrid = drawn(grid.draw(THEME, false, 320)).texts.map(({ text }) => text);
  const inTests = drawn(tests.draw(THEME, false)).texts.map(({ text }) => text);
  const { ids } = drawn(bar.draw(THEME));
  const said = (id: string) => drawn(ids.get(id)).texts.map(({ text }) => text);
  for (const [i, name] of ["this Mac", "mini-1"].entries()) {
    const [named, cpu, , memory] = said(`bar-machine-${i}`);
    const at = inGrid.indexOf(name);
    assert.ok(at >= 0, `the grid has ${name}`);
    assert.deepEqual([named, cpu, memory], [name, inGrid[at + 1], inGrid[at + 2]], `${name}'s figures are the grid's`);
  }
  assert.deepEqual(said("bar-machine-0").slice(1, 4), ["9%", " / ", "57%"]);
  assert.deepEqual(said("bar-machine-1").slice(1, 4), ["77%", " / ", "76%"]);
  assert.deepEqual(said("bar-machine-1").slice(4), ["143/185", "1m 46s"]);
  assert.ok(inTests.includes("143 of 185"), "the Tests section has the same count");
  assert.ok(inTests.some((text) => text.includes("2 in queue")) && said("bar-waits").join("") === "2 runs wait", "and the same queue");
});

/** Each row is the layout, whether Work is on, what else is kept, and the scripts that the bar then runs by itself. */
const MACHINE_READS: [what: string, name: string, work: boolean, kept: object, visible: boolean, scripts: string[]][] = [
  ["in hive's Vibe, where the grid reads this Mac and the Tests section the others", "hive", false, {}, true, []],
  ["in hive's Work, where the Work block reads this Mac and nothing asks the others", "hive", true, {}, true, ["macs.ts"]],
  ["in hive-v2's Vibe, which has no grid", "hive-v2", false, {}, true, ["reading.ts"]],
  ["in hive-v2's Work", "hive-v2", true, {}, true, ["macs.ts"]],
  ["in hive-v2's Vibe, while the bar is off", "hive-v2", false, { "hive-bar": false }, true, []],
  ["in hive-v2's Work, while Machines is switched off", "hive-v2", true, { "hive-bar-off": ["usage", "machines"] }, true, []],
  ["in hive-v2's Vibe, while the window is hidden", "hive-v2", false, {}, false, []],
];
for (const [what, name, work, kept, visible, runs] of MACHINE_READS) {
  test(`${what}, the bar ${runs.length === 0 ? "reads nothing itself" : `runs ${runs.join(" and ")} itself`}, and never tests.ts`, async () => {
    newWorld({ kept: { "hive-bar": true, "hive-bar-off": ["usage"], ...(work ? { "hive-layout": "work" } : {}), ...kept }, layout: layoutOf(name), visible });
    fakeHerdr();
    const { BarSection }: any = await import("../herdr/mods/hive/bar.js");
    const cx = context();
    const bar = new BarSection(cx);
    assert.deepEqual(scripts(), runs);
    assert.deepEqual(cx.timers.map(({ ms }: { ms: number }) => ms), [120_000, 2000, 5000]);
    for (const { tick } of cx.timers) tick(context());
    assert.deepEqual(scripts(), runs, "the next ticks start no second read while one runs");
    if (!runs.includes("reading.ts")) return;
    answer("reading.ts", reading(9, 57));
    await new Promise(setImmediate);
    assert.deepEqual(world.kept["hive-here-readings"], { history: [reading(9, 57)], now: reading(9, 57), problem: null }, "it shares what it read, for the widget");
    assert.deepEqual(drawn(bar.draw(THEME)).texts.slice(-4).map(({ text }) => text), ["Mac", "9%", " / ", "57%"]);
  });
}

/** A limit used this much, which starts again at `resets`, at the time `at`, which is long gone with 0. */
const limit = (used: number, resets: string, at = Infinity) => ({ used, resets, resetsAt: at });
/** An account with these limits, or why it has none. */
const account = (name: string | null, limits: object | null, problem: string | null = null) => ({ name, folders: [null], limits, problem });
const of = (fiveHour: object | null, weekly: object | null) => ({ asOf: Infinity, fiveHour, weekly });
const BOTH = of(limit(40, "3pm"), limit(56, "Mon 6am"));

/** The Usage widget's texts with their colours, and at Regular each meter's width and colour. */
function usageOf(tree: any) {
  const { texts, ids } = drawn(drawn(tree).ids.get("bar-usage"));
  const meter = (id: string) => ids.get(`bar-usage-${id}-meter`);
  return { said: texts.map(({ text, color }) => [text, color]), meters: ["5-hour", "weekly"].filter((id) => meter(id) !== undefined).map((id) => [meter(id).wide, meter(id).fill]) };
}

/** Each row is the limits, the size, what the widget says, each with its colour, and at Regular each meter's width and colour. */
const FIGURES: [what: string, limits: object, size: "thin" | "regular", said: string[][], meters: string[][]][] = [
  ["both limits", BOTH, "thin", [["5-hour", "muted"], ["40%", "foreground"], ["Weekly", "muted"], ["56%", "foreground"], ["· Mon 6am", "muted"]], []],
  ["no 5-hour figure", of(null, limit(12, "Mon 6am")), "thin", [["5-hour", "muted"], ["–", "dim"], ["Weekly", "muted"], ["12%", "foreground"], ["· Mon 6am", "muted"]], []],
  ["a week that has started again", of(limit(0, "3pm"), limit(56, "Mon 6am", 0)), "thin", [["5-hour", "muted"], ["0%", "foreground"], ["Weekly", "muted"], ["–", "dim"]], []],
  ["both limits", BOTH, "regular", [["5-hour", "muted"], ["40%", "foreground"], ["Weekly", "muted"], ["56%", "foreground"], ["Mon 6am", "dim"]], [["40%", "accent"], ["56%", "accent"]]],
  ["no 5-hour figure, and a week that has started again", of(null, limit(56, "Mon 6am", 0)), "regular", [["5-hour", "muted"], ["–", "dim"], ["Weekly", "muted"], ["–", "dim"]], [["0%", "accent"], ["0%", "accent"]]],
  ["little left of both", of(limit(76, "3pm"), limit(92, "Dec 21 12:30pm")), "regular", [["5-hour", "muted"], ["76%", "foreground"], ["Weekly", "muted"], ["92%", "foreground"], ["Dec 21 12:30pm", "dim"]], [["76%", "blocked"], ["92%", "ansi1"]]],
];
for (const [what, limits, size, said, meters] of FIGURES) {
  test(`at ${size}, with ${what}, the Usage widget says ${said.map(([text]) => text).join(" ")}${size === "regular" ? ", with a meter filled to each" : ""}`, async () => {
    newWorld({ kept: { "hive-bar": true, "hive-bar-size": size, "hive-usage": [account("me@acme.test", limits)] } });
    fakeHerdr();
    const { BarSection }: any = await import("../herdr/mods/hive/bar.js");
    assert.deepEqual(usageOf(new BarSection().draw(THEME)), { said, meters });
  });
}

test("the Usage widget has the figures of the first account, of the one picked when there is one, and of another at once when it is picked in the settings", async () => {
  newWorld({ kept: { "hive-bar": true, "hive-usage": [account("me@acme.test", of(limit(20, "3pm"), limit(30, "Mon 6am"))), account("b@acme.test", of(limit(40, "4pm"), limit(50, "Tue 9am")))] } });
  fakeHerdr();
  const { BarSection }: any = await import("../herdr/mods/hive/bar.js");
  const { Settings } = await import("../herdr/mods/hive/settings.js");
  const bar = new BarSection();
  const figures = () => usageOf(bar.draw(THEME)).said.map(([text]) => String(text)).filter((text) => text.endsWith("%"));
  assert.deepEqual(figures(), ["20%", "30%"], "the first, with none picked");
  world.kept["hive-usage-pick"] = "b@acme.test";
  assert.deepEqual(figures(), ["40%", "50%"], "the one picked");
  world.kept["hive-usage-pick"] = "gone@acme.test";
  assert.deepEqual(figures(), ["20%", "30%"], "the first, when the one picked is gone");
  drawn(new Settings(context()).draw(THEME)).ids.get("settings-usage-1").click({}, context());
  assert.deepEqual(figures(), ["40%", "50%"], "the one clicked in the settings");
});

/** Each row is the size, the account, and what the widget says in place of its figures, in which colour. */
const NOTES: [size: "thin" | "regular", account: object, said: string, color: string][] = [
  ["thin", account(null, null), "None: signed out, or on an API key.", "dim"],
  ["regular", account(null, null), "None: signed out, or on an API key.", "dim"],
  ["thin", account(null, null, "claude isn't installed, or isn't on your PATH"), "claude isn't installed, or isn't on your PATH", "ansi1"],
  ["regular", account("me@acme.test", null, "Claude Code can't say how much is used: no answer"), "Claude Code can't say how much is used: no answer", "ansi1"],
];
for (const [size, shown, said, color] of NOTES) {
  test(`at ${size}, with an account that has no figures, the Usage widget says what the Usage section says: ${said}`, async () => {
    newWorld({ kept: { "hive-bar": true, "hive-bar-size": size, "hive-usage": [shown] } });
    fakeHerdr();
    const { BarSection }: any = await import("../herdr/mods/hive/bar.js");
    const tree = new BarSection().draw(THEME);
    assert.deepEqual(usageOf(tree), { said: [[said, color]], meters: [] });
    assert.equal(drawn(tree).ids.get("bar-usage-note").tip, said);
  });
}

/** The layouts, by the blocks of the Usage section that they have. */
const VIBE = { id: "root", children: [{ id: "hive-limits", hidden: false }] };
const WORK = { id: "root", children: [{ id: "hive-limits", hidden: true }] };
const V2 = { id: "root", children: [{ id: "hive-bar", hidden: false }] };
const OLD = [account("old@acme.test", BOTH)];
/** What limits.ts prints of the accounts. JSON has no Infinity, so they start again in 2100. */
const LATER = new Date(2100, 0, 1).getTime();
const PRINTED = [account("me@acme.test", { asOf: LATER, fiveHour: limit(7, "3pm", LATER), weekly: limit(9, "Mon 6am", LATER) })];
/** How often the bar has run limits.ts. */
const limitsRuns = () => world.asked.filter(([, [script]]: [string, string[]]) => script!.endsWith("/limits.ts")).length;
/** Each row is what is kept of the bar, the layout, whether the window can be seen, whether the bar first clears what Herdr kept of the usage, and how often it has run limits.ts as it starts and after its timer's next tick. */
const USAGE_READS: [what: string, bar: object, layout: object | null, visible: boolean, clears: boolean, runs: [number, number]][] = [
  ["in Work, which hides the Usage section", {}, WORK, true, false, [1, 2]],
  ["in hive-v2, which has no Usage section", {}, V2, true, true, [1, 2]],
  ["with no layout read", {}, null, true, true, [1, 2]],
  ["in Work, with the window hidden", {}, WORK, false, false, [1, 1]],
  ["in Vibe, where the Usage section reads", {}, VIBE, true, false, [0, 0]],
  ["in Work, with the bar off", { "hive-bar": false }, WORK, true, false, [0, 0]],
  ["in hive-v2, with Usage switched off", { "hive-bar-off": ["usage", "machines"] }, V2, true, true, [0, 0]],
];
for (const [what, bar, layout, visible, clears, [first, then]] of USAGE_READS) {
  test(`${what}, the bar runs limits.ts ${first === 0 ? "never" : `as it starts${then === 2 ? " and every 2 minutes" : ", and not again while the window is hidden"}, and shares the accounts`}`, async () => {
    newWorld({ kept: { "hive-bar": true, "hive-bar-off": ["machines"], "hive-usage": OLD, ...bar }, layout, visible });
    fakeHerdr();
    const { BarSection }: any = await import("../herdr/mods/hive/bar.js");
    const start = context();
    new BarSection(start);
    assert.deepEqual(world.sets.filter(([key]: [string]) => key === "hive-usage"), clears ? [["hive-usage", null]] : [], "what Herdr kept from its last run is cleared where no Usage section clears it");
    assert.equal(limitsRuns(), first);
    if (first > 0) {
      world.reads.shift()({ code: 0, stdout: JSON.stringify({ billing: "subscription", account: null, apiKey: null, accounts: PRINTED }), stderr: "" });
      await Promise.all(start.spawned);
      assert.deepEqual(world.kept["hive-usage"], PRINTED);
      assert.equal(world.kept["hive-billing"], undefined, "it shares only the accounts");
    }
    const [timer] = start.timers;
    assert.equal(timer.ms, 120_000);
    timer.tick(context());
    assert.equal(limitsRuns(), then);
  });
}

test("when limits.ts fails, the bar shares an account with why, as the Usage section does, and the widget says it", async () => {
  newWorld({ kept: { "hive-bar": true, "hive-bar-off": ["machines"] }, layout: WORK });
  fakeHerdr();
  const { BarSection }: any = await import("../herdr/mods/hive/bar.js");
  const start = context();
  const bar = new BarSection(start);
  world.reads.shift()({ code: 1, stdout: "", stderr: "file:///x\nError: claude isn't installed\n" });
  await Promise.all(start.spawned);
  assert.deepEqual(world.kept["hive-usage"], [{ name: null, limits: null, problem: "claude isn't installed" }]);
  assert.deepEqual(usageOf(bar.draw(THEME)).said, [["claude isn't installed", "ansi1"]]);
});

test("once Work hides the Usage section, the bar reads the limits at once as it is drawn, and only once", async () => {
  newWorld({ kept: { "hive-bar": true, "hive-bar-off": ["machines"] }, layout: VIBE });
  fakeHerdr();
  const { BarSection }: any = await import("../herdr/mods/hive/bar.js");
  const bar = new BarSection(context());
  bar.draw(THEME, false, 0, 0, context());
  assert.equal(limitsRuns(), 0, "not while Vibe shows the Usage section");
  world.layout = WORK;
  const cx = context();
  bar.draw(THEME, false, 0, 0, cx);
  assert.equal(limitsRuns(), 1);
  world.reads.shift()({ code: 0, stdout: JSON.stringify({ accounts: PRINTED }), stderr: "" });
  await Promise.all(cx.spawned);
  bar.draw(THEME, false, 0, 0, context());
  assert.equal(limitsRuns(), 1, "the next is on the timer");
  assert.deepEqual(world.kept["hive-usage"], PRINTED);
});
