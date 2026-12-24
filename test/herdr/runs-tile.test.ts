// Starts hive: none
// The tile Test runs of the layout hive-v3, drawn from what tests.ts prints. What
// it reads beside the bar is in bar.test.ts.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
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

/** The tile, as the layout has Herdr make it, once tests.ts has ended with `said`, or before that with null. `draw` gives what it draws at a width. */
async function tile(t: TestContext, said: object | null) {
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  fakeHerdr();
  newWorld({ layout: V3, props: propsOf(V3, "v3-runs-tile") });
  (globalThis as any).window = { paint_path: (shape: any, color: string) => ({ size_full: () => ({ kids: [], elementId: "stripes", color, through: shape.through }) }) }; // Herdr's own.
  const Hive = (await import("../../herdr/mods/hive/main.js")).default;
  const view: any = new Hive();
  view.init({}, context());
  if (said !== null) world.reads[0](said);
  await new Promise(setImmediate);
  return {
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

test("a name that this computer gets, changes or loses is shared with the other parts of Herdr at the next look, also while there are no rows, and a look that failed as a whole says nothing of it", async (t) => {
  await tile(t, null);
  const { hereName, readTests } = await shared();
  const PROBLEM = "The dispatcher gave no answer in 5 seconds.";
  const alone = (name: string) => ({ dispatcher: false, waiting: 0, rows: [row(name, "idle")] });
  const both = (name: string) => ({ dispatcher: true, waiting: 0, rows: [row(name, "idle"), row("mini", "idle")] });
  /** What tests.ts says at each look, each after the one before it. */
  const LOOKS: { name: string | null; [more: string]: unknown }[] = [
    { name: null, problem: PROBLEM },
    { name: "studio", problem: PROBLEM },
    { name: null, ...alone("this Mac") },
    { name: "studio", ...alone("studio") },
    { name: "john-ms-m5m", ...both("john-ms-m5m") },
    { name: "studio", problem: PROBLEM },
    { name: null, problem: PROBLEM },
    { name: "studio", problem: PROBLEM },
  ];
  const look = async (ended: object) => {
    const ends = readTests();
    world.reads.at(-1)(ended);
    await ends;
  };
  for (const said of LOOKS) {
    await look({ code: 0, stdout: JSON.stringify(said), stderr: "" });
    assert.equal(hereName(), said.name);
  }
  await look({ code: 1, stdout: "", stderr: "" });
  assert.equal(hereName(), "studio");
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
