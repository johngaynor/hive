import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { setImmediate } from "node:timers/promises";
import { THEME, context, fakeHerdr, newWorld, read, world } from "./fake-herdr.ts";

const SINCE = new Date(2026, 0, 5, 14, 2).getTime();
const RUNNING = { pid: 7, since: SINCE };
const START = ["node", "cli.ts", "dispatcher"];
const dispatcher = (running: object | null) => ({ running, start: START, folder: "/home" });
const HERE = { id: "s1", name: "api", active: true, tabs: [] };
const AWAY = { id: "s2", name: "mini", active: true, machine: "mini", tabs: [] };

/** A section of the sidebar that starts and stops something, with `seen` as what the panel last read, and what a person does to it. */
async function section(file: "dispatcher" | "watch", seen: object, more: object = {}) {
  newWorld({ ...more, kept: { "hive-seen": seen } });
  fakeHerdr();
  const made = file === "dispatcher" ? new (await import("../herdr/mods/hive/dispatcher.js")).DispatcherSection() : new (await import("../herdr/mods/hive/watch.js")).WatchSection();
  const draw = (folded = false) => read((made as any).draw(THEME, folded));
  return {
    draw,
    /** The file, the colour and the tip of the icon that it is in the folded sidebar. */
    icon: () => {
      const { ids } = draw(true);
      assert.ok(!ids.has(`${file}-dot`));
      const { kids: [svg], color, tip } = ids.get(`${file}-icon`);
      return [svg.file, color, tip];
    },
    see: (seen: object) => void (world.kept["hive-seen"] = seen),
    /** The word of the status, and each button, with whether it can be pressed. */
    shows: () => {
      const { texts, ids } = draw();
      const buttons = ["show", "stop", "start"].flatMap((name) => {
        const button = ids.get(`${file}-${name}`);
        return button === undefined ? [] : [[name, "click" in button]];
      });
      return [texts[1]!.text, Object.fromEntries(buttons)];
    },
    /** A click on a button as it was `drawn`. */
    click: (name: string, drawn = draw()) => {
      const cx = context();
      drawn.ids.get(`${file}-${name}`).click({}, cx);
      cx.open = false;
      return cx;
    },
    /** What Herdr was asked to do by this name. */
    asked: (name: string) => world.runs.filter(([asked]: string[]) => asked === name).map(([, args]: object[]) => args),
  };
}

const NOW = new Date(2026, 0, 5, 18, 0).getTime();
const OFF = "off, so hive test runs the tests at once on this Mac";
const RUNS = "running since 14:02";

/** The Dispatcher tab as it shows at 18:00 on January 5, with `seen` as what the panel last read, and what a person does to it. */
async function page(t: TestContext, seen: object, more: object = {}) {
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  newWorld({ layout: { id: "right-body", active: "dispatchers", children: [] }, ...more, kept: { "hive-seen": seen } });
  fakeHerdr();
  const view = new (await import("../herdr/mods/hive/dispatchers.js")).DispatcherView(context());
  const draw = () => read((view as any).draw(THEME));
  return {
    draw,
    /** All that the tab says after its title, and whether its button can be pressed, or null when it has none. */
    shows: () => {
      const { texts, ids } = draw();
      const button = ids.get("dispatchers-button");
      return [texts.slice(1).map(({ text }) => text), button === undefined ? null : "click" in button];
    },
    /** A click on the button as it was `drawn`. */
    click: (drawn = draw()) => {
      const cx = context();
      drawn.ids.get("dispatchers-button").click({}, cx);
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
for (const [where, spaces, opensIn] of STARTS) {
  test(`Start runs the dispatcher in one new tab ${where}, and the section goes to Running once it runs`, async () => {
    const { draw, see, shows, click, asked } = await section("dispatcher", { repo: null, dispatcher: dispatcher(null) }, { spaces });
    assert.deepEqual(shows(), ["Off", { start: true }]);
    const before = draw();
    const { timers } = click("start", before);
    click("start", before); // It can come before the button is drawn as dimmed.
    assert.deepEqual(asked("tab.new"), [{ name: "hive dispatcher", space: opensIn, folder: "/home", argv: START, focus: false }]);
    assert.deepEqual(shows(), ["Starting…", { start: false }]);
    see({ repo: null, dispatcher: dispatcher(RUNNING) });
    assert.deepEqual(shows(), ["Running", { stop: true }]);

    see({ repo: null, dispatcher: dispatcher(null) });
    assert.equal(timers.length, 1);
    timers[0].tick(context());
    assert.deepEqual(shows(), ["Off", { start: true }], "one that didn't come to run can be started again");
  });

  test(`Start in the Dispatcher tab runs the dispatcher in one new tab ${where}, and can be pressed again if none came to run`, async (t) => {
    const { draw, shows, click } = await page(t, { repo: null, dispatcher: dispatcher(null) }, { spaces });
    assert.deepEqual(shows(), [[OFF, "Start"], true]);
    const before = draw();
    const { timers } = click(before);
    click(before); // It can come before the button is drawn as dimmed.
    assert.deepEqual(world.runs, [["tab.new", { name: "hive dispatcher", space: opensIn, folder: "/home", argv: START, focus: false }]]);
    assert.deepEqual(shows(), [["starting…", "Start"], false]);

    t.mock.timers.setTime(NOW + timers[0].ms);
    const later = context();
    timers[0].tick(later);
    assert.equal(later.notified, 1);
    assert.deepEqual(shows(), [[OFF, "Start"], true]);
  });
}

const UNREAD = { repo: null, cards: [], watch: null, problem: "this space is on another computer" };
/** Each row is what the panel read, the spaces there are, and then all that the Dispatcher tab says, and whether its button can be pressed, or null when it has none. */
const PAGES: [what: string, seen: object, spaces: object[], words: string[], can: boolean | null][] = [
  ["in a repo", { repo: "/code/api", dispatcher: dispatcher(RUNNING) }, [HERE], [RUNS, "Stop"], true],
  ["in a space with no repo", { repo: null, dispatcher: dispatcher(RUNNING) }, [HERE], [RUNS, "Stop"], true],
  ["in a space on another computer", { ...UNREAD, dispatcher: dispatcher(RUNNING) }, [AWAY], [RUNS, "Stop"], true],
  ["when every space is on another computer and none runs", { ...UNREAD, dispatcher: dispatcher(null) }, [AWAY], [OFF, "Start", "Open a space on this computer to start it in."], false],
  ["when the dispatcher can't be read", { repo: null, dispatcher: { problem: "node ended with 1" } }, [HERE], ["unknown", "Couldn't read the dispatcher: node ended with 1"], null],
  ["before the first look", {}, [HERE], ["Looking…"], null],
];
for (const [what, seen, spaces, words, can] of PAGES) {
  test(`the Dispatcher tab says "${words.join(" ")}" ${what}`, async (t) => {
    const { draw, shows } = await page(t, seen, { spaces });
    assert.equal(draw().texts[0]!.text, "Dispatcher");
    assert.deepEqual(shows(), [words, can]);
  });
}

test("the Dispatcher tab says where the tests run while none runs, by the name that this computer has", async (t) => {
  const { shows } = await page(t, { dispatcher: dispatcher(null) });
  world.kept["hive-name"] = "john-ms-m5m";
  assert.deepEqual(shows(), [["off, so hive test runs the tests at once on john-ms-m5m", "Start"], true]);
});

test("a Start and a Stop in the sidebar's Dispatcher section show in the Dispatcher tab too", async (t) => {
  const { shows } = await page(t, { dispatcher: dispatcher(null) });
  const { DispatcherSection } = await import("../herdr/mods/hive/dispatcher.js");
  const sidebar = new DispatcherSection();
  const click = (name: string) => read((sidebar as any).draw(THEME, false)).ids.get(`dispatcher-${name}`).click({}, context());
  click("start");
  assert.deepEqual(shows(), [["starting…", "Start"], false]);
  world.kept["hive-seen"] = { dispatcher: dispatcher(RUNNING) };
  assert.deepEqual(shows(), [[RUNS, "Stop"], true]);
  click("stop");
  assert.deepEqual(shows(), [["stopping…", "Stop"], false]);
  world.kept["hive-seen"] = { dispatcher: dispatcher(null) };
  assert.deepEqual(shows(), [[OFF, "Start"], true], "one that was started a moment ago and has ended since is off");
});

test("the dispatcher can't be started when every space is on another computer, and Start says why", async () => {
  const { draw, shows } = await section("dispatcher", { repo: null, dispatcher: dispatcher(null) }, { spaces: [AWAY] });
  assert.deepEqual(shows(), ["Off", { start: false }]);
  assert.equal(draw().ids.get("dispatcher-start").tip, "Open a space on this computer to start it in.");
});

test("hovering the status of a dispatcher that is off says where the tests run, by the name that this computer has now", async () => {
  const { draw } = await section("dispatcher", { repo: null, dispatcher: dispatcher(null) });
  for (const [name, where] of [[undefined, "this Mac"], ["john-ms-m5m", "john-ms-m5m"], [null, "this Mac"]] as const) {
    world.kept["hive-name"] = name;
    assert.equal(draw().ids.get("dispatcher-status").tip, `hive test runs the tests at once on ${where} until it runs.`);
  }
});

const IN_TAB = { panes: [{ tab: "t1", terminal: "a1" }], terminals: [{ address: "a1", foreground: { pid: 7 } }] };
/** The same process id in a terminal of another computer, which is another process there. */
const ELSEWHERE = { panes: [{ tab: "t1", terminal: "mini/a1" }], terminals: [{ address: "mini/a1", foreground: { pid: 7 } }] };
/** Each row is a section, what it reads, where that runs, and the buttons it has then. */
const STOPS: [file: "dispatcher" | "watch", where: string, seen: object, more: object, buttons: object][] = [
  ["dispatcher", "in a tab", { repo: null, dispatcher: dispatcher(RUNNING) }, IN_TAB, { show: true, stop: true }],
  ["dispatcher", "outside Herdr", { repo: null, dispatcher: dispatcher(RUNNING) }, ELSEWHERE, { stop: true }],
  ["dispatcher", "in a tab, while the cards can't be read", { repo: null, problem: "this space is on another computer", dispatcher: dispatcher(RUNNING) }, IN_TAB, { show: true, stop: true }],
  ["watch", "in a tab", { repo: "/code/api", watch: { running: RUNNING } }, IN_TAB, { show: true, stop: true }],
];
for (const [file, where, seen, more, buttons] of STOPS) {
  test(`one click on Stop interrupts a ${file} that runs ${where}, and Show is there only for a tab`, async () => {
    const { draw, shows, click, asked } = await section(file, seen, more);
    assert.deepEqual(shows(), ["Running", buttons]);
    if ("show" in buttons) {
      click("show");
      assert.deepEqual(asked("tab.select"), [{ id: "t1" }]);
    }

    const before = draw();
    const { spawned } = click("stop", before);
    click("stop", before); // It can come before the button is drawn as dimmed.
    assert.deepEqual(world.asked, [["node", ["/home/herdr/mods/hive/stop.ts", "7"]]]);
    assert.deepEqual(shows(), ["Running", { ...buttons, stop: false }]);
    world.reads.shift()({ code: 1, stdout: "", stderr: "Couldn't stop it: no" });
    await Promise.all(spawned);
    assert.deepEqual(shows(), ["Running", buttons], "one that couldn't be interrupted can be tried again");
  });
}

for (const [where, more] of [["in a tab", IN_TAB], ["outside Herdr", ELSEWHERE]] as const) {
  test(`Stop in the Dispatcher tab interrupts a dispatcher that runs ${where} once, however often it is clicked, and says why when it couldn't`, async (t) => {
    const { draw, shows, click } = await page(t, { dispatcher: dispatcher(RUNNING) }, more);
    const before = draw();
    const { spawned } = click(before);
    click(before); // A second Ctrl-C would end it without waiting for its tests.
    assert.deepEqual(world.asked, [["node", ["/home/herdr/mods/hive/stop.ts", "7"]]]);
    assert.deepEqual(shows(), [["stopping…", "Stop"], false]);
    world.reads.shift()({ code: 1, stdout: "", stderr: "Couldn't stop it: no" });
    await Promise.all(spawned);
    assert.deepEqual(shows(), [[RUNS, "Stop", "Couldn't stop it: no"], true]);
  });
}

const ICONS = { watch: "mods/hive/eye.svg", dispatcher: "mods/hive/queue.svg" };
const WATCH_OFF = { repo: "/code/api", watch: { running: null, start: ["node", "cli.ts", "watch"] } };
/** Each row is a section, how what it is for stands, what the panel read, and the colour and the tip of its icon in the folded sidebar. */
const FOLDED: [file: "dispatcher" | "watch", how: string, seen: object, color: string, tip: string][] = [
  ["watch", "runs", { repo: "/code/api", watch: { running: RUNNING } }, "ansi2", "Watch: Running. api, since 14:02"],
  ["watch", "is off", WATCH_OFF, "dim", "Watch: Off. The pull requests of api wait until it runs."],
  ["watch", "hasn't been looked at", {}, "dim", "Watch: Looking…. "],
  ["watch", "can't be read", { repo: "/code/api", watch: null, problem: "Error: broken", away: false }, "ansi1", "Watch: Unknown. Error: broken"],
  ["watch", "has no repo", { repo: null, watch: null }, "dim", "Watch: No repo. Open a terminal in a repo to watch it."],
  ["watch", "is in a space on another computer", { ...UNREAD, away: true }, "dim", "Watch: Unknown. this space is on another computer"],
  ["dispatcher", "runs", { dispatcher: dispatcher(RUNNING) }, "ansi2", "Dispatcher: Running. Since 14:02"],
  ["dispatcher", "is off", { dispatcher: dispatcher(null) }, "dim", "Dispatcher: Off. hive test runs the tests at once on this Mac until it runs."],
  ["dispatcher", "hasn't been looked at", {}, "dim", "Dispatcher: Looking…. "],
  ["dispatcher", "can't be read from a space on another computer", { ...UNREAD, away: true, dispatcher: { problem: "Error: broken" } }, "ansi1", "Dispatcher: Unknown. Error: broken"],
];
for (const [file, how, seen, color, tip] of FOLDED) {
  test(`in the folded sidebar, a ${file} that ${how} is an icon of its own, with the colour ${color} and a tip that says so`, async () => {
    const { icon } = await section(file, seen, IN_TAB);
    assert.deepEqual(icon(), [ICONS[file], color, tip]);
    assert.ok(existsSync(new URL(`../herdr/${ICONS[file]}`, import.meta.url)));
  });
}

for (const [file, seen, tip] of [
  ["watch", WATCH_OFF, "Watch: Starting…. The pull requests of api wait until it runs."],
  ["dispatcher", { dispatcher: dispatcher(null) }, "Dispatcher: Starting…. hive test runs the tests at once on this Mac until it runs."],
] as const) {
  test(`in the folded sidebar, the icon of a ${file} that was just started is yellow`, async () => {
    const { icon, click } = await section(file, seen);
    click("start");
    assert.deepEqual(icon(), [ICONS[file], "ansi3", tip]);
  });
}

const FAILS = { code: 1, stdout: "", stderr: "Error: broken\n" };
const FOUND = { code: 0, stdout: JSON.stringify({ repo: null, cards: [], watch: null, dispatcher: dispatcher(RUNNING), version: "1.2.3" }), stderr: "" };
/** Each row is the space you are in, how each read of it ends, the folders that each is given, what the panel then says of the cards, and the dispatcher. */
const READS: [what: string, space: object, ends: object[], folders: string[][], problem: string | undefined, found: object][] = [
  ["in a space with no repo", { ...HERE, folder: "/home" }, [FOUND], [["/home"]], undefined, dispatcher(RUNNING)],
  ["in a space on another computer", { ...AWAY, folder: "/home" }, [FOUND], [[]], "this space is on another computer", dispatcher(RUNNING)],
  ["in a repo whose cards can't be read", { ...HERE, folder: "/code/api" }, [FAILS, FOUND], [["/code/api"], []], "Error: broken", dispatcher(RUNNING)],
  ["where nothing can be read", { ...AWAY, folder: "/home" }, [FAILS], [[]], "this space is on another computer", { problem: "Error: broken" }],
];
for (const [what, space, ends, folders, problem, found] of READS) {
  test(`the panel reads the dispatcher ${what}`, async () => {
    newWorld({ spaces: [space] });
    fakeHerdr();
    const Hive = (await import("../herdr/mods/hive/main.js")).default;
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
    assert.deepEqual(seen.dispatcher, found);
  });
}
