// Starts hive: none
// The tile Test runs of the layout hive-v3, drawn from what tests.ts prints, the
// X on its rows, with what cancel-run.ts prints, which a click on one runs, and the
// icon before it, which starts a chat about the row's run. What the tile reads
// beside the bar is in bar.test.ts.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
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
/** Each width, and on how many lines a run is then: on one from 624 on. */
const WIDTHS: [width: number, lines: 1 | 2][] = [[WIDE, 1], [624, 1], [623, 2], [NARROW, 2]];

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

/** Each row is what tests.ts says of the rented machines that are starting and leaving, and the figures that the head row then ends in. */
const STARTING: [what: string, line: object, figures: string[]][] = [
  ["3 starting and 1 leaving", { starting: 3, leaving: 1 }, ["3:foreground", "starting:muted", "1:foreground", "leaving:muted"]],
  ["2 starting alone", { starting: 2 }, ["2:foreground", "starting:muted"]],
  ["1 leaving alone", { leaving: 1 }, ["1:foreground", "leaving:muted"]],
  ["0 of both", { starting: 0, leaving: 0 }, []],
  ["neither said, as with no dispatcher or one of an older hive,", {}, []],
];
for (const [what, line, figures] of STARTING) {
  test(`with ${what}, the head row of the Test runs tile ${figures.length === 0 ? "ends in how many are idle" : "says so after how many are idle, in the same size"}, and its other figures stay as they are`, async (t) => {
    const { draw } = await tile(t, says({ waiting: 4, rows: [busy("this Mac", "a-card · build"), row("mini-1", "idle")], ...line }));
    for (const width of [WIDE, NARROW]) {
      const head = draw(width).ids.get("runs-head");
      assert.deepEqual(said(drawn(head)), [...HEAD(1, 2, 4, 1), ...figures], `at ${width}`);
      assert.deepEqual(head.kids.flatMap(({ kids: [figure] }: any) => figure?.textSize ?? []), Array(3 + figures.length / 2).fill(18));
    }
  });
}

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

test("the machines, one that is switched off among them, how many runs wait, the checkouts of the runs and whether a dispatcher runs are shared with the other parts of Herdr, and the same again shares nothing again", async (t) => {
  await tile(t, null);
  const { machines, waiting, testing, standing, readTests, forgetMachines } = await shared();
  assert.deepEqual(testing(), [], "before the first read");
  const read = async (line: object) => {
    const ends = readTests();
    world.reads.at(-1)(line);
    await ends;
  };
  const line = says({
    waiting: 1,
    testing: ["/code/a-card", "/code/b-card"],
    rows: [busy("this Mac", "a-card · build", { isRented: false }), row("you@mini", "unreachable", { isRented: true }), row("mini-5", "off", { isOff: true, tier: 1 })],
  });
  await read(line);
  assert.deepEqual(machines().map(({ name, state, isRented, isOff, tier }: any) => [name, state, isRented, isOff, tier]), [["this Mac", "busy", false, undefined, undefined], ["you@mini", "unreachable", true, undefined, undefined], ["mini-5", "off", undefined, true, 1]]);
  assert.ok(!("isRented" in machines()[2]), "a dispatcher of an older hive doesn't say which are rented");
  assert.deepEqual([waiting(), testing(), standing()], [1, ["/code/a-card", "/code/b-card"], { dispatcher: true }]);

  const before = world.sets.length;
  await read(line);
  assert.deepEqual(world.sets.slice(before), [], "since that would draw all of Herdr again");

  await read({ code: 0, stdout: JSON.stringify({ problem: "The dispatcher gave no answer in 5 seconds." }), stderr: "" });
  assert.deepEqual([machines(), waiting(), testing(), standing()], [[], 0, [], { problem: "The dispatcher gave no answer in 5 seconds." }], "none waits while the dispatcher can't say");

  await read(line);
  assert.equal(testing().length, 2);
  forgetMachines();
  assert.deepEqual([machines(), waiting(), testing(), standing()], [[], 0, [], null], "as the tile starts, when Herdr may have kept them from its last run");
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

/** How wide the chat icon and the X each are, and the room that a row on one line keeps for each. */
const ROOM = 16;
/** Each row is the number of the run of each of two rows, or undefined for none, and how wide each of the last two parts of each row is on one line, or null for the count and the time, which have no width of their own. */
const NUMBERED: [what: string, numbers: (number | undefined)[], ends: (number | null)[]][] = [
  ["each run has a number", [12, 13], [ROOM, ROOM]],
  ["only the first run has a number, so the other keeps the room for both on one line", [12, undefined], [ROOM, ROOM]],
  ["no run has a number, as with a dispatcher of an older hive or none, so none keeps room", [undefined, undefined], [null, null]],
];
for (const [what, numbers, ends] of NUMBERED) {
  test(`the first line of a row of the Test runs tile ends in a chat icon and an X only when its run has a number: ${what}`, async (t) => {
    const { draw } = await tile(t, says({ rows: numbers.map((run, i) => busy(`mini-${i}`, `card-${i} · build`, run === undefined ? {} : { run })) }));
    for (const [width, lines] of WIDTHS) {
      const { ids } = draw(width);
      const all = rowsOf(ids).map(linesOf);
      assert.deepEqual(all.map(([first]) => said(drawn(first)).at(-1)), numbers.map((run) => (run === undefined ? "0m 35s:foreground" : "×:muted")), `at ${width}`);
      if (lines === 2) assert.ok(all.every(([, second]) => !said(drawn(second)).includes("×:muted")), "the second line has none");
      const last = all.map(([first]) => first.kids.slice(-2));
      const wide = lines === 1 ? ends : numbers.map((run) => (run === undefined ? null : ROOM));
      assert.deepEqual(last.map((parts) => parts.map((end: any) => ("wide" in end ? end.wide : null))), wide.map((each) => [each, each]), `at ${width}`);
      numbers.forEach((run, i) => {
        const [icon, x] = [ids.get(`run-${i}-chat`), ids.get(`run-${i}-cancel`)];
        assert.deepEqual([icon?.tip, x?.tip], run === undefined ? [undefined, undefined] : ["Look into this run in a chat", "Cancel this run"]);
        if (run === undefined) return;
        assert.deepEqual(last[i].map(({ elementId }: any) => elementId), [`run-${i}-chat`, `run-${i}-cancel`], "the icon is just before the X");
        assert.ok(!("textSize" in x) && !("textSize" in ids.get(`run-${i}-text`)), "it is as big as the row's text");
        assert.deepEqual(icon.kids.map(({ file, side }: any) => [file, side]), [["mods/hive/run-chat.svg", ids.get("tile").textSize]], "and so is the icon");
        assert.ok(existsSync(path.join(import.meta.dirname, "../../herdr", icon.kids[0].file)), "the icon's drawing is there");
        assert.deepEqual([icon.color, icon.centred, icon.pointer, icon.hovered({ text_color: (color: string) => color })], ["muted", true, true, "foreground"]);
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

/** The Herdr space that you are in, and what main.js tells of the space `of`, whose repo's space has `label`, with `more`, such as why its last look failed. */
const HERDR_SPACE = { id: "s1", name: "api", active: true, folder: "/code/s1", tabs: [] };
const told = (label: string | null, of = "s1", more: object = {}) => ({ "hive-seen": { space: of, label, cards: [], ...more } });
const IN_ACME = { space: { name: "acme", folder: "/spaces/acme" } };
const prints = (said: object | null) => ({ code: 0, stdout: `${JSON.stringify(said)}\n`, stderr: "" });

/** The tile once it has read those rows, in the Herdr space s1, whose repo is in the hive space acme, with what a click on a chat icon does. */
async function chatting(t: TestContext, rows: object[]) {
  const { draw, timers } = await tile(t, says({ rows }));
  Object.assign(world, { reads: [], asked: [], spaces: [HERDR_SPACE], kept: { ...world.kept, ...told("Space/acme") } });
  const settle = () => new Promise(setImmediate);
  /** What ends the last run of that script. */
  const lastOf = (script: string) => world.reads[world.asked.findLastIndex(([, [file]]: [string, string[]]) => file!.endsWith(`/${script}`))];
  const end = async (script: string, ended: unknown) => {
    lastOf(script)(ended);
    await settle();
  };
  return {
    draw,
    iconOf: (i: number, width = WIDE) => draw(width).ids.get(`run-${i}-chat`),
    /** The text of each row at each width, with its colour, its tooltip and whether it is cut to one line. */
    texts: () => WIDTHS.map(([width]) => rowsOf(draw(width).ids).map((_, i) => {
      const text = draw(width).ids.get(`run-${i}-text`);
      return [...said(drawn(text)), text.tip, text.cut];
    })),
    /** Clicks an icon or an X, as it was drawn then: a press on it, or on `pressed`, and the click that Herdr makes of that once it is let go on `mark`. */
    click(mark: any, pressed: any = mark) {
      const cx = context();
      pressed.press({}, context());
      mark.click({}, cx);
      cx.open = false; // The call has returned, as it does before the first script ends.
      return cx;
    },
    end,
    /** Ends all that is read before a chat starts, where space.ts says `space`. */
    async starts(space: object = IN_ACME) {
      await end("space.ts", prints(space));
      await end("cards.ts", { code: 1, stdout: "", stderr: "" }); // What the chat is told of the space.
      await end("chat-account.ts", prints(null)); // The folder of the account that it runs on, which is claude's own.
    },
    /** Has the timer start a read, and gives what ends it. */
    read() {
      const cx = context();
      timers[0]!.tick(cx);
      cx.open = false;
      const ends = lastOf("tests.ts");
      return { cx, ends: async (ended: object) => (ends(ended), await settle()) };
    },
    /** Which scripts were run since the tile first read its rows. */
    asked: () => world.asked.map(([, [file]]: [string, string[]]) => path.basename(file!)),
  };
}
/** The first message of each chat that was started. */
const firsts = () => world.hcs.map(([args]: [string[]]) => args.at(-2)); // After it is only the account's folder.

/** Each row is what differs in the run 8842, and the first message of the chat about it. */
const MESSAGES: [what: string, more: object, message: string][] = [
  ["of two areas", { areas: ["factory/factory", "factory/expand"], shard: "", tests: { ended: 0, failed: 0, all: 765 } }, "Look into run 8842 of the tests: a-card · build, on you@mini-1, the areas factory/factory factory/expand, at 0 of 765 with 0 failed, running for 2m 30s."],
  ["of all the tests", { areas: [], shard: "", tests: { ended: 40, failed: 3, all: 92 } }, "Look into run 8842 of the tests: a-card · build, on you@mini-1, all the tests, at 40 of 92 with 3 failed, running for 2m 30s."],
  ["of which the dispatcher doesn't say the areas", {}, "Look into run 8842 of the tests: a-card · build, on you@mini-1, all the tests, at 11 of 93 with 0 failed, running for 2m 30s."],
  ["of a shard of two areas", { areas: ["herdr", "card"], shard: "2/4" }, "Look into run 8842 of the tests: a-card · build, on you@mini-1, the areas herdr card shard 2/4, at 11 of 93 with 0 failed, running for 2m 30s."],
  ["of a shard of all the tests", { areas: [], shard: "1/3" }, "Look into run 8842 of the tests: a-card · build, on you@mini-1, all the tests shard 1/3, at 11 of 93 with 0 failed, running for 2m 30s."],
  ["with no count", { areas: ["herdr"], shard: "", tests: null }, "Look into run 8842 of the tests: a-card · build, on you@mini-1, the areas herdr, running for 2m 30s."],
  ["with no known number of tests", { areas: ["herdr"], shard: "", tests: { ended: 87, failed: 1, all: null } }, "Look into run 8842 of the tests: a-card · build, on you@mini-1, the areas herdr, at 87 with 1 failed, running for 2m 30s."],
  ["of a checkout with a line break in its name", { areas: [], shard: "", text: "a\ncard" }, "Look into run 8842 of the tests: a card, on you@mini-1, all the tests, at 11 of 93 with 0 failed, running for 2m 30s."],
];
for (const [what, more, message] of MESSAGES) {
  test(`a click on the chat icon of a run ${what} starts a chat whose first message says which run it is, in one line`, async (t) => {
    const it = await chatting(t, [busy("mini-2", "b-card · build", { run: 8841 }), busy("you@mini-1", "a-card · build", { run: 8842, since: NOW - 150_000, ...more })]);
    it.click(it.iconOf(1));
    await it.starts();
    assert.deepEqual(firsts(), [message]);
  });
}

/** Each row is what main.js tells of its last look, such as the Herdr space that it was at and the label of its repo's space, what space.ts says, the name that it is given, and the folder that the chat starts in. */
const FOLDERS: [what: string, seen: object, space: object, name: string, folder: string][] = [
  ["the hive space of the repo you are in", told("Space/acme"), IN_ACME, "acme", "/spaces/acme"],
  ["the hive space of the repo you are in, which main.js knew before its last look failed", told("Space/acme", "s1", { problem: "node ended with 1" }), IN_ACME, "acme", "/spaces/acme"],
  ["the hive space that only the Herdr space's folder tells", told(null), IN_ACME, "", "/spaces/acme"],
  ["the hive space of the folder, while each look of main.js has failed", told(null, "s1", { problem: "node ended with 1" }), IN_ACME, "", "/spaces/acme"],
  ["the hive space of the folder, while main.js hasn't looked at all yet", { "hive-seen": {} }, IN_ACME, "", "/spaces/acme"],
  ["the hive space of the folder, while main.js has only looked at the Herdr space before", told("Space/shop", "s0"), IN_ACME, "", "/spaces/acme"],
  ["the Herdr space's own folder, which is in no hive space", told(null), { space: null }, "", "/code/s1"],
];
for (const [what, seen, space, name, folder] of FOLDERS) {
  test(`the chat about a run starts in the folder of ${what}, and is picked in the Chat section of the Herdr space`, async (t) => {
    const it = await chatting(t, [busy("mini-1", "a-card · build", { run: 12 })]);
    Object.assign(world.kept, seen);
    it.click(it.iconOf(0));
    assert.deepEqual(world.asked, [["node", ["/home/herdr/mods/hive/space.ts", name, "/code/s1"], { timeout: 10_000 }]]);
    await it.starts(space);
    assert.equal(world.hcs.length, 1);
    assert.deepEqual(world.hcs[0][0].slice(4, 8), ["--cwd", folder, "--label", "hive.chat=/code/s1"]);
    assert.equal(world.hcs[0][0].at(-3), folder, "the folder that it comes back in after a restart");
    assert.deepEqual(world.kept["hive-chats"], { "/code/s1": "t1" });
  });
}

test("a click on a chat icon does nothing while a chat starts, nor once another run has taken the row since the press, and a press on the icon is kept from what is around it, dimmed or not", async (t) => {
  const [a, b] = [busy("mini-1", "a-card · build", { run: 12 }), busy("mini-2", "b-card · build", { run: 15 })];
  const it = await chatting(t, [a, b]);
  const pressing = () => {
    const [icon, cx] = [it.iconOf(0), context()];
    icon.press({}, cx);
    return [icon.color, icon.pressButton, cx.stopped];
  };
  assert.deepEqual(pressing(), ["muted", "left", true]);
  it.click(it.iconOf(0));
  it.click(it.iconOf(0));
  it.click(it.iconOf(1));
  assert.deepEqual(it.asked(), ["space.ts"], "while it is read where the chat is to start");
  await it.end("space.ts", prints(IN_ACME));
  it.click(it.iconOf(1));
  assert.deepEqual(it.asked(), ["space.ts", "cards.ts", "chat-account.ts"]);
  world.hcEnds = { code: 1, stdout: "", stderr: "no room\n" };
  await it.end("cards.ts", { code: 1, stdout: "", stderr: "" });
  await it.end("chat-account.ts", prints(null));
  const why = "Couldn't start a chat: no room";
  assert.deepEqual(it.texts(), atEach([`${why}:ansi1`, why, true], ["b-card · build:foreground", "b-card · build", true]), "the chat that failed is still the run 12's, though the icon of the run 15 was clicked last");
  world.hcEnds = null;
  it.click(it.iconOf(1));
  await it.starts();
  assert.deepEqual(firsts().map((first: string) => first.slice(0, 16)), ["Look into run 12", "Look into run 15"], "once the start of the first chat has ended, another can start");

  const pressed = it.iconOf(0);
  await it.read().ends(says({ rows: [busy("mini-1", "c-card · build", { run: 16 }), b] }));
  const before = world.asked.length;
  it.click(it.iconOf(0), pressed); // Herdr goes by the id of what was pressed, which the icon of the run 16 now has.
  assert.equal(world.asked.length, before);
  it.click(it.iconOf(0));
  assert.equal(world.asked.length, before + 1, "a press on that one counts");

  world.spaces = [];
  assert.deepEqual(pressing(), ["dim", "left", true]);
});

const TWO_SPACES = "The repo in /code/s1 is in more than one space:\n  /spaces/acme\n  /spaces/shop";
/** Each row is how space.ts ends, how hc does, and why the row then says that no chat started. */
const UNSTARTED: [what: string, space: () => unknown, hc: object | null, why: string][] = [
  ["hc can't start it", () => prints(IN_ACME), { code: 1, stdout: "", stderr: "no room\n" }, "no room"],
  ["hive can't tell which space you are in", () => prints({ problem: TWO_SPACES }), null, TWO_SPACES],
  ["space.ts fails", () => ({ code: 1, stdout: "", stderr: "file:///x\nError: it broke\n" }), null, "it broke"],
  ["space.ts can't be started", () => Promise.reject(new Error("No such program: node")), null, "No such program: node"],
];
for (const [what, space, hc, why] of UNSTARTED) {
  test(`when no chat about a run starts since ${what}, the row says in red why in place of its text, until the first read that starts after that or another click`, async (t) => {
    const rows = [busy("mini-1", "a-card · build", { run: 12 }), busy("mini-2", "b-card · build", { run: 15 })];
    const same = says({ rows });
    const it = await chatting(t, rows);
    world.hcEnds = hc;
    const USUAL = ["a", "b"].map((card) => [`${card}-card · build:foreground`, `${card}-card · build`, true]);
    const problem = `Couldn't start a chat: ${why}`;
    const failed = atEach([`${problem.replaceAll("\n", " ")}:ansi1`, problem, true], USUAL[1]);
    /** Ends what the click started. */
    const fails = async () => {
      await it.end("space.ts", space());
      if (hc === null) return;
      await it.end("cards.ts", { code: 1, stdout: "", stderr: "" });
      await it.end("chat-account.ts", prints(null));
    };
    const cx = it.click(it.iconOf(0));
    const old = it.read();
    assert.deepEqual(it.texts(), atEach(...USUAL), "nothing has failed yet");
    await fails();
    assert.equal(cx.later.notified, 1, "it is drawn anew");
    assert.deepEqual(it.texts(), failed);
    await old.ends(same);
    assert.deepEqual(it.texts(), failed, "a read that began before it failed");

    const during = it.read();
    assert.equal(it.click(it.iconOf(0)).notified, 1, "the click has it drawn anew at once, without the reason");
    assert.deepEqual(it.texts(), atEach(...USUAL), "another chat starts");
    await fails();
    await during.ends(same);
    assert.deepEqual(it.texts(), failed, "a read that began before the second one failed, though after the first");

    const next = it.read();
    await next.ends(same);
    assert.equal(next.cx.later.notified, 1, "it is drawn anew, though it read the same");
    assert.deepEqual(it.texts(), atEach(...USUAL));
    const later = it.read();
    await later.ends(same);
    assert.equal(later.cx.later.notified, 0, "and then only when what it read has changed");
    assert.equal(world.hcs.length, hc === null ? 0 : 2);
  });
}

test("a row whose run could neither be cancelled nor be looked into in a chat says why it couldn't be cancelled", async (t) => {
  const it = await chatting(t, [busy("mini-1", "a-card · build", { run: 12 })]);
  it.click(it.iconOf(0));
  await it.end("space.ts", prints({ problem: "it broke" }));
  const unstarted = "Couldn't start a chat: it broke";
  assert.deepEqual(it.texts(), atEach([`${unstarted}:ansi1`, unstarted, true]));
  it.click(it.draw(WIDE).ids.get("run-0-cancel"));
  await it.end("cancel-run.ts", { code: 1, stdout: "", stderr: `${GONE}\n` });
  assert.deepEqual(it.texts(), atEach([`${GONE}:ansi1`, GONE, true]));
});

/** Each row is why no chat can start, which Herdr spaces there are then, and what the icon says when pointed at. */
const NO_CHAT: [what: string, spaces: object[], tip: string][] = [
  ["with no Herdr space open", [{ ...HERDR_SPACE, active: false }], "Open a space to chat in it."],
  ["in a Herdr space on another computer", [{ ...HERDR_SPACE, machine: "you@mini-1" }], "Chats run only on this computer, and this space is on another one."],
];
for (const [what, spaces, tip] of NO_CHAT) {
  test(`the chat icon of a run is dimmed ${what}, says why when pointed at, and takes no click, while the X beside it does`, async (t) => {
    const it = await chatting(t, [busy("mini-1", "a-card · build", { run: 12 })]);
    world.spaces = spaces;
    for (const [width] of WIDTHS) {
      const icon = it.iconOf(0, width);
      assert.deepEqual([icon.color, icon.tip, "click" in icon, "pointer" in icon, "hovered" in icon], ["dim", tip, false, false, false], `at ${width}`);
      assert.ok("click" in it.draw(width).ids.get("run-0-cancel"));
    }
  });
}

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
