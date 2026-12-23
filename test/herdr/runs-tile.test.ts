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
  test(`the row of a run ${what} has all that is known of it, in a wide tile and in a narrow one, and its whole text in a tooltip`, async (t) => {
    const { draw } = await tile(t, says({ rows: [busy("you@mini-1", LONG, more)] }));
    const parts = [`${LONG}:foreground`, ...(shard === null ? [] : [`${shard}:muted`]), "mini-1:muted", ...(failed === null ? [] : [`${failed}:ansi1`]), `${count}:muted`, `${time}:foreground`];
    for (const width of [WIDE, NARROW]) {
      const { ids } = draw(width);
      const [run] = rowsOf(ids);
      assert.deepEqual(said(drawn(run)).toSorted(), parts.toSorted(), `at ${width}`);
      assert.deepEqual([ids.get("run-0-text").cut, ids.get("run-0-text").tip], [true, LONG]);
      const inBar = drawn(ids.get("run-0-bar"));
      if (bar === "stripes") assert.equal(inBar.ids.get("stripes").color, "accent");
      else assert.deepEqual([inBar.ids.has("stripes"), ids.get("run-0-bar").kids[0].kids[0].wide, ids.get("run-0-bar").kids[0].kids[0].fill], [false, bar, "accent"]);
    }
    if (failed === null) assert.deepEqual(said(drawn(rowsOf(draw(WIDE).ids)[0])), parts, "in the order of the artboard");
  });
}

/** Each row is what tests.ts said, or null before it has, and what the tile then says. */
const EMPTY: [what: string, line: object | null, words: string[]][] = [
  ["no run and none waiting", says({ rows: [row("this Mac", "idle"), row("mini-1", "off")] }), [...HEAD(0, 1, 0, 1), "No tests are running.:muted"]],
  ["no run and some waiting", says({ waiting: 2, rows: [row("mini-1", "unreachable")] }), [...HEAD(0, 0, 2, 0), "No tests are running.:muted", "2 waiting:blocked"]],
  ["nothing read yet", null, ["Test runs:foreground", "Looking…:muted"]],
  ["a dispatcher that can't say", { code: 0, stdout: JSON.stringify({ name: null, problem: "The dispatcher gave no answer." }), stderr: "" }, ["Test runs:foreground", "The dispatcher gave no answer.:ansi1"]],
  ["a read that failed", { code: 1, stdout: "", stderr: "file:///x\nError: it broke\n" }, ["Test runs:foreground", "Error: it broke:ansi1"]],
];
for (const [what, line, words] of EMPTY) {
  test(`with ${what}, the Test runs tile says so under its title`, async (t) => {
    assert.deepEqual(said((await tile(t, line)).draw(WIDE)), words);
  });
}

test("the rows of the Test runs tile scroll, wide or narrow, and the head row and the line of the queue stay in place", async (t) => {
  const rows = Array.from({ length: 20 }, (_, i) => busy(`mini-${i}`, `card-${i} · build`));
  const { draw } = await tile(t, says({ waiting: 1, rows }));
  for (const width of [WIDE, NARROW]) {
    const { ids } = draw(width);
    const list = ids.get("runs-list");
    assert.equal(list.scrollsY, true);
    assert.equal(rowsOf(drawn(list).ids).length, 20, "every row is in it");
    assert.ok(rowsOf(ids).every(({ fixed }) => fixed), "and none is squeezed");
    for (const id of ["runs-head", "runs-waiting"]) assert.deepEqual([ids.get(id).fixed, drawn(list).ids.has(id)], [true, false], id);
  }
});
