import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { heightOf } from "../../herdr/mods/hive/watching.js";
import { THEME, context, fakeHerdr, newWorld, read, world } from "../fake-herdr.ts";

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
const notifierIn = (space: string | undefined) => ({ name: "hive notifier", space, folder: "/home", argv: NOTIFY, focus: false });

/** The ids of what was drawn. An element with none has a key that is no string. */
const named = ({ ids }: ReturnType<typeof read>) => [...ids.keys()].filter((id) => typeof id === "string");

/** The sidebar's Services row, with `seen` as what the panel last read, and what a person does to it. */
async function services(seen: object, more: object = {}) {
  newWorld({ ...more, kept: { "hive-seen": seen } });
  fakeHerdr();
  const made = new (await import("../../herdr/mods/hive/services.js")).ServicesSection();
  const draw = (folded = false) => read((made as any).draw(THEME, folded));
  const button = (drawn: ReturnType<typeof draw>) => {
    const ids = named(drawn).filter((id) => !id.endsWith("-icon"));
    assert.equal(ids.length, 1, "it has one button");
    return drawn.ids.get(ids[0]!);
  };
  return {
    draw,
    /** The colours of the watch's icon and the dispatcher's. */
    colors: () => ["watch", "dispatcher"].map((name) => draw().ids.get(`${name}-icon`).color),
    see: (seen: object) => void (world.kept["hive-seen"] = seen),
    /** The button's word, and whether it can be pressed. */
    shows: () => {
      const drawn = draw();
      const { texts } = drawn;
      assert.equal(texts[0]!.text, "Services");
      assert.equal(texts.length, 2);
      return [texts[1]!.text, "click" in button(drawn)];
    },
    tip: () => {
      const drawn = button(draw());
      return "tip" in drawn ? drawn.tip : undefined;
    },
    /** A click on the button as it was `drawn`. */
    click: (drawn = draw()) => {
      const cx = context();
      button(drawn).click({}, cx);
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

/** Each row is what the sidebar's button starts and stops, and what the panel reads while that is off, and while it runs. */
const RESTARTS: [what: string, off: object, on: object][] = [
  ["a dispatcher", { repo: null, dispatcher: dispatcher(null) }, { repo: null, dispatcher: dispatcher(RUNNING) }],
  ["the watches of a space with several repos, the dispatcher and the notifier", severalWith(false, false, null, null), severalWith(true, true, RUNNING, NOTIFYING)],
];
for (const [what, off, on] of RESTARTS) {
  test(`after the sidebar's Start and then its Stop, all within 10 seconds, ${what} can be started again`, async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: NOW });
    const { see, shows, colors, click } = await services(off);
    const stands = () => [...shows(), colors()[1]];
    click();
    assert.deepEqual(stands(), ["Start", false, "ansi3"]);
    see(on);
    assert.deepEqual(stands(), ["Stop", true, "ansi2"]);
    click();
    assert.deepEqual(stands(), ["Stop", false, "ansi2"]);
    see(off);
    assert.deepEqual(stands(), ["Start", true, "dim"]);
  });
}

/** Each row is what the panel read, the spaces there are, the button's word, its tip, which it has only when it can be pressed, and the tabs that a click opens or the processes that it interrupts. */
const BUTTONS: [what: string, seen: object, spaces: object[], word: "Start" | "Stop", tip?: string, does?: unknown[]][] = [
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
];
for (const [what, seen, spaces, word, tip, does] of BUTTONS) {
  test(`the Services row's button is ${does === undefined ? "a dimmed " : ""}${word} while ${what}`, async () => {
    const row = await services(seen, { spaces });
    assert.deepEqual([...row.shows(), row.tip()], [word, does !== undefined, tip]);
    if (does === undefined) return;
    row.click();
    assert.deepEqual([...row.opened(), ...row.interrupted()], does);
  });
}

test("a double click on the sidebar's Start opens one tab for each service, and the button is dimmed until both run or they had their time", async () => {
  const { draw, see, shows, colors, click, opened } = await services(both(null, null));
  assert.deepEqual(colors(), ["dim", "dim"]);
  const before = draw();
  const { timers } = click(before);
  click(before); // It can come before the button is drawn as dimmed.
  assert.deepEqual(opened(), [WATCH_TAB, tabIn("s1")]);
  assert.deepEqual([shows(), colors()], [["Start", false], ["ansi3", "ansi3"]]);
  see(both(WATCHING, null));
  assert.deepEqual([shows(), colors()], [["Start", false], ["ansi2", "ansi3"]]);
  see({ ...both(null, null), repo: "/code/web" });
  assert.deepEqual([shows(), colors()], [["Start", false], ["dim", "ansi3"]], "each repo has a watch of its own");
  see(both(WATCHING, RUNNING));
  assert.deepEqual([shows(), colors()], [["Stop", true], ["ansi2", "ansi2"]]);

  see(both(null, null));
  for (const { tick } of timers) tick(context());
  assert.deepEqual([shows(), colors()], [["Start", true], ["dim", "dim"]], "those that didn't come to run can be started again");
});

test("hovering the icon of a dispatcher that is off says where the tests run, by the name that this computer has now", async () => {
  const { draw } = await services({ repo: null, dispatcher: dispatcher(null) });
  for (const [name, where] of [[undefined, "this Mac"], ["john-ms-m5m", "john-ms-m5m"], [null, "this Mac"]] as const) {
    world.kept["hive-name"] = name;
    assert.equal(draw().ids.get("dispatcher-icon").tip, `Dispatcher: Off. hive test runs the tests at once on ${where} until it runs.`);
  }
});

const IN_TAB = { panes: [{ tab: "t1", terminal: "a1" }], terminals: [{ address: "a1", foreground: { pid: 7 } }] };
/** The same process id in a terminal of another computer, which is another process there. */
const ELSEWHERE = { panes: [{ tab: "t1", terminal: "mini/a1" }], terminals: [{ address: "mini/a1", foreground: { pid: 7 } }] };
const REFUSED = { code: 1, stdout: "", stderr: "Couldn't stop it: no" };
const INTERRUPTED = { code: 0, stdout: "", stderr: "" };

test("a double click on the sidebar's Stop interrupts each service once, and it can be pressed again when neither could be", async () => {
  const { draw, shows, click, interrupted } = await services(both(WATCHING, RUNNING));
  const before = draw();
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

test("when the sidebar's Stop ends the watch and can't interrupt the dispatcher, the button is dimmed until the watch has ended, and then starts only the watch", async () => {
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

test("a double click on the sidebar's Start opens one tab for all the watches of a space with several repos, in its folder, and the button is dimmed until each repo has one, or for 10 seconds", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  const { draw, see, shows, click, opened } = await services(severalWith(false, false, RUNNING, null));
  const before = draw();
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

test("a double click on the sidebar's Stop interrupts the watch of each repo of a space with several once, all at once, and the button is dimmed until every service has ended", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  const { draw, see, shows, click } = await services(severalWith(true, true, RUNNING, NOTIFYING));
  const before = draw();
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

test("when the sidebar's Stop can't interrupt the watch of one repo of a space and the dispatcher, it can be pressed again for those two once the other watch has ended, and leaves the watch alone once the dispatcher has ended too", async (t) => {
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

/** Each row is the button that is pressed in the bar, whether the watches of both repos run before that, and what the press does. */
const BAR_PRESSES: [word: "Start" | "Stop", on: boolean, does: unknown[]][] = [
  ["Start", false, [SPACE_TAB]],
  ["Stop", true, [stopOf(11, 12), stopOf(7), stopOf(9)]],
];
for (const [word, on, does] of BAR_PRESSES) {
  test(`a ${word} on a button of its own, as the bar's Services widget has, dims the sidebar's button too in the folder of a space with several repos`, async () => {
    const { shows, opened } = await services(severalWith(on, on, RUNNING, NOTIFYING));
    const { ServicesSwitch }: any = await import("../../herdr/mods/hive/services.js");
    assert.deepEqual(shows(), [word, true]);
    new ServicesSwitch().button().click(context());
    assert.deepEqual([...opened(), ...world.asked], does);
    assert.deepEqual(shows(), [word, false]);
  });
}

/** Each row is how a Stop for the watches of api and web fails for both, their pids, and how stop.ts ends. */
const BOTH_REFUSED: [what: string, pids: [number, number], ended: object][] = [
  ["they are one, as when web is a worktree of api", [11, 11], REFUSED],
  ["the script itself fails", [11, 12], { code: 3, stdout: "", stderr: "" }],
];
for (const [what, pids, ended] of BOTH_REFUSED) {
  test(`the sidebar's Stop asks once for each process of a space's watches, and can be pressed again when neither could be interrupted, when ${what}`, async () => {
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

const ICONS = { watch: "mods/hive/eye.svg", dispatcher: "mods/hive/queue.svg", notifier: "mods/hive/bell.svg" };
const UNREAD_CHATS = "The bot's chats are read by nothing until it runs.";
const WATCH_OFF = { repo: "/code/api", watch: { running: null, start: WATCH } };
const WATCH_RUNS = { repo: "/code/api", watch: { running: RUNNING } };
/** Each row is a service, how it stands, what the panel read, the colour and the tip of its icon, what differs in Herdr, and whether Start was just pressed. */
const LOOKS: [file: "dispatcher" | "watch" | "notifier", how: string, seen: object, color: string, tip: string, more?: object, pressed?: boolean][] = [
  ["watch", "runs", WATCH_RUNS, "ansi2", "Watch: Running. api, since 14:02"],
  ["watch", "runs outside Herdr", WATCH_RUNS, "ansi2", "Watch: Running. api, since 14:02, outside Herdr", ELSEWHERE],
  ["watch", "is off", WATCH_OFF, "dim", "Watch: Off. The pull requests of api wait until it runs."],
  ["watch", "was just started", WATCH_OFF, "ansi3", "Watch: Starting…. The pull requests of api wait until it runs.", {}, true],
  ["watch", "hasn't been looked at", {}, "dim", "Watch: Looking…. "],
  ["watch", "can't be read", UNREAD_WATCH, "ansi1", "Watch: Unknown. Error: broken"],
  ["watch", "has no repo", { repo: null, watch: null }, "dim", "Watch: No repo. Open a terminal in a repo to watch it."],
  ["watch", "has a space that can't be used", { repo: null, watch: null, noRepo: "The space /s has no repo." }, "dim", "Watch: No repo. The space /s has no repo."],
  ["watch", "runs for each of the space's repos", several(true, true), "ansi2", "Watch: watch on"],
  ["watch", "runs for none of the space's repos", several(false, false), "dim", "Watch: watch off"],
  ["watch", "runs for only one of the space's repos", several(true, false), "blocked", "Watch: no watch for web"],
  ["watch", "was just started for the space's repos", several(false, false), "dim", "Watch: watch off", {}, true],
  ["watch", "can't be read for one of the space's repos", several(true, null), "ansi1", "Watch: unknown for web. Couldn't read the watch of web: EISDIR"],
  ["watch", "is in a space on another computer", THERE, "dim", "Watch: Unknown. this space is on another computer"],
  ["dispatcher", "runs", { dispatcher: dispatcher(RUNNING) }, "ansi2", "Dispatcher: Running. Since 14:02"],
  ["dispatcher", "runs while the space is on another computer", { ...THERE, dispatcher: dispatcher(RUNNING) }, "ansi2", "Dispatcher: Running. Since 14:02", { ...IN_TAB, spaces: [AWAY] }],
  ["dispatcher", "is off", { dispatcher: dispatcher(null) }, "dim", "Dispatcher: Off. hive test runs the tests at once on this Mac until it runs."],
  ["dispatcher", "can't be started", { ...THERE, dispatcher: dispatcher(null) }, "dim", "Dispatcher: Off. hive test runs the tests at once on this Mac until it runs. Open a space on this computer to start it in.", { spaces: [AWAY] }],
  ["dispatcher", "was just started", { dispatcher: dispatcher(null) }, "ansi3", "Dispatcher: Starting…. hive test runs the tests at once on this Mac until it runs.", {}, true],
  ["dispatcher", "hasn't been looked at", {}, "dim", "Dispatcher: Looking…. "],
  ["dispatcher", "can't be read from a space on another computer", { ...THERE, dispatcher: BROKEN }, "ansi1", "Dispatcher: Unknown. Error: broken"],
  ["notifier", "runs", { notifier: notifier(NOTIFYING) }, "ansi2", "Notifier: Running. Since 14:02, outside Herdr"],
  ["notifier", "runs in a tab", { notifier: notifier(NOTIFYING) }, "ansi2", "Notifier: Running. Since 14:02", { panes: [{ tab: "t1", terminal: "a1" }], terminals: [{ address: "a1", foreground: { pid: 9 } }] }],
  ["notifier", "is off", { notifier: notifier(null) }, "dim", `Notifier: Off. ${UNREAD_CHATS}`],
  ["notifier", "can't be started", { ...THERE, notifier: notifier(null) }, "dim", `Notifier: Off. ${UNREAD_CHATS} Open a space on this computer to start it in.`, { spaces: [AWAY] }],
  ["notifier", "was just started", { notifier: notifier(null) }, "ansi3", `Notifier: Starting…. ${UNREAD_CHATS}`, {}, true],
  ["notifier", "hasn't been looked at", {}, "dim", "Notifier: Looking…. "],
  ["notifier", "can't be read", { notifier: BROKEN }, "ansi1", "Notifier: Unknown. Error: broken"],
];
for (const [file, how, seen, color, tip, more = IN_TAB, pressed = false] of LOOKS) {
  test(`a ${file} that ${how} has an icon with the colour ${color} and a tip that says so, also in the folded sidebar, which has no button`, async () => {
    const { draw, click } = await services(seen, more);
    if (pressed) click();
    for (const folded of [false, true]) {
      const row = draw(folded);
      const { kids: [svg], color: drawn, tip: says } = row.ids.get(`${file}-icon`);
      assert.deepEqual([svg.file, drawn, says], [ICONS[file], color, tip]);
      if (folded) assert.deepEqual([named(row), row.texts], [["watch-icon", "dispatcher-icon", "notifier-icon"], []]);
    }
    assert.ok(existsSync(new URL(`../../herdr/${ICONS[file]}`, import.meta.url)));
  });
}

test("the layout has one block for the services, as high as the row, which asks for room for three icons when the sidebar is folded", async () => {
  const { draw } = await services({});
  const { find }: any = await import("../../herdr/mods/hive/chat.js");
  const layout = JSON.parse(readFileSync(new URL("../../herdr/layouts/hive.json", import.meta.url), "utf8"));
  const { size, content } = find(layout, "hive-services");
  assert.deepEqual([size, content], [{ px: heightOf(false) }, { mod: "hive", props: { part: "services" } }]);
  for (const gone of ["hive-watch", "hive-dispatcher"]) assert.ok(!find(layout, gone));
  for (const folded of [false, false, true, true, false]) draw(folded);
  assert.deepEqual(asked("layout.resize"), [false, true, false].map((folded) => ({ id: "hive-services", px: heightOf(folded) })));
});

const FAILS = { code: 1, stdout: "", stderr: "Error: broken\n" };
const FOUND = { code: 0, stdout: JSON.stringify({ repo: null, cards: [], watch: null, dispatcher: dispatcher(RUNNING), notifier: notifier(NOTIFYING), version: "1.2.3" }), stderr: "" };

test("the panel says which of hive's spaces it read the cards for, apart from Herdr's, also after a look that fails", async () => {
  newWorld({ spaces: [{ ...HERE, folder: "/s" }] });
  fakeHerdr();
  const Hive = (await import("../../herdr/mods/hive/main.js")).default;
  const hive = new Hive() as any;
  const looks = async (look: (cx: any) => void, ends: object[]) => {
    const cx = context();
    look(cx);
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

/** Each row is the space you are in, how each read of it ends, the folders that each is given, what the panel then says of the cards, and the dispatcher, and the notifier. */
const READS: [what: string, space: object, ends: object[], folders: string[][], problem: string | undefined, found: object, notifies: object][] = [
  ["in a space with no repo", { ...HERE, folder: "/home" }, [FOUND], [["/home"]], undefined, dispatcher(RUNNING), notifier(NOTIFYING)],
  ["in a space on another computer", { ...AWAY, folder: "/home" }, [FOUND], [[]], "this space is on another computer", dispatcher(RUNNING), notifier(NOTIFYING)],
  ["in a repo whose cards can't be read", { ...HERE, folder: "/code/api" }, [FAILS, FOUND], [["/code/api"], []], "Error: broken", dispatcher(RUNNING), notifier(NOTIFYING)],
  ["where nothing can be read", { ...AWAY, folder: "/home" }, [FAILS], [[]], "this space is on another computer", { problem: "Error: broken" }, { problem: "Error: broken" }],
];
for (const [what, space, ends, folders, problem, found, notifies] of READS) {
  test(`the panel reads the dispatcher and the notifier ${what}`, async () => {
    newWorld({ spaces: [space] });
    fakeHerdr();
    const Hive = (await import("../../herdr/mods/hive/main.js")).default;
    const cx = context();
    (new Hive() as any).init({}, cx);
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
    assert.deepEqual([seen.dispatcher, seen.notifier], [found, notifies]);
    assert.equal(Object.hasOwn(seen, "web"), false, "nothing of hive web");
  });
}
