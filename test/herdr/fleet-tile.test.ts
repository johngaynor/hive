// Starts hive: none
// The tile Fleet of the layout hive-v3, drawn from what the tile Test runs reads and
// shares, and from its own reads of how busy the machines are, and the chat that the
// icon on the row of a lost machine starts. What its rows say is in fleet.test.ts.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, test } from "node:test";
import type { TestContext } from "node:test";
import { THEME, context, fakeHerdr, newWorld, read as drawn, world } from "../fake-herdr.ts";
import { API, endReads, lookOf as iconLook } from "./chat-icon.ts";

const HERDR = path.join(import.meta.dirname, "../../herdr");
const V3 = readFileSync(path.join(HERDR, "layouts/hive-v3.json"), "utf8");
const NOW = new Date(2026, 0, 5, 18, 0).getTime();
const MINUTE = 60_000;
const FAILS = { code: 1, stdout: "", stderr: "file:///x\nError: it broke\n" };

// Ends the reads that a test left running, since tests.js has the next one wait for a run of macs.ts that goes on.
afterEach(async () => {
  for (let i = 0; i < world.reads.length; i++) {
    world.reads[i](FAILS);
    await new Promise(setImmediate);
  }
});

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
  let its = part("v3-fleet-tile");
  /** The `cx` of every call that Fleet had, each of which can start a read. */
  const calls: any[] = [its.cx];
  const call = () => {
    calls.push(context());
    return calls.at(-1);
  };
  if (said !== null) world.reads[0](said);
  await new Promise(setImmediate);
  /** Has the timers of Fleet of that many milliseconds go off, and gives how often it asked to be drawn again. */
  const tick = (every = 2000) => {
    const cx = call();
    for (const { ms, tick } of its.cx.timers) if (ms === every) tick(cx);
    return cx.notified;
  };
  const draw = () => drawn(its.view.render(call()));
  const pick = (filter: string) => {
    const cx = context();
    draw().ids.get(`tab-${filter}`).click({}, cx);
    assert.equal(cx.notified, 1, "it is drawn again");
  };
  return {
    show,
    /** The timers of Fleet, each as how often it goes off. */
    every: its.cx.timers.map(({ ms }: { ms: number }) => ms),
    /** Has the timer of Fleet that reads go off. */
    round: () => its.cx.timers.find(({ ms }: { ms: number }) => ms === 5000).tick(call()),
    /** Has only the timer of Fleet that looks every 2 seconds go off, and gives how often it asked to be drawn again. */
    look: () => lookOf(its.cx, call()),
    /** Has Herdr make the tile anew, beside the first, and gives its look. */
    another() {
      const { cx } = part("v3-fleet-tile");
      return () => lookOf(cx, context());
    },
    /** How often a read that ended has had Herdr draw the tile again. */
    redrawn: (): number => calls.reduce((sum, { later }) => sum + later.notified, 0),
    draw,
    /** Clicks a filter. The pick lasts as long as the module, so All is picked again once the test ends, with Overview showing, so that this starts no read. */
    pick(filter: string) {
      pick(filter);
      t.after(() => {
        show("overview");
        pick("All");
      });
    },
    /** Another view of the tile, as Herdr makes one each time that it loads the layout. */
    again() {
      const { view } = part("v3-fleet-tile");
      return drawn(view.render(context()));
    },
    /** Has Fleet be that wide. */
    widen: (width: number) => void (its.view.width = width),
    tick,
    blink: () => tick(440),
    /** Has Herdr make Fleet anew, as when the layout is loaded again. */
    remake: () => void (its = part("v3-fleet-tile")),
    /** The scripts that Fleet itself has run. */
    reads: () => scripts().slice(asked),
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
/** Has the timer of 2 seconds that a tile asked for with `made` go off with `cx`, and gives how often it asked to be drawn again. */
function lookOf(made: any, cx: any): number {
  made.timers.find(({ ms }: { ms: number }) => ms === 2000).tick(cx);
  return cx.notified;
}
/** `part` and all that it is in, from it up to `el`, or nothing when it isn't in there. */
function wayUp(el: any, part: any): any[] {
  if (el === part) return [el];
  const up = typeof el === "string" ? [] : (el.kids.map((kid: any) => wayUp(kid, part)).find((up: any[]) => up.length > 0) ?? []);
  return up.length > 0 ? [...up, el] : [];
}
/** A click on a part of a machine's row, which goes on to each element that it is in, up to the row, until something stops it, as Herdr's does. */
function pressIn(row: any, part: any): any {
  const elements = wayUp(row, part);
  assert.ok(elements.length > 1, "it is in the row");
  const cx = context();
  for (const el of elements) if (!cx.stopped && "click" in el) el.click({}, cx);
  cx.open = false;
  return cx;
}
/** What fleet-reads.js keeps of the machines. It outlives a tile, and so a test. */
const kept = async () => ((await import("../../herdr/mods/hive/fleet-reads.js")) as any).fleetHistory();
/** What the element was given for each of the keys, with null for one that it wasn't given, which the stand-in kit takes for a method. */
const set = (el: any, ...keys: string[]) => keys.map((key) => (key in el ? el[key] : null));
/** The keys for how high a row makes what is in it: as high as itself, or as high as each is, halfway down or at the top. */
const ACROSS = ["stretched", "middled", "fromStart"];
const words = (tree: any) => drawn(tree).texts.map(({ text, color }) => `${text}:${color}`);
/** The scripts that were run, by their names. */
const scripts = (): string[] => world.asked.map(([, [script]]: [string, [string]]) => path.basename(script));
/** How often reading.ts and macs.ts were run. */
const counts = () => ["reading.ts", "macs.ts"].map((name) => scripts().filter((script) => script === name).length);
/** Ends the last run of `script` with `said`. */
async function end(script: string, said: object) {
  world.reads[scripts().lastIndexOf(script)](said);
  await new Promise(setImmediate);
}
const reading = (cpu: number, memory: number) => ({ cpu, memory, pressure: null });
/** Ends the last runs of both, with this Mac at `cpu` and 1 more in memory, and mini-1 at 10 more than each. */
async function endBoth(cpu: number) {
  await end("reading.ts", ends(reading(cpu, cpu + 1)));
  await end("macs.ts", ends([{ name: "mini-1", reading: reading(cpu + 10, cpu + 11) }]));
}
/** The CPU and memory that the row `id` says. */
const loads = (ids: Map<string, any>, id: string) => ["cpu", "memory"].map((key) => drawn(ids.get(`fleet-${id}-${key}`)).texts[0]!.text);
const DASHES = ["–", "–"];
const TWO = [row("this Mac", "idle"), row("mini-1", "idle")];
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

test("the Fleet tile has the figures in its head row, in the design's sizes, the column heads, and a row for each machine under Yours and Rented, says nothing of no dispatcher while one runs, and doesn't read how the machines stand itself", async (t) => {
  const { draw, tick, every, reads } = await fleet(t, says(ROWS, { name: OWN }));
  const { ids } = draw();
  assert.deepEqual(lit(draw()), ["All"], "nothing has been picked since the mod was loaded");
  assert.deepEqual(words(ids.get("fleet-head")), [
    "Fleet:foreground", "9:foreground", "machines:muted", "3:accent", "running:muted", "1:foreground", "idle:muted", "2:ansi1", "in trouble:muted", "$1.73:accent", "an hour for 4 rented:muted",
  ]);
  assert.deepEqual(ids.get("fleet-head").kids.flatMap(({ kids: [figure] }: any) => figure?.textSize ?? []), [20, 20, 20, 20, 16], "the counts, and then the sum");
  assert.ok(!ids.has("fleet-alone"));
  assert.deepEqual(words(ids.get("fleet-columns")), ["Machine", "State", "CPU", "Memory", "Running", "Up", "Per hour"].map((word) => `${word}:dim`));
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
    assert.deepEqual(words(its), [...says.slice(0, 2), "–:dim", "–:dim", ...says.slice(2)], `${id}, whose CPU and memory weren't read yet`);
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
  assert.deepEqual(every, [2000, 5000, 440]);
  for (const ms of every) {
    tick(ms);
    assert.ok(!reads().includes("tests.ts"), `the timer of ${ms} ms`);
  }
});

test("a row of the Fleet tile has a bar and a percentage for its CPU and its memory, orange from 75% and red from 90%, greyed below that on one that is off, and with no reading a dash beside an empty bar", async (t) => {
  const { draw } = await fleet(t, says([row("this Mac", "busy"), row("mini-1", "idle"), row("mini-2", "off"), row("mini-3", "idle"), row("rent-8", "busy", rented(1))]));
  await end("reading.ts", ends(reading(74, 75)));
  await end("macs.ts", ends([["mini-1", reading(89.4, 89.5)], ["mini-2", reading(12, 80)], ["mini-3", null], ["rent-8", reading(90, 74)]].map(([name, reading]) => ({ name, reading }))));
  const { ids } = draw();
  /** Each row is a machine's id, and the figure, the width of its bar's fill and that fill's colour, of its CPU and its memory. The figure has the fill's colour past a limit. */
  const ALL: [id: string, cpu: unknown[], memory: unknown[]][] = [
    ["yours-0", ["74%:muted", "74%", "accent"], ["75%:blocked", "75%", "blocked"]],
    ["yours-1", ["89%:blocked", "89.4%", "blocked"], ["90%:ansi1", "89.5%", "ansi1"]],
    ["yours-2", ["12%:dim", "12%", "dim"], ["80%:blocked", "80%", "blocked"]],
    ["yours-3", ["–:dim"], ["–:dim"]],
    ["rented-0", ["90%:ansi1", "90%", "ansi1"], ["74%:muted", "74%", "accent"]],
  ];
  for (const [id, ...cells] of ALL) {
    for (const [i, key] of ["cpu", "memory"].entries()) {
      const cell = ids.get(`fleet-${id}-${key}`);
      const [track] = cell.kids;
      assert.deepEqual([...words(cell), ...track.kids.flatMap(({ wide, fill }: any) => [wide, fill])], cells[i], `${id} ${key}`);
      assert.deepEqual([cell.wide, cell.fixed, track.wide, track.high, track.fill], [80, true, 46, 4, "surface"]);
    }
  }
});

/** Each row is how wide the tile is, how much of a row is left for what the machine runs, whether it has Up and Per hour, and how wide the bars are. */
const WIDTHS: [tile: number, left: number, hasAll: boolean, track: number][] = [
  [956, 313, true, 46],
  [754, 111, true, 46],
  [753, 300, false, 16],
  [548, 95, false, 16],
];
for (const [tile, left, hasAll, track] of WIDTHS) {
  test(`in a Fleet tile ${tile} wide, a row has the tile's whole width, with ${left} left for what the machine runs, ${hasAll ? "with" : "without"} Up and Per hour`, async (t) => {
    const { draw, widen } = await fleet(t, says([row("this Mac", "busy", { text: "a-card · build" }), row("rent-8", "idle", rented(0.17))]));
    widen(tile);
    const { ids } = draw();
    const wide = (el: any): number => ("wide" in el ? el.wide : "side" in el ? el.side : 0);
    const frame = ids.get("tile");
    assert.ok(frame.stacked === "down" && frame.kids.includes(ids.get("fleet-list")), "nothing is beside the list");
    /** The frame has 12 of padding and 1 of border on each side. */
    const list = tile - 26 - ids.get("fleet-list").padRight;
    for (const id of ["fleet-columns", "fleet-yours-0", "fleet-rented-0"]) {
      const { kids, apart } = ids.get(id);
      const grows = kids.filter((el: any) => "grows" in el);
      assert.equal(grows.length, 1, `${id} has one part that takes the rest`);
      const taken = kids.reduce((sum: number, el: any) => sum + ("grows" in el ? 0 : wide(el)), apart * (kids.length - 1));
      assert.equal(list - taken, left, id);
    }
    assert.deepEqual(words(ids.get("fleet-columns")), ["Machine", "State", "CPU", "Memory", "Running", ...(hasAll ? ["Up", "Per hour"] : [])].map((word) => `${word}:dim`));
    assert.deepEqual(words(ids.get("fleet-rented-0")).slice(-3), hasAll ? ["Give back:foreground", "38m:muted", "$0.17:accent"] : ["–:dim", "idle:muted", "Give back:foreground"]);
    for (const key of ["cpu", "memory"]) {
      const cell = ids.get(`fleet-rented-0-${key}`);
      assert.equal(cell.kids[0].wide, track);
      assert.ok(cell.wide >= track + cell.apart + 4 * 6.6, "100% fits beside the bar, at 6.6 for a character of the mono font at size 11");
    }
  });
}

for (const bar of [false, true]) {
  test(`with the bottom bar ${bar ? "on" : "off"}, the Fleet tile reads this Mac and the others as Compute comes on and then every 5 seconds, but not while Overview, Cards or Settings shows or the window is hidden`, async (t) => {
    const { draw, round, look, show, every } = await fleet(t, says(TWO), { view: "overview", kept: { "hive-bar": bar } });
    assert.ok(every.includes(5000));
    draw();
    round();
    assert.deepEqual(counts(), [0, 0], "Overview shows");
    show("compute");
    draw();
    draw();
    assert.deepEqual(counts(), [1, 1], "Compute has come on");
    await endBoth(20);
    draw();
    assert.deepEqual(counts(), [1, 1], "it only draws again");
    round();
    assert.deepEqual(counts(), [2, 2]);
    await endBoth(30);
    for (const ms of [0, 5000]) {
      t.mock.timers.setTime(NOW + ms);
      look();
      const { ids } = draw();
      assert.deepEqual([loads(ids, "yours-0"), loads(ids, "yours-1")], [["30%", "31%"], ["40%", "41%"]], `${ms} ms later`);
    }
    assert.deepEqual(counts(), [2, 2], "a look alone reads nothing");
    let count = 2;
    for (const [what, pause, resume] of PAUSES) {
      pause({ show });
      draw();
      round();
      assert.deepEqual(counts(), [count, count], what);
      resume({ show });
      draw();
      count += 1;
      assert.deepEqual(counts(), [count, count], `after ${what}`);
      await endBoth(20);
    }
  });
}

type Views = { show: (view: string) => void };
/** Each row is how the reads pause, and how they start again. */
const PAUSES: [what: string, pause: (views: Views) => void, resume: (views: Views) => void][] = [
  ["Overview showed", ({ show }) => show("overview"), ({ show }) => show("compute")],
  ["Cards showed", ({ show }) => show("cards"), ({ show }) => show("compute")],
  ["Settings showed", ({ show }) => show("settings"), ({ show }) => show("compute")],
  ["the window was hidden", () => (world.visible = false), () => (world.visible = true)],
];

test("the Fleet tile that starts with Compute showing reads without a drawing, and its look every 2 seconds sees Compute come on", async (t) => {
  const { look, show } = await fleet(t, says(TWO));
  assert.deepEqual(counts(), [1, 1]);
  await endBoth(20);
  show("overview");
  look();
  show("compute");
  look();
  assert.deepEqual(counts(), [2, 2]);
});

test("the Fleet tile starts no second read while one runs, and one of the others that is slow doesn't hold up this Mac's", async (t) => {
  const { draw, round } = await fleet(t, says(TWO));
  round();
  assert.deepEqual(counts(), [1, 1]);
  await end("reading.ts", ends(reading(20, 21)));
  round();
  assert.deepEqual(counts(), [2, 1]);
  await end("reading.ts", ends(reading(30, 31)));
  const { ids } = draw();
  assert.deepEqual([loads(ids, "yours-0"), loads(ids, "yours-1")], [["30%", "31%"], DASHES]);
});

test("the Fleet tile and the bottom bar's Machines widget share one run of macs.ts at a time, and both show what it gave", async (t) => {
  const { draw, round } = await fleet(t, says(TWO), { kept: { "hive-bar": true, "hive-bar-off": ["services", "wifi", "usage"] } });
  const { BarSection }: any = await import("../../herdr/mods/hive/bar.js");
  const cx = context();
  const bar = new BarSection(cx);
  const tickBar = () => cx.timers.forEach(({ tick }: any) => tick(context()));
  for (const [i, cpu] of [20, 30].entries()) {
    if (i === 1) {
      tickBar(); // The bar asks first this time.
      round();
    }
    assert.equal(counts()[1], i + 1);
    await end("macs.ts", ends([{ name: "mini-1", reading: reading(cpu, cpu + 1) }]));
    assert.deepEqual(loads(draw().ids, "yours-1"), [`${cpu}%`, `${cpu + 1}%`]);
    assert.deepEqual(drawn(drawn(bar.draw(THEME)).ids.get("bar-machine-1")).texts.map(({ text }) => text).filter((text) => text.endsWith("%")), [`${cpu}%`, `${cpu + 1}%`]);
  }
  world.kept["hive-bar-off"] = ["services", "machines", "wifi", "usage"];
  tickBar();
  assert.equal(world.kept["hive-readings"]["mini-1"].now, null, "the bar drops its figures");
  assert.deepEqual(loads(draw().ids, "yours-1"), ["30%", "31%"], "and the tile keeps its own");
});

const MAC_READ = () => ends(reading(40, 41));
const MINI_READ = () => ends([{ name: "mini-1", reading: reading(40, 41) }]);
const NO_JSON = { code: 0, stdout: "oh no", stderr: "" };
const NO_NODE = () => Promise.reject(new Error("No such program: node"));
/** Each row is a read that fails after one that didn't, how each script then ends, and the figures of this Mac and mini-1 after it. */
const BROKEN: [what: string, here: () => object, others: () => object, loads: string[][]][] = [
  ["reading.ts fails", () => FAILS, MINI_READ, [DASHES, ["40%", "41%"]]],
  ["reading.ts prints no JSON", () => NO_JSON, MINI_READ, [DASHES, ["40%", "41%"]]],
  ["reading.ts can't be started", NO_NODE, MINI_READ, [DASHES, ["40%", "41%"]]],
  ["macs.ts fails", MAC_READ, () => FAILS, [["40%", "41%"], DASHES]],
  ["macs.ts prints no JSON", MAC_READ, () => NO_JSON, [["40%", "41%"], DASHES]],
  ["macs.ts can't be started", MAC_READ, NO_NODE, [["40%", "41%"], DASHES]],
  ["a machine gives no reading", MAC_READ, () => ends([{ name: "mini-1", reading: null }]), [["40%", "41%"], DASHES]],
  ["macs.ts leaves out a machine", MAC_READ, () => ends([]), [["40%", "41%"], DASHES]],
];
for (const [what, here, others, expected] of BROKEN) {
  test(`when ${what}, the Fleet tile has dashes for what wasn't read and no old figure, and reads again`, async (t) => {
    const { draw, round } = await fleet(t, says(TWO));
    await endBoth(20);
    const figures = () => ["yours-0", "yours-1"].map((id) => loads(draw().ids, id));
    assert.deepEqual(figures(), [["20%", "21%"], ["30%", "31%"]]);
    round();
    await end("reading.ts", here());
    await end("macs.ts", others());
    assert.deepEqual(figures(), expected);
    round();
    await endBoth(50);
    assert.deepEqual(figures(), [["50%", "51%"], ["60%", "61%"]]);
  });
}

for (const [what, pause, resume] of [...PAUSES, ["the Mac slept", () => {}, () => {}]] as typeof PAUSES) {
  test(`after ${what}, the Fleet tile has dashes and no old figure, also when a read from before that ends, until it has read again`, async (t) => {
    const { draw, round, look, show } = await fleet(t, says(TWO));
    const slept = what === "the Mac slept";
    const figures = () => ["yours-0", "yours-1"].map((id) => loads(draw().ids, id));
    await endBoth(20);
    figures();
    round(); // Its reads run on into the pause.
    pause({ show });
    t.mock.timers.setTime(NOW + (slept ? MINUTE + 1 : 2000));
    assert.equal(look(), slept ? 1 : 0, "the look every 2 seconds has the tile drawn again, unless it doesn't show");
    resume({ show });
    if (!slept) assert.equal(look(), 1, "and then once it shows again");
    assert.deepEqual(figures(), [DASHES, DASHES]);
    assert.deepEqual(counts(), [2, 2], "no second read while the old ones run");
    const before = await kept();
    await endBoth(60);
    assert.deepEqual(figures(), [DASHES, DASHES], "the old reads count for nothing");
    assert.deepEqual(await kept(), before, "nor are they kept");
    assert.deepEqual(counts(), [3, 3], "it reads again at once");
    await endBoth(70);
    assert.deepEqual(figures(), [["70%", "71%"], ["80%", "81%"]]);
  });
}

test("a read of the Fleet tile that ends while Overview shows is dropped, and starts no other", async (t) => {
  const { draw, look, show } = await fleet(t, says(TWO));
  show("overview");
  look();
  const before = await kept();
  await endBoth(20);
  assert.deepEqual(await kept(), before);
  assert.deepEqual(counts(), [1, 1]);
  show("compute");
  assert.deepEqual(loads(draw().ids, "yours-0"), DASHES);
  assert.deepEqual(counts(), [2, 2]);
});

test("the Fleet tile is drawn again after a read only when a figure that it shows has changed", async (t) => {
  const { draw, round, redrawn } = await fleet(t, says(TWO));
  draw();
  for (const [cpu, memory, times] of [[20, 60, 2], [20.3, 60.3, 0], [21, 60, 2], [21, 95, 2]] as const) {
    if (cpu !== 20) round();
    const before = redrawn();
    await end("reading.ts", ends(reading(cpu, memory)));
    draw();
    await end("macs.ts", ends([{ name: "mini-1", reading: reading(cpu, memory) }]));
    draw();
    assert.equal(redrawn() - before, times, `at ${cpu}% and ${memory}%`);
  }
});

test("the Fleet tile keeps the readings of the last 30 minutes with their times, this Mac's apart from the others', also over a pause and another tile", async (t) => {
  const { round, show, look, another } = await fleet(t, says(TWO));
  /** Those of this test, since the history outlives a tile. */
  const cpus = async () => [(await kept()).here, (await kept()).others["mini-1"] ?? []].map((history) => history.filter(({ cpu }: any) => cpu > 90).map(({ time, cpu }: any) => [time - NOW, cpu]));
  const second = 1000;
  await end("reading.ts", ends(reading(91, 1)));
  await end("macs.ts", ends([{ name: "mini-1", reading: reading(92, 1) }]));
  t.mock.timers.setTime(NOW + 5 * second);
  round();
  await end("reading.ts", FAILS);
  await end("macs.ts", ends([{ name: "mini-1", reading: reading(93, 1) }]));
  const both = [[[0, 91]], [[0, 92], [5 * second, 93]]];
  assert.deepEqual(await cpus(), both);
  show("overview");
  look();
  assert.deepEqual(await cpus(), both, "over a pause");
  const lookAnew = another();
  assert.deepEqual(await cpus(), both, "over another tile");
  t.mock.timers.setTime(NOW + 30 * MINUTE + second);
  show("compute");
  lookAnew();
  await end("reading.ts", ends(reading(94, 1)));
  await end("macs.ts", ends([]));
  assert.deepEqual(await cpus(), [[[30 * MINUTE + second, 94]], [[5 * second, 93]]], "the other tile adds to it, and one that is gone from the others' answer ages out");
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

test("the filter picked in the Fleet tile lasts over a visit to Overview and once Herdr makes the tile anew, and Herdr isn't told to keep it", async (t) => {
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
  for (const id of ["fleet-head", "fleet-filters", "fleet-columns", "fleet-picked"]) assert.deepEqual([ids.get(id).fixed, drawn(list).ids.has(id)], [true, false], id);
  assert.deepEqual([list.grows, list.leastHigh], [true, 0], "the list is as high as the room that is left, not as its rows");
  assert.ok(!ids.has("fleet-rented"));
  assert.deepEqual(words(ids.get("fleet-head")).slice(-4), ["0:foreground", "in trouble:muted", "$0.00:accent", "an hour for 0 rented:muted"]);
});

test("a click on a row of the Fleet tile picks its machine: that row alone is marked, and the pane under the list has the machine for as long as it is there, and again once it is back", async (t) => {
  const MINI = row("you@pick-mini", "busy", { text: "d-card · build", since: NOW, tests: { ended: 41, failed: 0, all: 96 } });
  const RENT = row("you@pick-rent", "unreachable", { more: WHY, rented: { price: 0.17, since: NOW - 52 * MINUTE, cost: 0.15 } });
  const MAC = row("this Mac", "idle");
  const { draw, readAgain, widen } = await fleet(t, says([MAC, MINI, RENT]));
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
  /** What the two cells say before a read. */
  const UNREAD = ["CPU", "Memory"].flatMap((name) => [`${name}:muted`, "–:dim", "30 min ago:dim", "now:dim"]);
  assert.deepEqual([words(pane()), marked()], [NONE, []]);
  /** That the pane is under the list, as wide as the tile, with a line and room over what it holds, and doesn't scroll with the list. */
  const isUnder = () => {
    const { stacked, kids } = draw().ids.get("tile");
    assert.deepEqual([stacked, kids.map((kid: any) => kid.elementId)], ["down", ["fleet-head", "fleet-filters", "fleet-columns", "fleet-list", "fleet-picked"]]);
    assert.deepEqual(set(pane(), "spans", "fixed", "edge", "edgeTop", "padTop", "wide", "edgeLeft", "padLeft"), [true, true, "border", 1, 10, null, null, null]);
  };
  isUnder();

  assert.equal(click("fleet-yours-1"), 1);
  assert.deepEqual(marked(), ["fleet-yours-1:selected"]);
  isUnder();
  widen(1000);
  const [, body, ...more] = pane().kids;
  assert.deepEqual([pane().apart, more.length, body.stacked, body.high, body.fixed, body.apart], [8, 0, "across", 112, true, 16]);
  /** Of the 1000, 26 are the frame's and 32 the gaps'. The first column has 1.25 parts of 3.25 of the rest, and the other two share what it leaves. */
  assert.deepEqual(body.kids.map((kid: any) => set(kid, "wide", "fixed", "grows", "edge", "edgeLeft", "padLeft", "leastWide", "centred")), [
    [362, true, null, null, null, null, 0, true],
    [null, null, true, "border", 1, 16, 0, true],
    [null, null, true, "border", 1, 16, 0, null],
  ], "none is made wider by what it holds, and the cells and the lines are halfway down");
  assert.deepEqual(body.kids.map((kid: any) => ["fleet-picked-cells", "fleet-picked-line-0", "fleet-picked-runs"].filter((id) => drawn(kid).ids.has(id))), [["fleet-picked-cells"], ["fleet-picked-line-0"], ["fleet-picked-runs"]]);
  widen(Infinity); // As before Herdr has said how wide the tile is.
  assert.deepEqual(pane().kids[1].kids.map((kid: any) => set(kid, "wide", "grows")), Array(3).fill([null, true]));
  assert.deepEqual(words(pane()), ["pick-mini:foreground", "Running:accent", ...UNREAD, "Running:muted", "d-card · build · 41 of 96 tests:foreground", "Kind:muted", "yours:foreground", "Its runs:dim", "Looking…:muted"]);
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
  assert.deepEqual(words(pane()), ["pick-rent:foreground", "Lost:ansi1", ...UNREAD, "Kind:muted", "rented:foreground", "Up:muted", "52m · $0.15 so far at $0.17 an hour:foreground", "Its runs:dim", "Looking…:muted"]);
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
  const up = () => words(draw().ids.get("fleet-picked-line-2")).at(-1);
  assert.equal(up(), "38m · $0.10 so far at $0.17 an hour:foreground");
  assert.equal(tick(), 0, "no time has changed");
  t.mock.timers.setTime(NOW + MINUTE);
  assert.equal(tick(), 1);
  assert.equal(up(), "39m · $0.10 so far at $0.17 an hour:foreground");
  assert.equal(tick(), 0, "its time is now the one that it shows");
});

/** The Fleet tile with this Mac and those machines, whose names no test before had, and what is there to pick one and to end the reads of its runs. */
async function picking(t: TestContext, machines: object[]) {
  const saying = (machines: object[]) => says([row("this Mac", "idle"), ...machines]);
  const it = await fleet(t, saying(machines));
  /** Where in world.asked each read of a machine's runs is. */
  const places = () => world.asked.flatMap(([, [script]]: [string, string[]], i: number) => (script!.endsWith("/machine-runs.ts") ? [i] : []));
  return {
    ...it,
    /** Clicks the machine's row, the first of which is 1, after this Mac's. */
    click(at: number) {
      const cx = context();
      it.draw().ids.get(`fleet-yours-${at}`).click({}, cx);
      cx.open = false;
      return cx;
    },
    /** The machines whose runs were read, one for each read. */
    asked: () => places().map((i: number) => world.asked[i][1][1]),
    /** Ends the read of that number, from 0, or the last one. */
    async end(ended: object, read = -1) {
      world.reads[places().at(read)](ended);
      await new Promise(setImmediate);
    },
    /** Has the dispatcher say that the machines stand so. */
    stand: (...machines: object[]) => it.readAgain(saying(machines)),
    /** What the pane says under Its runs. */
    list: () => words(it.draw().ids.get("fleet-picked-runs")),
  };
}
test("the pane of the Fleet tile has a cell each for the picked machine's CPU and memory, with the figure now, in the colour of its row, also for one that is off, over 15 places for the last 30 minutes, says in its head what is high, and is drawn again as a bar moves on", async (t) => {
  // Its readings go by its full name, and the pane says the short one.
  const it = await picking(t, [row("you@cells-1", "idle"), row("cells-2", "off")]);
  const read = (its: object | null) => end("macs.ts", ends([{ name: "you@cells-1", reading: its }, { name: "cells-2", reading: reading(12, 80) }]));
  /** The time in seconds after the start. */
  const at = (seconds: number) => t.mock.timers.setTime(NOW + seconds * 1000);
  it.click(1);
  await read(reading(20, 74));
  at(240);
  it.round();
  await read(reading(95, 83));
  const pane = () => {
    const { ids } = it.draw();
    const cells = ids.get("fleet-picked-cells").kids;
    return {
      head: words(ids.get("fleet-picked-head")),
      cells: cells.map(words),
      /** The bars, each as its place, height, colour and opacity. */
      bars: ["cpu", "memory"].map((key) => {
        const { kids, high } = ids.get(`fleet-picked-${key}-chart`);
        assert.deepEqual([kids.length, high, kids.every((place: any) => place.grows)], [15, 24, true], "each place is as wide, also an empty one");
        return kids.flatMap((bar: any, i: number) => ("fill" in bar ? [[i, bar.high, bar.fill, bar.alpha]] : []));
      }),
    };
  };
  const LABELS = ["30 min ago:dim", "now:dim"];
  assert.deepEqual(pane(), {
    head: ["cells-1:foreground", "Idle:foreground", "CPU high:ansi1", "memory high:blocked"],
    cells: [["CPU:muted", "95%:ansi1", ...LABELS], ["Memory:muted", "83%:blocked", ...LABELS]],
    bars: [[[12, "20%", "muted", 0.7], [14, "95%", "ansi1", 1]], [[12, "74%", "muted", 0.7], [14, "83%", "blocked", 1]]],
  });
  assert.deepEqual(words(it.draw().ids.get("fleet-yours-1-cpu")), ["95%:ansi1"], "as in its row");
  const parts = it.draw().ids.get("fleet-picked-head").kids;
  assert.equal(parts.findIndex((el: any) => "grows" in el), parts.length - 1, "what is high is beside the state, before the room that is left");

  for (const seconds of [285, 330, 359]) {
    at(seconds);
    assert.equal(it.look(), 0, `${seconds} s: no bar has moved`);
  }
  at(360);
  assert.equal(it.look(), 1, "only the bars have moved");
  const MOVED = [[[11, "20%", "muted", 0.7], [13, "95%", "ansi1", 0.7]], [[11, "74%", "muted", 0.7], [13, "83%", "blocked", 0.7]]];
  assert.deepEqual(pane().bars, MOVED);

  it.round();
  await read(null);
  assert.deepEqual(pane(), {
    head: ["cells-1:foreground", "Idle:foreground"],
    cells: [["CPU:muted", "–:dim", ...LABELS], ["Memory:muted", "–:dim", ...LABELS]],
    bars: MOVED,
  }, "a read that failed leaves the bars from before it");
  it.round();
  await read(reading(50, 60));
  assert.deepEqual([pane().cells.map((cell: string[]) => cell[1]), pane().bars.map((bars) => bars.at(-1))], [["50%:muted", "60%:muted"], [[14, "50%", "foreground", 1], [14, "60%", "foreground", 1]]]);

  it.click(2);
  const off = pane();
  assert.deepEqual([off.head, off.cells.map((cell: string[]) => cell[1])], [["cells-2:dim", "Off:dim", "memory high:blocked"], ["12%:dim", "80%:blocked"]], "one that is off is greyed below a limit");
  assert.deepEqual(["cpu", "memory"].flatMap((key) => words(it.draw().ids.get(`fleet-yours-2-${key}`))), ["12%:dim", "80%:blocked"], "as in its row");
});

const CARD = { id: "LAB-7", title: "Cache the order list" };
/** Each row is a run as machine-runs.ts prints it, the colour of its light, which is only an edge for a run that says neither, its words, and its tooltip. */
const RUNS: [run: object, light: string, words: string[], tip: string][] = [
  [{ card: CARD, repo: "api", passed: true, tests: 185, seconds: 362 }, "ansi2", ["Cache the order list:foreground", "185 passed:ansi2", "6m 02s:dim"], "LAB-7 · Cache the order list"],
  [{ card: { id: null, title: "Export as JSON" }, repo: "api", passed: false, tests: 92, seconds: 3900 }, "ansi1", ["Export as JSON:foreground", "failed:ansi1", "1h 05m:dim"], "Export as JSON"],
  [{ repo: "api", passed: true, seconds: 8.4 }, "ansi2", ["api:foreground", "passed:ansi2", "0m 08s:dim"], "api"],
  [{ repo: "web", seconds: 60 }, "dim", ["web:foreground", "–:dim", "1m 00s:dim"], "web"],
];

test("the pane of the Fleet tile lists the runs of the picked machine under Its runs, each with its card or repo, how it went and how long it took, scrolls them under what stays, and says when there is none", async (t) => {
  const it = await picking(t, [row("runs-1", "idle")]);
  const click = it.click(1);
  assert.deepEqual(it.list(), ["Looking…:muted"]);
  await it.end(ends({ runs: RUNS.map(([run]) => run) }));
  assert.equal(click.later.notified, 1, "it is drawn again once they are read");
  const { ids } = it.draw();
  RUNS.forEach(([, light, says, tip], i) => {
    const run = ids.get(`fleet-picked-run-${i}`);
    const [lamp, what] = run.kids;
    assert.deepEqual([words(run), "fill" in lamp ? lamp.fill : lamp.edge, run.tip, what.cut, run.fixed, run.high], [says, light, tip, true, true, 21]);
    const took = run.kids.at(-1);
    assert.deepEqual([took.leastWide, "wide" in took], [44, false], "the design's width, or more for a time that needs it");
  });
  const list = ids.get("fleet-picked-runs");
  assert.deepEqual([list.scrollsY, list.grows, list.leastHigh, list.kids.length], [true, true, 0, RUNS.length], "it is as high as the room that is left");
  const body = ids.get("fleet-picked-body");
  const [heading, last, ...more] = body.kids.at(-1).kids;
  assert.deepEqual([set(body, ...ACROSS), body.kids.at(-1).leastHigh], [[true, null, null], 0], "the column is as high as the row, not as its runs");
  assert.deepEqual([words(heading), heading.fixed, last === list, more.length], [["Its runs:dim"], true, true, 0], "what is over it stays");
  it.click(1);
  assert.equal(it.list().length, 3 * RUNS.length, "a new read of the same machine leaves them until it ends");
  await it.end(ends({ runs: [] }));
  assert.deepEqual(it.list(), ["No runs yet.:muted"]);
});

test("the runs of a machine are read once as it is picked, and twice once it stands in another way, as when a run on it has ended, since the line of that may come late, and not else", async (t) => {
  const NAME = "you@runs-2";
  const other = row("runs-3", "idle", { since: NOW });
  const busy = (since: number) => row(NAME, "busy", { since });
  const idle = (since: number) => row(NAME, "idle", { since });
  const runs = (count: number) => ends({ runs: Array.from({ length: count }, () => ({ repo: "api", passed: true, tests: 1, seconds: 1 })) });
  const it = await picking(t, [busy(NOW), other]);
  it.tick();
  it.click(1);
  assert.deepEqual(world.asked.at(-1), ["node", ["/home/herdr/mods/hive/machine-runs.ts", NAME]]);
  await it.end(runs(0));
  /** How often they are read in four looks of the tile, each of which ends with that many runs. */
  const reads = async (count: number) => {
    const before = it.asked().length;
    for (let i = 0; i < 4; i++) {
      const had = it.asked().length;
      it.tick();
      if (it.asked().length > had) await it.end(runs(count));
    }
    assert.ok(it.asked().every((name: string) => name === NAME));
    return it.asked().length - before;
  };
  assert.equal(await reads(0), 0, "nothing has changed");
  await it.stand(busy(NOW), row("runs-3", "busy", { since: NOW + 1 }));
  assert.equal(await reads(0), 0, "another machine has");
  await it.stand({ ...busy(NOW), tests: { ended: 5, failed: 0, all: 9 } }, other);
  assert.equal(await reads(0), 0, "its run goes on");

  await it.stand(idle(NOW + 2), other);
  it.tick();
  await it.end(runs(0)); // The line of the run isn't there yet.
  assert.deepEqual(it.list(), ["No runs yet.:muted"]);
  assert.equal(await reads(1), 1);
  assert.equal(it.list().length, 3);

  await it.stand(idle(NOW + 3), other);
  assert.equal(await reads(2), 2, "a run came and went between two looks");
  await it.stand(busy(NOW + 4), other);
  await reads(2);
  it.show("overview");
  await it.stand(idle(NOW + 5), other);
  assert.equal(await reads(3), 0, "Overview shows");
  it.show("compute");
  world.visible = false;
  assert.equal(await reads(3), 0, "the window is out of sight");
  world.visible = true;
  assert.equal(await reads(3), 2);
  assert.equal(it.list().length, 9);
  await it.stand(other);
  assert.equal(await reads(3), 0, "it is gone");
});

/** Each row is why a machine isn't listed as its row is clicked, just before the tile is drawn without it, and what tests.ts then says, given what it says without the machine. */
const GONE: [what: string, said: (without: object) => object][] = [
  ["the dispatcher no longer has it", (without) => without],
  ["the dispatcher can't say", () => ends({ name: null, problem: "The dispatcher gave no answer." })],
];
for (const [i, [what, said]] of GONE.entries()) {
  test(`the runs of a machine that is picked just as ${what} are read once it is listed again`, async (t) => {
    const [first, late] = [row(`before-${i}`, "idle"), row(`late-${i}`, "idle")];
    const it = await picking(t, [first, late]);
    it.click(1);
    await it.end(ends({ runs: [] }));
    const old = it.draw().ids.get("fleet-yours-2");
    await it.readAgain(said(says([row("this Mac", "idle"), first])));
    old.click({}, context());
    it.tick();
    assert.deepEqual(it.asked(), [first.name], "there is nothing to read of it yet");
    await it.stand(first, late);
    assert.deepEqual(it.list(), ["Looking…:muted"]);
    it.tick();
    await it.end(ends({ runs: [] }));
    assert.deepEqual(it.list(), ["No runs yet.:muted"]);
    it.tick();
    assert.deepEqual(it.asked(), [first.name, late.name], "once");
  });
}

test("what a read says of a machine that was picked before is dropped, and so is what an older read of the picked one says after a newer one, and neither that nor a read that says nothing new has the window drawn again", async (t) => {
  const it = await picking(t, [row("runs-4", "idle"), row("runs-5", "idle")]);
  const says = (repo: string) => ends({ runs: [{ repo, passed: true, seconds: 1 }] });
  it.click(1);
  await it.end(says("first"));
  const before = it.click(1);
  const click = it.click(2);
  assert.deepEqual(it.list(), ["Looking…:muted"], "not those of the machine before");
  await it.end(says("late"), 1);
  assert.deepEqual(it.list(), ["Looking…:muted"]);
  await it.end(says("second"));
  assert.equal(click.later.notified, 1);
  assert.equal(it.list()[0], "second:foreground");
  const older = [it.click(1), it.click(2)];
  it.click(2);
  await it.end(says("newest"), 5);
  for (const old of [3, 4]) await it.end(says("late"), old);
  assert.equal(it.list()[0], "newest:foreground");
  const same = it.click(2);
  await it.end(says("newest"));
  assert.deepEqual([before, ...older, same].map(({ later }) => later.notified), [0, 0, 0, 0]);
});

test("a Fleet tile that is made anew while the runs of the picked machine are read shows them once that has ended", async (t) => {
  const it = await picking(t, [row("runs-6", "idle")]);
  it.click(1);
  it.remake();
  it.draw();
  assert.equal(it.tick(), 0);
  await it.end(ends({ runs: [] }));
  assert.equal(it.tick(), 1);
  assert.deepEqual(it.list(), ["No runs yet.:muted"]);
  assert.deepEqual([it.tick(), it.asked().length], [0, 1]);
});

/** Each row is how machine-runs.ts ended, and why the runs couldn't be read. */
const UNREAD: [what: string, ended: () => object, why: string][] = [
  ["can't read the file", () => ends({ problem: "EACCES: permission denied" }), "EACCES: permission denied"],
  ["gives a reason of two lines", () => ends({ problem: "It broke.\nNo one knows why." }), "It broke.\nNo one knows why."],
  ["fails", () => ({ code: 1, stdout: "", stderr: "file:///x\nError: it broke\n" }), "it broke"],
  ["can't be started", () => Promise.reject(new Error("No such program: node")), "No such program: node"],
];
for (const [what, ended, why] of UNREAD) {
  test(`when machine-runs.ts ${what}, the pane of the Fleet tile says why in red in place of the runs, until a read works`, async (t) => {
    const it = await picking(t, [row(`unread-${why}`, "idle")]);
    it.click(1);
    await it.end(ends({ runs: [] }));
    it.click(1);
    await it.end(ended());
    const said = `Couldn't read its runs: ${why}`;
    assert.deepEqual(it.list(), [`${said.replace("\n", " ")}:ansi1`]);
    const { tip, cut } = it.draw().ids.get("fleet-picked-problem");
    assert.deepEqual([tip, cut], [said, true]);
    it.click(1);
    await it.end(ends({ runs: [] }));
    assert.deepEqual(it.list(), ["No runs yet.:muted"]);
  });
}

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
    const { draw, tick, blink, show, pick } = await fleet(t, says(rows));
    if (filter !== undefined) pick(filter);
    draw();
    show(view);
    world.visible = visible;
    t.mock.timers.setTime(NOW + ms);
    assert.equal(tick(), again);
    assert.deepEqual([tick(5000), blink()], [0, 0], "the timers that read and that blink ask for no drawing");
    draw();
    assert.equal(tick(), 0, "its times are now those that it shows");
  });
}

const STATES = ["busy", "idle", "unreachable", "off"];
/** What the pane's button says for a rented machine in each state that has one. */
const OFFERS: Record<string, string> = { busy: "Give back when done", idle: "Give back" };
for (const state of STATES) {
  test(`of a machine of yours and a rented one that are ${state}, ${state === "idle" ? "only the rented one" : "neither"} has Give back in its row, and ${state in OFFERS ? `only the rented one has ${OFFERS[state]}` : "neither has a button"} in the pane, and ${state === "unreachable" ? "each has a chat icon in its row alone" : "none has a chat icon"}`, async (t) => {
    // Names of its own for each state, since the pick outlasts a test.
    const { draw } = await fleet(t, says([row("this Mac", state), row(`mini-${state}`, state), row(`rent-${state}`, state, rented(0.17))]));
    const { ids } = draw();
    const MACHINES = ["yours-0", "yours-1", "rented-0"];
    assert.deepEqual(MACHINES.map((id) => words(ids.get(`fleet-${id}`)).includes("Give back:foreground")), [false, false, state === "idle"]);
    assert.deepEqual([...ids.keys()].filter((id) => /-back$/.test(id)), state === "idle" ? ["fleet-rented-0-back"] : []);
    const hasIcons = () => assert.deepEqual([...draw().ids.keys()].filter((id) => /-chat$/.test(id)), state === "unreachable" ? MACHINES.map((id) => `fleet-${id}-chat`) : []);
    hasIcons();
    const offered = MACHINES.map((id) => {
      draw().ids.get(`fleet-${id}`).click({}, context());
      hasIcons();
      const back = draw().ids.get("fleet-picked-back");
      return back === undefined ? null : words(back).join(" ");
    });
    assert.deepEqual(offered, [null, null, state in OFFERS ? `${OFFERS[state]}:foreground` : null]);
  });
}

let used = 100;
/** The Fleet tile with this Mac and two rented machines that no test before had, since the tile keeps what became of each, and what is there to give them back. `aws` is the one that a test is of, and `other` the one after it, which stays idle. A machine's row is found by its name. */
async function giving(t: TestContext) {
  const [aws, other] = [`rent-${used++}`, `rent-${used++}`];
  /** What tests.ts says with the machine in that state, or without it for null. */
  const saying = (state: string | null, more: object = rented(0.17)) => says([row("this Mac", "idle"), ...(state === null ? [] : [row(`ubuntu@${aws}`, state, more)]), row(`ubuntu@${other}`, "idle", rented(0.17))]);
  const it = await fleet(t, saying("idle"));
  /** The elements of a machine's row, or of what is with it, by the end of their ids, with "" for the row itself, and all that the list has. */
  const its = (which = aws) => {
    const { ids } = it.draw();
    const [id] = [...ids].find(([, el]) => el.tip === `ubuntu@${which}`) ?? assert.fail("it has no row");
    return Object.assign((what: string) => ids.get(id.replace(/-name$/, what && `-${what}`)), { list: ids.get("fleet-list").kids as any[] });
  };
  /** What a button says, and whether it takes a click, or null for none. */
  const told = (el: any) => (el === undefined ? null : [words(el).join(" "), "click" in el, "pointer" in el]);
  /** The button in its row. */
  const button = (which = aws) => told(its(which)("back"));
  /** The button in the pane, as an element, and why the picked machine couldn't be given back, as the pane has it: what shows, its colour, and whether that is cut short. */
  const paneBack = () => it.draw().ids.get("fleet-picked-back");
  const paneFailure = () => {
    const el = it.draw().ids.get("fleet-picked-failed");
    return el === undefined ? null : [...words(el), "cut" in el];
  };
  /** The buttons in its row and in the pane. */
  const buttons = () => [button(), told(paneBack())];
  /** Runs what a click on that button does, as it was drawn then. */
  const run = (el: any) => {
    const cx = context();
    el.click({}, cx);
    cx.open = false; // The call has returned, as it does before the command ends.
    return cx;
  };
  /** A click on a part of a machine's row, by the end of its id. */
  const press = (what: string, which = aws) => {
    const found = its(which);
    return pressIn(found(""), found(what));
  };
  /** What the pane says first, and the names of the machines whose rows are marked. */
  const picked = () => {
    const { ids } = it.draw();
    return [drawn(ids.get("fleet-picked")).texts[0]!.text, [...ids].filter(([id, el]) => /^fleet-(yours|rented)-\d+$/.test(id) && "fill" in el).map(([id]) => ids.get(`${id}-name`).tip)];
  };
  /** Why it couldn't be given back, which is right under its row: what shows, its colour, whether that is cut short, and its tooltip. */
  const failure = (which = aws) => {
    const found = its(which);
    const el = found("failed");
    if (el === undefined) return null;
    assert.ok(found.list[found.list.indexOf(found("")) + 1] === el, "it comes right after the machine's row");
    return [...words(el), el.cut, el.tip];
  };
  /** What give-back.ts was run with, each time. */
  const given = () => world.asked.filter(([, [script]]: [string, string[]]) => script!.endsWith("/give-back.ts"));
  /** Ends the give-back of a machine that was started last. */
  const end = async (ended: object, which = aws) => {
    world.reads[world.asked.lastIndexOf(given().findLast(([, [, name]]: [string, string[]]) => name === which))](ended);
    await new Promise(setImmediate);
  };
  return { ...it, aws, other, saying, its, button, buttons, paneBack, paneFailure, run, press, picked, click: (which = aws) => run(its(which)("back")), failure, given, end };
}
const IDLE_BUTTON = ["Give back:foreground", true, true];
const AT_WORK = ["Giving back…:muted", false, false];
const DONE = { code: 0, stdout: "Gave it back.\n", stderr: "" };

test("a click on Give back runs give-back.ts for that machine by the name that AWS has, once, with 2 hours to end, and doesn't count as one on its row", async (t) => {
  const it = await giving(t);
  assert.deepEqual(it.button(), IDLE_BUTTON);
  const before = it.its()("back");
  const NONE = ["Pick a machine.", []];
  assert.deepEqual(it.picked(), NONE);
  const click = it.press("back");
  assert.equal(click.notified, 1);
  assert.deepEqual(it.picked(), NONE, "a click on Give back");
  it.run(before); // The second of a double click, before the button is drawn anew.
  assert.deepEqual(it.button(), AT_WORK);
  it.press("back");
  assert.deepEqual(it.picked(), NONE, "a click on Giving back…");
  assert.deepEqual(it.given(), [["node", ["/home/herdr/mods/hive/give-back.ts", it.aws], { timeout: 7_200_000 }]]);
  await it.end(DONE);
  assert.equal(click.later.notified, 1, "it is drawn again once the command has ended");
  assert.deepEqual([it.button(), it.failure()], [IDLE_BUTTON, null], "while the dispatcher still has it as idle");
  it.press("name");
  assert.deepEqual(it.picked(), [it.aws, [`ubuntu@${it.aws}`]], "a click beside the button is one on the row");
  assert.equal(it.given().length, 1);
});

test("Giving back… stays and takes no click whatever state the machine has meanwhile, with no chat icon until that has ended, also in a tile that is made anew", async (t) => {
  const it = await giving(t);
  it.click();
  assert.deepEqual(it.button(), AT_WORK);
  for (const said of [...STATES.map((state) => it.saying(state)), it.saying("unreachable", {})]) {
    await it.readAgain(said);
    assert.deepEqual([it.button(), it.its()("chat")], [AT_WORK, undefined]);
  }
  it.remake();
  assert.deepEqual([it.button(), it.its()("chat")], [AT_WORK, undefined]);
  assert.equal(it.tick(), 0);
  await it.end(DONE);
  assert.equal(it.tick(), 1, "the new tile, which wasn't clicked, sees that it has ended");
  assert.equal(it.button(), null);
  assert.equal(it.its()("chat").color, "ansi1", "it is still lost");
});

const LOOK = "Look into this machine in a chat";
/** The ids of the rows that are marked. */
const markedIn = ({ ids }: ReturnType<typeof drawn>) => [...ids].filter(([id, el]) => /^fleet-(yours|rented)-\d+$/.test(id) && "fill" in el).map(([id]) => id);
/** Each row is a lost machine, the id of its row, and the first message of the chat about it. */
const CHATS: [what: string, machine: object, id: string, first: string][] = [
  ["a rented machine", row("ubuntu@rent-12037", "unreachable", { more: WHY, ...rented(0.17) }), "rented-0", `Look into the machine ubuntu@rent-12037, which is rented and lost: ${WHY}.`],
  ["one of yours", row("you@mini-7", "unreachable", { more: WHY }), "yours-1", `Look into the machine you@mini-7, which is yours and lost: ${WHY}.`],
  ["one whose reason has several lines", row("mini-8", "unreachable", { more: "can't run the tests: it broke.\nNo one\nknows why\n" }), "yours-1", "Look into the machine mini-8, which is yours and lost: can't run the tests: it broke. No one knows why."],
  ["one whose reason ends in a full stop", row("rent-9", "unreachable", { more: "can't run the tests: It has gone.", ...rented(0.2, null) }), "rented-0", "Look into the machine rent-9, which is rented and lost: can't run the tests: It has gone."],
];
for (const [what, machine, id, first] of CHATS) {
  test(`a click on the red chat icon in the row of ${what} that is lost starts one chat in the folder of the Herdr space, whose first message has the machine and the whole reason on one line, and doesn't pick the row`, async (t) => {
    const { draw } = await fleet(t, says([row("this Mac", "idle"), machine]));
    world.spaces = [API];
    const part = (what = "") => draw().ids.get(`fleet-${id}${what}`);
    assert.deepEqual(iconLook(part("-chat")), ["ansi1", "foreground", true, true, LOOK]);
    /** A click on the icon as it is drawn now, and the widths of what it is in, under the row. */
    const press = () => {
      const { ids } = draw();
      const [its, icon] = [ids.get(`fleet-${id}`), ids.get(`fleet-${id}-chat`)];
      pressIn(its, icon);
      return wayUp(its, icon).slice(0, -1).flatMap((el) => ("wide" in el ? [el.wide] : []));
    };
    const from = world.asked.length;
    assert.deepEqual(press(), [104], "it is in the box of Give back");
    press();
    assert.deepEqual(scripts().slice(from), ["cards.ts", "chat-account.ts"], "the second click, while the chat starts, starts none, and no runs are read as for a pick");
    await endReads(from);
    assert.equal(world.hcs.length, 1);
    const [args] = world.hcs[0];
    assert.deepEqual(args.slice(4, 8), ["--cwd", "/code/api", "--label", "hive.chat=/code/api"]);
    assert.equal(args.at(-2), first);
    assert.deepEqual(world.kept["hive-chats"], { "/code/api": "t1" }, "it is picked in the Chat section");
    assert.deepEqual(markedIn(draw()), []);
    assert.ok(!draw().ids.has("fleet-chat-why"));
  });
}

// Each row is why no chat can start, the Herdr spaces that there are then, and what the icon says.
for (const [what, spaces, why] of [
  ["with no Herdr space open", [{ ...API, active: false }], "Open a space to chat in it."],
  ["in a Herdr space on another computer", [{ ...API, machine: "you@mini-1" }], "Chats run only on this computer, and this space is on another one."],
] as [string, object[], string][]) {
  test(`${what}, the chat icon of a lost machine is dimmed, says why when you point at it, and a click on it starts no chat and doesn't pick the row`, async (t) => {
    const { draw } = await fleet(t, says([row("this Mac", "idle"), row("mini-dim", "unreachable", { more: WHY })]));
    world.spaces = spaces;
    const { ids } = draw();
    const icon = ids.get("fleet-yours-1-chat");
    assert.deepEqual(iconLook(icon), ["dim", null, false, false, why]);
    const asked = world.asked.length;
    pressIn(ids.get("fleet-yours-1"), icon);
    assert.deepEqual([markedIn(draw()), world.hcs.length, world.asked.length], [[], 0, asked]);
  });
}

test("when the chat about a lost machine can't start, the Fleet tile says why in red between the column heads and the list, while a row there has the icon, until a chat starts", async (t) => {
  const { draw, pick } = await fleet(t, says([row("this Mac", "idle"), row("mini-stuck", "unreachable", { more: WHY })]));
  world.spaces = [API];
  const click = async () => {
    const from = world.asked.length;
    draw().ids.get("fleet-yours-1-chat").click({}, context());
    await endReads(from);
  };
  /** What is between the column heads and the list, each as its id and its words. */
  const between = () => {
    const { kids } = draw().ids.get("tile");
    const at = (id: string) => kids.findIndex((kid: any) => kid.elementId === id);
    return kids.slice(at("fleet-columns") + 1, at("fleet-list")).map((kid: any) => [kid.elementId, ...words(kid)]);
  };
  assert.deepEqual(between(), []);
  world.hcEnds = { code: 1, stdout: "", stderr: "no room\n" };
  await click();
  const failed = [["fleet-chat-why", "Couldn't start a chat: no room:ansi1"]];
  assert.deepEqual(between(), failed);
  pick("Idle");
  assert.deepEqual(between(), [], "no row has an icon that could start the next chat");
  pick("All");
  assert.deepEqual(between(), failed);
  world.hcEnds = null;
  await click();
  assert.equal(world.hcs.length, 2);
  assert.deepEqual(between(), []);
});

test("why a chat couldn't start isn't in the Fleet tile while the only lost machine is on its way back, and so has no icon, and is there again once that has ended", async (t) => {
  const it = await giving(t);
  world.spaces = [API];
  const why = () => it.draw().ids.has("fleet-chat-why");
  await it.readAgain(it.saying("unreachable"));
  world.hcEnds = { code: 1, stdout: "", stderr: "no room\n" };
  const from = world.asked.length;
  it.press("chat");
  await endReads(from);
  assert.equal(why(), true);
  await it.readAgain(it.saying("idle")); // Only then does its row have Give back.
  it.click();
  await it.readAgain(it.saying("unreachable"));
  assert.deepEqual([it.button(), it.its()("chat"), why()], [AT_WORK, undefined, false]);
  await it.end(DONE);
  assert.deepEqual([it.button(), it.its()("chat").color, why()], [null, "ansi1", true]);
});

test("the samples of the Fleet tile have lost machines with their chat icon, with a dimmed one and with one whose chat couldn't start", async (t) => {
  await fleet(t, says(TWO)); // main.js goes first, as in Herdr, since its files import each other.
  const { samples } = await import("../../herdr/mods/hive/fleet-tile.js");
  /** The colours of the icons, and whether it says why a chat couldn't start, of each sample that has an icon. */
  const icons = samples(THEME).map((sample: any) => drawn(sample).ids).map((ids: Map<string, any>) => [[...ids].filter(([id]) => /-chat$/.test(id)).map(([, { color }]) => color), ids.has("fleet-chat-why")]).filter(([colors]: any) => colors.length > 0);
  const RED = ["ansi1", "ansi1"];
  assert.deepEqual(icons, [[RED, false], [RED, false], [["ansi1"], false], [["ansi1"], false], [["dim", "dim"], false], [RED, true]]);
});

for (const [state, label] of Object.entries(OFFERS)) {
  test(`a click on ${label} in the pane gives that machine back, once, and the pane and its row both say Giving back… and take no click until that has ended, whatever state it has meanwhile`, async (t) => {
    const it = await giving(t);
    await it.readAgain(it.saying(state));
    it.press("name");
    assert.deepEqual(it.buttons(), [state === "idle" ? IDLE_BUTTON : null, [`${label}:foreground`, true, true]]);
    const { ids } = it.draw();
    const [room, last] = ids.get("fleet-picked-head").kids.slice(-2);
    assert.deepEqual([room.grows, drawn(last).ids.has("fleet-picked-back"), last.fixed], [true, true, true], "the button is at the right end of the pane's first line");
    const before = it.paneBack();
    assert.equal(before.tip, state === "busy" ? "Give it back to AWS once its run has ended. Herdr has to stay open until then" : "Give it back to AWS, as hive rent down does");
    const click = it.run(before);
    assert.equal(click.notified, 1);
    it.run(before); // The second of a double click.
    assert.deepEqual(it.given(), [["node", ["/home/herdr/mods/hive/give-back.ts", it.aws], { timeout: 7_200_000 }]]);
    assert.deepEqual(it.buttons(), [AT_WORK, AT_WORK]);
    for (const said of [...STATES.map((state) => it.saying(state)), it.saying("unreachable", {})]) {
      await it.readAgain(said);
      assert.deepEqual(it.buttons(), [AT_WORK, AT_WORK]);
    }
    it.remake();
    assert.deepEqual(it.buttons(), [AT_WORK, AT_WORK]);
    await it.end(DONE);
    assert.equal(click.later.notified, 1);
    assert.deepEqual(it.buttons(), [null, null], "it was last listed as lost, with no price");
  });
}

test("each rented machine has its own Give back, Giving back… and failure, and two can be on their way at once", async (t) => {
  const it = await giving(t);
  /** The button and the failure of the machine, and those of the other one. */
  const both = () => [it.aws, it.other].map((which) => [it.button(which), it.failure(which)?.at(-1) ?? null]);
  it.click();
  assert.deepEqual(both(), [[AT_WORK, null], [IDLE_BUTTON, null]]);
  it.click(it.other);
  assert.deepEqual(it.given().map(([, [, name]]: [string, string[]]) => name), [it.aws, it.other]);
  assert.deepEqual(both(), [[AT_WORK, null], [AT_WORK, null]]);
  await it.end({ code: 1, stdout: "", stderr: "The first." });
  assert.deepEqual(both(), [[IDLE_BUTTON, "The first."], [AT_WORK, null]]);
  await it.end({ code: 1, stdout: "", stderr: "The other." }, it.other);
  assert.deepEqual(both(), [[IDLE_BUTTON, "The first."], [IDLE_BUTTON, "The other."]]);
  it.click(it.other);
  assert.deepEqual(both(), [[IDLE_BUTTON, "The first."], [AT_WORK, null]]);
});

const CANT_SAY = ends({ name: null, problem: "The dispatcher gave no answer." });
const NO_DISPATCHER = says([row("this Mac", "idle")], { dispatcher: false });
/** Each row is why a machine that is on its way isn't listed for a while, and what tests.ts then says, given what it says without the machine. */
const UNLISTED: [what: string, said: (without: object) => object][] = [
  ["the dispatcher doesn't have it, as just after a restart", (without) => without],
  ["the dispatcher can't say", () => CANT_SAY],
  ["no dispatcher runs", () => NO_DISPATCHER],
];
for (const [what, said] of UNLISTED) {
  test(`a machine on its way back that isn't listed for a while, since ${what}, comes back with Giving back…, and the window isn't drawn again for its square meanwhile`, async (t) => {
    const it = await giving(t);
    const before = it.its()("back");
    it.click();
    await it.readAgain(said(it.saying(null)));
    it.draw();
    assert.equal(it.blink(), 0);
    await it.readAgain(it.saying("idle"));
    assert.deepEqual(it.button(), AT_WORK);
    it.run(before);
    assert.equal(it.given().length, 1, "no second command starts while the first one runs");
    await it.end(DONE);
    assert.deepEqual(it.button(), IDLE_BUTTON);
  });
}

test("a machine on its way back that the picked filter leaves out has nothing drawn again for its square, and has Giving back… under one that keeps it", async (t) => {
  const it = await giving(t);
  it.click();
  await it.readAgain(it.saying("off"));
  it.pick("Idle");
  assert.deepEqual([names(it.draw()), it.blink()], [["Mac", it.other], 0]);
  it.pick("Rented");
  assert.deepEqual([it.button(), it.blink()], [AT_WORK, 1]);
  await it.end(DONE);
});

test("the square in the pane blinks while the picked machine is on its way back, also when the picked filter leaves its row out", async (t) => {
  const it = await giving(t);
  it.press("name");
  it.click();
  await it.readAgain(it.saying("off"));
  it.pick("Idle");
  assert.deepEqual(names(it.draw()), ["Mac", it.other]);
  const square = () => it.paneBack().kids[0].alpha;
  const seen = [square()];
  for (let i = 0; i < 2; i++) {
    assert.equal(it.blink(), 1);
    seen.push(square());
  }
  assert.deepEqual(seen, [1, 0.25, 1]);
  await it.end(DONE);
  assert.equal(it.blink(), 0);
});

test("a give-back that ends while the tile isn't there leaves no Giving back… for when it is made anew", async (t) => {
  const it = await giving(t);
  const el = it.its()("back");
  const cx = context();
  cx.spawn = () => {}; // Herdr may drop what the view runs once it goes.
  el.click({}, cx);
  assert.deepEqual(it.button(), AT_WORK);
  await it.end(DONE);
  it.remake();
  assert.deepEqual(it.button(), IDLE_BUTTON);
});

test("the square before Giving back… blinks while a machine is on its way back and the tile can be seen, and nothing is drawn again for it else", async (t) => {
  const it = await giving(t);
  const square = () => it.its()("back").kids[0].alpha;
  assert.equal(it.blink(), 0);
  it.click();
  assert.equal(it.its()("back").apart, 6, "the design's room between the square and the label");
  const seen = [square()];
  for (let i = 0; i < 2; i++) {
    assert.equal(it.blink(), 1);
    seen.push(square());
  }
  assert.deepEqual(seen, [1, 0.25, 1]);
  world.visible = false;
  assert.equal(it.blink(), 0);
  world.visible = true;
  it.show("overview");
  assert.equal(it.blink(), 0);
  it.show("compute");
  await it.end(DONE);
  assert.equal(it.blink(), 0);
});

const REFUSED = "You are not authorized.\nrent-1 wasn't given back. It gets test runs again.";
const LONG = `You are not authorized. Encoded authorization failure message: ${"4GIOHlTkIaWHQD0Q".repeat(60)}\nrent-1 wasn't given back. It gets test runs again.`;
/** Each row is how give-back.ts ended, and all that the tile then says of it. */
const FAILED: [what: string, ended: () => object, why: string][] = [
  ["refuses", () => ({ code: 1, stdout: "", stderr: `${REFUSED}\n` }), REFUSED],
  ["refuses at length, as with AWS's encoded message", () => ({ code: 1, stdout: "", stderr: LONG }), LONG],
  ["can't be started", () => Promise.reject(new Error("No such program: node")), "Couldn't give it back: No such program: node"],
  ["is ended for taking too long", () => Promise.reject(new Error("timed out")), "Couldn't give it back: timed out"],
  ["ends without a word, as when it is killed", () => ({ code: 137, stdout: "", stderr: "" }), "Couldn't give it back: node ended with 137"],
];
for (const [what, ended, why] of FAILED) {
  test(`when give-back.ts ${what}, the Fleet tile says why in red under the machine's row and in the pane, and the machine can be given back again`, async (t) => {
    const it = await giving(t);
    it.press("name");
    world.reads.at(-1)(ends({ runs: RUNS.map(([run]) => run) }));
    await new Promise(setImmediate);
    const click = it.click();
    assert.deepEqual([it.failure(), it.paneFailure()], [null, null]);
    await it.end(ended());
    assert.equal(click.later.notified, 1);
    const shown = `${why.replace("\n", " ")}:ansi1`;
    assert.deepEqual(it.failure(), [shown, true, why]);
    /** Each row is a state that the machine has then, and the buttons in its row and in the pane. */
    const AGAIN: [state: string, row: unknown, pane: unknown][] = [["off", null, null], ["busy", null, ["Give back when done:foreground", true, true]], ["idle", IDLE_BUTTON, IDLE_BUTTON]];
    for (const [state, row, pane] of AGAIN) {
      await it.readAgain(it.saying(state));
      assert.deepEqual([it.buttons(), it.failure()?.at(-1), it.paneFailure()], [[row, pane], why, [shown, false]], state);
    }
    // However long the reason is, all of it can be scrolled to, and the row's height, its runs and the button stay as they are.
    const { ids } = it.draw();
    const body = ids.get("fleet-picked-body");
    assert.deepEqual([body.high, body.fixed], [112, true]);
    const [, middle, last] = body.kids;
    assert.deepEqual([set(body, ...ACROSS), middle.leastHigh, last.leastHigh], [[true, null, null], 0, 0], "the columns are as high as the row, not as what they hold");
    const lines = ids.get("fleet-picked-lines");
    assert.deepEqual([middle.kids.length, middle.kids[0] === lines, "centred" in middle], [1, true, false], "it begins at the top, so that its start can be scrolled to");
    assert.deepEqual([lines.scrollsY, lines.grows, lines.leastHigh], [true, true, 0], "the lines and the reason take the height of the column, and scroll");
    assert.ok(drawn(lines.kids[0]).ids.has("fleet-picked-line-0"));
    assert.equal(lines.kids.at(-1), ids.get("fleet-picked-failed"), "the reason is under the lines");
    const list = ids.get("fleet-picked-runs");
    assert.deepEqual([last.kids.at(-1) === list, list.kids.length, list.scrollsY, list.grows], [true, RUNS.length, true, true], "its runs scroll by themselves");
    assert.ok(drawn(ids.get("fleet-picked-head").kids.at(-1)).ids.has("fleet-picked-back"), "the button is in the first line, over what scrolls");
    it.run(it.paneBack());
    assert.deepEqual([it.given().length, it.buttons(), it.failure(), it.paneFailure()], [2, [AT_WORK, AT_WORK], null, null], "the next click takes it away");
  });
}

test("why a machine couldn't be given back goes once the dispatcher no longer has the machine, and not while it can't say", async (t) => {
  const it = await giving(t);
  it.click();
  await it.end({ code: 1, stdout: "", stderr: REFUSED });
  for (const said of [CANT_SAY, NO_DISPATCHER]) {
    await it.readAgain(said);
    it.draw();
    await it.readAgain(it.saying("idle"));
    assert.equal(it.failure()?.at(-1), REFUSED);
  }
  await it.readAgain(it.saying(null));
  it.draw();
  await it.readAgain(it.saying("idle"));
  assert.equal(it.failure(), null);
});
