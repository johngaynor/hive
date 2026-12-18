import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { THEME, context, fakeHerdr, newWorld, read, world } from "./fake-herdr.ts";

const stack = (active: string) => ({ id: "right-body", active, children: [] });
const says = (data: object) => ({ code: 0, stdout: JSON.stringify(data), stderr: "" });
const OFF = "hive web doesn't run on this computer, so the page for your phone isn't up.";

/** What web.ts prints of a hive web that answers on that port with one row, which has these words. */
const on = (text = "On for 4m", port = 4484, at = Date.now()) => says({ state: "on", port, at, page: { note: "Last read at 14:05:10", sections: [{ heading: "Dispatcher", rows: [{ box: false, lines: [[{ text, stands: "on" }]] }] }] } });
/** All that the tab says then. */
const phone = (text = "On for 4m", port = 4484) => [`http://127.0.0.1:${port}`, "Open in browser", "hive", "Last read at 14:05:10", "Dispatcher", text];

/** The Web tab, as it is when Herdr starts, with `active` over the side that the terminals are on. `draw` gives what is on it, `tick` is its timer, and `answer` ends the read that began first. */
async function tab(active = "web") {
  fakeHerdr();
  newWorld({ layout: stack(active), tabs: [{ id: "t1", active: true }] });
  const { WebView }: any = await import("../herdr/mods/hive/web.js"); // TypeScript takes it for web.ts, which is beside it.
  const start = context();
  const view = new WebView(start);
  const draw = () => read(view.draw(THEME, false, 800, 600, context()));
  return {
    draw,
    words: () => draw().texts.map(({ text }) => text),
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

/** Each row is how web.ts ended, and all that the tab says then. */
const SAYS: [what: string, said: object, words: string[]][] = [
  ["hive web answers", on(), phone()],
  ["hive web answers on another port", on("Off", 5001), phone("Off", 5001)],
  [
    "hive web is of an older hive",
    says({ state: "older", port: 5001 }),
    ["http://127.0.0.1:5001", "Open in browser", "This hive web is of an older hive, so it can't say what its page shows. It starts again by itself once you update the checkout of hive that it runs from."],
  ],
  ["hive web doesn't run", says({ state: "off" }), [OFF, "To start it, run this in a terminal, in a checkout of the repo to show:", "```sh\nhive web\n```"]],
  [
    "hive web doesn't answer",
    says({ state: "silent", port: 5001, pid: 7, why: "it gave no answer in 15 seconds" }),
    [
      "hive web runs on port 5001, but doesn't answer: it gave no answer in 15 seconds",
      "To start it again, run this in a terminal, in a checkout of the repo to show. One that starts at login needs only the first line, and is back about 10 seconds after it.",
      "```sh\nkill -9 7\nhive web\n```",
    ],
  ],
  ["that can't be told", { code: 1, stdout: "", stderr: "node:fs:1\n\nError: EACCES: permission denied, scandir '.hive'\n    at readdir" }, ["Couldn't tell whether hive web runs: EACCES: permission denied, scandir '.hive'"]],
];
for (const [what, said, words] of SAYS) {
  test(`the Web tab says so when ${what}`, async () => {
    const { words: shown, answer } = await tab();
    assert.deepEqual(shown(), ["Looking…"]);
    await answer(said);
    assert.deepEqual(shown(), words);
  });
}

test("Open in browser opens the address that the Web tab has", async () => {
  const { draw, answer } = await tab();
  draw();
  await answer(on("On for 4m", 5001));
  const opened: string[] = [];
  draw().ids.get("web-open").click({}, { open_url: (url: string) => opened.push(url) });
  assert.deepEqual(opened, ["http://127.0.0.1:5001"]);
});

test("the Web tab reads as it is opened and then every 5 seconds, but not while another shows or the window is hidden, and follows a start, a change and a stop", async () => {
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
  await answer(says({ state: "off" }));
  assert.equal(words()[0], OFF);
  assert.equal(world.asked.length, 1, "it only draws again");
  const same = tick();
  await answer(says({ state: "off" }));
  assert.equal(same.later.notified, 0, "nothing has changed");

  for (const says of ["On for 4m", "Off"]) {
    const { later } = tick();
    await answer(on(says));
    assert.equal(later.notified, 1);
    assert.deepEqual(words(), phone(says));
  }
  tick();
  await answer(says({ state: "off" }));
  assert.equal(words()[0], OFF);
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
  assert.deepEqual(words(), ["Looking…"]);
});

test("the Web tab drops figures that are over 20 seconds old, as after the Mac slept or while a read hangs, and takes none that old", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
  const { words, tick, answer } = await tab();
  words();
  await answer(on());
  t.mock.timers.setTime(1_020_000);
  tick(); // This read hangs.
  assert.deepEqual(words(), phone());
  t.mock.timers.setTime(1_020_001);
  assert.equal(tick().notified, 1);
  assert.deepEqual(words(), ["Looking…"]);
  await answer(on("On for 4m", 4484, 1_000_000));
  assert.deepEqual(words(), ["Looking…"]);
  tick();
  await answer(on());
  assert.deepEqual(words(), phone());
});

test("the Web tab forgets what it read once it doesn't show, and a read from before then neither counts nor holds up the next", async () => {
  const { words, tick, answer } = await tab();
  words();
  await answer(on());
  assert.deepEqual(words(), phone());
  tick();
  world.layout = stack("runs");
  words();
  world.layout = stack("web");
  assert.deepEqual(words(), ["Looking…"]);
  assert.equal(world.reads.length, 2, "it reads at once, though the one from before goes on");
  await answer(on());
  assert.deepEqual(words(), ["Looking…"]);
  tick();
  assert.equal(world.reads.length, 1, "the read from before didn't end this one");
  await answer(says({ state: "off" }));
  assert.equal(words()[0], OFF);
});

test("going to another space leaves the Web tab open", async () => {
  const { draw } = await tab();
  draw();
  Object.assign(world, { space: "s2", tabs: [{ id: "t2", active: true }] });
  draw();
  assert.deepEqual(world.runs, []);
});
