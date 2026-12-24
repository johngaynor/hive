// Starts hive: none
// The tile Test runs of the layout hive-v3, drawn from what tests.ts prints, and the
// X on its rows, with what cancel-run.ts prints, which a click on one runs. What it
// reads beside the bar is in bar.test.ts.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { promisify } from "node:util";
import { fakeDispatcher } from "../fake-dispatcher.ts";
import { THEME, context, fakeHerdr, newWorld, read as drawn, world } from "../fake-herdr.ts";

const V3 = JSON.parse(readFileSync(path.join(import.meta.dirname, "../..", "herdr/layouts/hive-v3.json"), "utf8"));
const NOW = new Date(2026, 0, 5, 18, 0).getTime();
/** The width of the artboard, and one of a small window, where Test balance leaves little. */
const WIDE = 640;
const NARROW = 200;
/** Each width, and on how many lines a run is then: on one from 600 on. */
const WIDTHS: [width: number, lines: 1 | 2][] = [[WIDE, 1], [600, 1], [599, 2], [NARROW, 2]];

const row = (name: string, state: string, more: object = {}) => ({ name, state, text: state, more: null, since: null, tests: null, ...more });
const busy = (name: string, text: string, more: object = {}) => row(name, "busy", { text, since: NOW - 35_000, tests: { ended: 11, failed: 0, all: 93 }, ...more });

/** The props that the layout gives the block `id`. */
function propsOf(node: any, id: string): any {
  return node.id === id ? node.content.props : (node.children ?? []).map((kid: any) => propsOf(kid, id)).find(Boolean);
}

/** The tile, as the layout has Herdr make it, once tests.ts has ended with `said`, or before that with null. `draw` gives what it draws at a width, and `timers` are those that it started. */
async function tile(t: TestContext, said: object | null) {
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  fakeHerdr();
  newWorld({ layout: V3, props: propsOf(V3, "v3-runs-tile") });
  (globalThis as any).window = { paint_path: (shape: any, color: string) => ({ size_full: () => ({ kids: [], elementId: "stripes", color, through: shape.through }) }) }; // Herdr's own.
  const Hive = (await import("../../herdr/mods/hive/main.js")).default;
  const view: any = new Hive();
  const start = context();
  view.init({}, start);
  if (said !== null) world.reads[0](said);
  await new Promise(setImmediate);
  return {
    timers: start.timers,
    draw(width: number) {
      view.width = width;
      return drawn(view.render(context()));
    },
  };
}
const says = (line: object) => ({ code: 0, stdout: JSON.stringify({ name: null, dispatcher: true, waiting: 0, ...line }), stderr: "" });
const said = (found: { texts: { text: string; color?: string }[] }) => found.texts.map(({ text, color }) => `${text}:${color}`);
/** The elements of the rows, the first first. */
const rowsOf = (ids: Map<string, any>) => [...ids.keys()].filter((id) => /^run-\d+$/.test(id)).map((id) => ids.get(id));
/** The lines of a run's row: the row itself while it has the height of one line, or else what is in it. */
const linesOf = (run: any): any[] => ("high" in run ? [run] : run.kids);
const HEAD = (running: number, machines: number, waiting: number, idle: number) => ["Test runs:foreground", `${running}:accent`, `/${machines}:dim`, "running / machines:muted", `${waiting}:blocked`, "in the queue:muted", `${idle}:foreground`, "idle:muted"];

test("the Test runs tile has the figures of the machines that can run tests, a row for each busy one in the order of tests.ts, and how many runs wait", async (t) => {
  const rows = [
    row("this Mac", "idle"),
    busy("you@mini-2", "b-card · build", { shard: "1/2" }),
    row("mini-3", "unreachable", { more: "can't run the tests: it has gone" }),
    busy("mini-1", "a-card · review"),
    row("mini-4", "off", { more: "switched off for test runs" }),
    row("mini-5", "idle"),
    busy("mini-6", "c-card · pr"),
  ];
  const found = (await tile(t, says({ waiting: 9, rows }))).draw(WIDE);
  assert.deepEqual(said(drawn(found.ids.get("runs-head"))), HEAD(3, 5, 9, 2));
  assert.deepEqual(found.ids.get("runs-head").kids.flatMap(({ kids: [figure] }: any) => figure?.textSize ?? []), [18, 18, 18], "the size of its figures");
  assert.deepEqual(rowsOf(found.ids).map((each) => drawn(each).texts[0]!.text), ["b-card · build", "a-card · review", "c-card · pr"]);
  const texts = found.texts.map(({ text }) => text);
  assert.equal(texts.at(-1), "9 waiting", "under the rows");
  for (const gone of ["mini-3", "mini-4", "mini-5", "No tests are running."]) assert.ok(!texts.includes(gone), gone);
  assert.deepEqual([found.ids.get("tile").edge, found.ids.get("tile").corner], ["border", 8], "the frame of the other tiles");
});

const LONG = "a-card-with-a-name-that-is-much-too-long-for-the-column · build";
/** Each row is what differs in the run, and then its shard, how many failed, its count, its time, and its bar: its width, or stripes. */
const RUNS: [what: string, more: object, shard: string | null, failed: string | null, count: string, time: string, bar: string][] = [
  ["with a known number of tests", {}, null, null, "11/93", "0m 35s", `${(100 * 11) / 93}%`],
  ["of a shard", { shard: "1/2" }, "1/2", null, "11/93", "0m 35s", `${(100 * 11) / 93}%`],
  ["of no shard, as the dispatcher says it", { shard: "", areas: ["herdr"] }, null, null, "11/93", "0m 35s", `${(100 * 11) / 93}%`],
  ["with failed tests", { shard: "2/2", tests: { ended: 40, failed: 3, all: 80 } }, "2/2", "3 failed", "40/80", "0m 35s", "50%"],
  ["with no known number of tests", { tests: { ended: 87, failed: 1, all: null } }, null, "1 failed", "87", "0m 35s", "stripes"],
  ["with no counts", { tests: null }, null, null, "", "0m 35s", "stripes"],
  ["with no tests", { tests: { ended: 0, failed: 0, all: 0 } }, null, null, "0/0", "0m 35s", "0%"],
  ["that began at an unknown time", { since: null }, null, null, "11/93", "", `${(100 * 11) / 93}%`],
  ["that has run for minutes", { since: NOW - 308_000 }, null, null, "11/93", "5m 08s", `${(100 * 11) / 93}%`],
  ["that has run for over an hour", { since: NOW - 3_900_000 }, null, null, "11/93", "1h 05m", `${(100 * 11) / 93}%`],
];
for (const [what, more, shard, failed, count, time, bar] of RUNS) {
  test(`the row of a run ${what} has all that is known of it, on one line in a wide tile and on two that wrap in a narrow one, and in tooltips its whole text, its shard and its machine's whole name`, async (t) => {
    const { draw } = await tile(t, says({ rows: [busy("you@mini-1", LONG, more)] }));
    const [runs, its, fails] = [`${LONG}:foreground`, shard === null ? [] : [`${shard}:muted`], failed === null ? [] : [`${failed}:ansi1`]];
    const [name, counts, lasts] = ["mini-1:muted", `${count}:muted`, `${time}:foreground`];
    for (const [width, lines] of WIDTHS) {
      const { ids } = draw(width);
      const all = linesOf(rowsOf(ids)[0]);
      assert.deepEqual(all.map((line) => said(drawn(line))), lines === 1 ? [[runs, ...its, name, ...fails, counts, lasts]] : [[runs, ...its, ...fails, lasts], [name, counts]], `at ${width}`);
      assert.ok(drawn(all.at(-1)).ids.has("run-0-bar"), "the bar is on the last line");
      if (lines === 2) assert.deepEqual(all.map(({ wraps }) => wraps), [true, true]);
      assert.deepEqual([ids.get("run-0-text").cut, ids.get("run-0-text").tip], [true, LONG]);
      assert.equal(ids.get("run-0-name").tip, "you@mini-1");
      assert.equal(ids.get("run-0-shard")?.tip, shard === null ? undefined : `Shard ${shard.replace("/", " of ")}`);
      const inBar = drawn(ids.get("run-0-bar"));
      if (bar === "stripes") assert.equal(inBar.ids.get("stripes").color, "accent");
      else assert.deepEqual([inBar.ids.has("stripes"), ids.get("run-0-bar").kids[0].kids[0].wide, ids.get("run-0-bar").kids[0].kids[0].fill], [false, bar, "accent"]);
    }
  });
}

/** Each row is what tests.ts said, or null before it has, and what the tile then says. What it says in red is a problem, which is cut to one line. */
const EMPTY: [what: string, line: object | null, words: string[]][] = [
  ["no run and none waiting", says({ rows: [row("this Mac", "idle"), row("mini-1", "off")] }), [...HEAD(0, 1, 0, 1), "No tests are running.:muted"]],
  ["no run and some waiting", says({ waiting: 2, rows: [row("mini-1", "unreachable")] }), [...HEAD(0, 0, 2, 0), "No tests are running.:muted", "2 waiting:blocked"]],
  ["nothing read yet", null, ["Test runs:foreground", "Looking…:muted"]],
  ["a dispatcher that can't say", { code: 0, stdout: JSON.stringify({ name: null, problem: "The dispatcher gave no answer." }), stderr: "" }, ["Test runs:foreground", "The dispatcher gave no answer.:ansi1"]],
  ["a read that failed", { code: 1, stdout: "", stderr: "file:///x\nError: it broke\n" }, ["Test runs:foreground", "Error: it broke:ansi1"]],
];
for (const [what, line, words] of EMPTY) {
  test(`with ${what}, the Test runs tile says so under its title`, async (t) => {
    const found = (await tile(t, line)).draw(WIDE);
    assert.deepEqual(said(found), words);
    assert.equal(found.ids.get("runs-problem")?.tip, words.find((each) => each.endsWith(":ansi1"))?.replace(":ansi1", ""), "all of the problem is in its tooltip");
  });
}

/** What the tile's read shares with the other parts of Herdr. TypeScript takes the file for tests.ts, which is beside it. */
const shared = async (): Promise<any> => import("../../herdr/mods/hive/tests.js");

test("the machines, one that is switched off among them, how many runs wait and whether a dispatcher runs are shared with the other parts of Herdr, and the same again shares nothing again", async (t) => {
  await tile(t, null);
  const { machines, waiting, standing, readTests } = await shared();
  const read = async (line: object) => {
    const ends = readTests();
    world.reads.at(-1)(line);
    await ends;
  };
  const line = says({
    waiting: 1,
    rows: [busy("this Mac", "a-card · build", { isRented: false }), row("you@mini", "unreachable", { isRented: true }), row("mini-5", "off", { isOff: true, tier: 1 })],
  });
  await read(line);
  assert.deepEqual(machines().map(({ name, state, isRented, isOff, tier }: any) => [name, state, isRented, isOff, tier]), [["this Mac", "busy", false, undefined, undefined], ["you@mini", "unreachable", true, undefined, undefined], ["mini-5", "off", undefined, true, 1]]);
  assert.ok(!("isRented" in machines()[2]), "a dispatcher of an older hive doesn't say which are rented");
  assert.deepEqual([waiting(), standing()], [1, { dispatcher: true }]);

  const before = world.sets.length;
  await read(line);
  assert.deepEqual(world.sets.slice(before), [], "since that would draw all of Herdr again");

  await read({ code: 0, stdout: JSON.stringify({ problem: "The dispatcher gave no answer in 5 seconds." }), stderr: "" });
  assert.deepEqual([machines(), waiting(), standing()], [[], 0, { problem: "The dispatcher gave no answer in 5 seconds." }], "none waits while the dispatcher can't say");
});

test("a look that failed as a whole leaves the name that this computer has, which bar.test.ts has the other looks change", async (t) => {
  await tile(t, null);
  const { hereName, readTests } = await shared();
  for (const ended of [{ code: 0, stdout: JSON.stringify({ name: "studio", dispatcher: false, waiting: 0, rows: [row("studio", "idle")] }), stderr: "" }, { code: 1, stdout: "", stderr: "" }]) {
    const ends = readTests();
    world.reads.at(-1)(ended);
    await ends;
    assert.equal(hereName(), "studio");
  }
});

/** What the tooltip of a part says for one run, and for more. */
const PINS_ONE = (machine: string) => `test-on in hive.yaml pins this run to ${machine}, so no other machine takes it.`;
const PINS_MORE = (machine: string) => `test-on in hive.yaml pins these runs to ${machine}, so no other machine takes them.`;

/** Each row is what waits, how many runs that is in all, how many of them wait for each machine, which a dispatcher of an older hive doesn't say, and the line under the rows, with the tooltip of each part for a machine. */
const WAITING: [what: string, waiting: number, waitingFor: { name: string; runs: number }[] | undefined, line: string, tips: string[]][] = [
  ["one pinned run alone", 1, [{ name: "this Mac", runs: 1 }], "1 waiting for this Mac", [PINS_ONE("this Mac")]],
  ["a pinned run and three that aren't", 4, [{ name: "this Mac", runs: 1 }], "3 waiting · 1 waiting for this Mac", [PINS_ONE("this Mac")]],
  ["runs pinned to two machines", 3, [{ name: "mini-1", runs: 1 }, { name: "studio", runs: 1 }], "1 waiting · 1 waiting for mini-1 · 1 waiting for studio", [PINS_ONE("mini-1"), PINS_ONE("studio")]],
  ["two runs pinned to one machine", 2, [{ name: "studio", runs: 2 }], "2 waiting for studio", [PINS_MORE("studio")]],
  ["a run pinned to a machine with a user in front", 1, [{ name: "you@mini-1", runs: 1 }], "1 waiting for mini-1", [PINS_ONE("you@mini-1")]],
  ["no run that is known to be pinned, as with none or a dispatcher of an older hive,", 9, undefined, "9 waiting", []],
];
for (const [what, waiting, waitingFor, line, tips] of WAITING) {
  test(`with ${what} in the queue, the line under the rows of the Test runs tile says ${JSON.stringify(line)}`, async (t) => {
    const { draw } = await tile(t, says({ waiting, waitingFor, rows: [busy("this Mac", "a-card · build"), row("mini-1", "idle")] }));
    for (const width of [WIDE, NARROW]) {
      const { ids } = draw(width);
      const under = ids.get("runs-waiting");
      const { texts, ids: parts } = drawn(under);
      assert.equal(texts.map(({ text }) => text).join(" "), line);
      assert.equal(under.wraps, true, "so that every part shows in a narrow tile");
      assert.deepEqual([...parts].flatMap(([id, part]) => (/^runs-waiting-\d+$/.test(id) ? [part.tip] : [])), tips);
      assert.deepEqual(said(drawn(ids.get("runs-head"))), HEAD(1, 2, waiting, 1), "the figure at the top is of all of them");
    }
  });
}

test("the rows of the Test runs tile scroll, wide or narrow, and the head row and the line of the queue stay in place", async (t) => {
  const rows = Array.from({ length: 20 }, (_, i) => busy(`mini-${i}`, `card-${i} · build`));
  const { draw } = await tile(t, says({ waiting: 1, rows }));
  for (const [width, lines] of WIDTHS) {
    const { ids } = draw(width);
    const list = ids.get("runs-list");
    assert.deepEqual([list.scrollsY, list.padRight], [true, 8], "with room for the scrollbar, as the design has it");
    assert.ok(rowsOf(ids).every((run) => linesOf(run).length === lines), `each on ${lines} at ${width}`);
    assert.equal(rowsOf(drawn(list).ids).length, 20, "every row is in it");
    assert.ok(rowsOf(ids).every(({ fixed }) => fixed), "and none is squeezed");
    for (const id of ["runs-head", "runs-waiting"]) assert.deepEqual([ids.get(id).fixed, drawn(list).ids.has(id)], [true, false], id);
  }
});

/** How wide the X is, and the room that a row on one line keeps for one. */
const ROOM = 16;
/** Each row is the number of the run of each of two rows, or undefined for none, and how wide what each row ends in is on one line, or null for the time, which has no width of its own. */
const NUMBERED: [what: string, numbers: (number | undefined)[], ends: (number | null)[]][] = [
  ["each run has a number", [12, 13], [ROOM, ROOM]],
  ["only the first run has a number, so the other keeps the room for an X on one line", [12, undefined], [ROOM, ROOM]],
  ["no run has a number, as with a dispatcher of an older hive or none, so none keeps room", [undefined, undefined], [null, null]],
];
for (const [what, numbers, ends] of NUMBERED) {
  test(`the first line of a row of the Test runs tile ends in an X only when its run has a number: ${what}`, async (t) => {
    const { draw } = await tile(t, says({ rows: numbers.map((run, i) => busy(`mini-${i}`, `card-${i} · build`, run === undefined ? {} : { run })) }));
    for (const [width, lines] of WIDTHS) {
      const { ids } = draw(width);
      const all = rowsOf(ids).map(linesOf);
      assert.deepEqual(all.map(([first]) => said(drawn(first)).at(-1)), numbers.map((run) => (run === undefined ? "0m 35s:foreground" : "×:muted")), `at ${width}`);
      if (lines === 2) assert.ok(all.every(([, second]) => !said(drawn(second)).includes("×:muted")), "the second line has none");
      const last = all.map(([first]) => first.kids.at(-1));
      assert.deepEqual(last.map((end) => ("wide" in end ? end.wide : null)), lines === 1 ? ends : numbers.map((run) => (run === undefined ? null : ROOM)), `at ${width}`);
      numbers.forEach((run, i) => {
        const x = ids.get(`run-${i}-cancel`);
        assert.equal(x?.tip, run === undefined ? undefined : "Cancel this run");
        if (run !== undefined) assert.ok(!("textSize" in x) && !("textSize" in ids.get(`run-${i}-text`)), "it is as big as the row's text");
      });
    }
  });
}

/** How an X is drawn that takes a click, and one that is dimmed: its colour, its tooltip, whether it takes a click and has a hand over it, and its colour under the pointer, or null when that is no other. */
const LIT = ["muted", "Cancel this run", true, true, "foreground"];
const DIMMED = ["dim", "Cancel this run", false, false, null];

/** The tile once it has read those rows, with what a click on an X does and a read by its timer. */
async function cancelling(t: TestContext, rows: object[]) {
  const { draw, timers } = await tile(t, says({ rows }));
  const xOf = (i: number, width = WIDE) => draw(width).ids.get(`run-${i}-cancel`);
  /** Ends what was started last, once the test calls it. */
  const ending = () => {
    const end = world.reads.pop();
    return async (ended: unknown) => {
      end(ended);
      await new Promise(setImmediate);
    };
  };
  return {
    draw,
    xOf,
    /** How the X of each row is drawn, at each width. */
    looks: () => WIDTHS.map(([width]) => rowsOf(draw(width).ids).map((_, i) => {
      const x = xOf(i, width);
      return [x.color, x.tip, "click" in x, "pointer" in x, "hovered" in x ? x.hovered({ text_color: (color: string) => color }) : null];
    })),
    /** Clicks an X, as it was drawn then: a press on it, or on `pressed`, and the click that Herdr makes of that once it is let go on `x`. */
    click(x: any, pressed: any = x) {
      const cx = context();
      const before = world.asked.length;
      pressed.press({}, context());
      x.click({}, cx);
      cx.open = false; // The call has returned, as it does before cancel-run.ts ends.
      return { cx, ends: world.asked.length > before ? ending() : null };
    },
    /** Has the timer start a read. */
    read() {
      const cx = context();
      timers[0]!.tick(cx);
      cx.open = false;
      return { cx, ends: ending() };
    },
    /** What was run to cancel a run, each time. */
    cancels: () => world.asked.filter(([, [script]]: [string, string[]]) => !script!.endsWith("/tests.ts")),
  };
}
/** How cancel-run.ts is run for the run of that number. */
const cancelOf = (number: string) => ["node", ["/home/herdr/mods/hive/cancel-run.ts", number]];
/** The same looks at each width. */
const atEach = (...looks: unknown[]) => WIDTHS.map(() => looks);

test("a click on the X of a row cancels the run of that row alone, once, and the X is dimmed until a read no longer has the run, wherever its row then is, while that of another run takes a click", async (t) => {
  const [a, b] = [busy("mini-1", "a-card · build", { run: 12 }), busy("mini-2", "b-card · build", { run: 15 })];
  const it = await cancelling(t, [a, b]);
  assert.deepEqual(it.looks(), atEach(LIT, LIT));
  const before = it.xOf(0);
  const first = it.click(before);
  assert.equal(first.cx.notified, 1, "it is drawn anew");
  assert.deepEqual(it.cancels(), [cancelOf("12")]);
  assert.deepEqual(it.looks(), atEach(DIMMED, LIT));
  for (const i of [0, 1]) {
    const [x, cx] = [it.xOf(i), context()];
    x.press({}, cx);
    assert.deepEqual([x.pressButton, cx.stopped], ["left", true], "a press on it is kept from what is around it, dimmed or not");
  }
  assert.equal(it.click(before).ends, null, "a click that comes before the X is drawn anew");

  await it.read().ends(says({ rows: [a, b] }));
  assert.deepEqual(it.looks(), atEach(DIMMED, LIT), "a read that has the run while cancel-run.ts runs");
  await first.ends!({ code: 0, stdout: "Cancelled run 12, of a-card.\n", stderr: "" });
  assert.deepEqual(it.looks(), atEach(DIMMED, LIT), "the run was cancelled, and no read has said so yet");
  await it.read().ends(says({ rows: [b, a] }));
  assert.deepEqual(it.looks(), atEach(LIT, DIMMED), "the rows have moved");
  await it.read().ends({ code: 0, stdout: JSON.stringify({ name: null, problem: "The dispatcher gave no answer in 5 seconds." }), stderr: "" });
  await it.read().ends(says({ rows: [a, b] }));
  assert.deepEqual(it.looks(), atEach(DIMMED, LIT), "a read with no rows says nothing of the run");
  assert.equal(it.click(before).ends, null, "nor does a click on it do anything by then");

  const second = it.click(it.xOf(1));
  assert.deepEqual(it.cancels(), [cancelOf("12"), cancelOf("15")]);
  assert.deepEqual(it.looks(), atEach(DIMMED, DIMMED));
  const next = busy("mini-1", "c-card · build", { run: 16 });
  await it.read().ends(says({ rows: [next, b] }));
  assert.deepEqual(it.looks(), atEach(LIT, DIMMED), "the next run on the same machine");
  it.click(it.xOf(0));
  assert.deepEqual(it.cancels(), [cancelOf("12"), cancelOf("15"), cancelOf("16")], "while cancel-run.ts still runs for the run 15");
  await second.ends!({ code: 0, stdout: "Cancelled run 15, of b-card.\n", stderr: "" });
  assert.deepEqual(it.looks(), atEach(DIMMED, DIMMED));
});

test("a press on the X of a run cancels no other run that a read has put in that place by the time it is let go, and it cancels its own run also when the X was drawn anew meanwhile", async (t) => {
  const it = await cancelling(t, [busy("mini-1", "a-card · build", { run: 12 })]);
  const pressed = it.xOf(0);
  await it.read().ends(says({ rows: [busy("mini-1", "c-card · build", { run: 16 })] }));
  // Herdr goes by the id of what was pressed, which the X of the run 16 now has.
  assert.equal(it.click(it.xOf(0), pressed).ends, null);
  assert.deepEqual([it.cancels(), it.looks()], [[], atEach(LIT)]);

  const again = it.xOf(0);
  await it.read().ends(says({ rows: [busy("mini-1", "c-card · build", { run: 16, tests: { ended: 50, failed: 0, all: 92 } })] }));
  it.click(it.xOf(0), again);
  assert.deepEqual([it.cancels(), it.looks()], [[cancelOf("16")], atEach(DIMMED)]);
});

const GONE = "The dispatcher has no run 12. It may have ended already.";
const HUNG_UP = "The dispatcher can't be reached: it broke\nand said why";
/** Each row is how cancel-run.ts ended, and why the row then says that the run couldn't be cancelled. */
const FAILED: [what: string, ended: () => unknown, why: string][] = [
  ["says why", () => ({ code: 1, stdout: "", stderr: `${GONE}\n` }), GONE],
  ["says why on two lines", () => ({ code: 1, stdout: "", stderr: `${HUNG_UP}\n` }), HUNG_UP],
  ["is killed", () => ({ code: 137, stdout: "", stderr: "" }), "node ended with 137"],
  ["can't be started", () => Promise.reject(new Error("No such program: node")), "No such program: node"],
];
for (const [what, ended, why] of FAILED) {
  test(`when cancel-run.ts ${what}, the row says in red why in place of its text, until the first read that starts after that has its text back and the X takes a click again, while another run is still being cancelled`, async (t) => {
    const rows = [busy("mini-1", "a-card · build", { run: 12 }), busy("mini-2", "b-card · build", { run: 15 }), busy("mini-3", "c-card · build", { run: 18 })];
    const same = says({ rows });
    const it = await cancelling(t, rows);
    const texts = () => WIDTHS.map(([width]) => rows.map((_, i) => {
      const text = it.draw(width).ids.get(`run-${i}-text`);
      return [...said(drawn(text)), text.tip, text.cut];
    }));
    const USUAL = ["a", "b", "c"].map((card) => [`${card}-card · build:foreground`, `${card}-card · build`, true]);
    const { cx, ends } = it.click(it.xOf(0));
    it.click(it.xOf(1)); // Its cancel-run.ts runs until the end of the test, and the X of the third row isn't clicked.
    assert.deepEqual(it.cancels(), [cancelOf("12"), cancelOf("15")], "both run at once");
    const old = it.read();
    assert.deepEqual([texts(), it.looks()], [atEach(...USUAL), atEach(DIMMED, DIMMED, LIT)], "neither has ended");
    await ends!(ended());
    assert.equal(cx.later.notified, 1, "it is drawn anew");
    const failed = atEach([`${why.replace("\n", " ")}:ansi1`, why, true], ...USUAL.slice(1));
    assert.deepEqual([texts(), it.looks()], [failed, atEach(DIMMED, DIMMED, LIT)]);
    await old.ends(same);
    assert.deepEqual([texts(), it.looks()], [failed, atEach(DIMMED, DIMMED, LIT)], "a read that began before cancel-run.ts ended");

    const next = it.read();
    await next.ends(same);
    assert.equal(next.cx.later.notified, 1, "it is drawn anew, though it read the same");
    assert.deepEqual([texts(), it.looks()], [atEach(...USUAL), atEach(LIT, DIMMED, LIT)]);
    const later = it.read();
    await later.ends(same);
    assert.equal(later.cx.later.notified, 0, "and then only when what it read has changed");
    it.click(it.xOf(0));
    assert.deepEqual(it.cancels(), [cancelOf("12"), cancelOf("15"), cancelOf("12")]);
  });
}

test("a run that a read no longer has leaves no reason behind when cancel-run.ts then says that it couldn't be cancelled", async (t) => {
  const it = await cancelling(t, [busy("mini-1", "a-card · build", { run: 12 })]);
  const { cx, ends } = it.click(it.xOf(0));
  await it.read().ends(says({ rows: [row("mini-1", "idle")] }));
  const back = it.read(); // The run went back in the queue, and this read has it again.
  await ends!({ code: 1, stdout: "", stderr: `${GONE}\n` });
  assert.equal(cx.later.notified, 0, "nothing of it shows");
  await back.ends(says({ rows: [busy("mini-1", "a-card · build", { run: 12 })] }));
  assert.deepEqual([said(drawn(it.draw(WIDE).ids.get("run-0-text"))), it.looks()], [["a-card · build:foreground"], atEach(LIT)]);
});

/** Each row is how the dispatcher answers, and how cancel-run.ts then ends for the run 12 and what it says, on stdout and on stderr, which is what hive dispatcher cancel does. The name of the run has a control character. */
const CANCELS: [what: string, status: number, code: number, stdout: string, stderr: string][] = [
  ["cancels the run", 200, 0, "Cancelled run 12, of a␛card.\n", ""],
  ["says why it can't", 410, 1, "", `${GONE}\n`],
];
for (const [what, status, code, stdout, stderr] of CANCELS) {
  test(`cancel-run.ts ${what}, as hive dispatcher cancel, when the dispatcher answers with ${status}`, async (t) => {
    const asked: unknown[] = [];
    await fakeDispatcher(t, (to) => {
      asked.push([to.req.method, to.req.url]);
      to.writeHead(status).end(status === 200 ? JSON.stringify({ name: "a\u001bcard" }) : "");
    });
    const { code: ended = 0, stdout: out, stderr: err } = await promisify(execFile)(process.execPath, [path.join(import.meta.dirname, "../../herdr/mods/hive/cancel-run.ts"), "12"], { timeout: 60_000, killSignal: "SIGKILL" }).catch((error) => error);
    assert.deepEqual([ended, out, err], [code, stdout, stderr]);
    assert.deepEqual(asked, [["POST", "/cancel?run=12"]]);
  });
}
