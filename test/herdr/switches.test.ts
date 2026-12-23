import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import type { TestContext } from "node:test";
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
const UNHEARD = "off, so nothing reads what is sent to the bot";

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
const OFF = "off, so hive test runs the tests at once on this Mac";
const RUNS = "running since 14:02";

/** The Dispatcher row of the Services tab, or the row of `part`, as it shows at 18:00 on January 5, with `seen` as what the panel last read, and what a person does to it. `draw` gives the row. */
async function page(t: TestContext, seen: object, more: object = {}, part: "dispatchers" | "notifiers" = "dispatchers") {
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  newWorld({ layout: { id: "right-body", active: "services-tab", children: [] }, ...more, kept: { "hive-seen": seen } });
  fakeHerdr();
  const view = new (await import("../../herdr/mods/hive/services-tab.js")).ServicesView(context());
  const whole = () => read((view as any).draw(THEME));
  const draw = () => read(whole().ids.get(`${part}-status`));
  return {
    draw,
    /** All that the row says after its title, and whether its button can be pressed, or null when it has none. */
    shows: () => {
      const { texts, ids } = draw();
      const button = ids.get(`${part}-button`);
      return [texts.slice(1).map(({ text }) => text), button === undefined ? null : "click" in button];
    },
    /** A click on the button as it was `drawn`. */
    click: (drawn = draw()) => {
      const cx = context();
      drawn.ids.get(`${part}-button`).click({}, cx);
      cx.open = false;
      return cx;
    },
  };
}

/** Each row is the spaces there are, and the one that a tab with the dispatcher opens in. */
const STARTS: [where: string, spaces: object[], opensIn: string | undefined][] = [
  ["in a space of this computer", [{ ...HERE, active: false, id: "s0" }, HERE], "s1"],
  ["in a space on another computer, in one of this computer", [AWAY, { ...HERE, active: false }], "s1"],
  ["with no space open", [], undefined],
];
/** Each row is a service of which this computer has one: its row in the Services tab, what that says while it is off, and the tab that its Start opens, given the space. */
const ROWS: [title: string, service: string, part: "dispatchers" | "notifiers", off: string, opened: (space: string | undefined) => object][] = [
  ["Dispatcher", "dispatcher", "dispatchers", OFF, tabIn],
  ["Notifier", "notifier", "notifiers", UNHEARD, notifierIn],
];
for (const [title, service, part, off, opened] of ROWS) {
  for (const [where, spaces, opensIn] of STARTS) {
    test(`Start in the ${title} row of the Services tab runs the ${service}, and nothing else, in one new tab ${where}, and can be pressed again if none came to run`, async (t) => {
      const { draw, shows, click } = await page(t, all(null, null, null), { spaces }, part);
      assert.deepEqual(shows(), [[off, "Start"], true]);
      const before = draw();
      const { timers } = click(before);
      click(before); // It can come before the button is drawn as dimmed.
      assert.deepEqual(world.runs, [["tab.new", opened(opensIn)]]);
      assert.deepEqual(shows(), [["starting…", "Start"], false]);

      t.mock.timers.setTime(NOW + timers[0].ms);
      const later = context();
      timers[0].tick(later);
      assert.equal(later.notified, 1);
      assert.deepEqual(shows(), [[off, "Start"], true]);
    });
  }
}

const UNREAD = { repo: null, cards: [], watch: null, problem: "this space is on another computer" };
/** Each row is what the panel read, the spaces there are, and then all that the Dispatcher row of the Services tab says, and whether its button can be pressed, or null when it has none. */
const PAGES: [what: string, seen: object, spaces: object[], words: string[], can: boolean | null][] = [
  ["in a repo", { repo: "/code/api", dispatcher: dispatcher(RUNNING) }, [HERE], [RUNS, "Stop"], true],
  ["in a space with no repo", { repo: null, dispatcher: dispatcher(RUNNING) }, [HERE], [RUNS, "Stop"], true],
  ["in a space on another computer", { ...UNREAD, dispatcher: dispatcher(RUNNING) }, [AWAY], [RUNS, "Stop"], true],
  ["when every space is on another computer and none runs", { ...UNREAD, dispatcher: dispatcher(null) }, [AWAY], [OFF, "Start", "Open a space on this computer to start it in."], false],
  ["when the dispatcher can't be read", { repo: null, dispatcher: { problem: "node ended with 1" } }, [HERE], ["unknown", "Couldn't read the dispatcher: node ended with 1"], null],
  ["before the first look", {}, [HERE], ["Looking…"], null],
];
for (const [what, seen, spaces, words, can] of PAGES) {
  test(`the Dispatcher row of the Services tab says "${words.join(" ")}" ${what}`, async (t) => {
    const { draw, shows } = await page(t, seen, { spaces });
    assert.equal(draw().texts[0]!.text, "Dispatcher");
    assert.deepEqual(shows(), [words, can]);
  });
}

test("the Dispatcher row of the Services tab says where the tests run while none runs, by the name that this computer has", async (t) => {
  const { shows } = await page(t, { dispatcher: dispatcher(null) });
  world.kept["hive-name"] = "john-ms-m5m";
  assert.deepEqual(shows(), [["off, so hive test runs the tests at once on john-ms-m5m", "Start"], true]);
});

test("a Start and a Stop in the sidebar's Services row show in the Dispatcher row of the Services tab too", async (t) => {
  const { shows } = await page(t, { dispatcher: dispatcher(null) });
  const { ServicesSection } = await import("../../herdr/mods/hive/services.js");
  const sidebar = new ServicesSection();
  const click = (name: string) => read((sidebar as any).draw(THEME, false)).ids.get(`services-${name}`).click({}, context());
  click("start");
  assert.deepEqual(shows(), [["starting…", "Start"], false]);
  world.kept["hive-seen"] = { dispatcher: dispatcher(RUNNING) };
  assert.deepEqual(shows(), [[RUNS, "Stop"], true]);
  click("stop");
  assert.deepEqual(shows(), [["stopping…", "Stop"], false]);
  world.kept["hive-seen"] = { dispatcher: dispatcher(null) };
  assert.deepEqual(shows(), [[OFF, "Start"], true], "one that was started a moment ago and has ended since is off");
});

const THERE = { ...UNREAD, away: true };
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
  // The notifier is for those who use Telegram, so one that is off doesn't keep the button from stopping the others. The Notifier row of the Services tab starts it.
  ["only the notifier is off", all(WATCHING, RUNNING, null), [HERE], "Stop", "Interrupt hive watch and hive dispatcher, as Ctrl-C does", [8, 7]],
  ["the watch and the notifier run, and the dispatcher is off", all(WATCHING, null, NOTIFYING), [HERE], "Start", "Run hive dispatcher in a tab of its own", [tabIn("s1")]],
  ["the notifier is off and neither other can be read", { ...UNREAD_WATCH, dispatcher: BROKEN, notifier: notifier(null) }, [HERE], "Start", "Run hive notifier in a tab of its own", [notifierIn("s1")]],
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
  t.mock.timers.setTime(NOW + 60_000); // The Services tab lets a Stop be pressed again after 20 seconds.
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
  t.mock.timers.setTime(NOW + 20_000); // Until then, the Services tab's row says stopping… for it.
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

/** Each row is the button that is pressed in the Watch row, whether the watches of both repos run before that, and what the press does. */
const TAB_PRESSES: [word: "Start" | "Stop", on: boolean, does: unknown[]][] = [
  ["Start", false, [SPACE_TAB]],
  ["Stop", true, [stopOf(11, 12)]],
];
for (const [word, on, does] of TAB_PRESSES) {
  test(`a ${word} in the Watch row of the Services tab dims the sidebar's button too in the folder of a space with several repos`, async () => {
    const { shows, opened } = await services(severalWith(on, on, RUNNING, NOTIFYING));
    const tab = new (await import("../../herdr/mods/hive/services-tab.js")).ServicesView(context());
    assert.deepEqual(shows(), [word, true]);
    read((tab as any).draw(THEME)).ids.get("watches-button").click({}, context());
    assert.deepEqual([...opened(), ...world.asked], does);
    assert.deepEqual(shows(), [word, false]);
  });
}

for (const [title, service, part] of ROWS) {
  for (const [where, more] of [["in a tab", IN_TAB], ["outside Herdr", ELSEWHERE]] as const) {
    test(`Stop in the ${title} row of the Services tab interrupts a ${service} that runs ${where}, and nothing else, once, however often it is clicked, and says why when it couldn't`, async (t) => {
      const { draw, shows, click } = await page(t, all(WATCHING, RUNNING, NOTIFYING), more, part);
      const before = draw();
      const { spawned } = click(before);
      click(before); // A second Ctrl-C would end it without waiting for its work.
      const pid = service === "dispatcher" ? RUNNING.pid : NOTIFYING.pid;
      assert.deepEqual(world.asked, [["node", ["/home/herdr/mods/hive/stop.ts", String(pid)]]]);
      assert.deepEqual(shows(), [["stopping…", "Stop"], false]);
      world.reads.shift()({ code: 1, stdout: "", stderr: "Couldn't stop it: no" });
      await Promise.all(spawned);
      assert.deepEqual(shows(), [[RUNS, "Stop", "Couldn't stop it: no"], true]);
    });
  }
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
