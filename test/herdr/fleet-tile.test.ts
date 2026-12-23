// Starts hive: none
// The tile Fleet of the layout hive-v3, drawn from what the tile Test runs reads and
// shares. What its rows say is in fleet.test.ts.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { context, fakeHerdr, newWorld, read as drawn, world } from "../fake-herdr.ts";

const HERDR = path.join(import.meta.dirname, "../../herdr");
const V3 = readFileSync(path.join(HERDR, "layouts/hive-v3.json"), "utf8");
const NOW = new Date(2026, 0, 5, 18, 0).getTime();
const MINUTE = 60_000;

const row = (name: string, state: string, more: object = {}) => ({ name, state, text: state, more: null, since: null, tests: null, ...more });
const rented = (price: number, minutes: number | null = 38) => ({ rented: { price, since: minutes === null ? null : NOW - minutes * MINUTE, cost: minutes === null ? null : 0.1 } });
const ends = (data: object) => ({ code: 0, stdout: JSON.stringify(data), stderr: "" });
const says = (rows: object[], more: object = {}) => ends({ name: null, dispatcher: true, waiting: 0, rows, ...more });

/** The node `id` of the layout. */
const find = (node: any, id: string): any => (node.id === id ? node : (node.children ?? []).map((kid: any) => find(kid, id)).find(Boolean));

/** The tiles Test runs and Fleet, as the layout has Herdr make them, with `view` showing, once tests.ts has ended with `said`, or before that with null. `kept` is what Herdr kept from its last run. */
async function fleet(t: TestContext, said: object | null, { view = "compute", kept = {} } = {}) {
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  fakeHerdr();
  const layout = JSON.parse(V3);
  newWorld({ layout, kept });
  (globalThis as any).window = { paint_path: (_shape: any, color: string) => ({ size_full: () => ({ kids: [], elementId: "diamond", color }) }) }; // Herdr's own.
  const show = (view: string) => (find(layout, "v3-views").active = `v3-${view}`);
  show(view);
  const Hive = (await import("../../herdr/mods/hive/main.js")).default;
  const part = (id: string) => {
    world.props = find(layout, id).content.props;
    const cx = context();
    const view: any = new Hive();
    view.init({}, cx);
    return { view, cx };
  };
  part("v3-runs-tile");
  const asked = world.asked.length;
  const its = part("v3-fleet-tile");
  if (said !== null) world.reads[0](said);
  await new Promise(setImmediate);
  return {
    show,
    draw: () => drawn(its.view.render(context())),
    /** Has the timers of Fleet go off, and gives how often it asked to be drawn again. */
    tick() {
      const cx = context();
      for (const { tick } of its.cx.timers) tick(cx);
      return cx.notified;
    },
    /** How many reads Fleet itself has started. */
    reads: () => world.asked.length - asked,
  };
}
const words = (tree: any) => drawn(tree).texts.map(({ text, color }) => `${text}:${color}`);

const WHY = "can't run the tests: it has gone, and no one knows where to";
const ROWS = [
  row("this Mac", "busy", { text: "a-card · build", since: NOW, shard: "1/3" }),
  row("you@rent-8", "busy", { text: "b-card · build", since: NOW, ...rented(0.17) }),
  row("mini-1", "idle", { since: NOW - 6 * MINUTE }),
  row("mini-2", "unreachable", { more: WHY }),
  row("mini-3", "off", { more: "switched off for test runs" }),
  row("rent-9", "unreachable", { more: WHY, ...rented(0.17, null) }),
];

test("the Fleet tile has the figures in its head row, the column heads, and a row for each machine under Yours and Rented, and reads nothing itself", async (t) => {
  const { draw, tick, reads } = await fleet(t, says(ROWS));
  const { ids } = draw();
  assert.deepEqual(words(ids.get("fleet-head")), [
    "Fleet:foreground", "6:foreground", "machines:muted", "2:accent", "running:muted", "1:foreground", "idle:muted", "2:ansi1", "in trouble:muted", "$0.34:accent", "an hour for 2 rented:muted",
  ]);
  assert.deepEqual(words(ids.get("fleet-columns")), ["Machine", "State", "Running", "Up", "Per hour"].map((word) => `${word}:dim`));
  assert.deepEqual(["yours", "rented"].map((name) => words(ids.get(`fleet-${name}`))), [["Yours · 4:dim", "no cost:dim"], ["Rented · 2:dim"]]);
  /** Each row is a machine's id, the file of its icon with its colour, the colour or edge of its light, and its words. */
  const ALL: [id: string, icon: string, iconColor: string, light: string, words: string[]][] = [
    ["yours-0", "mini", "foreground", "accent", ["Mac:foreground", "Running:accent", "a-card · build:foreground", "1/3:muted", "–:dim", "–:dim"]],
    ["yours-1", "mini", "foreground", "dim", ["mini-1:foreground", "Idle:foreground", "idle 6m:muted", "–:dim", "–:dim"]],
    ["yours-2", "mini", "foreground", "ansi1", ["mini-2:foreground", "Lost:ansi1", `${WHY}:ansi1`, "–:dim", "–:dim"]],
    ["yours-3", "mini", "dim", "dim", ["mini-3:dim", "Off:dim", "–:dim", "–:dim", "–:dim"]],
    ["rented-0", "cloud", "accent", "accent", ["rent-8:foreground", "Running:accent", "b-card · build:foreground", "38m:muted", "$0.17:accent"]],
    ["rented-1", "cloud", "accent", "ansi1", ["rent-9:foreground", "Lost:ansi1", `${WHY}:ansi1`, "–:dim", "$0.17:accent"]],
  ];
  assert.deepEqual([...ids.keys()].filter((id) => /^fleet-(yours|rented)-\d+$/.test(id)), ALL.map(([id]) => `fleet-${id}`));
  for (const [id, icon, iconColor, light, says] of ALL) {
    const its = ids.get(`fleet-${id}`);
    assert.deepEqual(words(its), says, id);
    const [drawing] = its.kids;
    assert.deepEqual([drawing.file, drawing.color], [`mods/hive/${icon}.svg`, iconColor], id);
    assert.ok(existsSync(path.join(HERDR, drawing.file)));
    const [lamp] = ids.get(`fleet-${id}-state`).kids;
    assert.equal(drawn(lamp).ids.get("diamond")?.color ?? ("fill" in lamp ? lamp.fill : lamp.edge), light, id);
  }
  assert.equal(ids.get("fleet-rented-0-name").tip, "you@rent-8");
  for (const id of ["yours-2", "rented-1"]) assert.deepEqual([ids.get(`fleet-${id}-runs`).cut, ids.get(`fleet-${id}-runs`).tip], [true, WHY]);
  assert.deepEqual([ids.get("tile").edge, ids.get("tile").corner], ["border", 8], "the frame of the other tiles");
  tick();
  assert.equal(reads(), 0);
});

test("40 machines in the Fleet tile scroll under the head row and the column heads, which stay in place, with no section Rented when none is", async (t) => {
  const { draw } = await fleet(t, says([row("this Mac", "idle"), ...Array.from({ length: 39 }, (_, i) => row(`mini-${i}`, "idle"))]));
  const { ids } = draw();
  const list = ids.get("fleet-list");
  assert.equal(list.scrollsY, true);
  const rows = [...drawn(list).ids].filter(([id]) => /^fleet-yours-\d+$/.test(id));
  assert.equal(rows.length, 40);
  assert.ok(rows.every(([, { fixed }]) => fixed), "none is squeezed");
  for (const id of ["fleet-head", "fleet-columns"]) assert.deepEqual([ids.get(id).fixed, drawn(list).ids.has(id)], [true, false], id);
  assert.ok(!ids.has("fleet-rented"));
  assert.deepEqual(words(ids.get("fleet-head")).slice(-2), ["$0.00:accent", "an hour for 0 rented:muted"]);
});

/** What Herdr kept from its last run. */
const OLD = { "hive-machines": [row("mini-0", "busy")], "hive-standing": { problem: "It was long ago." } };
/** Each row is how tests.ts ended, or null before it has, what the tile then says after its title, and what of it is a problem. */
const EMPTY: [what: string, said: object | null, words: string[], problem?: string][] = [
  ["nothing read yet, and old machines kept", null, ["Looking…:muted"]],
  ["a dispatcher that can't say", ends({ name: null, problem: "The dispatcher gave no answer." }), ["The dispatcher gave no answer.:ansi1"], "The dispatcher gave no answer."],
  ["a read that failed", { code: 1, stdout: "", stderr: "file:///x\nError: it broke\n" }, ["Error: it broke:ansi1"], "Error: it broke"],
];
for (const [what, said, expected, problem] of EMPTY) {
  test(`with ${what}, the Fleet tile says so under its title, and has no machine`, async (t) => {
    const { draw } = await fleet(t, said, { kept: OLD });
    const { ids, texts } = draw();
    assert.deepEqual(texts.map(({ text, color }) => `${text}:${color}`), ["Fleet:foreground", ...expected]);
    assert.equal(ids.get("fleet-problem")?.tip, problem, "all of the problem is in its tooltip");
  });
}

test("with no dispatcher, the Fleet tile has this Mac alone, and says that none runs and how to have others", async (t) => {
  const { draw } = await fleet(t, says([row("this Mac", "idle")], { dispatcher: false }));
  const { ids, texts } = draw();
  assert.deepEqual(words(ids.get("fleet-yours-0")).slice(0, 2), ["Mac:foreground", "Idle:foreground"]);
  assert.equal(texts.at(-1)!.text, "No dispatcher is running. Run hive dispatcher here and hive worker on other machines, and they show here.");
});

/** Each row is what is so once some time has gone by since the tile was drawn, how much, and whether the tile is then drawn again. */
const LATER: [what: string, ms: number, view: string, visible: boolean, again: number][] = [
  ["a minute, with Compute showing", MINUTE, "compute", true, 1],
  ["too little for a time to change", 2000, "compute", true, 0],
  ["a minute, with Overview showing", MINUTE, "overview", true, 0],
  ["a minute, with the window out of sight", MINUTE, "compute", false, 0],
];
for (const [what, ms, view, visible, again] of LATER) {
  test(`after ${what}, the Fleet tile is ${again === 1 ? "drawn again, once" : "not drawn again"}`, async (t) => {
    const { draw, tick, show } = await fleet(t, says(ROWS));
    draw();
    show(view);
    world.visible = visible;
    t.mock.timers.setTime(NOW + ms);
    assert.equal(tick(), again);
    draw();
    assert.equal(tick(), 0, "its times are now those that it shows");
  });
}
