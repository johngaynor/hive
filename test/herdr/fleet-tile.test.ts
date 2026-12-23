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
  const runs = part("v3-runs-tile");
  const asked = world.asked.length;
  const its = part("v3-fleet-tile");
  if (said !== null) world.reads[0](said);
  await new Promise(setImmediate);
  const draw = () => drawn(its.view.render(context()));
  const pick = (filter: string) => {
    const cx = context();
    draw().ids.get(`tab-${filter}`).click({}, cx);
    assert.equal(cx.notified, 1, "it is drawn again");
  };
  return {
    show,
    draw,
    /** Clicks a filter. The pick lasts as long as the module, so All is picked again once the test ends. */
    pick(filter: string) {
      pick(filter);
      t.after(() => pick("All"));
    },
    /** Another view of the tile, as Herdr makes one each time that the layout is switched to. */
    again() {
      const { view } = part("v3-fleet-tile");
      return drawn(view.render(context()));
    },
    /** Has the timers of Fleet go off, and gives how often it asked to be drawn again. */
    tick() {
      const cx = context();
      for (const { tick } of its.cx.timers) tick(cx);
      return cx.notified;
    },
    /** How many reads Fleet itself has started. */
    reads: () => world.asked.length - asked,
    /** Has Test runs read again, and that read end with `said`. */
    async readAgain(said: object) {
      const before = world.reads.length;
      for (const { tick } of runs.cx.timers) tick(context());
      assert.equal(world.reads.length, before + 1, "it reads once");
      world.reads.at(-1)(said);
      await new Promise(setImmediate);
    },
  };
}
const words = (tree: any) => drawn(tree).texts.map(({ text, color }) => `${text}:${color}`);
const FILTERS = ["All", "Running", "Idle", "In trouble", "Yours", "Rented"];
/** The filters that are lit. */
const lit = ({ ids }: ReturnType<typeof drawn>) => FILTERS.filter((name) => ids.get(`tab-${name}`).fill === "foreground");
/** The name in each machine's row, in order. */
const names = ({ ids }: ReturnType<typeof drawn>) => [...ids].filter(([id]) => /^fleet-(yours|rented)-\d+-name$/.test(id)).map(([, name]) => drawn(name).texts[0]!.text);

const WHY = "can't run the tests: it has gone, and no one knows where to";
const OFF = "switched off for test runs";
const OWN = "john-ms-m5m";
/** Each figure of the head row is another one: 9 machines, 3 running, 1 idle, 2 in trouble, 4 rented and 5 of your own. */
const ROWS = [
  row(OWN, "busy", { text: "a-card · build", since: NOW, shard: "1/3" }),
  row("you@rent-8", "busy", { text: "b-card · build", since: NOW, ...rented(0.17) }),
  row("john-mini-1", "idle", { since: NOW - 6 * MINUTE }),
  row("mini-2", "unreachable", { more: WHY }),
  row("mini-3", "off", { more: OFF }),
  row("mini-4", "off", { more: OFF }),
  row("rent-9", "unreachable", { more: WHY, ...rented(0.2, null) }),
  row("rent-10", "off", { more: OFF, ...rented(0.357) }),
  row("rent-11", "busy", { text: "c-card · build", since: NOW, ...rented(1, 72) }),
];

test("the Fleet tile has the figures in its head row, in the design's sizes, the column heads, and a row for each machine under Yours and Rented, says nothing of no dispatcher while one runs, and reads nothing itself", async (t) => {
  const { draw, tick, reads } = await fleet(t, says(ROWS, { name: OWN }));
  const { ids } = draw();
  assert.deepEqual(lit(draw()), ["All"], "nothing has been picked since the mod was loaded");
  assert.deepEqual(words(ids.get("fleet-head")), [
    "Fleet:foreground", "9:foreground", "machines:muted", "3:accent", "running:muted", "1:foreground", "idle:muted", "2:ansi1", "in trouble:muted", "$1.73:accent", "an hour for 4 rented:muted",
  ]);
  assert.deepEqual(ids.get("fleet-head").kids.flatMap(({ kids: [figure] }: any) => figure?.textSize ?? []), [20, 20, 20, 20, 16], "the counts, and then the sum");
  assert.ok(!ids.has("fleet-alone"));
  assert.deepEqual(words(ids.get("fleet-columns")), ["Machine", "State", "Running", "Up", "Per hour"].map((word) => `${word}:dim`));
  assert.deepEqual(["yours", "rented"].map((name) => words(ids.get(`fleet-${name}`))), [["Yours · 5:dim", "no cost:dim"], ["Rented · 4:dim"]]);
  /** Each row is a machine's id, the file of its icon with its colour, the colour or edge of its light, and its words. */
  const ALL: [id: string, icon: string, iconColor: string, light: string, words: string[]][] = [
    ["yours-0", "mini", "foreground", "accent", [`${OWN}:foreground`, "Running:accent", "a-card · build:foreground", "1/3:muted", "–:dim", "–:dim"]],
    ["yours-1", "mini", "foreground", "dim", ["mini-1:foreground", "Idle:foreground", "idle 6m:muted", "–:dim", "–:dim"]],
    ["yours-2", "mini", "foreground", "ansi1", ["mini-2:foreground", "Lost:ansi1", `${WHY}:ansi1`, "–:dim", "–:dim"]],
    ["yours-3", "mini", "dim", "dim", ["mini-3:dim", "Off:dim", "–:dim", "–:dim", "–:dim"]],
    ["yours-4", "mini", "dim", "dim", ["mini-4:dim", "Off:dim", "–:dim", "–:dim", "–:dim"]],
    ["rented-0", "cloud", "accent", "accent", ["rent-8:foreground", "Running:accent", "b-card · build:foreground", "38m:muted", "$0.17:accent"]],
    ["rented-1", "cloud", "accent", "ansi1", ["rent-9:foreground", "Lost:ansi1", `${WHY}:ansi1`, "–:dim", "$0.20:accent"]],
    ["rented-2", "cloud", "dim", "dim", ["rent-10:dim", "Off:dim", "–:dim", "38m:dim", "$0.357:accent"]],
    ["rented-3", "cloud", "accent", "accent", ["rent-11:foreground", "Running:accent", "c-card · build:foreground", "1h 12m:muted", "$1.00:accent"]],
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
  for (const [id, tip] of [["yours-2", WHY], ["rented-1", WHY], ["yours-3", OFF], ["rented-2", OFF]]) assert.deepEqual([ids.get(`fleet-${id}-runs`).cut, ids.get(`fleet-${id}-runs`).tip], [true, tip], id);
  assert.equal(ids.get("fleet-yours-0-shard").tip, "Shard 1 of 3");
  assert.deepEqual([ids.get("tile").edge, ids.get("tile").corner], ["border", 8], "the frame of the other tiles");
  tick();
  assert.equal(reads(), 0);
});

/** Each row is a filter, and the sections and the machines that a click on it leaves. */
const PICKS: [filter: string, sections: string[], machines: string[]][] = [
  ["Running", ["Yours · 1", "Rented · 2"], [OWN, "rent-8", "rent-11"]],
  ["Idle", ["Yours · 1"], ["mini-1"]],
  ["In trouble", ["Yours · 1", "Rented · 1"], ["mini-2", "rent-9"]],
  ["Yours", ["Yours · 5"], [OWN, "mini-1", "mini-2", "mini-3", "mini-4"]],
  ["Rented", ["Rented · 4"], ["rent-8", "rent-9", "rent-10", "rent-11"]],
  ["All", ["Yours · 5", "Rented · 4"], [OWN, "mini-1", "mini-2", "mini-3", "mini-4", "rent-8", "rent-9", "rent-10", "rent-11"]],
];
test("the Fleet tile has four filters at the left and two at the right, each with its count, and a click on one lights it alone and keeps only its rows, with the head row as it was", async (t) => {
  const { draw, pick } = await fleet(t, says(ROWS, { name: OWN }));
  const before = draw().ids;
  const row = before.get("fleet-filters");
  assert.deepEqual(row.kids.map((kid: any) => drawn(kid).texts.map(({ text }) => text).join(" ")), ["All 9", "Running 3", "Idle 1", "In trouble 2", "", "Yours 5", "Rented 4"]);
  assert.deepEqual(row.kids.map((kid: any) => kid.grows === true), [false, false, false, false, true, false, false], "all the free room is between the two groups");
  assert.deepEqual(row.kids.map((kid: any) => drawn(kid.kids[0]).ids.get("diamond")?.color), [undefined, undefined, undefined, "ansi1", undefined, undefined, undefined], "only In trouble has a light, before its word");
  for (const [filter, sections, machines] of PICKS) {
    pick(filter);
    const now = draw();
    assert.deepEqual([lit(now), names(now)], [[filter], machines]);
    assert.deepEqual(["yours", "rented"].flatMap((key) => (now.ids.has(`fleet-${key}`) ? [drawn(now.ids.get(`fleet-${key}`)).texts[0]!.text] : [])), sections, filter);
    for (const id of ["fleet-head", "fleet-filters"]) assert.deepEqual(drawn(now.ids.get(id)).texts.map(({ text }) => text), drawn(before.get(id)).texts.map(({ text }) => text), `${id} under ${filter}`);
  }
});

test("a filter of the Fleet tile that keeps no machine says 0, picked or not, has no light, and leaves the list empty", async (t) => {
  const { draw, pick } = await fleet(t, says([row("this Mac", "idle")]));
  const filters = () => drawn(draw().ids.get("fleet-filters"));
  const says0 = () => assert.deepEqual(filters().texts.map(({ text }) => text), ["All", "1", "Running", "0", "Idle", "1", "In trouble", "0", "Yours", "1", "Rented", "0"]);
  says0();
  pick("In trouble");
  says0();
  assert.ok(!filters().ids.has("diamond"), "nothing is in trouble");
  const now = draw();
  assert.deepEqual([lit(now), drawn(now.ids.get("fleet-list")).texts], [["In trouble"], []]);
});

test("the filter picked in the Fleet tile lasts over a visit to Overview and one to Vibe, and Herdr isn't told to keep it", async (t) => {
  const { draw, pick, show, again } = await fleet(t, says(ROWS, { name: OWN }));
  const sets = world.sets.length;
  pick("Idle");
  assert.equal(world.sets.length, sets, "or it would outlive a restart of Herdr");
  show("overview");
  draw();
  show("compute");
  for (const now of [draw(), again()]) assert.deepEqual([lit(now), names(now)], [["Idle"], ["mini-1"]]);
});

test("40 machines in the Fleet tile scroll under the head row, the filters and the column heads, which stay in place, with no section Rented when none is", async (t) => {
  const { draw } = await fleet(t, says([row("this Mac", "idle"), ...Array.from({ length: 39 }, (_, i) => row(`mini-${i}`, "idle"))]));
  const { ids } = draw();
  const list = ids.get("fleet-list");
  assert.equal(list.scrollsY, true);
  const rows = [...drawn(list).ids].filter(([id]) => /^fleet-yours-\d+$/.test(id));
  assert.equal(rows.length, 40);
  assert.ok(rows.every(([, { fixed }]) => fixed), "none is squeezed");
  for (const id of ["fleet-head", "fleet-filters", "fleet-columns"]) assert.deepEqual([ids.get(id).fixed, drawn(list).ids.has(id)], [true, false], id);
  const holding = (el: any) => el.kids.find((kid: any) => drawn(kid).ids.has("fleet-list"));
  const both = holding(ids.get("tile"));
  const left = holding(both);
  assert.equal(left.stacked, "down");
  assert.deepEqual(left.kids.map((kid: any) => kid.elementId), ["fleet-filters", "fleet-columns", "fleet-list"], "one under the other");
  for (const [what, el] of [["the list and the pane", both], ["the left column", left], ["the list", list]]) assert.deepEqual([el.grows, el.leastHigh], [true, 0], `${what} is as high as the room that is left, not as its rows`);
  assert.ok(!ids.has("fleet-rented"));
  assert.deepEqual(words(ids.get("fleet-head")).slice(-4), ["0:foreground", "in trouble:muted", "$0.00:accent", "an hour for 0 rented:muted"]);
});

test("a click on a row of the Fleet tile picks its machine: that row alone is marked, and the pane at the right of the list has the machine for as long as it is there, and again once it is back", async (t) => {
  const MINI = row("you@pick-mini", "busy", { text: "d-card · build", since: NOW, tests: { ended: 41, failed: 0, all: 96 } });
  const RENT = row("you@pick-rent", "unreachable", { more: WHY, rented: { price: 0.17, since: NOW - 52 * MINUTE, cost: 0.15 } });
  const MAC = row("this Mac", "idle");
  const { draw, readAgain } = await fleet(t, says([MAC, MINI, RENT]));
  /** The rows that are marked. */
  const marked = () => [...draw().ids].filter(([id, el]) => /^fleet-(yours|rented)-\d+$/.test(id) && "fill" in el).map(([id, el]) => `${id}:${el.fill}`);
  const pane = () => draw().ids.get("fleet-picked");
  /** Clicks the row, and gives how often that asked to be drawn again. */
  const click = (id: string) => {
    const cx = context();
    draw().ids.get(id).click({}, cx);
    return cx.notified;
  };
  const NONE = ["Pick a machine.:muted"];
  assert.deepEqual([words(pane()), marked()], [NONE, []]);
  assert.deepEqual([pane().wide, pane().fixed, pane().padLeft, pane().edge], [330, true, 16, "border"]);
  const { ids } = draw();
  const both = ids.get("tile").kids.find(({ kids }: any) => kids?.includes(ids.get("fleet-picked")));
  assert.equal(both.stacked, "across");
  assert.deepEqual(both.kids.map((kid: any) => ["fleet-head", "fleet-filters", "fleet-columns", "fleet-list", "fleet-picked"].filter((id) => drawn(kid).ids.has(id))), [["fleet-filters", "fleet-columns", "fleet-list"], ["fleet-picked"]], "the pane is at the right of the filters and the list, and doesn't scroll with it");

  assert.equal(click("fleet-yours-1"), 1);
  assert.deepEqual(marked(), ["fleet-yours-1:selected"]);
  assert.deepEqual(words(pane()), ["pick-mini:foreground", "Running:accent", "Running:muted", "d-card · build · 41 of 96 tests:foreground", "Kind:muted", "yours:foreground"]);
  const icon = () => {
    const [drawing] = draw().ids.get("fleet-picked-head").kids;
    return [drawing.file, drawing.color];
  };
  assert.deepEqual(icon(), ["mods/hive/mini.svg", "foreground"]);
  assert.equal(draw().ids.get("fleet-picked-name").tip, "you@pick-mini");
  const its = draw().ids.get("fleet-picked-line-0");
  assert.deepEqual([its.cut, its.tip], [true, "d-card · build · 41 of 96 tests"]);
  click("fleet-yours-1");
  assert.deepEqual(marked(), ["fleet-yours-1:selected"], "another click leaves it picked");

  assert.equal(click("fleet-rented-0"), 1);
  assert.deepEqual(marked(), ["fleet-rented-0:selected"]);
  assert.deepEqual(words(pane()), ["pick-rent:foreground", "Lost:ansi1", "Kind:muted", "rented:foreground", "Up:muted", "52m · $0.15 so far at $0.17 an hour:foreground"]);
  assert.deepEqual(icon(), ["mods/hive/cloud.svg", "accent"]);

  await readAgain(says([MAC, MINI, row("pick-a-first", "idle", rented(1)), RENT]));
  assert.deepEqual(marked(), ["fleet-rented-1:selected"], "the pick goes with its machine");
  assert.equal(words(pane())[0], "pick-rent:foreground");
  await readAgain(says([MAC, MINI, row("pick-a-first", "idle", rented(1))]));
  assert.deepEqual([words(pane()), marked()], [NONE, []], "it is gone");
  await readAgain(says([MAC, MINI, RENT]));
  assert.deepEqual([words(pane())[0], marked()], ["pick-rent:foreground", ["fleet-rented-0:selected"]], "it is back");
  await readAgain(ends({ name: null, problem: "The dispatcher gave no answer." }));
  assert.deepEqual([draw().ids.has("fleet-picked"), marked()], [false, []], "the dispatcher can't say");
  await readAgain(says([MAC, MINI, RENT]));
  assert.deepEqual([words(pane())[0], marked()], ["pick-rent:foreground", ["fleet-rented-0:selected"]], "the dispatcher can say again");
});

test("a filter of the Fleet tile that leaves out the picked machine keeps it in the pane, which is drawn again as its time goes by", async (t) => {
  const RENT = row("you@hidden-rent", "busy", { text: "e-card · build", since: NOW, ...rented(0.17) });
  const { draw, pick, tick } = await fleet(t, says([row("this Mac", "idle"), RENT]));
  draw().ids.get("fleet-rented-0").click({}, context());
  pick("Idle");
  const now = draw();
  assert.ok(!now.ids.has("fleet-rented-0"), "the filter leaves it out");
  assert.equal(words(now.ids.get("fleet-picked"))[0], "hidden-rent:foreground");
  const up = () => words(draw().ids.get("fleet-picked")).at(-1);
  assert.equal(up(), "38m · $0.10 so far at $0.17 an hour:foreground");
  assert.equal(tick(), 0, "no time has changed");
  t.mock.timers.setTime(NOW + MINUTE);
  assert.equal(tick(), 1);
  assert.equal(up(), "39m · $0.10 so far at $0.17 an hour:foreground");
  assert.equal(tick(), 0, "its time is now the one that it shows");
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

test("the Fleet tile follows the dispatcher from one read to the next: one that can't say, one that runs, none, and one that can't say again", async (t) => {
  const cant = ends({ name: null, problem: "The dispatcher gave no answer." });
  const { draw, readAgain } = await fleet(t, cant);
  /** Whether it has the problem, a machine and the line on no dispatcher. */
  const has = () => ["fleet-problem", "fleet-yours-0", "fleet-alone"].map((id) => draw().ids.has(id));
  assert.deepEqual(has(), [true, false, false]);
  await readAgain(says(ROWS));
  assert.deepEqual(has(), [false, true, false]);
  await readAgain(says([row("this Mac", "idle")], { dispatcher: false }));
  assert.deepEqual(has(), [false, true, true]);
  await readAgain(cant);
  assert.deepEqual(has(), [true, false, false]);
});

const IDLE = [row("this Mac", "idle", { since: NOW - 6 * MINUTE })];
const UP = [row("this Mac", "off"), row("rent-8", "busy", { text: "b-card · build", since: NOW, ...rented(0.17) })];
/** Each row is what is so once some time has gone by since the tile was drawn, the machines, how much time, and whether the tile is then drawn again, with the filter that is picked when it isn't All. */
const LATER: [what: string, rows: object[], ms: number, view: string, visible: boolean, again: number, filter?: string][] = [
  ["a minute, with Compute showing and a machine idle", IDLE, MINUTE, "compute", true, 1],
  ["a minute, with Compute showing and a rented machine up", UP, MINUTE, "compute", true, 1],
  ["too little for a time to change", ROWS, 2000, "compute", true, 0],
  ["a minute, with Overview showing", ROWS, MINUTE, "overview", true, 0],
  ["a minute, with the window out of sight", ROWS, MINUTE, "compute", false, 0],
  ["a minute, with a filter that keeps a machine whose time changed", IDLE, MINUTE, "compute", true, 1, "Idle"],
  ["a minute, with a filter that leaves out the machines whose times changed", ROWS, MINUTE, "compute", true, 0, "In trouble"],
];
for (const [what, rows, ms, view, visible, again, filter] of LATER) {
  test(`after ${what}, the Fleet tile is ${again === 1 ? "drawn again, once" : "not drawn again"}`, async (t) => {
    const { draw, tick, show, pick } = await fleet(t, says(rows));
    if (filter !== undefined) pick(filter);
    draw();
    show(view);
    world.visible = visible;
    t.mock.timers.setTime(NOW + ms);
    assert.equal(tick(), again);
    draw();
    assert.equal(tick(), 0, "its times are now those that it shows");
  });
}
