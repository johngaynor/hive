import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, test } from "node:test";
import { THEME, context, fakeHerdr, newWorld, read as drawn, world } from "../fake-herdr.ts";

// Ends the reads that a test left running, since tests.js has the next one wait for a run of macs.ts that goes on.
afterEach(async () => {
  for (let i = 0; i < (world.reads ?? []).length; i++) {
    world.reads[i]({ code: 1, stdout: "", stderr: "" });
    await new Promise(setImmediate);
  }
});

/** The layout hive-v3, as Herdr has it when it loads it. hive-v3.test.ts has where the bar is in it. */
const layoutOf = () => JSON.parse(readFileSync(path.join(import.meta.dirname, "../..", "herdr/layouts/hive-v3.json"), "utf8"));

/** What Herdr was asked to do with the bar's block. */
const barRuns = () => world.runs.filter(([, asked]: [string, { id?: string }]) => asked?.id === "hive-bar");

const ELSEWHERE = [{ id: "s1", name: "api", active: false, tabs: [] }, { id: "s2", name: "web", active: true, tabs: [] }];
const SHOW = ["layout.show", { id: "hive-bar" }];
const HIDE = ["layout.hide", { id: "hive-bar" }];
/** Each row is what Herdr kept over a restart, the spaces, what the head row's reader then asks Herdr to do with the bar, and the size that the settings mark. */
const STARTS: [what: string, kept: object, spaces: object[] | null, runs: unknown[][], size: "thin" | "regular"][] = [
  ["nothing kept, as it is the first time", {}, null, [HIDE], "thin"],
  ["the bar kept off", { "hive-bar": false }, null, [HIDE], "thin"],
  ["the bar kept on", { "hive-bar": true }, null, [SHOW], "thin"],
  ["the bar kept on, in another space", { "hive-bar": true }, ELSEWHERE, [SHOW], "thin"],
  ["the bar kept on at Regular", { "hive-bar": true, "hive-bar-size": "regular" }, null, [SHOW, ["layout.resize", { id: "hive-bar", px: 52 }]], "regular"],
  ["the bar kept off at Regular", { "hive-bar": false, "hive-bar-size": "regular" }, null, [HIDE], "regular"],
];
for (const [what, kept, spaces, runs, size] of STARTS) {
  test(`as Herdr starts with ${what}, the head row's reader applies it, and the settings mark it`, async () => {
    newWorld({ kept, spaces });
    fakeHerdr();
    const Hive = (await import("../../herdr/mods/hive/main.js")).default;
    (new Hive() as any).init({}, context());
    assert.deepEqual(barRuns(), runs);
    const { Settings } = await import("../../herdr/mods/hive/settings.js");
    const { ids } = drawn(new Settings(context()).draw(THEME, "bar"));
    assert.equal(ids.get("settings-bar").fill, runs[0] === SHOW ? "accent" : "#3a3226");
    assert.equal(ids.get(`settings-bar-${size}`).fill, "accent", "the size kept is the one marked");
  });
}

const SINCE = new Date(2026, 0, 5, 14, 2).getTime();
const RUNNING = { pid: 7, since: SINCE };
/** An element's tooltip, or undefined when it has none, since any name that isn't there reads as a method of the kit's. */
const tipOf = (element: any) => ("tip" in element ? element.tip : undefined);
/** Herdr's own, for the diamond of a light that is unknown. It keeps the path and its colour. */
const paintsPaths = () => ((globalThis as any).window = { paint_path: (path: object, color: string) => ({ size_full: () => ({ kids: [], painted: color, path }) }) });
/** A light's colour, and "diamond" after it when it is one, and not a dot, as the design has a light that is unknown. */
const lightOf = (light: any) => {
  if ("fill" in light) return light.fill;
  const [{ painted, path }] = light.kids;
  assert.deepEqual(path.through, [["50%", "0%"], ["100%", "50%"], ["50%", "100%"], ["0%", "50%"]]);
  return `${painted} diamond`;
};
/** What the panel read in the folder of a space with the repos hive and hive-demo, by whether a watch runs for each, or null for one that can't be read, while the dispatcher and the notifier run. */
const inSpace = (hive: boolean | null, demo: boolean | null) => ({
  repo: null,
  watch: null,
  across: { folder: "/s/hive", watch: ["node", "cli.ts", "watch"] },
  watches: Object.entries({ hive, "hive-demo": demo }).map(([name, running], i) => ({ name, running, process: running ? { pid: 11 + i, since: 1 } : null, why: running === null ? "EISDIR" : null })),
  dispatcher: { running: RUNNING },
  notifier: { running: RUNNING },
});
/** The tooltips of the lights at Thin for the states that several rows have. */
const WATCH_RUNS = "Watch: Running. api, since 14:02, outside Herdr. Click to stop";
const DISPATCHER_RUNS = "Dispatcher: Running. Since 14:02, outside Herdr. Click to stop";
const NOTIFIER_RUNS = "Notifier: Running. Since 14:02, outside Herdr. Click to stop";
const WATCH_OFF = "Watch: Off. The pull requests of api wait until it runs. Click to start";
const DISPATCHER_OFF = "Dispatcher: Off. hive test can run the tests only on this Mac until it runs.";
const NOTIFIER_OFF = "Notifier: Off. The bot's chats are read by nothing until it runs.";
const CANT = "Open a space on this computer to start it in.";
const AWAY = [{ id: "s1", name: "mini", active: true, machine: "mini", tabs: [] }];
const THERE = { repo: null, watch: null, problem: "this space is on another computer", away: true };
/** The last words of the tooltip of a light that takes a click. */
const LAST_WORDS = / Click to (start|stop)$/;
/** Each row is what the panel last read, as seen.js shares it, in the space s1 and the repo api unless it says else, the colour and the tooltip of the light of the watch, the dispatcher and the notifier, each of which takes a click only when its tooltip says so, and the spaces when there isn't just s1. */
const SEEN: [what: string, seen: object | undefined, lights: string[], tips: string[], spaces?: object[]][] = [
  ["nothing has been read yet", undefined, ["dim", "dim", "dim"], ["Watch: Looking…. ", "Dispatcher: Looking…. ", "Notifier: Looking…. "]],
  ["all three run", { watch: { running: RUNNING }, watches: null, dispatcher: { running: RUNNING }, notifier: { running: RUNNING } }, ["ansi2", "ansi2", "ansi2"], [WATCH_RUNS, DISPATCHER_RUNS, NOTIFIER_RUNS]],
  ["only the dispatcher runs", { watch: { running: null }, dispatcher: { running: RUNNING }, notifier: { running: null } }, ["dim", "ansi2", "dim"], [WATCH_OFF, DISPATCHER_RUNS, `${NOTIFIER_OFF} Click to start`]],
  ["the watch can't be read", { watch: null, problem: "Error: broken", dispatcher: { running: null }, notifier: { running: null } }, ["dim", "dim", "dim"], ["Watch: Unknown. Error: broken", `${DISPATCHER_OFF} Click to start`, `${NOTIFIER_OFF} Click to start`]],
  ["neither the dispatcher nor the notifier can be read", { watch: { running: RUNNING }, dispatcher: { problem: "Error: broken" }, notifier: { problem: "Error: gone" } }, ["ansi2", "dim", "dim"], [WATCH_RUNS, "Dispatcher: Unknown. Error: broken", "Notifier: Unknown. Error: gone"]],
  ["there is no repo", { repo: null, watch: null, dispatcher: { running: RUNNING }, notifier: { running: RUNNING } }, ["dim", "ansi2", "ansi2"], ["Watch: No repo. Open a terminal in a repo to watch it.", DISPATCHER_RUNS, NOTIFIER_RUNS]],
  ["every space is on another computer and the other two are off", { ...THERE, dispatcher: { running: null }, notifier: { running: null } }, ["dim", "dim", "dim"], [`Watch: Unknown. ${THERE.problem}`, `${DISPATCHER_OFF} ${CANT}`, `${NOTIFIER_OFF} ${CANT}`], AWAY],
  ["every space is on another computer and the other two run", { ...THERE, dispatcher: { running: RUNNING }, notifier: { running: RUNNING } }, ["dim", "ansi2", "ansi2"], [`Watch: Unknown. ${THERE.problem}`, DISPATCHER_RUNS, NOTIFIER_RUNS], AWAY],
  ["you have just gone to another space", { watch: { running: RUNNING }, dispatcher: { running: RUNNING }, notifier: { running: null } }, ["ansi2", "ansi2", "dim"], ["Watch: Running. api, since 14:02, outside Herdr",DISPATCHER_RUNS, `${NOTIFIER_OFF} Click to start`], ELSEWHERE],
  ["every repo of a space with several has a watch", inSpace(true, true), ["ansi2", "ansi2", "ansi2"], ["Watch: watch on. Click to stop", DISPATCHER_RUNS, NOTIFIER_RUNS]],
  ["no repo of a space with several has a watch", inSpace(false, false), ["dim", "ansi2", "ansi2"], ["Watch: watch off. Click to start", DISPATCHER_RUNS, NOTIFIER_RUNS]],
  ["only some repos of a space with several have a watch", inSpace(true, false), ["blocked", "ansi2", "ansi2"], ["Watch: no watch for hive-demo. Click to start", DISPATCHER_RUNS, NOTIFIER_RUNS]],
  ["the watch of one repo of a space with several can't be read", inSpace(true, null), ["ansi1 diamond", "ansi2", "ansi2"], ["Watch: unknown for hive-demo. Couldn't read the watch of hive-demo: EISDIR", DISPATCHER_RUNS, NOTIFIER_RUNS]],
];
for (const [what, seen, lights, tips, spaces = null] of SEEN) {
  test(`at Thin, when ${what}, the bar's Services widget has a name for the watch, the dispatcher and the notifier, with the lights ${lights.join(", ")}, each with the tooltip of its icon in the tile Services, and a click only when that says so`, async () => {
    newWorld({ spaces, kept: { "hive-bar-off": ["machines"], ...(seen === undefined ? {} : { "hive-seen": { space: "s1", repo: "/code/api", ...seen } }) } });
    fakeHerdr();
    paintsPaths();
    const { BarSection }: any = await import("../../herdr/mods/hive/bar.js");
    const { ServicesTile }: any = await import("../../herdr/mods/hive/services-tile.js");
    const { ids, fills } = drawn(new BarSection().draw(THEME));
    assert.equal(fills[0], "chrome", "the bar");
    const { texts } = drawn(ids.get("bar-services"));
    assert.deepEqual(texts.map(({ text, color }) => [text, color]), [["Watch", "muted"], ["Dispatcher", "muted"], ["Notifier", "muted"]]);
    const shown = ["watch", "dispatcher", "notifier"].map((name) => ids.get(`bar-${name}`));
    assert.deepEqual(shown.map(lightOf), lights);
    assert.deepEqual(shown.map(tipOf), tips);
    const tile = drawn(new ServicesTile().draw(THEME)).ids;
    assert.deepEqual(["watch", "dispatcher", "notifier"].map((name) => tile.get(`${name}-icon`).tip), tips, "the tile's icons");
    for (const light of shown) {
      const takes = LAST_WORDS.test(light.tip);
      assert.deepEqual(["click" in light, "pointer" in light], [takes, takes], light.tip);
      assert.deepEqual([light.wide, light.high], [7, 7]);
    }
  });
}

const NOW = new Date(2026, 0, 5, 18, 0).getTime();
const ago = (ms: number) => NOW - ms;
/** Each row is what the panel last read, then all that the Regular Services widget says, in order, each with its colour, the colour of the light of the watch, the dispatcher and the notifier, and the tooltip of the watch's light, if it has one. */
const REGULAR: [what: string, seen: object | undefined, said: string[], lights: string[], tip?: string][] = [
  ["all three run, and the watch looked 20s ago", { watch: { running: RUNNING, looked: ago(20_000) }, watches: null, dispatcher: { running: RUNNING }, notifier: { running: RUNNING } }, ["Watch · 20s ago", "Dispatcher", "Notifier", "Stop"], ["ansi2", "ansi2", "ansi2"]],
  ["the notifier is off", { watch: { running: RUNNING, looked: ago(190_000) }, dispatcher: { running: RUNNING }, notifier: { running: null } }, ["Watch · 3m ago", "Dispatcher", "Notifier · off", "Stop"], ["ansi2", "ansi2", "dim"]],
  ["the dispatcher is off", { watch: { running: RUNNING, looked: ago(5_000) }, dispatcher: { running: null }, notifier: { running: RUNNING } }, ["Watch · 5s ago", "Dispatcher · off", "Notifier", "Start"], ["ansi2", "dim", "ansi2"]],
  ["the watch is off, and looked 3h 5m ago", { watch: { running: null, looked: ago((3 * 3600 + 300) * 1000) }, dispatcher: { running: RUNNING }, notifier: { running: RUNNING } }, ["Watch · 3h 5m ago", "Dispatcher", "Notifier", "Start"], ["dim", "ansi2", "ansi2"]],
  ["the watch hasn't looked yet", { watch: { running: RUNNING, looked: null }, dispatcher: { running: RUNNING }, notifier: { running: RUNNING } }, ["Watch", "Dispatcher", "Notifier", "Stop"], ["ansi2", "ansi2", "ansi2"]],
  ["the dispatcher can't be read", { watch: { running: RUNNING, looked: ago(20_000) }, dispatcher: { problem: "Error: broken" }, notifier: { running: RUNNING } }, ["Watch · 20s ago", "Dispatcher", "Notifier", "Stop"], ["ansi2", "dim", "ansi2"]],
  ["nothing has been read yet", undefined, ["Watch", "Dispatcher", "Notifier", "Start"], ["dim", "dim", "dim"]],
  ["every repo of a space with several has a watch", inSpace(true, true), ["Watch", "Dispatcher", "Notifier", "Stop"], ["ansi2", "ansi2", "ansi2"]],
  ["no repo of a space with several has a watch", inSpace(false, false), ["Watch", "Dispatcher", "Notifier", "Start"], ["dim", "ansi2", "ansi2"], "watch off"],
  ["only some repos of a space with several have a watch", inSpace(true, false), ["Watch", "Dispatcher", "Notifier", "Start"], ["blocked", "ansi2", "ansi2"], "no watch for hive-demo"],
  ["the watch of one repo of a space with several can't be read", inSpace(true, null), ["Watch", "Dispatcher", "Notifier", "Stop"], ["ansi1 diamond", "ansi2", "ansi2"], "unknown for hive-demo"],
];
for (const [what, seen, said, lights, tip] of REGULAR) {
  test(`at Regular, when ${what}, the Services widget has a line for the watch with when it last looked, one for the dispatcher and the notifier with "· off" for one that is off, and a Start or Stop button beside them`, async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: NOW });
    newWorld({ kept: { "hive-bar": true, "hive-bar-size": "regular", "hive-bar-off": ["machines"], ...(seen === undefined ? {} : { "hive-seen": { repo: "/code/api", ...seen } }) } });
    fakeHerdr();
    paintsPaths();
    const { BarSection }: any = await import("../../herdr/mods/hive/bar.js");
    const { ids, fills } = drawn(new BarSection().draw(THEME));
    assert.equal(fills[0], "chrome", "the bar");
    const { texts } = drawn(ids.get("bar-services"));
    assert.deepEqual(texts.map(({ text, color }) => [text, color]), said.map((text, i) => [text, i < 3 ? "muted" : "foreground"]));
    const shown = ["watch", "dispatcher", "notifier"].map((name) => ids.get(`bar-${name}`));
    assert.deepEqual(shown.map(lightOf), lights);
    assert.deepEqual(shown.map(tipOf), [tip, undefined, undefined]);
    for (const light of shown) assert.deepEqual([light.wide, light.high, "click" in light, "pointer" in light], [7, 7, false, false]);
    assert.ok(ids.has(`bar-services-${said.at(-1)!.toLowerCase()}`), "the button");
  });
}

/** What main.js read for ALL of the spaces s1 and s2, which Herdr calls one and two, by whether a watch runs for each repo of each, or null for one that can't be read. A space with no repos has none of its own. */
const ofAll = (one: Record<string, boolean | null>, two: Record<string, boolean | null>, more: object = {}) => ({
  names: { s1: "one", s2: "two" }, away: [], unread: [], did: [], didUnread: [],
  groups: ["s1", "s2"].map((herdrSpace) => ({ herdrSpace, spaceName: herdrSpace === "s2" ? "beta" : null, watch: { folder: `/${herdrSpace}`, start: ["node", "cli.ts", "watch"] }, empty: false })),
  watches: [["s1", one] as const, ["s2", two] as const].flatMap(([herdrSpace, its]) => Object.entries(its).map(([repo, running], i) => ({ herdrSpace, repo, running, process: running ? { pid: 20 + i, since: 1 } : null, why: running === null ? "EISDIR" : null }))),
  ...more,
});
/** Each row is what was read for ALL, if anything was, the watch's light, and its tooltip. */
const IN_ALL: [what: string, all: object | null, light: string, tip: string][] = [
  ["the watches of every space run", ofAll({ api: true }, { web: true, docs: true }), "ansi2", "one: watch on\nbeta: watch on"],
  ["only the watches of one space run", ofAll({ api: true }, { web: false, docs: false }), "blocked", "one: watch on\nbeta: watch off"],
  ["only some watches of one space run", ofAll({ api: false }, { web: true, docs: false }), "blocked", "one: watch off\nbeta: no watch for docs"],
  ["no watch of any space runs", ofAll({ api: false }, { web: false }), "dim", "one: watch off\nbeta: watch off"],
  ["the watch of one repo can't be read", ofAll({ api: true }, { web: true, docs: null }), "ansi1 diamond", "one: watch on\nbeta: unknown for docs"],
  ["nothing of one space can be read", ofAll({ api: true }, {}, { unread: [{ herdrSpace: "s2", repo: null, why: "It broke off." }] }), "ansi1 diamond", "one: watch on\nbeta: unknown"],
  ["nothing has been read yet", null, "dim", "Looking…"],
  ["no space has a repo", ofAll({}, {}), "dim", "No repo"],
  ["no space here has a repo and one is on another computer", ofAll({}, {}, { away: ["studio"] }), "dim", "studio is on another computer, so its watch isn't here."],
  ["the whole read failed after one that worked", ofAll({ api: true }, { web: true }, { problem: "node ended with 1" }), "ansi1 diamond", "Couldn't read the watches: node ended with 1\none: unknown\nbeta: unknown"],
  ["the first read failed", { names: { s1: "one" }, away: [], problem: "node ended with 1" }, "ansi1 diamond", "Couldn't read the watches: node ended with 1"],
];
for (const size of ["thin", "regular"]) {
  for (const [what, all, light, tip] of IN_ALL) {
    test(`at ${size}, with ALL chosen, when ${what}, the watch's light in the bar is ${light}, with a line for each space in its tooltip, beside only the word Watch`, async () => {
      // The active space's own watch runs, and looked a while ago.
      newWorld({ kept: { "hive-bar": true, "hive-bar-size": size, "hive-bar-off": ["machines"], "hive-seen": { repo: "/code/api", watch: { running: RUNNING, looked: 1 }, dispatcher: { running: RUNNING }, notifier: { running: null } }, "hive-all-spaces": { space: "s1" }, "hive-seen-all": all } });
      fakeHerdr();
      paintsPaths();
      const { BarSection }: any = await import("../../herdr/mods/hive/bar.js");
      const { ids } = drawn(new BarSection().draw(THEME));
      assert.deepEqual([lightOf(ids.get("bar-watch")), tipOf(ids.get("bar-watch"))], [light, tip]);
      assert.deepEqual(["dispatcher", "notifier"].map((name) => lightOf(ids.get(`bar-${name}`))), ["ansi2", "dim"]);
      assert.equal(drawn(ids.get("bar-services")).texts[0]!.text, "Watch");
      const watch = ids.get("bar-watch");
      assert.deepEqual(["click" in watch, "pointer" in watch], [false, false], "no click starts or stops the watches of every space");
    });
  }
}

const WATCHING = { pid: 8, since: SINCE };
const DISPATCHING = { pid: 7, since: SINCE };
const NOTIFYING = { pid: 9, since: SINCE };
const service = (running: object | null, name: string) => ({ running, start: ["node", "cli.ts", name], folder: "/home" });
/** What the panel read in the repo api, with the watch, the dispatcher and the notifier that run, if any. */
const all = (watch: object | null, dispatcher: object | null, notifier: object | null) => ({ repo: "/code/api", watch: { running: watch, looked: null, start: ["node", "cli.ts", "watch"] }, dispatcher: service(dispatcher, "dispatcher"), notifier: service(notifier, "notifier") });
/** The bar at Thin and the tile Services beside it, with `seen` as what the panel last read in the space s1. */
async function thinBar(seen: object) {
  newWorld({ kept: { "hive-bar": true, "hive-bar-off": ["machines"] } });
  const see = (seen: object) => (world.kept["hive-seen"] = { space: "s1", ...seen });
  see(seen);
  fakeHerdr();
  const { BarSection }: any = await import("../../herdr/mods/hive/bar.js");
  const { ServicesTile }: any = await import("../../herdr/mods/hive/services-tile.js");
  const [bar, tile] = [new BarSection(), new ServicesTile()];
  const light = (name: string) => drawn(bar.draw(THEME)).ids.get(`bar-${name}`);
  const icon = (name: string) => drawn(tile.draw(THEME)).ids.get(`${name}-icon`);
  return {
    see,
    light,
    /** A click on the light or the tile's icon of the service `name`, as it was `drawn`, which has to take one. */
    click: (place: "light" | "icon", name: string, element = place === "light" ? light(name) : icon(name)) => {
      assert.ok("click" in element, `the ${place} of the ${name} takes a click`);
      const cx = context();
      element.click({}, cx);
      cx.open = false;
      return cx;
    },
    /** What the last words of the light's tooltip say that a click does, or null when it takes none. The tile's icon has to have the same tooltip, and take a click when the light does. */
    does: (name: string) => {
      const both = [light(name), icon(name)];
      assert.equal(both[0].tip, both[1].tip);
      const word = LAST_WORDS.exec(both[0].tip)?.[1] ?? null;
      for (const element of both) assert.deepEqual(["click" in element, "pointer" in element], [word !== null, word !== null]);
      return word;
    },
    /** The name and the folder of each tab that was opened. */
    opened: () => world.runs.filter(([name]: string[]) => name === "tab.new").map(([, { name, folder }]: any[]) => [name, folder]),
    /** The processes that each stop.ts was given. */
    interrupted: () => world.asked.map(([, [file, ...pids]]: any[]) => {
      assert.equal(path.basename(file), "stop.ts");
      return pids.map(Number);
    }),
  };
}

const ALL_OFF = all(null, null, null);
const ALL_RUN = all(WATCHING, DISPATCHING, NOTIFYING);
/** Each row is a service and how it stands, what the panel read, the tabs that a double click on its light opens, and the processes of each stop.ts that it runs. */
const LIGHT_CLICKS: [name: string, how: string, seen: object, opens: string[][], stops: number[][]][] = [
  ["watch", "is off, as are the others", ALL_OFF, [["hive watch", "/code/api"]], []],
  ["dispatcher", "is off, as are the others", ALL_OFF, [["hive dispatcher", "/home"]], []],
  ["notifier", "is off, as are the others", ALL_OFF, [["hive notifier", "/home"]], []],
  ["watch", "runs, as do the others", ALL_RUN, [], [[8]]],
  ["dispatcher", "runs, as do the others", ALL_RUN, [], [[7]]],
  ["notifier", "runs, as do the others", ALL_RUN, [], [[9]]],
  ["watch", "runs for none of the space's repos", inSpace(false, false), [["hive watch", "/s/hive"]], []],
  ["watch", "runs for only one of the space's repos", inSpace(true, false), [["hive watch", "/s/hive"]], []], // hive starts none then, and says so in the tab.
  ["watch", "runs for each of the space's repos", inSpace(true, true), [], [[11, 12]]],
];
for (const [name, how, seen, opens, stops] of LIGHT_CLICKS) {
  test(`at Thin, a double click on the light of a ${name} that ${how} ${opens.length > 0 ? "opens one tab, for it alone" : "interrupts it alone, once"}`, async () => {
    const { light, click, opened, interrupted } = await thinBar(seen);
    const before = light(name);
    assert.equal(click("light", name, before).notified, 1);
    click("light", name, before); // It can come before the light is drawn without its click.
    assert.deepEqual([opened(), interrupted()], [opens, stops]);
  });
}

const INTERRUPTED = { code: 0, stdout: "", stderr: "" };
const REFUSED = { code: 1, stdout: "", stderr: "Couldn't stop it: no" };
/** Each row is a service, and what the panel reads while it is off, and while it runs. */
const UNDER_WAY: [what: string, name: string, off: object, on: object][] = [
  ["the watch", "watch", ALL_OFF, ALL_RUN],
  ["the dispatcher", "dispatcher", ALL_OFF, ALL_RUN],
  ["the notifier", "notifier", ALL_OFF, ALL_RUN],
  ["the watches of a space with several repos", "watch", inSpace(false, false), inSpace(true, true)],
];
for (const [what, name, off, on] of UNDER_WAY) {
  for (const [place, other] of [["light", "icon"], ["icon", "light"]] as const) {
    const pressed = place === "light" ? "the light at Thin" : "the tile's icon";

    test(`after a click on ${pressed} that starts ${what}, the light and the icon take no click until it runs, or for 10 seconds`, async (t) => {
      t.mock.timers.enable({ apis: ["Date"], now: NOW });
      const { see, click, does } = await thinBar(off);
      assert.equal(does(name), "start");
      const { timers } = click(place, name);
      assert.equal(does(name), null);
      t.mock.timers.setTime(NOW + 9_999);
      assert.equal(does(name), null);
      see(on);
      assert.equal(does(name), "stop");
      see(off);
      assert.equal(does(name), null);
      t.mock.timers.setTime(NOW + 10_000);
      for (const { tick } of timers) tick(context());
      assert.equal(does(name), "start");
    });

    test(`after a click on ${pressed} that stops ${what}, the light and the icon take no click until it has ended, however long that takes`, async (t) => {
      t.mock.timers.enable({ apis: ["Date"], now: NOW });
      const { see, click, does } = await thinBar(on);
      assert.equal(does(name), "stop");
      const { spawned } = click(place, name);
      assert.equal(does(name), null);
      for (const end of world.reads.splice(0)) end(INTERRUPTED);
      await Promise.all(spawned);
      t.mock.timers.setTime(NOW + 60_000);
      assert.equal(does(name), null);
      see(off);
      assert.equal(does(name), "start");
    });

    test(`after a click on ${pressed} that couldn't interrupt ${what}, the light and the icon take a click again at once`, async () => {
      const { click, does } = await thinBar(on);
      const { spawned } = click(place, name);
      for (const end of world.reads.splice(0)) end(REFUSED);
      await Promise.all(spawned);
      assert.equal(does(name), "stop");
    });

    test(`after a click on ${pressed} that starts ${what}, and one on the other of the light and the icon that stops it, both take a click to start it again once it has ended, also within 10 seconds`, async (t) => {
      t.mock.timers.enable({ apis: ["Date"], now: NOW });
      const { see, click, does, opened } = await thinBar(off);
      click(place, name);
      see(on);
      const { spawned } = click(other, name);
      for (const end of world.reads.splice(0)) end(INTERRUPTED);
      await Promise.all(spawned);
      see(off);
      assert.equal(does(name), "start");
      click(place, name);
      assert.equal(opened().length, 2);
      assert.equal(does(name), null);
    });
  }
}

/** Each row is what the panel read, the word on the button, and the tabs that a click opens or the processes that it interrupts. */
const BUTTONS: [what: string, seen: object, word: "Start" | "Stop", does: unknown[]][] = [
  ["all three are off", all(null, null, null), "Start", ["hive watch", "hive dispatcher", "hive notifier"]],
  ["all three run", all(WATCHING, DISPATCHING, NOTIFYING), "Stop", [8, 7, 9]],
  // The notifier is for those who use Telegram, so one that is off doesn't keep the button from stopping the others.
  ["only the notifier is off", all(WATCHING, DISPATCHING, null), "Stop", [8, 7]],
  ["only the dispatcher is off", all(WATCHING, null, NOTIFYING), "Start", ["hive dispatcher"]],
];
for (const [what, seen, word, does] of BUTTONS) {
  test(`at Regular, while ${what}, the Services widget's button is ${word}, with the tip and the click of a ServicesSwitch`, async () => {
    // Machines is off, since a click here forgets the reads that run, and one of macs.ts that never ends would hold up the tests after this one.
    newWorld({ kept: { "hive-bar": true, "hive-bar-size": "regular", "hive-bar-off": ["machines"], "hive-seen": seen } });
    fakeHerdr();
    const { BarSection }: any = await import("../../herdr/mods/hive/bar.js");
    const { ServicesSwitch }: any = await import("../../herdr/mods/hive/services.js");
    const bar = drawn(new BarSection(context()).draw(THEME)).ids.get(`bar-services-${word.toLowerCase()}`);
    assert.ok(bar !== undefined, `it says ${word}`);
    assert.deepEqual(["click" in bar, bar.tip], [true, new ServicesSwitch().button().tip]);
    Object.assign(world, { runs: [], asked: [], reads: [] });
    bar.click({}, context());
    // The names of the tabs that it opened and the processes that it interrupted.
    assert.deepEqual([...world.runs.filter(([name]: string[]) => name === "tab.new").map(([, { name }]: any[]) => name), ...world.asked.map(([, [, pid]]: any[]) => Number(pid))], does);
  });
}

/** Each row is the button, whether the watches of both repos run before the press, and for how long the press counts. */
const PRESSED: [word: "Start" | "Stop", on: boolean, counts: number][] = [
  ["Start", false, 10_000],
  ["Stop", true, 20_000],
];
for (const [word, on, counts] of PRESSED) {
  test(`at Regular, in the folder of a space with several repos, a ${word} for their watches also dims the button of a bar that Herdr makes anew, for ${counts / 1000} seconds`, async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: NOW });
    newWorld({ kept: { "hive-bar": true, "hive-bar-size": "regular", "hive-bar-off": ["machines", "wifi"], "hive-seen": inSpace(on, on) } });
    fakeHerdr();
    const { BarSection }: any = await import("../../herdr/mods/hive/bar.js");
    const buttonOf = (bar: any) => drawn(bar.draw(THEME)).ids.get(`bar-services-${word.toLowerCase()}`);
    const pressed = new BarSection(context());
    assert.ok("click" in buttonOf(new BarSection(context())), "before the press");
    buttonOf(pressed).click({}, context());
    const anew = new BarSection(context());
    assert.deepEqual([pressed, anew].map((bar) => "click" in buttonOf(bar)), [false, false]);
    t.mock.timers.setTime(NOW + counts - 1);
    assert.equal("click" in buttonOf(anew), false);
    t.mock.timers.setTime(NOW + counts);
    assert.deepEqual([pressed, anew].map((bar) => "click" in buttonOf(bar)), [false, true], "the one that was pressed goes by its own click for longer");
  });
}

test("with every widget switched off, the bar draws none, reads no Wi-Fi and no limits, and still shows", async () => {
  newWorld({ kept: { "hive-bar": true, "hive-bar-off": ["services", "machines", "wifi", "usage"], "hive-seen": SEEN[1]![1] } });
  fakeHerdr();
  const { BarSection }: any = await import("../../herdr/mods/hive/bar.js");
  const { texts, ids, fills } = drawn(new BarSection(context()).draw(THEME));
  assert.deepEqual([texts, fills], [[], ["chrome"]]);
  assert.ok(ids.has("bar"));
  for (const name of ["watch", "dispatcher", "notifier", "machines", "wifi", "sep-1", "gap", "usage"]) assert.ok(!ids.has(`bar-${name}`), name);
  assert.deepEqual(barRuns(), []);
  assert.deepEqual(world.asked, []);
});

const says = (data: unknown) => ({ code: 0, stdout: JSON.stringify(data), stderr: "" });
const WIFI = says({ rate: 866, signal: -52, noise: -94 });
const ETHERNET = says({ ethernet: 2500 });
const tickAll = (cx: any) => cx.timers.forEach(({ tick }: any) => tick(context()));
/** A latency as wifi.ts says it: the average round-trip in ms and the share lost. */
const ping = (ms: number | null, lost = 0) => ({ ms, lost: ms === null ? 100 : lost });
/** What wifi.ts --latency answers: the latency to the internet, and to the router, 3 ms unless said, or null with no gateway. */
const LATENCY = (ms: number | null, lost = 0, router: object | null = ping(3)) => says({ router, internet: ping(ms, lost) });
/** The indexes in `world.asked` of each read of the Wi-Fi, of each read of the latency, and of each measured test. */
const asked = (flag: string | null) => world.asked.flatMap(([, args]: [string, string[]], i: number) => (path.basename(args[0]!) === "wifi.ts" && (flag === null ? args.length === 1 : args.includes(flag)) ? [i] : []));
const readsAsked = () => asked(null);
const latencyAsked = () => asked("--latency");
const testsAsked = () => asked("--test");

/** The bar, on at `size` with what else is `kept`, made with the Wi-Fi's reads answered in turn with `answers`, a tick after each, and then the latency's with `latencies`. Machines and Usage are switched off unless `kept` says else, so that the bar reads no machines and no limits. It gives the bar's `cx`, and what it draws. */
async function wifiBar(size: "thin" | "regular", answers: object[] = [WIFI], kept: object = {}, latencies: object[] = []) {
  newWorld({ kept: { "hive-bar": true, "hive-bar-size": size, "hive-bar-off": ["machines", "usage"], ...kept } });
  fakeHerdr();
  const { BarSection }: any = await import("../../herdr/mods/hive/bar.js");
  const cx = context();
  const section = new BarSection(cx);
  for (const [i, answer] of answers.entries()) {
    if (i > 0) tickAll(cx);
    world.reads[readsAsked().at(-1)!](answer);
    await new Promise(setImmediate);
  }
  for (const [i, answer] of latencies.entries()) {
    if (i > 0) tickAll(cx);
    world.reads[latencyAsked().at(-1)!](answer);
    await new Promise(setImmediate);
  }
  const draw = () => drawn(section.draw(THEME));
  /** The Wi-Fi widget's texts, each with its colour. */
  const said = () => drawn(draw().ids.get("bar-wifi")).texts.map(({ text, color }) => [text, color]);
  /** Ends the last measured test asked for with `answer`. */
  const answer = async (answer: object) => {
    world.reads[testsAsked().at(-1)!](answer);
    await new Promise(setImmediate);
  };
  return { cx, draw, said, click: () => draw().ids.get("bar-wifi").click?.({}, context()), answer };
}

test("in the bar, Wi-Fi comes after Services, with a thin line before it, which goes when Services is switched off", async () => {
  const both = (await wifiBar("thin")).draw();
  const order = [...both.ids.keys()].filter((id) => ["bar-services", "bar-sep-1", "bar-wifi"].includes(id));
  assert.deepEqual(order, ["bar-services", "bar-sep-1", "bar-wifi"]);
  const line = both.ids.get("bar-sep-1");
  assert.deepEqual([line.wide, line.fill], [1, "border"]);
  const alone = (await wifiBar("regular", [WIFI], { "hive-bar-off": ["services", "machines", "usage"] })).draw();
  assert.ok(alone.ids.has("bar-wifi"));
  assert.ok(!alone.ids.has("bar-sep-1"), "no line with nothing before it");
});

const FAILS = { code: 1, stdout: "", stderr: "file:///wifi.ts:9\nError: macOS didn't say the Wi-Fi signal\n    at wifiOf\n" };
/** What the widget's last column says at Regular while there is no traffic in use to show: none of these reads gives byte counters. */
const NO_TRAFFIC = [["–", "muted"], ["in use", "muted"]];
/** All that the widget says beside a link at Thin, and on the first line at Regular, with the latency's figure `ms` in colours of its own. */
const wifiThinOf = (name: string, [ms, color]: string[]) => [[name, "muted"], ["·", "muted"], [ms!, color!]];
const firstOf = (rate: string, [ms, color]: string[]) => [[rate, "foreground"], ["·", "muted"], [ms!, color!]];
const UNREAD = ["–", "muted"];
const UNREAD_REGULAR = ["–", "foreground"];
const UNREAD_PINGS = "Router – · Internet –";
const PINGED = "Router 3 ms · Internet 18 ms";
const SIGNAL_NOISE = "−52 dBm · noise −94 dBm";
/** Each row is what wifi.ts answers, read after read, and then all that the Wi-Fi widget says at Thin and at Regular, each with its colour, with the latency's read answered with `latencies`, before the column of the traffic in use, which says NO_TRAFFIC at Regular, and its tooltip at Thin, which at Regular adds the test's line while there is a link. */
const WIFI_STATES: [what: string, answers: object[], thin: string[][], regular: string[][], tip: string, latencies?: object[]][] = [
  ["while the first read runs", [], [["Reading", "muted"]], [["Reading", "muted"], ["click to test", "muted"]], "Reading"],
  ["connected, while the latency's first read runs", [WIFI], wifiThinOf("Wi-Fi", UNREAD), [...firstOf("866 Mbps", UNREAD_REGULAR), ["−52 dBm", "muted"], ["·", "muted"], ["click to test", "muted"]], `${UNREAD_PINGS}. ${SIGNAL_NOISE}`],
  ["connected, 18 ms from the internet", [WIFI], wifiThinOf("Wi-Fi", ["18 ms", "muted"]), [...firstOf("866 Mbps", ["18 ms", "foreground"]), ["−52 dBm", "muted"], ["·", "muted"], ["click to test", "muted"]], `${PINGED}. ${SIGNAL_NOISE}`, [LATENCY(18.4)]],
  ["connected, macOS giving no noise", [says({ rate: 866, signal: -52 })], wifiThinOf("Wi-Fi", ["18 ms", "muted"]), [...firstOf("866 Mbps", ["18 ms", "foreground"]), ["−52 dBm", "muted"], ["·", "muted"], ["click to test", "muted"]], `${PINGED}. −52 dBm`, [LATENCY(18.4)]],
  ["on Ethernet, while the latency's first read runs", [ETHERNET], wifiThinOf("Ethernet", UNREAD), [...firstOf("2500 Mbps", UNREAD_REGULAR), ["Ethernet", "muted"], ["·", "muted"], ["click to test", "muted"]], UNREAD_PINGS],
  ["on Ethernet, 18 ms from the internet", [ETHERNET], wifiThinOf("Ethernet", ["18 ms", "muted"]), [...firstOf("2500 Mbps", ["18 ms", "foreground"]), ["Ethernet", "muted"], ["·", "muted"], ["click to test", "muted"]], PINGED, [LATENCY(18.4)]],
  ["on Ethernet, after Wi-Fi", [WIFI, ETHERNET], wifiThinOf("Ethernet", UNREAD), [...firstOf("2500 Mbps", UNREAD_REGULAR), ["Ethernet", "muted"], ["·", "muted"], ["click to test", "muted"]], UNREAD_PINGS],
  ["with Wi-Fi off, after it was connected", [WIFI, says({ off: true })], [["Wi-Fi is off", "muted"]], [["Wi-Fi is off", "muted"], ["click to test", "muted"]], "Wi-Fi is off", [LATENCY(18.4)]],
  ["with no Wi-Fi interface", [says({ none: true })], [["No Wi-Fi interface", "muted"]], [["No Wi-Fi interface", "muted"], ["click to test", "muted"]], "No Wi-Fi interface"],
  ["joined to no network", [says({ problem: "Wi-Fi is on, but joined to no network" })], [["Wi-Fi is on, but joined to no network", "ansi1"]], [["Wi-Fi is on, but joined to no network", "ansi1"], ["click to test", "muted"]], "Wi-Fi is on, but joined to no network", [LATENCY(null)]],
  ["when a read fails, after it was connected", [WIFI, FAILS], [["macOS didn't say the Wi-Fi signal", "ansi1"]], [["macOS didn't say the Wi-Fi signal", "ansi1"], ["click to test", "muted"]], "macOS didn't say the Wi-Fi signal"],
  ["when a read fails without a word", [{ code: 3, stdout: "", stderr: "" }], [["node ended with 3", "ansi1"]], [["node ended with 3", "ansi1"], ["click to test", "muted"]], "node ended with 3"],
];
for (const [what, answers, thin, regular, tip, latencies = []] of WIFI_STATES) {
  for (const [size, said] of [["thin", thin], ["regular", regular]] as const) {
    const icon = answers.at(-1) === ETHERNET ? "ethernet" : "wifi";
    test(`at ${size}, the bar's Wi-Fi widget ${what} says so, beside the ${icon === "ethernet" ? "Ethernet" : "Wi-Fi"} icon, with no old figure, and its tooltip says "${tip}"`, async () => {
      const { said: shown, draw } = await wifiBar(size, answers, {}, latencies);
      assert.deepEqual(shown(), size === "regular" ? [...said, ...NO_TRAFFIC] : said);
      assert.equal(draw().ids.get("bar-wifi").kids[0]?.file, `mods/hive/${icon}.svg`, "the icon comes first");
      const linked = thin.length === 3;
      assert.equal(draw().ids.get("bar-wifi").tip, size === "regular" && linked ? `${tip}. click to test` : tip);
    });
  }
}

const PING_FAILS = { code: 1, stdout: "", stderr: "file:///wifi.ts:9\nError: ping gave no answer in 10 seconds\n" };
/** What the latency's read answers with the internet at 18 ms and the router at `ms`, or with no gateway. */
const ROUTED = (ms: number | null, lost = 0) => LATENCY(18, 0, ping(ms, lost));
const NO_GATEWAY = LATENCY(18, 0, null);
/** Each row is what the latency's reads answer, read after read, on Ethernet, what the internet's figure then says in the bar, with its colour at Thin and at Regular, and what the tooltip says of both latencies, which the bar itself never shows of the router. */
const LATENCY_STATES: [what: string, latencies: object[], text: string, thin: string, regular: string, tip: string][] = [
  ["usual", [LATENCY(18), LATENCY(19), LATENCY(18.4)], "18 ms", "muted", "foreground", PINGED],
  ["high, at 2× its usual and 20 ms above it, after 3 answered reads", [LATENCY(18), LATENCY(19), LATENCY(17), LATENCY(64)], "64 ms", "blocked", "blocked", "Router 3 ms · Internet 64 ms"],
  ["high, but with fewer than 3 answered reads", [LATENCY(18), LATENCY(64)], "64 ms", "muted", "foreground", "Router 3 ms · Internet 64 ms"],
  ["losing packets", [LATENCY(18), LATENCY(18.2, 33.3)], "18 ms · 33% lost", "ansi1", "ansi1", "Router 3 ms · Internet 18 ms · 33% lost"],
  ["with no answer, after one, while the router answers", [LATENCY(18), LATENCY(null)], "no answer", "ansi1", "ansi1", "Router 3 ms · Internet no answer"],
  ["when its read fails, after one that answered", [LATENCY(18), PING_FAILS], "ping gave no answer in 10 seconds", "ansi1", "ansi1", "ping gave no answer in 10 seconds"],
  ["when its read fails without a word", [{ code: 3, stdout: "", stderr: "" }], "node ended with 3", "ansi1", "ansi1", "node ended with 3"],
  ["usual, with the router high on its own usual", [ROUTED(3), ROUTED(2.8), ROUTED(3.1), ROUTED(48)], "18 ms", "muted", "foreground", "Router 48 ms · Internet 18 ms"],
  ["usual, with the router losing packets", [ROUTED(3), ROUTED(3.2, 33.3)], "18 ms", "muted", "foreground", "Router 3 ms · 33% lost · Internet 18 ms"],
  ["usual, with no answer from the router, after one", [ROUTED(3), ROUTED(null)], "18 ms", "muted", "foreground", "Router no answer · Internet 18 ms"],
  ["usual, with no gateway", [NO_GATEWAY], "18 ms", "muted", "foreground", "Router no gateway · Internet 18 ms"],
];
for (const [what, latencies, text, thin, regular, tip] of LATENCY_STATES) {
  test(`the bar's latency to the internet ${what} says "${text}", in ${thin} at Thin and ${regular} at Regular, never the figure before it, and its tooltip says "${tip}"`, async () => {
    for (const [size, color] of [["thin", thin], ["regular", regular]] as const) {
      const { said, draw } = await wifiBar(size, [ETHERNET], {}, latencies);
      const first = size === "thin" ? wifiThinOf("Ethernet", [text, color]) : firstOf("2500 Mbps", [text, color]);
      assert.deepEqual(said().slice(0, 3), first, size);
      if (size === "thin") assert.equal(said().length, 3, "the bar itself shows no router figure");
      assert.equal(draw().ids.get("bar-wifi").tip, size === "thin" ? tip : `${tip}. click to test`, size);
    }
  });
}

/** Answers every read that was asked for: the latency's with 18 ms, and the others with the Wi-Fi connected. */
const answerAll = () => world.reads.forEach((answer: any, i: number) => answer(latencyAsked().includes(i) ? LATENCY(18) : WIFI));
/** Each row is how the bar stands, and whether its Wi-Fi and its latency are read then. */
const WIFI_READS: [what: string, kept: object, visible: boolean, reads: boolean][] = [
  ["the bar is on and Wi-Fi shows", { "hive-bar": true, "hive-bar-off": ["machines", "usage"] }, true, true],
  ["the bar is off", {}, true, false],
  ["Wi-Fi is switched off", { "hive-bar": true, "hive-bar-off": ["machines", "usage", "wifi"] }, true, false],
  ["the window can't be seen", { "hive-bar": true, "hive-bar-off": ["machines", "usage"] }, false, false],
];
for (const [what, kept, visible, reads] of WIFI_READS) {
  test(`while ${what}, the bar ${reads ? "reads wifi.ts and the latency as it starts, and each once each 5 seconds after its read ends" : "reads no Wi-Fi and no latency"}, and asks for no measured test`, async () => {
    newWorld({ kept, visible });
    fakeHerdr();
    const { BarSection }: any = await import("../../herdr/mods/hive/bar.js");
    const cx = context();
    const section = new BarSection(cx);
    assert.deepEqual(cx.timers.map(({ ms }: any) => ms), [2000, 5000, 5000], "the timers of this computer and of the other machines, which read nothing here, and then the Wi-Fi's, which reads the latency too");
    assert.deepEqual([readsAsked().length, latencyAsked().length], reads ? [1, 1] : [0, 0]);
    tickAll(cx);
    assert.deepEqual([readsAsked().length, latencyAsked().length], reads ? [1, 1] : [0, 0], "not while one still runs");
    for (let i = 0; i < 3; i++) {
      answerAll();
      await new Promise(setImmediate);
      tickAll(cx);
      section.draw(THEME);
    }
    assert.deepEqual([readsAsked().length, latencyAsked().length], reads ? [4, 4] : [0, 0]);
    assert.deepEqual(testsAsked(), []);
  });
}

test("a slow latency's read holds no read of the link, and a slow read of the link holds no latency's read", async () => {
  const { cx } = await wifiBar("thin");
  assert.deepEqual([readsAsked().length, latencyAsked().length], [1, 1], "the latency's first read still runs");
  tickAll(cx);
  assert.deepEqual([readsAsked().length, latencyAsked().length], [2, 1]);
  world.reads[latencyAsked()[0]!](LATENCY(18));
  await new Promise(setImmediate);
  tickAll(cx);
  assert.deepEqual([readsAsked().length, latencyAsked().length], [2, 2]);
});

test("once the bar is switched off, its Wi-Fi and latency reads stop, and once it is on again, it shows no old figure of either until its read ends", async () => {
  const { cx, said, draw } = await wifiBar("thin", [WIFI], {}, [LATENCY(18)]);
  assert.deepEqual(said(), wifiThinOf("Wi-Fi", ["18 ms", "muted"]));
  world.kept["hive-bar"] = false;
  tickAll(cx);
  const asked = world.asked.length;
  world.kept["hive-bar"] = true;
  assert.deepEqual(said(), [["Reading", "muted"]]);
  tickAll(cx);
  assert.equal(world.asked.length, asked + 2, "the Wi-Fi's read and the latency's");
  world.reads[readsAsked().at(-1)!](WIFI);
  await new Promise(setImmediate);
  assert.deepEqual(said(), wifiThinOf("Wi-Fi", UNREAD), "the latency read before is forgotten too");
  assert.equal(draw().ids.get("bar-wifi").tip, `${UNREAD_PINGS}. ${SIGNAL_NOISE}`, "and the router's");
});

/** Each row is how long after the test the widget is drawn, and how old it says the test is. */
const AGES: [after: number, said: string][] = [[0, "just now"], [120_000, "2m ago"]];
for (const [after, ago] of AGES) {
  test(`at Regular, a click on the Wi-Fi widget runs one measured test, and the widget then shows the download and upload, the idle and loaded latency, and ${ago} ${after / 1000}s after it, with the whole line in its tooltip`, async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: 1_000_000_000_000 });
    const { click, answer, said, draw } = await wifiBar("regular");
    click();
    assert.equal(testsAsked().length, 1);
    assert.ok(world.asked[testsAsked()[0]!][2]?.timeout > 90_000, "Herdr leaves the test longer than wifi.ts's own limit");
    assert.deepEqual(said().at(-1 - NO_TRAFFIC.length), ["Testing…", "muted"], "the test's line comes before the column of the traffic in use");
    click();
    assert.equal(testsAsked().length, 1, "a second click while one runs starts no second");
    await answer(says({ down: 975.66, up: 31.36, idle: 33.17, loaded: 103.5 }));
    t.mock.timers.setTime(1_000_000_000_000 + after);
    const line = `↓976 ↑31 Mbps · 33 ms idle · 104 ms loaded · ${ago}`;
    assert.deepEqual(said(), [...firstOf("866 Mbps", UNREAD_REGULAR), ["−52 dBm", "muted"], ["·", "muted"], [line, "muted"], ...NO_TRAFFIC]);
    assert.equal(draw().ids.get("bar-wifi").tip, `${UNREAD_PINGS}. ${SIGNAL_NOISE}. ${line}`, "the line is cut short in the bar, so its tooltip has all of it, after the latencies and the signal");
    click();
    assert.equal(testsAsked().length, 2, "once it has ended, a click tests again");
  });
}

test("at Regular on Ethernet, a click on the widget runs one measured test, and the widget then shows the download and upload under Ethernet's rate, with the loaded latency and no idle one, which the test didn't give", async () => {
  const { click, answer, said } = await wifiBar("regular", [ETHERNET]);
  click();
  assert.equal(testsAsked().length, 1);
  await answer(says({ down: 212.4, up: 48.1, loaded: 103.5 }));
  assert.deepEqual(said(), [...firstOf("2500 Mbps", UNREAD_REGULAR), ["Ethernet", "muted"], ["·", "muted"], ["↓212 ↑48 Mbps · 104 ms loaded · just now", "muted"], ...NO_TRAFFIC]);
});

/** Each row is how a test ends, and why the widget then says it measured nothing. */
const FAILED_TESTS: [what: string, answer: object, why: string][] = [
  ["gives no figures", says({ problem: "networkQuality gave no figures" }), "networkQuality gave no figures"],
  ["fails", { code: 1, stdout: "", stderr: "file:///wifi.ts:80\nError: networkQuality gave no answer in 90 seconds\n" }, "networkQuality gave no answer in 90 seconds"],
  ["fails without a word", { code: 3, stdout: "", stderr: "" }, "node ended with 3"],
];
for (const [what, failed, why] of FAILED_TESTS) {
  test(`at Regular, when a measured test ${what}, the Wi-Fi widget says why, in red`, async () => {
    const { click, answer, said } = await wifiBar("regular");
    click();
    await answer(failed);
    assert.deepEqual(said(), [...firstOf("866 Mbps", UNREAD_REGULAR), ["−52 dBm", "muted"], ["·", "muted"], [why, "ansi1"], ...NO_TRAFFIC]);
  });
}

/** A read on Ethernet with these byte counters of `name`, as wifi.ts says it. */
const counted = (bytesIn: number, bytesOut: number, name = "en12") => says({ ethernet: 2500, bytes: { interface: name, in: bytesIn, out: bytesOut } });
/** The counters of en12 that netstat printed, and 5 seconds later: 421,246 bytes in and 268,501 out. */
const FIRST = counted(26453328415, 9803489460);
const NEXT = counted(26453749661, 9803757961);
const TEST_FAILED = { code: 1, stdout: "", stderr: "file:///wifi.ts:80\nError: networkQuality gave no answer in 90 seconds\n" };
/** What the column says of FIRST and then NEXT, with the upload's colour. */
const IN_USE = (up: string) => [["↓0.7", "foreground"], ["↑0.4", up], ["Mbps", "muted"], ["in use", "muted"]];
/** Each row is the measured tests answered after the first read, the reads answered 5 seconds apart, and then what the column of the traffic in use says at Regular. */
const TRAFFIC: [what: string, tests: object[], reads: object[], said: string[][]][] = [
  ["from two reads 5 s apart", [], [FIRST, NEXT], IN_USE("foreground")],
  ["before a second read", [], [FIRST], NO_TRAFFIC],
  ["after a read with no counters", [], [FIRST, NEXT, ETHERNET], NO_TRAFFIC],
  ["after a read with no counters, and one with them", [], [FIRST, ETHERNET, NEXT], NO_TRAFFIC],
  ["after a read that failed", [], [FIRST, NEXT, FAILS], NO_TRAFFIC],
  ["after counters lower than the last, as after a reset", [], [NEXT, FIRST], NO_TRAFFIC],
  ["after counters of another interface, even higher ones", [], [FIRST, counted(36453749661, 19803757961, "en0")], NO_TRAFFIC],
  ["at 86% of the last test's upload", [says({ down: 212.4, up: 0.5 })], [FIRST, NEXT], IN_USE("blocked")],
  ["at 72% of the last test's upload", [says({ down: 212.4, up: 0.6 })], [FIRST, NEXT], IN_USE("foreground")],
  ["after only a failed test", [TEST_FAILED], [FIRST, NEXT], IN_USE("foreground")],
  ["near the last successful test's upload, after a test that failed", [says({ down: 212.4, up: 0.5 }), TEST_FAILED], [FIRST, NEXT], IN_USE("blocked")],
];
for (const [what, tests, reads, said] of TRAFFIC) {
  test(`at Regular, the Wi-Fi widget's last column shows the traffic in use ${what}`, async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: 1_000_000_000_000 });
    const { cx, draw, said: shown, click, answer } = await wifiBar("regular", []);
    for (const [i, read] of reads.entries()) {
      if (i > 0) {
        t.mock.timers.setTime(1_000_000_000_000 + i * 5000);
        tickAll(cx);
      }
      world.reads[readsAsked().at(-1)!](read);
      await new Promise(setImmediate);
      if (i === 0) {
        for (const tested of tests) {
          click();
          await answer(tested);
        }
      }
    }
    assert.deepEqual(drawn(draw().ids.get("bar-wifi-traffic")).texts.map(({ text, color }) => [text, color]), said);
    assert.deepEqual(shown().slice(-said.length), said, "the column comes last");
  });
}

test("at Thin, the Wi-Fi widget shows no traffic in use, as before", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_000_000_000_000 });
  const { cx, said, draw } = await wifiBar("thin", [FIRST]);
  t.mock.timers.setTime(1_000_000_000_000 + 5000);
  tickAll(cx);
  world.reads[readsAsked().at(-1)!](NEXT);
  await new Promise(setImmediate);
  assert.deepEqual(said(), [["Ethernet", "muted"], ["·", "muted"], ["–", "muted"]], "Ethernet, and the latency, not yet read");
  assert.ok(!draw().ids.has("bar-wifi-traffic"));
});

test("at Thin, the Wi-Fi widget has no click, and no tick or draw asks for a measured test", async () => {
  const { cx, draw } = await wifiBar("thin");
  assert.ok(!("click" in draw().ids.get("bar-wifi")));
  for (let i = 0; i < 20; i++) {
    tickAll(cx);
    answerAll();
    await new Promise(setImmediate);
    draw();
  }
  assert.ok(readsAsked().length > 1, "it went on reading");
  assert.deepEqual(testsAsked(), []);
});

/** Each row is the widgets switched off, and the ids of what the bar then holds, from the left: the widgets, a thin line between two of them, and a gap before Usage unless Machines, which fills the room, comes before it. */
const ORDER: [off: string[], held: string[]][] = [
  [[], ["bar-services", "bar-sep-1", "bar-machines", "bar-sep-2", "bar-wifi", "bar-usage"]],
  [["services"], ["bar-machines", "bar-sep-1", "bar-wifi", "bar-usage"]],
  [["usage"], ["bar-services", "bar-sep-1", "bar-machines", "bar-sep-2", "bar-wifi"]],
  [["machines"], ["bar-services", "bar-sep-1", "bar-wifi", "bar-gap", "bar-usage"]],
  [["wifi"], ["bar-services", "bar-sep-1", "bar-machines", "bar-usage"]],
  [["services", "machines"], ["bar-wifi", "bar-gap", "bar-usage"]],
  [["services", "wifi"], ["bar-machines", "bar-usage"]],
  [["machines", "wifi"], ["bar-services", "bar-gap", "bar-usage"]],
  [["services", "machines", "wifi"], ["bar-gap", "bar-usage"]],
  [["services", "usage"], ["bar-machines", "bar-sep-1", "bar-wifi"]],
  [["machines", "usage"], ["bar-services", "bar-sep-1", "bar-wifi"]],
  [["wifi", "usage"], ["bar-services", "bar-sep-1", "bar-machines"]],
  [["services", "machines", "usage"], ["bar-wifi"]],
  [["services", "wifi", "usage"], ["bar-machines"]],
  [["machines", "wifi", "usage"], ["bar-services"]],
];
for (const [off, held] of ORDER) {
  for (const size of off.length === 0 ? ["thin", "regular"] : ["thin"]) { // The order is the same at both sizes.
    test(`at ${size}, with ${off.length === 0 ? "every widget on" : `${off.join(" and ")} switched off`}, the bar holds ${held.join(", ")}`, async () => {
      newWorld({ kept: { "hive-bar": true, "hive-bar-size": size, "hive-bar-off": off } });
      fakeHerdr();
      const { BarSection }: any = await import("../../herdr/mods/hive/bar.js");
      const tree = new BarSection().draw(THEME);
      assert.deepEqual(tree.kids.map(({ elementId }: { elementId: string }) => elementId), held);
      const sep = drawn(tree).ids.get("bar-sep-1");
      if (held.includes("bar-sep-1")) assert.deepEqual([sep.wide, sep.fill], [1, "border"]);
    });
  }
}

const reading = (cpu: number, memory: number, pressure: string | null = null) => ({ cpu, memory, pressure });
const row = (name: string, state = "idle", more: object = {}) => ({ name, state, text: state, more: null, since: null, id: null, tests: null, ...more });
/** This computer's readings as the bar shares them, with `now` the last. */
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
  test(`at Thin, when ${what}, the Machines widget has each machine's square, short name and CPU / memory, each coloured by its level`, async () => {
    newWorld({ kept: { "hive-bar": true, "hive-bar-off": ["services", "wifi", "usage"], ...kept } });
    fakeHerdr();
    const { BarSection }: any = await import("../../herdr/mods/hive/bar.js");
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
  ["the machine is switched off for test runs", { state: "off", since: NOW_MS - 60_000 }, 3, "off:dim", "", "0%", ["3:blocked", " runs wait:muted"]],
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
    const { BarSection }: any = await import("../../herdr/mods/hive/bar.js");
    const { ids } = drawn(new BarSection().draw(THEME));
    const said = (id: string) => drawn(ids.get(id)).texts.map(({ text, color }) => `${text}:${color}`);
    assert.deepEqual(said("bar-machine-0"), ["john-ms-m5m:muted", "9%:foreground", " / :dim", "57%:foreground", "No tests:dim", ":dim"]);
    const figures = other.state === "unreachable" ? ["–:dim", " / :dim", "50%:dim"] : ["95%:ansi1", " / :dim", "50%:foreground"];
    assert.deepEqual(said("bar-machine-1"), ["john-mini-1:muted", ...figures, run, `${time}:dim`]);
    if (other.state === "off") assert.equal(ids.get("bar-machine-1").tip, "off · 1m", "its tooltip says off where an idle one's says idle");
    assert.equal(ids.get("bar-machine-1-done").wide, done);
    assert.equal(ids.get("bar-machine-1-done").fill, "accent");
    const chart = ids.get("bar-machine-1-chart");
    assert.deepEqual([chart.wide, chart.high], [48, 30]);
    const levels = other.state === "unreachable" ? ["dim", "dim", "dim"] : ["accent", "blocked", "ansi1"];
    assert.deepEqual(chart.kids.map(({ wide, high, fill }: any) => [wide, high, fill]), history.map(({ cpu }, i) => [3, `${cpu}%`, levels[i]]));
    assert.deepEqual(said("bar-waits"), wait);
  });
}

/** The scripts that were run, by their names, in the order they were asked for. */
const scripts = (): string[] => world.asked.map(([, [script]]: [string, [string]]) => path.basename(script));
/** Answers the script called `name`, the last time it was asked for. */
const answer = (name: string, data: unknown) => world.reads[scripts().lastIndexOf(name)](says(data));

test("the Machines widget shows the figures that the bar reads of each machine, and the count and queue that the Test runs tile shows, from what that reads and shares", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: NOW_MS });
  newWorld({ kept: { "hive-bar": true, "hive-bar-size": "regular", "hive-bar-off": ["services", "wifi", "usage"] }, layout: layoutOf() });
  fakeHerdr();
  const { RunsTile }: any = await import("../../herdr/mods/hive/runs-tile.js");
  const { BarSection }: any = await import("../../herdr/mods/hive/bar.js");
  const tests = new RunsTile(context());
  assert.deepEqual(scripts(), ["tests.ts"]);
  const bar = new BarSection(context());
  assert.deepEqual(scripts(), ["tests.ts", "reading.ts", "macs.ts"], "the bar reads nothing that the tile reads");
  const busy = { name: "you@mini-1", state: "busy", text: "a-card · build", more: null, since: NOW_MS - 106_000, tests: { ended: 143, failed: 1, all: 185 } };
  answer("tests.ts", { name: null, dispatcher: true, waiting: 2, rows: [{ ...row("this Mac"), more: null }, busy] });
  answer("macs.ts", [{ name: "you@mini-1", reading: reading(77, 76) }]);
  answer("reading.ts", reading(9, 57));
  await new Promise(setImmediate);

  const inTests = drawn(tests.draw(THEME, false, 640)).texts.map(({ text }) => text);
  const { ids } = drawn(bar.draw(THEME));
  const said = (id: string) => drawn(ids.get(id)).texts.map(({ text }) => text);
  assert.deepEqual(said("bar-machine-0").slice(0, 4), ["this Mac", "9%", " / ", "57%"]);
  assert.deepEqual(said("bar-machine-1").slice(0, 4), ["mini-1", "77%", " / ", "76%"]);
  assert.deepEqual(said("bar-machine-1").slice(4), ["143/185", "1m 46s"]);
  assert.ok(inTests.includes("143/185"), "the tile has the same count");
  assert.ok(inTests.includes("2 waiting") && said("bar-waits").join("") === "2 runs wait", "and the same queue");
});

/** Each row is what else is kept, whether the window can be seen, and the scripts that the bar then runs by itself. */
const MACHINE_READS: [what: string, kept: object, visible: boolean, scripts: string[]][] = [
  ["in hive-v3, where the Test runs tile reads how the machines stand", {}, true, ["reading.ts", "macs.ts"]],
  ["in hive-v3 with the bar off", { "hive-bar": false }, true, []],
  ["in hive-v3 with the Machines widget off", { "hive-bar-off": ["machines", "usage", "wifi"] }, true, []],
  ["in hive-v3 while the window can't be seen", {}, false, []],
];
for (const [what, kept, visible, runs] of MACHINE_READS) {
  test(`${what}, the bar ${runs.length === 0 ? "reads nothing itself" : `runs ${runs.join(" and ")} itself`}, and not tests.ts`, async () => {
    // Wi-Fi is off, so that the bar starts no read of wifi.ts among the scripts that are counted here.
    newWorld({ kept: { "hive-bar": true, "hive-bar-off": ["usage", "wifi"], ...kept }, layout: layoutOf(), visible });
    fakeHerdr();
    const { BarSection }: any = await import("../../herdr/mods/hive/bar.js");
    const cx = context();
    const bar = new BarSection(cx);
    assert.deepEqual(scripts(), runs);
    assert.deepEqual(cx.timers.map(({ ms }: { ms: number }) => ms), [2000, 5000, 5000], "this computer's, the other machines' and the Wi-Fi's");
    for (const { tick } of cx.timers) tick(context());
    assert.deepEqual(scripts(), runs, "the next ticks start no second read while one runs");
    const says: Record<string, unknown> = { "reading.ts": reading(9, 57), "macs.ts": [{ name: "mini-1", reading: reading(20, 30) }] };
    for (const script of runs) answer(script, says[script]);
    await new Promise(setImmediate);
    tickAll(cx);
    assert.deepEqual(scripts(), [...runs, ...runs], "each reads again at the next tick once its read has ended");
    if (!runs.includes("reading.ts")) return;
    assert.deepEqual(world.kept["hive-here-readings"], { history: [reading(9, 57)], now: reading(9, 57), problem: null }, "it shares what it read, for the widget");
    const said = drawn(drawn(bar.draw(THEME)).ids.get("bar-machine-0")).texts.map(({ text }) => text);
    assert.deepEqual(said, ["Mac", "9%", " / ", "57%"]);
  });
}

const MACHINES_ON = { "hive-bar": true, "hive-bar-size": "regular", "hive-bar-off": ["services", "wifi", "usage"] };
/** Each row is what is kept, and whether the bar shows Machines. */
const TILE_READS: [what: string, kept: object, shows: boolean][] = [
  ["the bar off, as it is at first", {}, false],
  ["the bar on", MACHINES_ON, true],
  ["the bar on and its Machines off", { ...MACHINES_ON, "hive-bar-off": ["services", "machines", "wifi", "usage"] }, false],
];
for (const [what, kept, shows] of TILE_READS) {
  test(`in hive-v3, with ${what}, the Test runs tile alone reads tests.ts, one read at a time, and it${shows ? " and the bar have" : " has"} the figures of each read`, async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: NOW_MS });
    newWorld({ kept, layout: layoutOf() });
    fakeHerdr();
    const { RunsTile }: any = await import("../../herdr/mods/hive/runs-tile.js");
    const { BarSection }: any = await import("../../herdr/mods/hive/bar.js");
    const cxs = [context(), context()];
    const tile = new RunsTile(cxs[0]);
    const bar = new BarSection(cxs[1]);
    const tick = () => cxs.forEach((cx) => cx.timers.forEach(({ tick }: any) => tick(cx))); // Each with its own, which counts how often it is drawn again.
    const reads = () => scripts().filter((script) => script === "tests.ts").length;
    assert.deepEqual(cxs[0].timers.map(({ ms }: { ms: number }) => ms), [2000]);
    for (const [i, ended] of [40, 80].entries()) {
      if (i > 0) tick();
      assert.equal(reads(), i + 1);
      tick();
      assert.equal(reads(), i + 1, "not again while that read runs");
      const notified = cxs[0].later.notified;
      answer("tests.ts", { name: null, dispatcher: true, waiting: i + 1, rows: [row("this Mac"), row("mini-1", "busy", { text: "a-card · build", since: NOW_MS - 35_000, tests: { ended, failed: 0, all: 160 } })] });
      await settle();
      assert.equal(cxs[0].later.notified, notified + 1, "the tile is drawn again");
      const texts = drawn(tile.draw(THEME, false, 640)).texts.map(({ text }) => text);
      assert.ok([`${ended}/160`, `${i + 1} waiting`].every((figure) => texts.includes(figure)), texts.join(" "));
      if (!shows) continue;
      const { ids } = drawn(bar.draw(THEME));
      assert.ok(drawn(ids.get("bar-machine-1")).texts.some(({ text }) => text === `${ended}/160`), "the bar has the same count");
      assert.equal(drawn(ids.get("bar-waits")).texts[0]!.text, String(i + 1), "and the same queue");
    }
  });
}

/** The Test runs tile in a new world, whose window can be seen or not. `tick` ticks its timers, `ends` ends its read with `data`, `redraws` says how often it has asked to be drawn again, and `says` is what it draws. */
async function runsTile(visible = true) {
  newWorld({ layout: layoutOf(), visible });
  fakeHerdr();
  (globalThis as any).window = { paint_path: () => ({ size_full: () => ({ kids: [] }) }) }; // Herdr's own, for the stripes.
  const { RunsTile }: any = await import("../../herdr/mods/hive/runs-tile.js");
  const cx = context();
  const tile = new RunsTile(cx);
  return {
    tick: () => cx.timers.forEach(({ tick }: any) => tick(cx)),
    ends: async (data: object) => {
      answer("tests.ts", data);
      await settle();
    },
    redraws: () => cx.later.notified,
    says: () => drawn(tile.draw(THEME, false, 640)).texts.map(({ text }) => text),
  };
}

/** Each row is what tests.ts says each time, which stays the same, and some of what the tile then says. */
const HIDDEN: [what: string, line: object, words: string][] = [
  ["figures", { name: null, dispatcher: true, waiting: 7, rows: [row("this Mac")] }, "7 waiting"],
  ["a problem", { name: null, problem: "The dispatcher gave no answer." }, "The dispatcher gave no answer."],
];
for (const [what, line, words] of HIDDEN) {
  test(`the Test runs tile reads nothing while the window can't be seen but for its first read, which gives ${what}, and reads again once it can`, async () => {
    const { tick, ends, says } = await runsTile(false);
    assert.deepEqual(says(), ["Test runs", "Looking…"]);
    assert.deepEqual(scripts(), ["tests.ts"], "the first look is never put off");
    await ends(line);
    tick();
    assert.deepEqual(scripts(), ["tests.ts"]);
    assert.ok(says().includes(words));

    world.visible = true;
    tick();
    assert.deepEqual(scripts(), ["tests.ts", "tests.ts"]);
    await ends(line);
    assert.ok(says().includes(words));
  });
}

/** Each row is the machine's row, which stays the same, how long after the first read the next one ends, how often the tile is then drawn again, and a time that it shows. */
const REDRAWS: [what: string, machine: object, later: number, redraws: number, time: string | null][] = [
  ["a run with no counts, 2 seconds later", row("mini-1", "busy", { since: NOW_MS - 35_000 }), 2000, 1, "0m 37s"],
  ["a run with no counts, at the same time", row("mini-1", "busy", { since: NOW_MS - 35_000 }), 0, 0, "0m 35s"],
  ["an idle machine, 2 seconds later", row("mini-1", "idle", { since: NOW_MS - 35_000 }), 2000, 0, null],
];
for (const [what, machine, later, times, time] of REDRAWS) {
  test(`when tests.ts says the same of ${what}, the Test runs tile is ${times === 0 ? "not drawn again" : "drawn again, with the new time"}`, async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: NOW_MS });
    const { tick, ends, redraws, says } = await runsTile();
    const line = { name: null, dispatcher: true, waiting: 0, rows: [machine] };
    await ends(line);
    const before = redraws();
    t.mock.timers.setTime(NOW_MS + later);
    tick();
    await ends(line);
    assert.equal(redraws() - before, times);
    if (time !== null) assert.ok(says().includes(time), says().join(" "));
  });
}

/** What is kept for a bar at Thin that shows only Machines, of this Mac and mini-1, with what else is `kept`. */
const ONLY_MACHINES = (kept: object = {}) => ({ "hive-bar": true, "hive-bar-off": ["services", "wifi", "usage"], "hive-machines": [row("this Mac"), row("mini-1")], ...kept });
/** The CPU and memory figures of each machine that the bar shows at Thin, this Mac first. */
const figuresOf = (bar: any) => {
  const { ids } = drawn(bar.draw(THEME));
  return [...ids.keys()].filter((id) => /^bar-machine-\d+$/.test(id)).map((id) => drawn(ids.get(id)).texts.map(({ text }) => text)).map(([, cpu, , memory]) => [cpu, memory]);
};
const NONE = ["–", "–"];
const settle = () => new Promise(setImmediate);

/** Each row is how the bar's reads for Machines pause, and how they start again. */
const MACHINE_PAUSES: [what: string, pause: () => void, resume: () => void][] = [
  ["the bar is off", () => (world.kept["hive-bar"] = false), () => (world.kept["hive-bar"] = true)],
  ["the Machines widget is off", () => (world.kept["hive-bar-off"] = ["services", "machines", "wifi", "usage"]), () => (world.kept["hive-bar-off"] = ["services", "wifi", "usage"])],
  ["the window can't be seen", () => (world.visible = false), () => (world.visible = true)],
];
for (const [what, pause, resume] of MACHINE_PAUSES) {
  test(`after a pause while ${what}, no machine shows what was read before as the figure now, and the reads start again`, async () => {
    newWorld({ kept: ONLY_MACHINES(), layout: layoutOf() });
    fakeHerdr();
    const { BarSection }: any = await import("../../herdr/mods/hive/bar.js");
    const cx = context();
    const bar = new BarSection(cx);
    /** Ends the reads that run. */
    const read = async (cpu: number) => {
      answer("macs.ts", [{ name: "mini-1", reading: reading(cpu + 1, 30) }]);
      answer("reading.ts", reading(cpu, 57));
      await settle();
    };
    await read(9);
    assert.deepEqual(figuresOf(bar), [["9%", "57%"], ["10%", "30%"]]);

    const before = scripts();
    pause();
    tickAll(cx);
    assert.deepEqual(scripts(), before, "nothing is read meanwhile");
    resume();
    assert.deepEqual(figuresOf(bar), [NONE, NONE], "until the next read ends");
    assert.equal(world.kept["hive-readings"]["mini-1"].history.length, 1, "the chart stays");
    tickAll(cx);
    assert.deepEqual(scripts(), [...before, ...before]);
    await read(40);
    assert.deepEqual(figuresOf(bar), [["40%", "57%"], ["41%", "30%"]]);
  });
}

test("as Herdr starts, the bar shows no machine's figure that Herdr kept from its last run", async () => {
  newWorld({ kept: ONLY_MACHINES({ ...mine(reading(9, 57)), "hive-readings": theirs("mini-1", reading(20, 30)) }), layout: layoutOf() });
  fakeHerdr();
  const { BarSection }: any = await import("../../herdr/mods/hive/bar.js");
  assert.deepEqual(figuresOf(new BarSection(context())), [NONE, NONE]);
});

/** Each row is the script that fails after a read that didn't, and the figures of this Mac and mini-1 then, where the other script reads again. */
for (const [script, figures] of [
  ["reading.ts", [NONE, ["21%", "30%"]]],
  ["macs.ts", [["21%", "30%"], NONE]],
] as const) {
  test(`when ${script} fails after it read, the bar shows dashes for what it reads and not the figure before, and reads again`, async () => {
    newWorld({ kept: ONLY_MACHINES(), layout: layoutOf() });
    fakeHerdr();
    const { BarSection }: any = await import("../../herdr/mods/hive/bar.js");
    const cx = context();
    const bar = new BarSection(cx);
    const reads = (name: string, cpu: number) => answer(name, name === "reading.ts" ? reading(cpu, 30) : [{ name: "mini-1", reading: reading(cpu, 30) }]);
    for (const name of ["reading.ts", "macs.ts"]) reads(name, 20);
    await settle();
    assert.deepEqual(figuresOf(bar), [["20%", "30%"], ["20%", "30%"]]);

    tickAll(cx);
    world.reads[scripts().lastIndexOf(script)]({ code: 1, stdout: "", stderr: "file:///x\nError: it broke\n" });
    reads(script === "reading.ts" ? "macs.ts" : "reading.ts", 21);
    await settle();
    assert.deepEqual(figuresOf(bar), figures);

    tickAll(cx);
    reads(script, 22);
    await settle();
    assert.deepEqual(figuresOf(bar)[script === "reading.ts" ? 0 : 1], ["22%", "30%"]);
  });
}

test("as this Mac gets, changes or loses its name, the bar has the new one at the next look, also while the dispatcher can't say, and keeps its readings", async () => {
  newWorld({ kept: ONLY_MACHINES({ "hive-bar-size": "regular", "hive-machines": [] }), layout: layoutOf() });
  fakeHerdr();
  const { BarSection }: any = await import("../../herdr/mods/hive/bar.js");
  const { readTests }: any = await import("../../herdr/mods/hive/tests.js"); // TypeScript takes it for tests.ts, which is beside it.
  const bar = new BarSection(context());
  answer("reading.ts", reading(63, 81));
  await settle();
  const problem = "The dispatcher gave no answer in 5 seconds.";
  const rows = (...names: string[]) => ({ waiting: 0, rows: names.map((name) => row(name)) });
  /** Each row is what tests.ts says, and the name in the bar. Each comes after the one before it. */
  const LOOKS: [said: object, name: string][] = [
    [{ name: null, problem }, "this Mac"],
    [{ name: "studio", problem }, "studio"],
    [{ name: null, dispatcher: false, ...rows("this Mac") }, "this Mac"],
    [{ name: "john-ms-m5m", dispatcher: true, ...rows("john-ms-m5m", "mini") }, "john-ms-m5m"],
    [{ name: "studio", problem }, "studio"],
    [{ name: null, problem }, "this Mac"],
  ];
  for (const [said, name] of LOOKS) {
    const read = readTests();
    answer("tests.ts", said);
    await read;
    const machine = drawn(drawn(bar.draw(THEME)).ids.get("bar-machine-0"));
    assert.deepEqual(machine.texts.slice(0, 4).map(({ text }) => text), [name, "63%", " / ", "81%"], JSON.stringify(said));
  }
});

test("while the dispatcher can't say how its machines stand, the bar shows this Mac as it last stood, by its newest name, with its figures", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: NOW_MS });
  const stood = row("this Mac", "busy", { since: NOW_MS - 46_000, tests: { ended: 143, failed: 0, all: 185 } });
  newWorld({ kept: { ...ONLY_MACHINES(), "hive-bar-size": "regular", "hive-machines": [], "hive-here": stood, "hive-name": "studio", ...mine(reading(9, 57)) } });
  fakeHerdr();
  const { BarSection }: any = await import("../../herdr/mods/hive/bar.js");
  const { ids } = drawn(new BarSection().draw(THEME));
  assert.deepEqual(drawn(ids.get("bar-machine-0")).texts.map(({ text }) => text), ["studio", "9%", " / ", "57%", "143/185", "46s"]);
  assert.ok(!ids.has("bar-machine-1"));
});

/** A limit used this much, which starts again at `resets`, at the time `at`, which is long gone with 0. */
const limit = (used: number, resets: string, at = Infinity) => ({ used, resets, resetsAt: at });
/** An account with these limits, or why it has none. */
const account = (name: string | null, limits: object | null, problem: string | null = null) => ({ name, folders: [null], limits, problem });
const of = (weekly: object | null) => ({ asOf: Infinity, weekly });
const WEEKLY = of(limit(56, "Mon 6am"));

/** The Usage widget's texts with their colours, and each meter's width and colour, whatever its id. */
function usageOf(tree: any) {
  const { texts, ids } = drawn(drawn(tree).ids.get("bar-usage"));
  const meters = [...ids.keys()].filter((id: string) => /^bar-usage-.*-meter$/.test(id)).map((id) => ids.get(id));
  return { said: texts.map(({ text, color }) => [text, color]), meters: meters.map((meter) => [meter.wide, meter.fill]) };
}

/** Each row is the limits, the size, what the widget says, each with its colour, and each meter's width and colour. */
const FIGURES: [what: string, limits: object, size: "thin" | "regular", said: string[][], meters: string[][]][] = [
  ["a weekly figure", WEEKLY, "thin", [["me@acme.test", "muted"], ["56%", "foreground"], ["· Mon 6am", "muted"]], [["56%", "accent"]]],
  ["no weekly figure", of(null), "thin", [["me@acme.test", "muted"], ["–", "dim"]], [["0%", "accent"]]],
  ["a week that has started again", of(limit(56, "Mon 6am", 0)), "thin", [["me@acme.test", "muted"], ["–", "dim"]], [["0%", "accent"]]],
  ["little left of the week", of(limit(76, "Mon 6am")), "thin", [["me@acme.test", "muted"], ["76%", "foreground"], ["· Mon 6am", "muted"]], [["76%", "blocked"]]],
  ["almost none left of the week", of(limit(92, "Dec 21 12:30pm")), "thin", [["me@acme.test", "muted"], ["92%", "foreground"], ["· Dec 21 12:30pm", "muted"]], [["92%", "ansi1"]]],
  ["a weekly figure", WEEKLY, "regular", [["me@acme.test", "muted"], ["56%", "foreground"], ["Mon 6am", "dim"]], [["56%", "accent"]]],
  ["a week that has started again", of(limit(56, "Mon 6am", 0)), "regular", [["me@acme.test", "muted"], ["–", "dim"]], [["0%", "accent"]]],
  ["little left of the week", of(limit(76, "Mon 6am")), "regular", [["me@acme.test", "muted"], ["76%", "foreground"], ["Mon 6am", "dim"]], [["76%", "blocked"]]],
  ["almost none left of the week", of(limit(92, "Dec 21 12:30pm")), "regular", [["me@acme.test", "muted"],["92%", "foreground"], ["Dec 21 12:30pm", "dim"]], [["92%", "ansi1"]]],
];
for (const [what, limits, size, said, meters] of FIGURES) {
  test(`at ${size}, with ${what}, the Usage widget says ${said.map(([text]) => text).join(" ")}, with a meter filled to it`, async () => {
    newWorld({ kept: { "hive-bar": true, "hive-bar-size": size, "hive-usage": [account("me@acme.test", limits)] } });
    fakeHerdr();
    const { BarSection }: any = await import("../../herdr/mods/hive/bar.js");
    assert.deepEqual(usageOf(new BarSection().draw(THEME)), { said, meters });
  });
}

/** Each row is the size, and what the widget says of two accounts, whichever is picked. */
const PICKS: [size: "thin" | "regular", both: string[]][] = [
  ["thin", ["me@acme.test", "30%", "· Mon 6am", "b@acme.test", "80%", "· Tue 9am"]],
  ["regular", ["me@acme.test", "30%", "Mon 6am", "b@acme.test", "80%", "Tue 9am"]],
];
for (const [size, both] of PICKS) {
  test(`at ${size}, the Usage widget has both accounts in their order, whichever is picked`, async () => {
    newWorld({ kept: { "hive-bar": true, "hive-bar-size": size, "hive-usage": [account("me@acme.test", of(limit(30, "Mon 6am"))), account("b@acme.test", of(limit(80, "Tue 9am")))] } });
    fakeHerdr();
    const { BarSection }: any = await import("../../herdr/mods/hive/bar.js");
    const { Settings } = await import("../../herdr/mods/hive/settings.js");
    const bar = new BarSection();
    const said = () => usageOf(bar.draw(THEME)).said.map(([text]) => text);
    assert.deepEqual(said(), both, "with none picked");
    world.kept["hive-usage-pick"] = "gone@acme.test";
    assert.deepEqual(said(), both, "when the one picked is gone");
    drawn(new Settings(context()).draw(THEME, "claude")).ids.get("settings-usage-1").click({}, context());
    assert.equal(world.kept["hive-usage-pick"], "b@acme.test");
    assert.deepEqual(said(), both, "with the second clicked in the settings");
  });
}

/** The Usage widget's elements by their ids, at `size` with these accounts read, and what usageOf gives of it. */
async function usageAt(size: "thin" | "regular", accounts: object[] | null) {
  newWorld({ kept: { "hive-bar": true, "hive-bar-size": size, "hive-usage": accounts } });
  fakeHerdr();
  const { BarSection }: any = await import("../../herdr/mods/hive/bar.js");
  const tree = new BarSection().draw(THEME);
  return { ids: drawn(tree).ids, ...usageOf(tree) };
}

/** Each row is a size, and the time that WEEKLY starts again as the widget says it there, in its colour. */
const SIZED: [size: "thin" | "regular", time: string[]][] = [
  ["thin", ["· Mon 6am", "muted"]],
  ["regular", ["Mon 6am", "dim"]],
];

for (const [size] of SIZED) {
  test(`at ${size}, the accounts are side by side, each ${size === "thin" ? "on one line" : "a column with its email over the rest"}, where the email, cut when it is long, has the whole of it in its tooltip, and the figure has a tooltip that says whose limit it is, how much is used and when it starts again`, async () => {
    const { ids, meters } = await usageAt(size, [account("you@example.com", of(limit(75, "Mon 6am"))), account("b@acme.test", of(null)), account("c@acme.test", of(limit(90, "Dec 21 12:30pm")))]);
    assert.deepEqual(meters, [["75%", "blocked"], ["0%", "accent"], ["90%", "ansi1"]]);
    const each = size === "thin" ? "across" : "down";
    assert.deepEqual(["bar-usage", "bar-usage-0", "bar-usage-1", "bar-usage-2"].map((id) => ids.get(id).stacked), ["across", each, each, each], "which way the widget and each account lay out what is in them");
    assert.ok(ids.get("bar-usage-0-name").cut);
    assert.equal(ids.get("bar-usage-0-name").tip, "you@example.com");
    assert.equal(ids.get("bar-usage-0-figure").tip, "Weekly limit of you@example.com: 75% used, starts again Mon 6am");
    assert.equal(ids.get("bar-usage-1-figure").tip, "Weekly limit of b@acme.test: no figure");
    if (size === "thin") {
      const track = ids.get("bar-usage-0").kids[1];
      assert.deepEqual([track.wide, track.high, track.fill], [48, 4, "surface"], "the meter has a track to fill");
      return;
    }
    assert.deepEqual([0, 1, 2].map((i) => ids.get(`bar-usage-${i}`).wide), [190, 190, 190], "how wide each column is");
    const [name, line] = ids.get("bar-usage-0").kids;
    assert.deepEqual([name, line].map((part) => drawn(part).texts.map(({ text }) => text)), [["you@example.com"], ["75%", "Mon 6am"]], "the email comes first, and the rest is under it");
    assert.equal(line.stacked, "across", "the figure, the meter and the time are on one line");
    const track = line.kids[1];
    assert.deepEqual([track.grows, track.high, track.fill], [true, 4, "surface"], "the meter has a track to fill, in the room that is left");
    assert.deepEqual([0, 2].map((i) => [ids.get(`bar-usage-${i}-resets`).cut, ids.get(`bar-usage-${i}-resets`).tip]), [[true, "Mon 6am"], [true, "Dec 21 12:30pm"]], "a time that is cut has all of it in its tooltip");
  });
}

for (const [size, time] of SIZED) {
  test(`at ${size}, with five accounts, the Usage widget has the first three and then +2, whose tooltip has a line for each account left out`, async () => {
    const three = ["a", "b", "c"].map((name) => account(`${name}@acme.test`, WEEKLY));
    const { ids, said, meters } = await usageAt(size, [...three, account("d@acme.test", WEEKLY), account(null, null)]);
    assert.deepEqual(said, [...["a", "b", "c"].flatMap((name) => [[`${name}@acme.test`, "muted"], ["56%", "foreground"], time]), ["+2", "dim"]]);
    assert.equal(meters.length, 3);
    assert.equal(ids.get("bar-usage-more").tip, "d@acme.test: Weekly 56% · Mon 6am\nclaude's account: None: signed out, or on an API key.");
    const other = await usageAt(size, [...three, account("d@acme.test", of(null)), account("e@acme.test", null, "no answer")]);
    assert.equal(other.ids.get("bar-usage-more").tip, "d@acme.test: Weekly –\ne@acme.test: no answer");
    assert.ok(!(await usageAt(size, three)).ids.has("bar-usage-more"), "with three, none is left out");
  });
}

/** Each row is the second of two accounts, which has no figures, its name in the widget, the colour of its dash, and what the dash's tooltip says. Each is drawn at both sizes. */
const BESIDE: [what: string, account: object, name: string, color: string, tip: string][] = [
  ["signed out", account(null, null), "claude's account", "dim", "None: signed out, or on an API key."],
  ["that can't be read", account("b@acme.test", null, "Claude Code can't say how much is used: no answer"), "b@acme.test", "ansi1", "Claude Code can't say how much is used: no answer"],
];
for (const [size, time, [what, second, name, color, tip]] of SIZED.flatMap(([size, time]) => BESIDE.map((row) => [size, time, row] as const))) {
  test(`at ${size}, one of two accounts ${what} has its name, an empty meter and a dash, with why in the dash's tooltip`, async () => {
    const { ids, said, meters } = await usageAt(size, [account("me@acme.test", WEEKLY), second]);
    assert.deepEqual(said, [["me@acme.test", "muted"], ["56%", "foreground"], time, [name, "muted"], ["–", color]]);
    assert.deepEqual(meters, [["56%", "accent"], ["0%", "accent"]]);
    assert.equal(ids.get("bar-usage-1-figure").tip, tip);
  });
}

/** Each row is the size, the accounts, of which there are none yet, and the meters that the widget then has: only Regular has one, and it is empty. */
const NONE_READ: [what: string, size: "thin" | "regular", accounts: object[] | null, meters: string[][]][] = [
  ["before the first read", "thin", null, []],
  ["with no accounts", "thin", [], []],
  ["before the first read", "regular", null, [["0%", "accent"]]],
  ["with no accounts", "regular", [], [["0%", "accent"]]],
];
for (const [what, size, accounts, meters] of NONE_READ) {
  test(`at ${size}, ${what}, the Usage widget says Weekly –, with ${meters.length === 0 ? "no" : "an empty"} meter`, async () => {
    const drawnNow = await usageAt(size, accounts);
    assert.deepEqual({ said: drawnNow.said, meters: drawnNow.meters }, { said: [["Weekly", "muted"], ["–", "dim"]], meters });
    if (size === "regular") assert.equal(drawnNow.ids.get("bar-usage").wide, 190, "the meter has room");
  });
}

/** Each row is the size, the account, and what the widget says in place of its figures, in which colour. */
const NOTES: [size: "thin" | "regular", account: object, said: string, color: string][] = [
  ["thin", account(null, null), "None: signed out, or on an API key.", "dim"],
  ["regular", account(null, null), "None: signed out, or on an API key.", "dim"],
  ["thin", account(null, null, "claude isn't installed, or isn't on your PATH"), "claude isn't installed, or isn't on your PATH", "ansi1"],
  ["regular", account("me@acme.test", null, "Claude Code can't say how much is used: no answer"), "Claude Code can't say how much is used: no answer", "ansi1"],
];
for (const [size, shown, said, color] of NOTES) {
  test(`at ${size}, with an account that has no figures, the Usage widget says why: ${said}`, async () => {
    newWorld({ kept: { "hive-bar": true, "hive-bar-size": size, "hive-usage": [shown] } });
    fakeHerdr();
    const { BarSection }: any = await import("../../herdr/mods/hive/bar.js");
    const tree = new BarSection().draw(THEME);
    assert.deepEqual(usageOf(tree), { said: [[said, color]], meters: [] });
    assert.equal(drawn(tree).ids.get("bar-usage-note").tip, said);
    if (size === "regular") assert.equal(drawn(tree).ids.get("bar-usage").wide, 190, "the note has a column's room");
  });
}

test("the bar runs no limits.ts, which the head row's reader does, and leaves what that shared of the usage", async () => {
  const shared = [account("me@acme.test", WEEKLY)];
  // Wi-Fi and Machines are off, so that the bar starts no read of its own.
  newWorld({ kept: { "hive-bar": true, "hive-bar-off": ["machines", "wifi"], "hive-usage": shared }, layout: layoutOf() });
  fakeHerdr();
  const { BarSection }: any = await import("../../herdr/mods/hive/bar.js");
  const cx = context();
  new BarSection(cx);
  tickAll(cx);
  assert.deepEqual([world.asked, world.kept["hive-usage"]], [[], shared]);
});
