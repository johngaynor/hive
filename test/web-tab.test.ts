import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { THEME, context, fakeHerdr, newWorld, read, world } from "./fake-herdr.ts";

const stack = (active: string) => ({ id: "right-body", active, children: [] });
const says = (data: object) => ({ code: 0, stdout: JSON.stringify(data), stderr: "" });
const START = ["node", "/code/hive/src/cli.ts", "web"];
const OFF = ["Web", "off, so the page for your phone isn't up", "Start"];
/** Since when the hive web that the tests have runs, 14:02 today, and the row's words while it runs on that port. */
const SINCE = new Date(new Date().setHours(14, 2, 0, 0)).getTime();
const RUNS = { pid: 7, since: SINCE, start: START };
const running = (port = 4484) => ["Web", `running on port ${port} since 14:02`, "Stop"];
const LOOKING = ["Web", "Looking…"];
const off = () => says({ state: "off", start: START });

/** What web.ts prints of a hive web that answers on that port with one row, which has these words. */
const on = (text = "On for 4m", port = 4484, at = Date.now(), runs: object = RUNS) => says({ state: "on", port, ...runs, at, page: { note: "Last read at 14:05:10", sections: [{ heading: "Dispatcher", rows: [{ box: false, lines: [[{ text, stands: "on" }]] }] }] } });
/** All that the view says then. */
const phone = (text = "On for 4m", port = 4484) => [...running(port), `http://127.0.0.1:${port}`, "Open in browser", "hive", "Last read at 14:05:10", "Dispatcher", text];

/** The spaces of each test: the one you are in, on this computer or on another one. */
const HERE = { id: "s1", name: "api", active: true, tabs: [{ id: "t1", active: true }] };
const AWAY = { id: "s2", name: "mini", active: true, machine: "mini", tabs: [{ id: "t1", active: true }] };
/** What the panel last read of the repo you are in. */
const IN_REPO = { repo: "/code/api" };

/** The Web view, as it is when Herdr starts, with `active` over the side that the terminals are on, and `more` what differs in Herdr. `draw` gives what is on it, `tick` is its timer, and `answer` ends the read that began first. */
async function tab(active = "web", more: object = {}) {
  fakeHerdr();
  newWorld({ layout: stack(active), tabs: [{ id: "t1", active: true }], kept: { "hive-seen": IN_REPO }, ...more });
  const { WebView }: any = await import("../herdr/mods/hive/web.js"); // TypeScript takes it for web.ts, which is beside it.
  const start = context();
  const view = new WebView(start);
  const draw = () => read(view.draw(THEME, false, 800, 600, context()));
  return {
    draw,
    words: () => draw().texts.map(({ text }) => text),
    /** All that the view says, and whether its button can be pressed, or null when it has none. */
    shows: () => {
      const { texts, ids } = draw();
      const button = ids.get("web-button");
      return [texts.map(({ text }) => text), button === undefined ? null : "click" in button];
    },
    /** A click on the button as it was `drawn`. */
    click: (drawn = draw()) => {
      const cx = context();
      drawn.ids.get("web-button").click({}, cx);
      cx.open = false;
      return cx;
    },
    timer: start.timers[0]!,
    tick: () => {
      const cx = context();
      start.timers[0]!.tick(cx);
      return cx;
    },
    answer: async (said: object) => {
      world.reads.shift()(said);
      await setImmediate();
    },
  };
}

/** Each row is how web.ts ended, all that the view says then, and whether its button can be pressed, or null when it has none. */
const SAYS: [what: string, said: object, words: string[], can: boolean | null][] = [
  ["hive web answers", on(), phone(), true],
  ["hive web answers on another port", on("Off", 5001), phone("Off", 5001), true],
  [
    "hive web is of an older hive",
    says({ state: "older", port: 5001, ...RUNS }),
    [...running(5001), "http://127.0.0.1:5001", "Open in browser", "This hive web is of an older hive, so it can't say what its page shows. It starts again by itself once you update the checkout of hive that it runs from."],
    true,
  ],
  ["hive web doesn't run", off(), OFF, true],
  [
    "hive web doesn't answer",
    says({ state: "silent", port: 5001, ...RUNS, why: "it gave no answer in 15 seconds" }),
    [
      ...running(5001),
      "hive web runs on port 5001, but doesn't answer: it gave no answer in 15 seconds",
      "To start it again, run this in a terminal, in a checkout of the repo to show. One that starts at login needs only the first line, and is back about 10 seconds after it.",
      "```sh\nkill -9 7\nhive web\n```",
    ],
    true,
  ],
  ["that can't be told", { code: 1, stdout: "", stderr: "node:fs:1\n\nError: EACCES: permission denied, scandir '.hive'\n    at readdir" }, ["Web", "unknown", "Couldn't tell whether hive web runs: EACCES: permission denied, scandir '.hive'"], null],
];
for (const [what, said, words, can] of SAYS) {
  test(`the Web view says so when ${what}`, async () => {
    const { shows, answer } = await tab();
    assert.deepEqual(shows(), [LOOKING, null]);
    await answer(said);
    assert.deepEqual(shows(), [words, can]);
  });
}

test("what the Web view can't tell, it says in red", async () => {
  const { draw, answer } = await tab();
  draw();
  await answer({ code: 1, stdout: "", stderr: "Error: broken" });
  assert.equal(draw().texts.at(-1)!.color, "ansi1");
});

test("Start in the Web view runs hive web in one new tab in the repo you are in, and can be pressed again if none came to run", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const { draw, shows, click, answer } = await tab("web", { spaces: [{ ...HERE, active: false, id: "s0" }, HERE] });
  draw();
  await answer(off());
  assert.deepEqual(shows(), [OFF, true]);
  assert.equal(draw().ids.get("web-button").tip, "Run hive web in a tab of its own");
  const before = draw();
  const { timers } = click(before);
  click(before); // It can come before the button is drawn as dimmed.
  assert.deepEqual(world.runs, [["tab.new", { name: "hive web", space: "s1", folder: "/code/api", argv: START, focus: false }]]);
  assert.deepEqual(shows(), [["Web", "starting…", "Start"], false]);

  t.mock.timers.setTime(Date.now() + timers[0].ms);
  const later = context();
  timers[0].tick(later);
  assert.equal(later.notified, 1);
  assert.deepEqual(shows(), [OFF, true]);
});

/** Each row is where Start can't run hive web: what the panel read, and the spaces there are. */
const CANT: [where: string, seen: object, spaces: object[]][] = [
  ["in a space with no repo", { repo: null }, [HERE]],
  ["in a space on another computer", { repo: null, cards: [], watch: null, problem: "this space is on another computer", away: true }, [AWAY]],
  ["in a space on another computer, though the panel still has the repo of the one before", IN_REPO, [AWAY]],
  ["before the panel has read the space", {}, [HERE]],
];
for (const [where, seen, spaces] of CANT) {
  test(`Start in the Web view is dimmed ${where}, and says why`, async () => {
    const { draw, shows, answer } = await tab("web", { spaces, kept: { "hive-seen": seen } });
    draw();
    await answer(off());
    assert.deepEqual(shows(), [[...OFF, "Open a terminal in a repo on this computer to start it with that repo's cards."], false]);
  });
}

/** A terminal in a Herdr tab that runs the process 7, or one of another computer, which is another process there. */
const IN_TAB = { panes: [{ tab: "t1", terminal: "a1" }], terminals: [{ address: "a1", foreground: { pid: 7 } }] };
const ELSEWHERE = { panes: [{ tab: "t1", terminal: "mini/a1" }], terminals: [{ address: "mini/a1", foreground: { pid: 7 } }] };
for (const [where, more] of [["in a tab", IN_TAB], ["outside Herdr", ELSEWHERE]] as const) {
  test(`Stop in the Web view interrupts a hive web that runs ${where} once, however often it is clicked, says why when it couldn't, and after 20 seconds that it hasn't stopped`, async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
    const { draw, shows, click, answer } = await tab("web", more);
    draw();
    await answer(on());
    assert.equal(draw().ids.get("web-button").tip, "Interrupt it, as Ctrl-C does");
    const stopped = () => world.asked.filter(([, [file]]: any[]) => file.endsWith("/stop.ts")).map(([file, args]: any[]) => [file, args]);

    const before = draw();
    const { spawned } = click(before);
    click(before); // A second Ctrl-C would end it without waiting for its answers.
    assert.deepEqual(stopped(), [["node", ["/home/herdr/mods/hive/stop.ts", "7"]]]);
    assert.deepEqual(shows(), [["Web", "stopping…", "Stop", ...phone().slice(3)], false]);
    world.reads.at(-1)({ code: 1, stdout: "", stderr: "Couldn't stop it: no" });
    world.reads.pop();
    await Promise.all(spawned);
    assert.deepEqual(shows(), [[...running(), "Couldn't stop it: no", ...phone().slice(3)], true]);
    assert.equal(draw().texts[3]!.color, "ansi1");

    const again = click();
    assert.equal(stopped().length, 2);
    world.reads.at(-1)({ code: 0, stdout: "", stderr: "" });
    world.reads.pop();
    await Promise.all(again.spawned);
    assert.deepEqual(shows(), [["Web", "stopping…", "Stop", ...phone().slice(3)], false]);
    assert.equal(again.timers[0].ms, 20_000);
    t.mock.timers.setTime(Date.now() + 20_000);
    assert.deepEqual(shows(), [[...running(), "It hasn't stopped yet. Stop again ends it at once, without waiting for its answers.", ...phone().slice(3)], true]);
  });
}

test("a hive web that runs again under another pid after a Stop, as one that launchd started may, shows as running with Stop at once", async () => {
  const { draw, shows, click, tick, answer } = await tab();
  draw();
  await answer(on());
  click();
  assert.deepEqual(shows()[1], false);
  world.reads.at(-1)({ code: 0, stdout: "", stderr: "" }); // The stop.
  world.reads.pop();
  await setImmediate();
  tick();
  await answer(on("On for 4m", 4484, Date.now(), { ...RUNS, pid: 8, since: SINCE + 60_000 }));
  assert.deepEqual(shows(), [["Web", "running on port 4484 since 14:03", "Stop", ...phone().slice(3)], true]);
});

test("Open in browser opens the address that the Web view has", async () => {
  const { draw, answer } = await tab();
  draw();
  await answer(on("On for 4m", 5001));
  const opened: string[] = [];
  draw().ids.get("web-open").click({}, { open_url: (url: string) => opened.push(url) });
  assert.deepEqual(opened, ["http://127.0.0.1:5001"]);
});

test("the Web view reads as it is opened and then every 5 seconds, but not while another shows or the window is hidden, and follows a start, a change and a stop", async () => {
  const { words, timer, tick, answer } = await tab("work");
  assert.equal(timer.ms, 5000);
  words();
  tick();
  assert.equal(world.asked.length, 0, "the terminals show");
  world.layout = stack("web");
  words();
  const [[file, args, { timeout }]] = world.asked;
  assert.deepEqual([file, args], ["node", ["/home/herdr/mods/hive/web.ts"]]);
  assert.ok(timeout > 15_000, "the script can say that hive web gave no answer");
  tick();
  words();
  assert.equal(world.asked.length, 1, "it waits for the read that goes on");
  await answer(off());
  assert.deepEqual(words(), OFF);
  assert.equal(world.asked.length, 1, "it only draws again");
  const same = tick();
  await answer(off());
  assert.equal(same.later.notified, 0, "nothing has changed");

  for (const says of ["On for 4m", "Off"]) {
    const { later } = tick();
    await answer(on(says));
    assert.equal(later.notified, 1);
    assert.deepEqual(words(), phone(says));
  }
  tick();
  await answer(off());
  assert.deepEqual(words(), OFF);
  assert.ok(!words().includes("Dispatcher"), "the phone is gone");
  tick();
  await answer(on());
  assert.deepEqual(words(), phone());

  world.visible = false;
  assert.equal(tick().notified, 1, "what it said is put away");
  assert.equal(tick().notified, 0);
  assert.equal(world.asked.length, 6, "the window is hidden");
  world.visible = true;
  tick();
  assert.equal(world.asked.length, 7);
  assert.deepEqual(words(), LOOKING);
});

test("the Web view drops figures that are over 20 seconds old, as after the Mac slept or while a read hangs, and takes none that old", async (t) => {
  const start = SINCE + 60_000; // On the day that the row says it runs.
  t.mock.timers.enable({ apis: ["Date"], now: start });
  const { words, tick, answer } = await tab();
  words();
  await answer(on());
  t.mock.timers.setTime(start + 20_000);
  tick(); // This read hangs.
  assert.deepEqual(words(), phone());
  t.mock.timers.setTime(start + 20_001);
  assert.equal(tick().notified, 1);
  assert.deepEqual(words(), LOOKING);
  await answer(on("On for 4m", 4484, start));
  assert.deepEqual(words(), LOOKING);
  tick();
  await answer(on());
  assert.deepEqual(words(), phone());
});

test("the Web view forgets what it read once it doesn't show, and a read from before then neither counts nor holds up the next", async () => {
  const { words, tick, answer } = await tab();
  words();
  await answer(on());
  assert.deepEqual(words(), phone());
  tick();
  world.layout = stack("runs");
  words();
  world.layout = stack("web");
  assert.deepEqual(words(), LOOKING);
  assert.equal(world.reads.length, 2, "it reads at once, though the one from before goes on");
  await answer(on());
  assert.deepEqual(words(), LOOKING);
  tick();
  assert.equal(world.reads.length, 1, "the read from before didn't end this one");
  await answer(off());
  assert.deepEqual(words(), OFF);
});

test("going to another space leaves the Web view open", async () => {
  const { draw } = await tab();
  draw();
  Object.assign(world, { space: "s2", tabs: [{ id: "t2", active: true }] });
  draw();
  assert.deepEqual(world.runs, []);
});
