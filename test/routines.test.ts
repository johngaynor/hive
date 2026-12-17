import assert from "node:assert/strict";
import { test } from "node:test";
import { routineRows } from "../herdr/mods/hive/routines.js";
import { STOPS_MS } from "../herdr/mods/hive/watching.js";
import { THEME, context, fakeHerdr, newWorld, read, world } from "./fake-herdr.ts";

const NOW = new Date(2026, 0, 5, 18, 0).getTime();
const SINCE = new Date(2026, 0, 5, 14, 2).getTime();
const running = (more: object = {}) => ({ name: "flaky-tests", pid: 7, since: SINCE, ended: 4, waiting: 2, ...more });
const KEY = `7 ${SINCE}`;
const ONE = { routines: { running: [running()] } };
const WORDS = "since 14:02 · 4 runs ended · 2 wait";
const ago = (seconds: number) => NOW - seconds * 1000;

/** Each row is what the panel read, then of each row of the Dashboard's Routines its name, its words, whether Stop can be pressed, what is below and whether that is a fault, and last each Stop that was pressed. */
const ROWS: [what: string, at: object, rows: [name: string, words: string, can?: boolean, below?: string, fault?: boolean][], stops?: object][] = [
  ["a routine runs", { routines: { running: [running()] } }, [["flaky-tests", "since 14:02 · 4 runs ended · 2 wait"]]],
  ["one of its runs has ended and one waits", { routines: { running: [running({ ended: 1, waiting: 1 })] } }, [["flaky-tests", "since 14:02 · 1 run ended · 1 waits"]]],
  ["it has run no tests yet", { routines: { running: [running({ ended: 0, waiting: 0 })] } }, [["flaky-tests", "since 14:02 · 0 runs ended · 0 wait"]]],
  ["no one knows how many of its runs wait", { routines: { running: [running({ waiting: null })] } }, [["flaky-tests", "since 14:02 · 4 runs ended"]]],
  ["it has run since the day before", { routines: { running: [running({ since: SINCE - 24 * 3600_000 })] } }, [["flaky-tests", "since Jan 4 14:02 · 4 runs ended · 2 wait"]]],
  [
    "two run at once",
    { routines: { running: [running(), running({ pid: 8, ended: 0 })] } },
    [["flaky-tests", "since 14:02 · 4 runs ended · 2 wait"], ["flaky-tests", "since 14:02 · 0 runs ended · 2 wait"]],
  ],
  ["none runs", { routines: { running: [] } }, []],
  ["an older cards.ts read the repo", { repo: "/code/api", cards: [] }, []],
  ["nothing is read yet", {}, []],
  ["it was told to stop", ONE, [["flaky-tests", "stopping…", false]], { [KEY]: { at: ago(19) } }],
  ["it was told to stop a while ago", ONE, [["flaky-tests", WORDS, true, "It hasn't stopped yet. Stop interrupts it again."]], { [KEY]: { at: ago(20) } }],
  ["it couldn't be stopped", ONE, [["flaky-tests", WORDS, true, "Couldn't stop it: no", true]], { [KEY]: { at: ago(1), why: "Couldn't stop it: no" } }],
  ["an earlier one with its pid was told to stop", ONE, [["flaky-tests", WORDS]], { [`7 ${SINCE - 1}`]: { at: ago(1) } }],
];
for (const [what, at, rows, stops = {}] of ROWS) {
  test(`the Dashboard has ${rows.length === 0 ? "no row" : rows.map(([, words]) => `"${words}"`).join(" and ")} under Routines when ${what}`, () => {
    const found = routineRows(at, { starts: {}, stops }, NOW);
    assert.deepEqual(found.map(({ name, words, can, below, fault }: any) => [name, words, can, below, fault]), rows.map(([name, words, can = true, below = null, fault = false]) => [name, words, can, below, fault]));
    assert.equal(new Set(found.map(({ key }: { key: string }) => key)).size, rows.length, "each has a key of its own");
  });
}

test("Stop on a routine's row interrupts only that routine, once however often it is clicked, and says why in red when it couldn't", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  fakeHerdr();
  newWorld({ kept: { "hive-seen": { repo: "/code/api", cards: [], routines: { running: [running(), running({ pid: 8 })] } } } });
  const { Dashboard } = await import("../herdr/mods/hive/dashboard.js");
  const dashboard = new Dashboard(context());
  const draw = () => read((dashboard as any).draw(THEME));
  const [other, clicked] = [`routine-stop-${KEY}`, `routine-stop-8 ${SINCE}`];
  /** Whether the Stop of each of the two can be pressed. */
  const can = () => [other, clicked].map((id) => "click" in draw().ids.get(id));
  assert.deepEqual(can(), [true, true]);

  const before = draw();
  const cxs = [context(), context()];
  for (const cx of cxs) {
    before.ids.get(clicked).click({}, cx); // The second can come before the button is drawn as dimmed.
    cx.open = false;
  }
  assert.deepEqual(world.asked, [["node", ["/home/herdr/mods/hive/stop.ts", "8"]]]);
  assert.deepEqual(can(), [true, false]);
  assert.deepEqual(cxs.map(({ timers }) => timers.map(({ ms }: { ms: number }) => ms)), [[STOPS_MS], []], "it is drawn again once Stop can be pressed again");

  world.reads.shift()({ code: 1, stdout: "", stderr: "Couldn't stop it: no" });
  await Promise.all(cxs.flatMap(({ spawned }) => spawned));
  assert.deepEqual(can(), [true, true]);
  assert.deepEqual(draw().texts.filter(({ text }) => text.startsWith("Couldn't")), [{ text: "Couldn't stop it: no", color: "ansi1" }]);
});
