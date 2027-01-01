import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { THEME, context, fakeHerdr, newWorld, onlyCards, read, world } from "../fake-herdr.ts";

const SINCE = new Date(2026, 0, 5, 14, 2).getTime();
const RUNNING = { pid: 7, since: SINCE };
const START = ["node", "cli.ts", "dispatcher"];
const dispatcher = (running: object | null) => ({ running, start: START, folder: "/home" });
const HERE = { id: "s1", name: "api", active: true, tabs: [] };
const AWAY = { id: "s2", name: "mini", active: true, machine: "mini", tabs: [] };

const WATCHING = { pid: 8, since: SINCE };
const WATCH = ["node", "cli.ts", "watch"];
/** What the panel read in the repo api, with the watch and the dispatcher that run, if any. */
const both = (watch: object | null, running: object | null) => ({ repo: "/code/api", watch: { running: watch, start: WATCH }, dispatcher: dispatcher(running) });
const WATCH_TAB = { name: "hive watch", folder: "/code/api", argv: WATCH, focus: false };
const tabIn = (space: string | undefined) => ({ name: "hive dispatcher", space, folder: "/home", argv: START, focus: false });

const NOTIFYING = { pid: 9, since: SINCE };
const NOTIFY = ["node", "cli.ts", "notifier"];
const notifier = (running: object | null) => ({ running, start: NOTIFY, folder: "/home" });
/** The same as `both`, with the notifier too. */
const all = (watch: object | null, running: object | null, notifying: object | null) => ({ ...both(watch, running), notifier: notifier(notifying) });
/** What the panel read of a hive remote that runs, and of none. */
const REMOTE_RUNS = { remote: { running: { pid: 10, since: SINCE } } };
const REMOTE_OFF = { remote: { running: null } };
const notifierIn = (space: string | undefined) => ({ name: "hive notifier", space, folder: "/home", argv: NOTIFY, focus: false });

/** A ServicesSwitch, which has what the button of the bar's Services widget does, with `seen` as what the panel last read, and what a person does to it, and the icons of the tile Services beside it. */
async function services(seen: object, more: object = {}, kept: object = {}) {
  newWorld({ ...more, kept: { ...kept } });
  /** Has `seen` be what the panel last read, of the space that is active now, as main.js notes it. */
  const see = (seen: object) => {
    const active = world.spaces === null ? world.space : world.spaces.find(({ active }: { active: boolean }) => active)?.id;
    world.kept["hive-seen"] = { space: active, ...seen };
  };
  see(seen);
  fakeHerdr();
  const { ServicesSwitch }: any = await import("../../herdr/mods/hive/services.js");
  const { ServicesTile }: any = await import("../../herdr/mods/hive/services-tile.js");
  const made = new ServicesSwitch();
  const tile = new ServicesTile();
  const button = () => made.button();
  const icon = (name: string) => read(tile.draw(THEME)).ids.get(`${name}-icon`);
  return {
    button,
    /** The icon of the service `name` in the tile. */
    icon,
    /** A click on the icon of the service `name` as it was `drawn`, which has to take one. */
    clickIcon: (name: string, drawn = icon(name)) => {
      assert.ok("click" in drawn, `the icon of the ${name} takes a click`);
      const cx = context();
      drawn.click({}, cx);
      cx.open = false;
      return cx;
    },
    see,
    /** The button's word, and whether it can be pressed. */
    shows: () => {
      const { label, can } = button();
      return [label, can];
    },
    tip: () => button().tip,
    /** A click on the button as it was `drawn`. */
    click: (drawn = button()) => {
      const cx = context();
      drawn.click(cx);
      cx.open = false;
      return cx;
    },
    /** What each tab that Herdr was asked for is given. */
    opened: () => asked("tab.new"),
    /** The processes that were interrupted. */
    interrupted: () => world.asked.flatMap(([, [file, ...pids]]: any[]) => {
      assert.equal(file, "/home/herdr/mods/hive/stop.ts");
      return pids.map(Number);
    }),
  };
}

/** What Herdr was asked to do by this name. */
const asked = (name: string) => world.runs.filter(([asked]: string[]) => asked === name).map(([, args]: object[]) => args);

const NOW = new Date(2026, 0, 5, 18, 0).getTime();

const THERE = { repo: null, cards: [], watch: null, problem: "this space is on another computer", away: true };
const BROKEN = { problem: "Error: broken" };
const UNREAD_WATCH = { repo: "/code/api", watch: null, ...BROKEN, away: false };
/** The watches of a space's repos api and web. */
const [API, WEB] = [{ pid: 11, since: SINCE }, { pid: 12, since: SINCE }];
/** What the panel read in the folder of a space with those two, by whether a watch runs for each, or null when that can't be read. */
const several = (api: boolean, web: boolean | null) => ({
  repo: null, watch: null, noRepo: "The space /s has more than one repo.", across: { folder: "/s", watch: WATCH },
  watches: [{ name: "api", running: api, process: api ? API : null, why: null }, { name: "web", running: web, process: web ? WEB : null, why: web === null ? "EISDIR" : null }],
});
/** The same, with the dispatcher and the notifier that run, if any. */
const severalWith = (api: boolean, web: boolean | null, running: object | null, notifying: object | null) => ({ ...several(api, web), dispatcher: dispatcher(running), notifier: notifier(notifying) });
const SPACE_TAB = { ...WATCH_TAB, folder: "/s" };

/** Each row is what the button starts and stops, and what the panel reads while that is off, and while it runs. */
const RESTARTS: [what: string, off: object, on: object][] = [
  ["a dispatcher", { repo: null, dispatcher: dispatcher(null) }, { repo: null, dispatcher: dispatcher(RUNNING) }],
  ["the watches of a space with several repos, the dispatcher and the notifier", severalWith(false, false, null, null), severalWith(true, true, RUNNING, NOTIFYING)],
];
for (const [what, off, on] of RESTARTS) {
  test(`after a Start and then a Stop of the services' button, all within 10 seconds, ${what} can be started again`, async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: NOW });
    const { see, shows, click } = await services(off);
    click();
    assert.deepEqual(shows(), ["Start", false]);
    see(on);
    assert.deepEqual(shows(), ["Stop", true]);
    click();
    assert.deepEqual(shows(), ["Stop", false]);
    see(off);
    assert.deepEqual(shows(), ["Start", true]);
  });
}

/** ALL is chosen in the space s1, and two spaces were read for it, one whose watch runs and one whose watch is off. */
const ALL_CHOSEN = {
  "hive-all-spaces": { space: "s1" },
  "hive-seen-all": {
    names: { s1: "api", s2: "web" }, away: [], unread: [],
    groups: [["s1", "/code/api"], ["s2", "/code/web"]].map(([herdrSpace, folder]) => ({ herdrSpace, spaceName: null, watch: { folder, start: WATCH }, empty: false })),
    watches: [{ herdrSpace: "s1", repo: "api", running: true, process: API, why: null }, { herdrSpace: "s2", repo: "web", running: false, process: null, why: null }],
  },
};
/** Each row is what the panel read, the spaces there are, the button's word, its tip, which it has only when it can be pressed, the tabs that a click opens or the processes that it interrupts, and what else Herdr keeps. */
const BUTTONS: [what: string, seen: object, spaces: object[], word: "Start" | "Stop", tip?: string, does?: unknown[], kept?: object][] = [
  ["both are off", both(null, null), [HERE], "Start", "Run hive watch and hive dispatcher, each in a tab of its own", [WATCH_TAB, tabIn("s1")]],
  ["only the watch runs", both(WATCHING, null), [HERE], "Start", "Run hive dispatcher in a tab of its own", [tabIn("s1")]],
  ["only the dispatcher runs", both(null, RUNNING), [HERE], "Start", "Run hive watch in a tab of its own", [WATCH_TAB]],
  ["both run", both(WATCHING, RUNNING), [HERE], "Stop", "Interrupt hive watch and hive dispatcher, as Ctrl-C does", [8, 7]],
  ["the dispatcher runs and there is no repo", { repo: null, watch: null, dispatcher: dispatcher(RUNNING) }, [HERE], "Stop", "Interrupt hive dispatcher, as Ctrl-C does", [7]],
  ["the dispatcher is off and there is no repo", { repo: null, watch: null, dispatcher: dispatcher(null) }, [{ ...HERE, active: false, id: "s0" }, HERE], "Start", "Run hive dispatcher in a tab of its own", [tabIn("s1")]],
  ["the dispatcher is off and one of the space's several repos has no watch", { ...several(true, false), dispatcher: dispatcher(null) }, [HERE], "Start", "Run hive watch and hive dispatcher, each in a tab of its own", [SPACE_TAB, tabIn("s1")]],
  ["the dispatcher runs and none of the space's several repos has a watch", { ...several(false, false), dispatcher: dispatcher(RUNNING) }, [HERE], "Start", "Run hive watch in a tab of its own", [SPACE_TAB]],
  ["the dispatcher runs and each of the space's several repos has a watch", { ...several(true, true), dispatcher: dispatcher(RUNNING) }, [HERE], "Stop", "Interrupt hive watch and hive dispatcher, as Ctrl-C does", [11, 12, 7]],
  ["the dispatcher runs and the watch of one of the space's several repos can't be read", { ...several(true, null), dispatcher: dispatcher(RUNNING) }, [HERE], "Stop", "Interrupt hive dispatcher, as Ctrl-C does", [7]],
  ["the dispatcher is off and each of the space's several repos has a watch", { ...several(true, true), dispatcher: dispatcher(null) }, [HERE], "Start", "Run hive dispatcher in a tab of its own", [tabIn("s1")]],
  // Until the panel's next look after an update.
  ["the dispatcher runs and an older panel read the watches of the space's several repos, which run", { ...several(true, true), watches: several(true, true).watches.map(({ process: _, ...rest }) => rest), dispatcher: dispatcher(RUNNING) }, [HERE], "Stop", "Interrupt hive dispatcher, as Ctrl-C does", [7]],
  ["the dispatcher is off and an older panel read the watches of the space's several repos, which are off", { ...several(false, false), across: { folder: "/s" }, dispatcher: dispatcher(null) }, [HERE], "Start", "Run hive dispatcher in a tab of its own", [tabIn("s1")]],
  ["the dispatcher is off and no space is open", { repo: null, watch: null, dispatcher: dispatcher(null) }, [], "Start", "Run hive dispatcher in a tab of its own", [tabIn(undefined)]],
  ["the dispatcher runs and every space is on another computer", { ...THERE, dispatcher: dispatcher(RUNNING) }, [AWAY], "Stop", "Interrupt hive dispatcher, as Ctrl-C does", [7]],
  ["the dispatcher is off and every space is on another computer", { ...THERE, dispatcher: dispatcher(null) }, [AWAY], "Start"],
  ["the dispatcher is off and only the space you are in is on another computer", { ...THERE, dispatcher: dispatcher(null) }, [AWAY, { ...HERE, active: false }], "Start", "Run hive dispatcher in a tab of its own", [tabIn("s1")]],
  ["the watch can't be read and the dispatcher runs", { ...UNREAD_WATCH, dispatcher: dispatcher(RUNNING) }, [HERE], "Stop", "Interrupt hive dispatcher, as Ctrl-C does", [7]],
  ["the dispatcher can't be read and the watch runs", { ...both(WATCHING, null), dispatcher: BROKEN }, [HERE], "Stop", "Interrupt hive watch, as Ctrl-C does", [8]],
  ["the dispatcher can't be read and the watch is off", { ...both(null, null), dispatcher: BROKEN }, [HERE], "Start", "Run hive watch in a tab of its own", [WATCH_TAB]],
  ["neither can be read", { ...UNREAD_WATCH, dispatcher: BROKEN }, [HERE], "Start"],
  ["neither has been looked at", {}, [HERE], "Start"],
  ["all three are off", all(null, null, null), [HERE], "Start", "Run hive watch, hive dispatcher and hive notifier, each in a tab of its own", [WATCH_TAB, tabIn("s1"), notifierIn("s1")]],
  ["all three run", all(WATCHING, RUNNING, NOTIFYING), [HERE], "Stop", "Interrupt hive watch, hive dispatcher and hive notifier, as Ctrl-C does", [8, 7, 9]],
  // The notifier is for those who use Telegram, so one that is off doesn't keep the button from stopping the others.
  ["only the notifier is off", all(WATCHING, RUNNING, null), [HERE], "Stop", "Interrupt hive watch and hive dispatcher, as Ctrl-C does", [8, 7]],
  ["the watch and the notifier run, and the dispatcher is off", all(WATCHING, null, NOTIFYING), [HERE], "Start", "Run hive dispatcher in a tab of its own", [tabIn("s1")]],
  ["the notifier is off and neither other can be read", { ...UNREAD_WATCH, dispatcher: BROKEN, notifier: notifier(null) }, [HERE], "Start", "Run hive notifier in a tab of its own", [notifierIn("s1")]],
  ["the notifier is off, neither other can be read, and only the space you are in is on another computer", { ...THERE, dispatcher: BROKEN, notifier: notifier(null) }, [AWAY, { ...HERE, active: false }], "Start", "Run hive notifier in a tab of its own", [notifierIn("s1")]],
  ["the notifier is off, neither other can be read, and no space is open", { ...UNREAD_WATCH, dispatcher: BROKEN, notifier: notifier(null) }, [], "Start", "Run hive notifier in a tab of its own", [notifierIn(undefined)]],
  ["only the notifier runs", all(null, null, NOTIFYING), [HERE], "Start", "Run hive watch and hive dispatcher, each in a tab of its own", [WATCH_TAB, tabIn("s1")]],
  ["the notifier can't be read and the others run", { ...both(WATCHING, RUNNING), notifier: BROKEN }, [HERE], "Stop", "Interrupt hive watch and hive dispatcher, as Ctrl-C does", [8, 7]],
  ["the dispatcher runs, the notifier is off and every space is on another computer", { ...THERE, dispatcher: dispatcher(RUNNING), notifier: notifier(null) }, [AWAY], "Stop", "Interrupt hive dispatcher, as Ctrl-C does", [7]],
  // The button leaves hive remote alone, which only the tile shows.
  ["all three run and hive remote is off", { ...all(WATCHING, RUNNING, NOTIFYING), ...REMOTE_OFF }, [HERE], "Stop", "Interrupt hive watch, hive dispatcher and hive notifier, as Ctrl-C does", [8, 7, 9]],
  ["all three are off and hive remote runs", { ...all(null, null, null), ...REMOTE_RUNS }, [HERE], "Start", "Run hive watch, hive dispatcher and hive notifier, each in a tab of its own", [WATCH_TAB, tabIn("s1"), notifierIn("s1")]],
  ["all three and hive remote run", { ...all(WATCHING, RUNNING, NOTIFYING), ...REMOTE_RUNS }, [HERE], "Stop", "Interrupt hive watch, hive dispatcher and hive notifier, as Ctrl-C does", [8, 7, 9]],
  // With ALL chosen, it leaves the watches alone, also that of the active space.
  ["ALL is chosen and only the watch of the active space is off", all(null, RUNNING, NOTIFYING), [HERE], "Stop", "Interrupt hive dispatcher and hive notifier, as Ctrl-C does", [7, 9], ALL_CHOSEN],
  ["ALL is chosen and all three run", all(WATCHING, RUNNING, NOTIFYING), [HERE], "Stop", "Interrupt hive dispatcher and hive notifier, as Ctrl-C does", [7, 9], ALL_CHOSEN],
  ["ALL is chosen and only the watch of the active space runs", all(WATCHING, null, null), [HERE], "Start", "Run hive dispatcher and hive notifier, each in a tab of its own", [tabIn("s1"), notifierIn("s1")], ALL_CHOSEN],
  ["ALL is chosen and all three are off", all(null, null, null), [HERE], "Start", "Run hive dispatcher and hive notifier, each in a tab of its own", [tabIn("s1"), notifierIn("s1")], ALL_CHOSEN],
];
for (const [what, seen, spaces, word, tip, does, kept = {}] of BUTTONS) {
  test(`the services' button is ${does === undefined ? "a dimmed " : ""}${word} while ${what}`, async () => {
    const { shows, tip: says, click, opened, interrupted } = await services(seen, { spaces }, kept);
    assert.deepEqual(shows(), [word, does !== undefined]);
    if (does === undefined) return;
    assert.equal(says(), tip);
    click();
    assert.deepEqual([...opened(), ...interrupted()], does);
  });
}

test("a double click on the services' Start opens one tab for each service, and the button is dimmed until both run or they had their time", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  const { button, see, shows, click, opened } = await services(both(null, null));
  const before = button();
  const { timers } = click(before);
  click(before); // It can come before the button is drawn as dimmed.
  assert.deepEqual(opened(), [WATCH_TAB, tabIn("s1")]);
  assert.deepEqual(shows(), ["Start", false]);
  see(both(WATCHING, null));
  assert.deepEqual(shows(), ["Start", false], "the dispatcher is still on its way up");
  see(both(null, RUNNING));
  assert.deepEqual(shows(), ["Start", false], "and so is the watch");
  see({ ...both(null, RUNNING), repo: "/code/web" });
  assert.deepEqual(shows(), ["Start", true], "each repo has a watch of its own");
  see(both(WATCHING, RUNNING));
  assert.deepEqual(shows(), ["Stop", true]);

  see(both(null, null));
  t.mock.timers.setTime(NOW + timers[0].ms);
  for (const { tick } of timers) tick(context());
  assert.deepEqual(shows(), ["Start", true], "those that didn't come to run can be started again");
});

/** Each row is what was pressed for the watch of the repo that the panel is for, as in its space's row of the tile Services with ALL chosen, whether that watch runs, how long ago, and how the button is, while the dispatcher runs. */
const PRESSED: [what: string, runs: boolean, ago: number, presses: (at: number) => object, shows: ["Start" | "Stop", boolean]][] = [
  ["Start was pressed just under 10 seconds ago", false, 9_999, (at) => ({ starts: { "/code/api": at }, stops: {} }), ["Start", false]],
  ["Start was pressed 10 seconds ago", false, 10_000, (at) => ({ starts: { "/code/api": at }, stops: {} }), ["Start", true]],
  ["Start was pressed for another repo", false, 1, (at) => ({ starts: { "/code/web": at }, stops: {} }), ["Start", true]],
  ["Stop was pressed just under 20 seconds ago", true, 19_999, (at) => ({ starts: {}, stops: { [`8 ${SINCE}`]: { at } } }), ["Stop", false]],
  ["Stop was pressed 20 seconds ago", true, 20_000, (at) => ({ starts: {}, stops: { [`8 ${SINCE}`]: { at } } }), ["Stop", true]],
  ["Stop was pressed and couldn't interrupt it", true, 1, (at) => ({ starts: {}, stops: { [`8 ${SINCE}`]: { at, why: "Couldn't stop it: no" } } }), ["Stop", true]],
];
for (const [what, runs, ago, presses, expected] of PRESSED) {
  test(`when ${what} for a watch elsewhere in the panel, the services' button ${expected[1] ? "can be pressed" : "is dimmed"}`, async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: NOW });
    const { shows } = await services(both(runs ? WATCHING : null, RUNNING), {}, { "hive-watch-presses": presses(NOW - ago) });
    assert.deepEqual(shows(), expected);
  });
}

test("hovering the icon of a dispatcher that is off says where the tests run, by the name that this computer has now", async () => {
  const { icon } = await services({ repo: null, dispatcher: dispatcher(null) });
  for (const [name, where] of [[undefined, "this Mac"], ["john-ms-m5m", "john-ms-m5m"], [null, "this Mac"]] as const) {
    world.kept["hive-name"] = name;
    assert.equal(icon("dispatcher").tip, `Dispatcher: Off. hive test can run the tests only on ${where} until it runs. Click to start`);
  }
});

const IN_TAB = { panes: [{ tab: "t1", terminal: "a1" }], terminals: [{ address: "a1", foreground: { pid: 7 } }] };
/** The same process id in a terminal of another computer, which is another process there. */
const ELSEWHERE = { panes: [{ tab: "t1", terminal: "mini/a1" }], terminals: [{ address: "mini/a1", foreground: { pid: 7 } }] };
const REFUSED = { code: 1, stdout: "", stderr: "Couldn't stop it: no" };
const INTERRUPTED = { code: 0, stdout: "", stderr: "" };

test("a double click on the services' Stop interrupts each service once, and it can be pressed again when neither could be", async () => {
  const { button, shows, click, interrupted } = await services(both(WATCHING, RUNNING));
  const before = button();
  const { spawned } = click(before);
  click(before); // A second Ctrl-C would end them without waiting for their work.
  assert.deepEqual(interrupted(), [8, 7]);
  assert.deepEqual(shows(), ["Stop", false]);
  for (const end of world.reads.splice(0)) end(REFUSED);
  await Promise.all(spawned);
  assert.deepEqual(shows(), ["Stop", true]);
  click();
  assert.deepEqual(interrupted(), [8, 7, 8, 7]);
});

test("when the services' Stop ends the watch and can't interrupt the dispatcher, the button is dimmed until the watch has ended, and then starts only the watch", async () => {
  const { see, shows, click, opened } = await services(both(WATCHING, RUNNING));
  const { spawned } = click();
  const [watch, dispatcher] = world.reads;
  watch(INTERRUPTED);
  dispatcher(REFUSED);
  await Promise.all(spawned);
  assert.deepEqual(shows(), ["Stop", false]);
  see(both(null, RUNNING));
  assert.deepEqual(shows(), ["Start", true]);
  click();
  assert.deepEqual(opened(), [WATCH_TAB]);
});

test("a double click on the services' Start opens one tab for all the watches of a space with several repos, in its folder, and the button is dimmed until each repo has one, or for 10 seconds", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  const { button, see, shows, click, opened } = await services(severalWith(false, false, RUNNING, null));
  const before = button();
  const { timers } = click(before);
  click(before); // It can come before the button is drawn as dimmed.
  assert.deepEqual(opened(), [SPACE_TAB, notifierIn("s1")]);
  assert.deepEqual(shows(), ["Start", false]);
  see(severalWith(true, false, RUNNING, NOTIFYING));
  assert.deepEqual(shows(), ["Start", false], "web has none yet");
  see(severalWith(true, true, RUNNING, NOTIFYING));
  assert.deepEqual(shows(), ["Stop", true]);

  see(severalWith(true, false, RUNNING, NOTIFYING));
  t.mock.timers.setTime(NOW + timers[0].ms);
  for (const { tick } of timers) tick(context());
  assert.deepEqual([timers[0].ms, shows()], [10_000, ["Start", true]]);
});

/** What Herdr is asked for to interrupt these processes with one script. */
const stopOf = (...pids: number[]) => ["node", ["/home/herdr/mods/hive/stop.ts", ...pids.map(String)]];

test("a double click on the services' Stop interrupts the watch of each repo of a space with several once, all at once, and the button is dimmed until every service has ended", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  const { button, see, shows, click } = await services(severalWith(true, true, RUNNING, NOTIFYING));
  const before = button();
  const { spawned } = click(before);
  click(before); // A second Ctrl-C would end them without waiting for their work.
  assert.deepEqual(world.asked, [stopOf(11, 12), stopOf(7), stopOf(9)]);
  for (const end of world.reads.splice(0)) end(INTERRUPTED);
  await Promise.all(spawned);
  assert.deepEqual(shows(), ["Stop", false]);
  t.mock.timers.setTime(NOW + 60_000); // A Stop counts as pressed for only 20 seconds, but the button waits until all have ended.
  assert.deepEqual(shows(), ["Stop", false]);
  for (const [api, web, running, notifying] of [[false, true, RUNNING, NOTIFYING], [false, true, null, null], [false, false, RUNNING, null]] as const) {
    see(severalWith(api, web, running, notifying));
    assert.equal(shows()[1], false);
  }
  see(severalWith(false, false, null, null));
  assert.deepEqual(shows(), ["Start", true]);
});

test("when the services' Stop can't interrupt the watch of one repo of a space and the dispatcher, it can be pressed again for those two once the other watch has ended, and leaves the watch alone once the dispatcher has ended too", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  const { see, shows, tip, click } = await services(severalWith(true, true, RUNNING, null));
  const { spawned } = click();
  const [watches, dispatcher] = world.reads.splice(0);
  watches({ code: 1, stdout: "", stderr: "12: Couldn't stop it: no\n" });
  dispatcher(REFUSED);
  await Promise.all(spawned);
  t.mock.timers.setTime(NOW + 20_000); // The Stop counts as pressed until then.
  assert.deepEqual(shows(), ["Stop", false], "the watch of api is on its way out");
  see(severalWith(false, true, null, NOTIFYING));
  assert.deepEqual([...shows(), tip()], ["Start", true, "Run hive dispatcher in a tab of its own"], "hive would refuse a hive watch while web has one");
  see(severalWith(false, true, RUNNING, null));
  assert.deepEqual(shows(), ["Stop", true]);
  world.asked = [];
  click();
  assert.deepEqual(world.asked, [stopOf(12), stopOf(7)]);
  assert.deepEqual(shows(), ["Stop", false]);
});

/** Each row is how a Stop for the watches of api and web fails for both, their pids, and how stop.ts ends. */
const BOTH_REFUSED: [what: string, pids: [number, number], ended: object][] = [
  ["they are one, as when web is a worktree of api", [11, 11], REFUSED],
  ["the script itself fails", [11, 12], { code: 3, stdout: "", stderr: "" }],
];
for (const [what, pids, ended] of BOTH_REFUSED) {
  test(`the services' Stop asks once for each process of a space's watches, and can be pressed again when neither could be interrupted, when ${what}`, async () => {
    const at = several(true, true);
    const { shows, click } = await services({ ...at, watches: at.watches.map((watch, i) => ({ ...watch, process: { pid: pids[i], since: SINCE } })) });
    const { spawned } = click();
    const once = stopOf(...new Set(pids));
    assert.deepEqual([world.asked, shows()], [[once], ["Stop", false]]);
    world.reads.shift()(ended);
    await Promise.all(spawned);
    assert.deepEqual(shows(), ["Stop", true]);
    click();
    assert.deepEqual(world.asked, [once, once]);
  });
}

const ICONS = { watch: "mods/hive/eye.svg", dispatcher: "mods/hive/queue.svg", notifier: "mods/hive/bell.svg", remote: "mods/hive/plug.svg" };
const UNREACHED = "Remote: Off. AI apps can't reach your cards until it runs.";
const UNREAD_CHATS = "The bot's chats are read by nothing until it runs.";
const WATCH_OFF = { repo: "/code/api", watch: { running: null, start: WATCH } };
const WATCH_RUNS = { repo: "/code/api", watch: { running: RUNNING } };
/** The last words of the tip of an icon that takes a click. */
const LAST_WORDS = / Click to (start|stop)$/;
/** Each row is a service, how it stands, what the panel read, the colour and the tip of its icon in the tile, which takes a click only when the tip says so, and what differs in Herdr. */
const LOOKS: [file: "dispatcher" | "watch" | "notifier" | "remote", how: string, seen: object, color: string, tip: string, more?: object][] = [
  ["watch", "runs", WATCH_RUNS, "ansi2", "Watch: Running. api, since 14:02. Click to stop"],
  ["watch", "runs outside Herdr", WATCH_RUNS, "ansi2", "Watch: Running. api, since 14:02, outside Herdr. Click to stop", ELSEWHERE],
  ["watch", "is off", WATCH_OFF, "dim", "Watch: Off. The pull requests of api wait until it runs. Click to start"],
  ["watch", "hasn't been looked at", {}, "dim", "Watch: Looking…. "],
  ["watch", "can't be read", UNREAD_WATCH, "ansi1", "Watch: Unknown. Error: broken"],
  ["watch", "has no repo", { repo: null, watch: null }, "dim", "Watch: No repo. Open a terminal in a repo to watch it."],
  ["watch", "has a space that can't be used", { repo: null, watch: null, noRepo: "The space /s has no repo." }, "dim", "Watch: No repo. The space /s has no repo."],
  ["watch", "runs for each of the space's repos", several(true, true), "ansi2", "Watch: watch on. Click to stop"],
  ["watch", "runs for none of the space's repos", several(false, false), "dim", "Watch: watch off. Click to start"],
  ["watch", "runs for only one of the space's repos", several(true, false), "blocked", "Watch: no watch for web. Click to start"],
  ["watch", "runs for each of the space's repos, as an older panel read them,", { ...several(true, true), watches: several(true, true).watches.map(({ process: _, ...rest }) => rest) }, "ansi2", "Watch: watch on"],
  ["watch", "can't be read for one of the space's repos", several(true, null), "ansi1", "Watch: unknown for web. Couldn't read the watch of web: EISDIR"],
  ["watch", "is in a space on another computer", THERE, "dim", "Watch: Unknown. this space is on another computer"],
  ["dispatcher", "runs", { dispatcher: dispatcher(RUNNING) }, "ansi2", "Dispatcher: Running. Since 14:02. Click to stop"],
  ["dispatcher", "runs while the space is on another computer", { ...THERE, dispatcher: dispatcher(RUNNING) }, "ansi2", "Dispatcher: Running. Since 14:02. Click to stop", { ...IN_TAB, spaces: [AWAY] }],
  ["dispatcher", "is off", { dispatcher: dispatcher(null) }, "dim", "Dispatcher: Off. hive test can run the tests only on this Mac until it runs. Click to start"],
  ["dispatcher", "can't be started", { ...THERE, dispatcher: dispatcher(null) }, "dim", "Dispatcher: Off. hive test can run the tests only on this Mac until it runs. Open a space on this computer to start it in.", { spaces: [AWAY] }],
  ["dispatcher", "hasn't been looked at", {}, "dim", "Dispatcher: Looking…. "],
  ["dispatcher", "can't be read from a space on another computer", { ...THERE, dispatcher: BROKEN }, "ansi1", "Dispatcher: Unknown. Error: broken"],
  ["notifier", "runs", { notifier: notifier(NOTIFYING) }, "ansi2", "Notifier: Running. Since 14:02, outside Herdr. Click to stop"],
  ["notifier", "runs in a tab", { notifier: notifier(NOTIFYING) }, "ansi2", "Notifier: Running. Since 14:02. Click to stop", { panes: [{ tab: "t1", terminal: "a1" }], terminals: [{ address: "a1", foreground: { pid: 9 } }] }],
  ["notifier", "is off", { notifier: notifier(null) }, "dim", `Notifier: Off. ${UNREAD_CHATS} Click to start`],
  ["notifier", "can't be started", { ...THERE, notifier: notifier(null) }, "dim", `Notifier: Off. ${UNREAD_CHATS} Open a space on this computer to start it in.`, { spaces: [AWAY] }],
  ["notifier", "hasn't been looked at", {}, "dim", "Notifier: Looking…. "],
  ["notifier", "can't be read", { notifier: BROKEN }, "ansi1", "Notifier: Unknown. Error: broken"],
  ["remote", "runs outside Herdr", REMOTE_RUNS, "ansi2", "Remote: Running. Since 14:02, outside Herdr"],
  ["remote", "runs in a tab", REMOTE_RUNS, "ansi2", "Remote: Running. Since 14:02", { panes: [{ tab: "t1", terminal: "a1" }], terminals: [{ address: "a1", foreground: { pid: 10 } }] }],
  ["remote", "is off", REMOTE_OFF, "dim", UNREACHED],
  ["remote", "is off while every space is on another computer", { ...THERE, ...REMOTE_OFF }, "dim", UNREACHED, { spaces: [AWAY] }], // Herdr doesn't start it anywhere.
  ["remote", "hasn't been looked at", {}, "dim", "Remote: Looking…. "],
  ["remote", "can't be read", { remote: BROKEN }, "ansi1", "Remote: Unknown. Error: broken"],
];
for (const [file, how, seen, color, tip, more = IN_TAB] of LOOKS) {
  const takes = LAST_WORDS.test(tip);
  test(`a ${file} that ${how} has an icon in the tile Services with the colour ${color} and a tip that says so, which takes ${takes ? "a" : "no"} click`, async () => {
    const { icon } = await services(seen, more);
    const drawn = icon(file);
    assert.deepEqual([drawn.kids[0].file, drawn.color, drawn.tip], [ICONS[file], color, tip]);
    assert.deepEqual(["click" in drawn, "pointer" in drawn], [takes, takes]);
    assert.ok(existsSync(new URL(`../../herdr/${ICONS[file]}`, import.meta.url)));
  });
}

const ALL_OFF = all(null, null, null);
const ALL_RUN = all(WATCHING, RUNNING, NOTIFYING);
/** Each row is a service and how it stands, what the panel read, and the tabs that a double click on its icon opens and what it asks for to interrupt something. */
const ICON_CLICKS: [name: string, how: string, seen: object, opens: object[], asks: unknown[], more?: object][] = [
  ["watch", "is off, as are the others", ALL_OFF, [WATCH_TAB], []],
  ["dispatcher", "is off, as are the others", ALL_OFF, [tabIn("s1")], []],
  ["notifier", "is off, as are the others", ALL_OFF, [notifierIn("s1")], []],
  ["watch", "runs, as do the others", ALL_RUN, [], [stopOf(8)]],
  ["dispatcher", "runs, as do the others", ALL_RUN, [], [stopOf(7)]],
  ["notifier", "runs, as do the others", ALL_RUN, [], [stopOf(9)]],
  ["dispatcher", "runs while every space is on another computer", { ...THERE, dispatcher: dispatcher(RUNNING) }, [], [stopOf(7)], { spaces: [AWAY] }],
  ["watch", "runs for none of the space's repos", severalWith(false, false, null, null), [SPACE_TAB], []],
  ["watch", "runs for only one of the space's repos", severalWith(true, false, null, null), [SPACE_TAB], []], // hive starts none then, and says so in the tab.
  ["watch", "runs for each of the space's repos", severalWith(true, true, RUNNING, NOTIFYING), [], [stopOf(11, 12)]],
];
for (const [name, how, seen, opens, asks, more] of ICON_CLICKS) {
  test(`a double click on the icon of a ${name} that ${how} ${opens.length > 0 ? "opens one tab, for it alone" : "interrupts it alone, once"}`, async () => {
    const { icon, clickIcon, opened } = await services(seen, more);
    const drawn = icon(name);
    assert.equal(clickIcon(name, drawn).notified, 1);
    clickIcon(name, drawn); // It can come before the icon is drawn without its click.
    assert.deepEqual([opened(), world.asked], [opens, asks]);
  });
}

const SPACE_OFF = severalWith(false, false, null, null);
const SPACE_RUNS = severalWith(true, true, RUNNING, NOTIFYING);
/** Each row is a service, what the panel reads while it and the others are off, and while they run, and the tip of its icon in each of the two while it takes no click. */
const UNDER_WAY: [what: string, name: string, off: object, on: object, offTip: string, onTip: string][] = [
  ["the watch", "watch", ALL_OFF, ALL_RUN, "Watch: Off. The pull requests of api wait until it runs.", "Watch: Running. api, since 14:02, outside Herdr"],
  ["the dispatcher", "dispatcher", ALL_OFF, ALL_RUN, "Dispatcher: Off. hive test can run the tests only on this Mac until it runs.", "Dispatcher: Running. Since 14:02, outside Herdr"],
  ["the notifier", "notifier", ALL_OFF, ALL_RUN, `Notifier: Off. ${UNREAD_CHATS}`, "Notifier: Running. Since 14:02, outside Herdr"],
  ["the watches of a space with several repos", "watch", SPACE_OFF, SPACE_RUNS, "Watch: watch off", "Watch: watch on"],
];
for (const [what, name, off, on, offTip, onTip] of UNDER_WAY) {
  for (const place of ["the icon", "the bar's button"]) {
    /** The tile, and a press on `place`. `looks` is how the icon is: its colour, its tip, and whether it takes a click and has the pointer. `still` is how it is to be after the press. */
    const made = async (seen: object) => {
      const it = await services(seen);
      const looks = () => {
        const drawn = it.icon(name);
        return [drawn.color, drawn.tip, "click" in drawn, "pointer" in drawn];
      };
      return { ...it, looks, still: [looks()[0], seen === off ? offTip : onTip, false, false], press: () => (place === "the icon" ? it.clickIcon(name) : it.click()) };
    };

    test(`after a Start on ${place}, the icon of ${what} only loses its click until it runs, or for 10 seconds`, async (t) => {
      t.mock.timers.enable({ apis: ["Date"], now: NOW });
      const { see, looks, still, press } = await made(off);
      const before = looks();
      const { timers } = press();
      assert.deepEqual(looks(), still);
      t.mock.timers.setTime(NOW + 9_999);
      assert.deepEqual(looks(), still);
      see(on);
      assert.match(looks()[1], /Click to stop$/);
      see(off);
      assert.deepEqual(looks(), still);
      t.mock.timers.setTime(NOW + 10_000);
      for (const { tick } of timers) tick(context());
      assert.deepEqual(looks(), before);
    });

    test(`after a Stop on ${place}, the icon of ${what} only loses its click until it has ended, however long that takes`, async (t) => {
      t.mock.timers.enable({ apis: ["Date"], now: NOW });
      const { see, looks, still, press } = await made(on);
      const { spawned } = press();
      assert.deepEqual(looks(), still);
      for (const end of world.reads.splice(0)) end(INTERRUPTED);
      await Promise.all(spawned);
      t.mock.timers.setTime(NOW + 60_000); // For a space's watches, the button could be pressed again after 20 seconds.
      assert.deepEqual(looks(), still);
      see(off);
      assert.match(looks()[1], /Click to start$/);
    });

    test(`after a Stop on ${place} that couldn't interrupt ${what}, the icon takes a click again at once`, async () => {
      const { looks, press } = await made(on);
      const before = looks();
      const { spawned } = press();
      for (const end of world.reads.splice(0)) end(REFUSED);
      await Promise.all(spawned);
      assert.deepEqual(looks(), before);
    });
  }
}

test("while the watch of one repo of a space is on its way out, the icon takes no click for the other, which couldn't be interrupted, and then stops that alone", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  const { see, icon, click, clickIcon } = await services(several(true, true));
  const { spawned } = click();
  world.reads.shift()({ code: 1, stdout: "", stderr: "12: Couldn't stop it: no\n" });
  await Promise.all(spawned);
  t.mock.timers.setTime(NOW + 60_000);
  assert.equal("click" in icon("watch"), false, "a second Ctrl-C would reach the watch of api");
  see(several(false, true));
  world.asked = [];
  clickIcon("watch");
  assert.deepEqual(world.asked, [stopOf(12)]);
});

/** Each row is what the panel read as the icon of the watch was drawn, what happens before the click on it, and what the panel then reads, or null for a press on the bar's button. */
const DRAWN_BEFORE: [what: string, seen: object, then: object | null][] = [
  ["a Start on the bar's button", ALL_OFF, null],
  ["a Stop on the bar's button", ALL_RUN, null],
  ["the panel has read another repo, whose watch is off too", ALL_OFF, { ...ALL_OFF, repo: "/code/web" }],
  ["the panel has read another repo, whose watch runs too", ALL_RUN, { ...ALL_RUN, repo: "/code/web" }],
  ["the watch has come to run", ALL_OFF, ALL_RUN],
  ["the watch has ended", ALL_RUN, ALL_OFF],
];
for (const [what, seen, then] of DRAWN_BEFORE) {
  test(`a click on the watch's icon as it was drawn before ${what} does nothing`, async () => {
    const { icon, see, click, clickIcon, opened } = await services(seen);
    const drawn = icon("watch");
    if (then === null) click();
    else see(then);
    const before = [opened(), [...world.asked]];
    clickIcon("watch", drawn);
    assert.deepEqual([opened(), world.asked], before);
  });
}

const WEB_SPACE = { id: "s3", name: "web", active: true, tabs: [] };
/** Each row is what the panel read in the space that you leave, the space that you go to, and what it then reads there, with whether the eye takes a click by that. */
const GONE: [what: string, seen: object, to: object, then: object, takes: boolean][] = [
  ["a space whose repo's watch is off", ALL_OFF, WEB_SPACE, { ...ALL_OFF, repo: "/code/web" }, true],
  ["a space whose repo's watch runs", ALL_RUN, WEB_SPACE, { ...ALL_RUN, repo: "/code/web" }, true],
  ["a space with several repos whose watches are off", SPACE_OFF, WEB_SPACE, ALL_OFF, true],
  ["a space with several repos whose watches run", SPACE_RUNS, WEB_SPACE, ALL_RUN, true],
  ["a space whose repo's watch runs, for one on another computer,", ALL_RUN, AWAY, { ...ALL_RUN, ...THERE }, false],
];
for (const [what, seen, to, then, takes] of GONE) {
  test(`just after you leave ${what} the eye takes no click until the new space has been read, also as it was drawn before, and the queue and the bell still do`, async () => {
    const { icon, see, clickIcon, opened } = await services(seen, { spaces: [HERE, { ...to, active: false }] });
    const drawn = icon("watch");
    world.spaces = [{ ...HERE, active: false }, to];
    const eye = icon("watch");
    assert.deepEqual(["click" in eye, "pointer" in eye, LAST_WORDS.test(eye.tip)], [false, false, false]);
    clickIcon("watch", drawn);
    assert.deepEqual([opened(), world.asked], [[], []]);
    for (const name of ["dispatcher", "notifier"]) assert.ok("click" in icon(name), name);
    see(then);
    assert.equal("click" in icon("watch"), takes);
  });
}

const FAILS = { code: 1, stdout: "", stderr: "Error: broken\n" };
const FOUND = { code: 0, stdout: JSON.stringify({ repo: null, cards: [], watch: null, dispatcher: dispatcher(RUNNING), notifier: notifier(NOTIFYING), ...REMOTE_RUNS, version: "1.2.3" }), stderr: "" };

test("the panel says which of hive's spaces it read the cards for, apart from Herdr's, also after a look that fails", async () => {
  newWorld({ spaces: [{ ...HERE, folder: "/s" }] });
  fakeHerdr();
  const Hive = (await import("../../herdr/mods/hive/main.js")).default;
  const hive = new Hive() as any;
  const looks = async (look: (cx: any) => void, ends: object[]) => {
    const cx = context();
    look(cx);
    onlyCards();
    cx.open = false;
    for (const end of ends) {
      await setImmediate();
      world.reads.shift()(end);
    }
    await Promise.all(cx.spawned);
    const { space, hiveSpace, labels, allLabels, namesIn, problem } = world.kept["hive-seen"];
    return [space, hiveSpace, labels, allLabels, namesIn, problem];
  };
  const read = { ...FOUND, stdout: JSON.stringify({ ...JSON.parse(FOUND.stdout), space: "/s", labels: ["Space/s"], allLabels: true, namesIn: { "Space/s": ["web"] } }) };
  assert.deepEqual(await looks((cx) => hive.init({}, cx), [read]), [HERE.id, "/s", ["Space/s"], true, { "Space/s": ["web"] }, undefined]);
  assert.deepEqual(await looks((cx) => hive.look(cx), [FAILS, FOUND]), [HERE.id, "/s", ["Space/s"], true, { "Space/s": ["web"] }, "Error: broken"]);
  const unsure = { ...FOUND, stdout: JSON.stringify({ ...JSON.parse(FOUND.stdout), space: "/home", spaceUnsure: true, labels: [], allLabels: false, namesIn: {} }) };
  assert.deepEqual(await looks((cx) => hive.look(cx), [unsure]), [HERE.id, null, [], false, {}, undefined],"a folder that hive can't tell to be a space's is none");
});

/** Each row is the space you are in, how each read of it ends, the folders that each is given, what the panel then says of the cards, and the dispatcher, the notifier and hive remote. */
const READS: [what: string, space: object, ends: object[], folders: string[][], problem: string | undefined, found: object, notifies: object, serves: object][] = [
  ["in a space with no repo", { ...HERE, folder: "/home" }, [FOUND], [["/home"]], undefined, dispatcher(RUNNING), notifier(NOTIFYING), REMOTE_RUNS.remote],
  ["in a space on another computer", { ...AWAY, folder: "/home" }, [FOUND], [[]], "this space is on another computer", dispatcher(RUNNING), notifier(NOTIFYING), REMOTE_RUNS.remote],
  ["in a repo whose cards can't be read", { ...HERE, folder: "/code/api" }, [FAILS, FOUND], [["/code/api"], []], "Error: broken", dispatcher(RUNNING), notifier(NOTIFYING), REMOTE_RUNS.remote],
  ["where nothing can be read", { ...AWAY, folder: "/home" }, [FAILS], [[]], "this space is on another computer", BROKEN, BROKEN, BROKEN],
];
for (const [what, space, ends, folders, problem, found, notifies, serves] of READS) {
  test(`the panel reads the dispatcher, the notifier and hive remote ${what}`, async () => {
    newWorld({ spaces: [space] });
    fakeHerdr();
    const Hive = (await import("../../herdr/mods/hive/main.js")).default;
    const cx = context();
    (new Hive() as any).init({}, cx);
    onlyCards();
    cx.open = false;
    for (const end of ends) {
      await setImmediate();
      world.reads.shift()?.(end);
    }
    await Promise.all(cx.spawned);
    assert.deepEqual(world.asked.map(([, [, ...given]]: any[]) => given), folders);
    const seen = world.kept["hive-seen"];
    assert.equal(seen.problem, problem);
    assert.equal(seen.space, (space as { id: string }).id, "the other sections can tell which space it is of");
    assert.equal(Boolean(seen.away), "machine" in space);
    assert.deepEqual([seen.dispatcher, seen.notifier, seen.remote], [found, notifies, serves]);
    assert.equal(Object.hasOwn(seen, "web"), false, "nothing of hive web");
  });
}
