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
    newWorld(seen === undefined ? {} : { kept: { "hive-seen": seen } });
    fakeHerdr();
    const { BarSection }: any = await import("../herdr/mods/hive/bar.js");
    const { texts, ids, fills } = drawn(new BarSection().draw(THEME));
    assert.equal(fills[0], "chrome", "the bar");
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
    newWorld({ kept: { "hive-bar": true, "hive-bar-size": "regular", ...(seen === undefined ? {} : { "hive-seen": { repo: "/code/api", ...seen } }) } });
    fakeHerdr();
    const { BarSection }: any = await import("../herdr/mods/hive/bar.js");
    const { texts, ids, fills } = drawn(new BarSection().draw(THEME));
    assert.equal(fills[0], "chrome", "the bar");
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

test("with Services switched off, the bar draws no widget, and still shows", async () => {
  newWorld({ kept: { "hive-bar": true, "hive-bar-off": ["services"], "hive-seen": SEEN[1]![1] } });
  fakeHerdr();
  const { BarSection }: any = await import("../herdr/mods/hive/bar.js");
  const { texts, ids, fills } = drawn(new BarSection().draw(THEME));
  assert.deepEqual([texts, fills], [[], ["chrome"]]);
  assert.ok(ids.has("bar"));
  for (const name of ["watch", "dispatcher", "notifier"]) assert.ok(!ids.has(`bar-${name}`), name);
  assert.deepEqual(barRuns(), []);
});
