// Starts hive: none
// The This Mac tile of the layout hive-v3, drawn from what the test says that
// machine.ts printed, and read by the fake's timers.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { THEME, context, fakeHerdr, newWorld, read as drawn, world } from "../fake-herdr.ts";

const layoutOf = (name: string) => JSON.parse(readFileSync(path.join(import.meta.dirname, "../..", `herdr/layouts/${name}.json`), "utf8"));

const GB = 1024 ** 3;
const START = 1_000_000_000_000;
const ok = (value: unknown) => ({ value });
const memory = (percent: number, pressure = "normal") => ok({ used: (percent / 100) * 48 * GB, total: 48 * GB, pressure });
const disk = (percent: number) => ok({ total: 1000e9, free: (100 - percent) * 10e9 });

/** What machine.ts prints, for a Mac at ease, with `more` on top. */
const mac = (more: object = {}) => ({
  model: "Mac mini", chip: "M4 Pro", cores: 12, memory: 48 * GB, up: 60, diskSize: 994e9,
  cpu: ok(34), gpu: ok({ use: 6, cores: 16 }), mem: memory(44), swap: ok({ used: 0, total: 0 }),
  disk: ok({ total: 994e9, free: 582e9 }), os: ok("27.1"), update: ok(null),
  ...more,
});

/** The tile in hive-v3, as the clock of the test says START, with what else the world has. */
async function start(t: TestContext, more: object = {}) {
  t.mock.timers.enable({ apis: ["Date"], now: START });
  newWorld({ layout: layoutOf("hive-v3"), ...more });
  fakeHerdr();
  const { MacTile }: any = await import("../../herdr/mods/hive/mac-tile.js");
  /** The `cx` of every call that the tile had, each of which can start a read. */
  const calls: any[] = [];
  const call = () => {
    calls.push(context());
    return calls.at(-1);
  };
  const cx = call();
  const tile = new MacTile(cx);
  let now = START;
  /** Ends the read that was asked for last with what machine.ts prints, or with how it failed. */
  const answer = async (data: unknown) => {
    world.reads.at(-1)({ code: 0, stdout: JSON.stringify(data), stderr: "" });
    await new Promise(setImmediate);
  };
  /** The next round of the timer, `ms` later. */
  const round = (ms = 5000) => {
    t.mock.timers.setTime((now += ms));
    for (const { tick } of cx.timers) tick(call());
  };
  /** `count` rounds, each of whose reads, if there is one, ends with `data`. */
  const rounds = async (count: number, data: unknown) => {
    for (let i = 0; i < count; i++) {
      const before = world.asked.length;
      round();
      if (world.asked.length > before) await answer(data);
    }
  };
  /** How often a round, or a read that ended, has had Herdr draw the tile again. */
  const redrawn = (): number => calls.reduce((sum, { notified, later }) => sum + notified + later.notified, 0);
  return { cx, answer, round, rounds, redrawn, asked: (): number => world.asked.length, draw: () => drawn(tile.draw(THEME, false, 420, 158, call())) };
}

/** A reading that couldn't be taken, and what the whole of machine.ts gives when it couldn't run. */
const NO = { problem: "no luck" };

type Drawn = ReturnType<typeof drawn>;
const words = (found: Drawn, id: string) => drawn(found.ids.get(id)).texts.map(({ text }) => text);
/** The bars of a chart, each as its height and colours, without the places that are empty. */
const bars = (found: Drawn, cell: string) => found.ids.get(`mac-tile-${cell}-chart`).kids.filter((bar: any) => "fill" in bar).map((bar: any) => [bar.high, bar.fill, bar.alpha]);
/** The places of a chart, each as its height, or null for an empty one. */
const places = (found: Drawn, cell: string) => found.ids.get(`mac-tile-${cell}-chart`).kids.map((bar: any) => ("fill" in bar ? bar.high : null));

test("the tile has the head row, and under it CPU, Memory and Disk in one row, in the design's frame", async (t) => {
  const { answer, rounds, draw } = await start(t);
  await answer(mac({ cpu: ok(50), mem: memory(40) }));
  await rounds(1, mac());
  const found = draw();
  assert.deepEqual([found.ids.get("mac-tile").edge, found.ids.get("mac-tile").corner], ["border", 8]);
  assert.deepEqual(words(found, "mac-tile-head"), ["This Mac", "Mac mini · M4 Pro · 12 cores", "all fine"]);
  assert.equal(found.ids.get("mac-tile-spec").cut, true, "what it is is cut short to fit");
  assert.deepEqual(found.ids.get("mac-tile-cells").kids.map(({ elementId }: any) => elementId), ["mac-tile-cpu", "mac-tile-memory", "mac-tile-disk"]);
  assert.deepEqual(words(found, "mac-tile-cpu"), ["CPU", "4 of 12 cores", "34%", "2 min ago", "now"]);
  assert.deepEqual(words(found, "mac-tile-memory"), ["MEMORY", "21/48 GB", "44%", "pressure normal", "now"]);
  assert.deepEqual(words(found, "mac-tile-disk"), ["DISK", "582 GB free", "41%", "412 GB used"]);

  assert.deepEqual(bars(found, "cpu"), [["50%", "muted", 0.7], ["34%", "foreground", 1]], "the newest is the last, and brighter");
  assert.deepEqual(bars(found, "memory"), [["40%", "muted", 0.7], ["44%", "foreground", 1]]);
  assert.equal(places(found, "cpu").length, 24);
  assert.deepEqual(places(found, "cpu").slice(-2), ["50%", "34%"], "at the right");
  const [used, free] = found.ids.get("mac-tile-disk-bar").kids;
  assert.deepEqual([Math.round(parseFloat(used.wide)), used.fill, used.alpha, free.fill], [41, "muted", 0.7, "selected"]);

  /** The line at the bottom of a cell, as its size and colour. */
  const last = (cell: string) => {
    const { textSize, color } = found.ids.get(`mac-tile-${cell}`).kids.at(-1);
    return [textSize, color];
  };
  assert.deepEqual(["cpu", "memory", "disk"].map(last), [[9, "dim"], [9, "dim"], [10, "muted"]], "the disk's says a figure, so it is as those at the top right");
});

// Each row is a Mac, what machine.ts prints of it, or null before it has, and what the head says it is.
for (const [what, data, spec] of [
  ["of which all is known", mac(), "Mac mini · M4 Pro · 12 cores"],
  ["with no known model", mac({ model: null }), "M4 Pro · 12 cores"],
  ["with no known chip", mac({ chip: null }), "Mac mini · 12 cores"],
  ["whose chip has an empty name", mac({ chip: "" }), "Mac mini · 12 cores"],
  ["with no known cores", mac({ cores: null }), "Mac mini · M4 Pro"],
  ["with no known model, chip or cores", mac({ model: null, chip: null, cores: null }), null],
  ["that can't be read at all", NO, null],
  ["that wasn't read yet", null, null],
] as [string, object | null, string | null][]) {
  test(`the head says ${spec ?? "nothing"} of what a Mac ${what} is, and has it whole as its tooltip`, async (t) => {
    const { answer, draw } = await start(t);
    if (data !== null) await answer(data);
    const found = draw();
    assert.deepEqual(words(found, "mac-tile-spec"), spec === null ? [] : [spec]);
    const box = found.ids.get("mac-tile-spec");
    assert.equal("tip" in box ? box.tip : null, spec);
  });
}

// Each row is a Mac's cores, how busy they are in percent, and what the CPU cell says at its top right.
for (const [cores, use, said] of [[12, 37, "4 of 12 cores"], [12, 38, "5 of 12 cores"], [10, 100, "10 of 10 cores"], [null, 34, null]] as const) {
  test(`${use}% of ${cores ?? "an unknown number of"} cores is ${said ?? "no count of them"}`, async (t) => {
    const { answer, draw } = await start(t);
    await answer(mac({ cores, cpu: ok(use) }));
    const found = draw();
    assert.deepEqual(words(found, "mac-tile-cpu"), ["CPU", ...(said === null ? [] : [said]), `${use}%`, "2 min ago", "now"]);
  });
}

// Each row is a share in percent, the colour of the digits and of the newest bar, and that of the disk's used part and of an older bar, by the figure as it shows.
for (const [share, ink, faint] of [[74, "foreground", "muted"], [75, "blocked", "blocked"], [89, "blocked", "blocked"], [90, "ansi1", "ansi1"]] as const) {
  test(`a share of ${share}% is drawn in ${ink}, in all three cells`, async (t) => {
    const { answer, rounds, draw } = await start(t);
    await answer(mac({ cpu: ok(share), mem: memory(share, "warning"), disk: disk(share) }));
    const found = draw();
    for (const cell of ["cpu", "memory", "disk"]) {
      assert.deepEqual(drawn(found.ids.get(`mac-tile-${cell}-share`)).texts, [{ text: `${share}%`, color: ink }], cell);
    }
    for (const cell of ["cpu", "memory"]) assert.deepEqual(bars(found, cell).map(([, fill]: string[]) => fill), [ink], cell);
    assert.equal(found.ids.get("mac-tile-disk-bar").kids[0].fill, faint);
    assert.ok(words(found, "mac-tile-memory").includes("pressure warning"));

    await rounds(1, mac());
    const later = draw();
    for (const cell of ["cpu", "memory"]) assert.deepEqual(bars(later, cell)[0], [`${share}%`, faint, 0.7], `${cell}: a bar keeps the colour of its own share once it isn't the newest`);
  });
}

// Each row is a Mac, or null before it was read, the verdict, its colour, and that of the light.
const VERDICTS: [what: string, data: object | null, text: string, color: string, light: string][] = [
  ["that is fine", mac(), "all fine", "dim", "done"],
  ["with a reading to watch", mac({ cpu: ok(80) }), "1 to watch", "blocked", "blocked"],
  ["with an update ready", mac({ update: ok("27.2") }), "1 to watch", "blocked", "blocked"],
  ["with a critical reading", mac({ disk: disk(95) }), "1 to do", "ansi1", "ansi1"],
  ["whose GPU can't be read", mac({ gpu: { problem: "no" } }), "can't tell", "dim", "dim"],
  ["whose updates can't be checked", mac({ update: NO }), "can't tell", "dim", "dim"],
  ["that can't be read at all", NO, "can't tell", "dim", "dim"],
  ["that wasn't read yet", null,"reading…", "dim", "dim"],
];
for (const [what, data, text, color, light] of VERDICTS) {
  test(`the head says ${text} of a Mac ${what}`, async (t) => {
    const { answer, draw } = await start(t);
    if (data !== null) await answer(data);
    const found = draw();
    assert.deepEqual(drawn(found.ids.get("mac-tile-verdict")).texts, [{ text, color }]);
    assert.equal(found.ids.get("mac-tile-light").fill, light);
    if (data === null) assert.deepEqual(["cpu", "memory", "disk"].map((cell) => [words(found, `mac-tile-${cell}-share`)[0], "tip" in found.ids.get(`mac-tile-${cell}`)]), Array(3).fill(["–", false]));
  });
}

const FULL = { cpu: ["CPU", "4 of 12 cores", "34%", "2 min ago", "now"], memory: ["MEMORY", "21/48 GB", "44%", "pressure normal", "now"], disk: ["DISK", "582 GB free", "41%", "412 GB used"] };
const NONE = { cpu: ["CPU", "–", "2 min ago", "now"], memory: ["MEMORY", "–", "now"], disk: ["DISK", "–"] };
// Each row is what couldn't be read, and the cells that then have no figure.
for (const [what, data, gone] of [
  ["the processors", mac({ cpu: NO }), ["cpu"]],
  ["the memory", mac({ mem: NO }), ["memory"]],
  ["the disk", mac({ disk: NO }), ["disk"]],
  ["anything", NO, ["cpu", "memory", "disk"]],
] as [string, object, string[]][]) {
  test(`when ${what} can't be read, the cell has no figure and says why when you hover it, and any other is as ever`, async (t) => {
    const { answer, rounds, draw } = await start(t);
    await answer(mac());
    await rounds(1, data);
    const found = draw();
    for (const cell of ["cpu", "memory", "disk"] as const) {
      const isGone = gone.includes(cell);
      assert.deepEqual(words(found, `mac-tile-${cell}`), (isGone ? NONE : FULL)[cell]);
      const box = found.ids.get(`mac-tile-${cell}`);
      assert.equal("tip" in box ? box.tip : null, isGone ? "no luck" : null);
      if (cell === "disk") assert.equal(found.ids.has("mac-tile-disk-bar"), !isGone);
      else assert.deepEqual(places(found, cell).slice(-2).map((place: string | null) => place === null), [false, isGone], "its place in the chart stays empty");
    }
  });
}

test("a chart gets a bar at the first read and one for each 5-second round after it, and keeps the newest 24", async (t) => {
  const { cx, answer, rounds, draw } = await start(t);
  assert.deepEqual(cx.timers.map(({ ms }: { ms: number }) => ms), [5000], "as often as the Machines tab reads this Mac");
  const heights = () => bars(draw(), "cpu").map(([high]: string[]) => high);
  await answer(mac({ cpu: ok(1) }));
  assert.deepEqual(heights(), ["1%"]);
  for (let i = 2; i <= 24; i++) {
    await rounds(1, mac({ cpu: ok(i) }));
    assert.equal(heights().length, i);
  }
  await rounds(1, mac({ cpu: ok(25) }));
  assert.deepEqual(heights(), Array.from({ length: 24 }, (_, i) => `${i + 2}%`), "the oldest is gone");
});

test("a round whose read failed, or that started none since one still ran, leaves an empty place, and the bars keep their order", async (t) => {
  const { answer, round, rounds, redrawn, asked, draw } = await start(t);
  const newest = (count: number) => ["cpu", "memory"].map((cell) => places(draw(), cell).slice(-count));
  const both = (...shares: (string | null)[]) => [shares, shares];
  const share = (percent: number) => mac({ cpu: ok(percent), mem: memory(percent) });
  await answer(share(1));
  await rounds(1, NO);
  await rounds(1, share(3));
  round();
  assert.deepEqual(newest(4), both(null, "1%", null, "3%"), "a read has no place before it ends or the next round comes");
  const before = redrawn();
  round();
  round();
  assert.equal(asked(), 4, "no second read starts while one runs");
  assert.deepEqual(newest(6), both("1%", null, "3%", null, null, null));
  assert.equal(redrawn(), before + 2, "the charts move on while it runs");
  await answer(share(9));
  assert.deepEqual(newest(6), both("1%", null, "3%", "9%", null, null), "its bar is in the place of the round that started it");
  await rounds(1, share(4));
  assert.deepEqual(newest(7), both("1%", null, "3%", "9%", null, null, "4%"));
});

for (const bar of [false, true]) {
  test(`with the bottom bar ${bar ? "on" : "off"}, the figures are those of the last read`, async (t) => {
    const { answer, round, redrawn, draw } = await start(t, { kept: { "hive-bar": bar } });
    for (const [i, share] of [10, 20, 30].entries()) {
      assert.equal(redrawn(), i);
      await answer(mac({ cpu: ok(share), mem: memory(share), disk: disk(share) }));
      assert.equal(redrawn(), i + 1, "Herdr draws the tile again once the read has ended");
      assert.deepEqual(["cpu", "memory", "disk"].map((cell) => words(draw(), `mac-tile-${cell}-share`)[0]), Array(3).fill(`${share}%`));
      round();
    }
    assert.deepEqual(world.asked.map(([, args]: [string, string[]]) => args.map((arg) => path.basename(arg))), Array(4).fill(["machine.ts"]));
  });
}

test("nothing is read while hive is on, and once hive-v3 is back, the tile reads at once and starts its charts anew", async (t) => {
  const { answer, round, redrawn, asked, draw } = await start(t);
  await answer(mac({ cpu: ok(50) }));
  round();
  const old = world.reads.at(-1);
  world.layout = layoutOf("hive");
  for (let i = 0; i < 7; i++) round();
  assert.equal(asked(), 2);

  world.layout = layoutOf("hive-v3");
  assert.deepEqual(words(draw(), "mac-tile-cpu-share"), ["–"], "no old figure passes for the one now");
  assert.equal(asked(), 3, "it doesn't wait for the timer");
  old({ code: 0, stdout: JSON.stringify(mac({ cpu: ok(60) })), stderr: "" });
  await new Promise(setImmediate);
  assert.deepEqual([words(draw(), "mac-tile-cpu-share"), bars(draw(), "cpu")], [["–"], []], "the read from before the switch counts for nothing");
  const before = redrawn();
  await answer(mac());
  assert.deepEqual([words(draw(), "mac-tile-cpu-share"), bars(draw(), "cpu")], [["34%"], [["34%", "foreground", 1]]]);
  assert.equal(redrawn(), before + 1, "also after a read that a drawing started");
});

test("a tile that starts while another layout is on reads nothing", async (t) => {
  const { round, asked } = await start(t, { layout: layoutOf("hive") });
  round();
  assert.equal(asked(), 0);
});

test("after more than a minute with no round, as when the Mac slept, the charts start anew", async (t) => {
  const { answer, round, draw } = await start(t);
  await answer(mac({ cpu: ok(50) }));
  round(61_000);
  assert.deepEqual([words(draw(), "mac-tile-cpu-share"), bars(draw(), "cpu")], [["–"], []]);
  await answer(mac());
  assert.deepEqual(bars(draw(), "cpu"), [["34%", "foreground", 1]]);
});

test("while the window can't be seen, only the first read is taken and each round leaves an empty place, until it can be seen again", async (t) => {
  const { answer, rounds, redrawn, asked, draw } = await start(t, { visible: false });
  assert.equal(asked(), 1);
  await answer(mac({ cpu: ok(1) }));
  const before = redrawn();
  await rounds(3, mac());
  assert.deepEqual([asked(), redrawn()], [1, before], "nor is the tile drawn again");
  assert.deepEqual(places(draw(), "cpu").slice(-5), [null, "1%", null, null, null]);
  world.visible = true;
  await rounds(2, mac({ cpu: ok(2) }));
  assert.equal(asked(), 3);
  assert.deepEqual(places(draw(), "cpu").slice(-6), ["1%", null, null, null, "2%", "2%"]);
  world.visible = false;
  await rounds(24, mac());
  assert.equal(asked(), 3);
  for (const cell of ["cpu", "memory"]) assert.deepEqual(places(draw(), cell), Array(24).fill(null), cell);
});
