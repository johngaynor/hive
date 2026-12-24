// Starts hive: none
// The This Mac tile of the layout hive-v3, drawn from what the test says that
// machine.ts printed, and read by the fake's timers.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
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

/** How the chat icon is drawn: its colour, that under the pointer, or null when that is no other, whether it has a hand over it and takes a click, and its tooltip. */
const lookOf = (icon: any) => [icon.color, "hovered" in icon ? icon.hovered({ text_color: (color: string) => color }) : null, "pointer" in icon, "click" in icon, icon.tip];

// Each row is a Mac, or null before it was read, the verdict, its colour, that of the light, and what the chat icon says in place of the verdict, or null when the verdict is words.
const VERDICTS: [what: string, data: object | null, text: string, color: string, light: string, tip: string | null][] = [
  ["that is fine", mac(), "all fine", "dim", "done", null],
  ["with a reading to watch", mac({ cpu: ok(80) }), "1 to watch", "blocked", "blocked", "1 to watch: CPU is at 80%. Look into it in a chat"],
  ["with an update ready", mac({ update: ok("27.2") }), "1 to watch", "blocked", "blocked", "1 to watch: macOS 27.2 is ready to install. Look into it in a chat"],
  ["with a critical reading", mac({ disk: disk(95) }), "1 to do", "ansi1", "ansi1", "1 to do: DISK is at 95%. Look into it in a chat"],
  ["whose GPU can't be read", mac({ gpu: { problem: "no" } }), "can't tell", "dim", "dim", null],
  ["whose updates can't be checked", mac({ update: NO }), "can't tell", "dim", "dim", null],
  ["that can't be read at all", NO, "can't tell", "dim", "dim", null],
  ["that wasn't read yet", null, "reading…", "dim", "dim", null],
];
for (const [what, data, text, color, light, tip] of VERDICTS) {
  test(`the head says ${text} of a Mac ${what}, ${tip === null ? "in words" : "with a chat icon, which says what is counted when you point at it"}`, async (t) => {
    const { answer, draw } = await start(t);
    if (data !== null) await answer(data);
    const found = draw();
    assert.equal(found.ids.get("mac-tile-light").fill, light);
    if (tip === null) {
      assert.deepEqual(drawn(found.ids.get("mac-tile-verdict")).texts, [{ text, color }]);
      assert.equal(found.ids.has("mac-tile-chat"), false);
    } else {
      const icon = found.ids.get("mac-tile-chat");
      assert.ok(icon !== undefined, "the head has the icon");
      assert.deepEqual(lookOf(icon), [color, "foreground", true, true, tip]);
      assert.deepEqual(icon.kids.map((kid: any) => [kid.file, kid.side, "color" in kid]), [["mods/hive/chat.svg", 13, false]], "it has the colour of its box, also under the pointer");
      assert.ok(existsSync(path.join(import.meta.dirname, "../../herdr/mods/hive/chat.svg")));
      assert.equal(found.ids.has("mac-tile-verdict"), false);
    }
    if (data === null) assert.deepEqual(["cpu", "memory", "disk"].map((cell) => [words(found, `mac-tile-${cell}-share`)[0], "tip" in found.ids.get(`mac-tile-${cell}`)]), Array(3).fill(["–", false]));
  });
}

/** The Herdr space that the chats below start in. */
const API = { id: "s1", name: "api", active: true, folder: "/code/api", tabs: [] };

/** Has what a chat reads before it starts end, for each read from the one numbered `from` on: that of its hive space with none, and that of its account with claude's own. */
async function endReads(from: number) {
  for (const [i, [, [file]]] of world.asked.slice(from).entries()) world.reads[from + i](file.endsWith("/cards.ts") ? { code: 1, stdout: "", stderr: "" } : { code: 0, stdout: "null\n", stderr: "" });
  await new Promise(setImmediate);
}

// Each row is a Mac, and the first message of the chat that a click on the icon then starts.
const FIRST: [what: string, data: object, first: string][] = [
  ["with a reading past its limit", mac({ cpu: ok(80) }),
    "Look into this Mac, Mac mini · M4 Pro · 12 cores: CPU is at 80%. Its readings: CPU 80% on 12 cores, GPU 6% on 16 GPU cores, MEM 21.1 GB of 48 GB, pressure normal, SWAP 0 GB none in use, DISK 41% 582 GB free of 994."],
  ["with an update ready", mac({ update: ok("27.2") }),
    "Look into this Mac, Mac mini · M4 Pro · 12 cores: macOS 27.2 is ready to install. Its readings: CPU 34% on 12 cores, GPU 6% on 16 GPU cores, MEM 21.1 GB of 48 GB, pressure normal, SWAP 0 GB none in use, DISK 41% 582 GB free of 994."],
  ["with two readings past their limits", mac({ cpu: ok(80), disk: disk(95) }),
    "Look into this Mac, Mac mini · M4 Pro · 12 cores: CPU is at 80%, DISK is at 95%. Its readings: CPU 80% on 12 cores, GPU 6% on 16 GPU cores, MEM 21.1 GB of 48 GB, pressure normal, SWAP 0 GB none in use, DISK 95% 50 GB free of 1000."],
  ["with a reading past its limit and one that couldn't be taken", mac({ cpu: ok(80), gpu: NO }),
    "Look into this Mac, Mac mini · M4 Pro · 12 cores: CPU is at 80%. Its readings: CPU 80% on 12 cores, GPU – no luck, MEM 21.1 GB of 48 GB, pressure normal, SWAP 0 GB none in use, DISK 41% 582 GB free of 994."],
];
for (const [what, data, first] of FIRST) {
  test(`a click on the chat icon of a Mac ${what} starts one chat in the folder of the Herdr space, whose first message has the readings, and a click once it has started starts another`, async (t) => {
    const { answer, draw } = await start(t, { spaces: [API] });
    await answer(data);
    const icon = () => draw().ids.get("mac-tile-chat");
    const cx = context();
    icon().press({}, cx);
    assert.deepEqual([icon().pressButton, cx.stopped], ["left", true], "a press on it is kept from what is around it");

    const before = world.asked.length;
    icon().click({}, context());
    icon().click({}, context());
    assert.deepEqual(world.asked.slice(before).map(([, [file]]: [string, string[]]) => path.basename(file!)), ["cards.ts", "chat-account.ts"], "the second click, while the chat starts, starts none");
    await endReads(before);
    assert.equal(world.hcs.length, 1);
    const [args] = world.hcs[0];
    assert.deepEqual(args.slice(4, 8), ["--cwd", "/code/api", "--label", "hive.chat=/code/api"]);
    assert.deepEqual(args.slice(-2), [first, ""], "its first message, and no account's folder");
    assert.deepEqual(world.kept["hive-chats"], { "/code/api": "t1" }, "it is picked in the Chat section");

    const after = world.asked.length;
    icon().click({}, context());
    await endReads(after);
    assert.equal(world.hcs.length, 2, "once it has started, a click starts another");
  });
}

// Each row is why no chat can start, the Herdr spaces that there are then, and how the icon's tooltip ends.
for (const [what, spaces, why] of [
  ["with no Herdr space open", [{ ...API, active: false }], "Open a space to chat in it."],
  ["in a Herdr space on another computer", [{ ...API, machine: "you@mini-1" }], "Chats run only on this computer, and this space is on another one."],
] as [string, object[], string][]) {
  test(`${what}, the chat icon is dimmed, says why when you point at it, and takes no click`, async (t) => {
    const { answer, draw } = await start(t, { spaces: [API] });
    await answer(mac({ cpu: ok(80) }));
    const icon = () => draw().ids.get("mac-tile-chat");
    assert.deepEqual(lookOf(icon()), ["blocked", "foreground", true, true, "1 to watch: CPU is at 80%. Look into it in a chat"], "before that, a click starts a chat");
    world.spaces = spaces;
    assert.deepEqual(lookOf(icon()), ["dim", null, false, false, `1 to watch: CPU is at 80%. ${why}`]);
    const cx = context();
    icon().press({}, cx);
    assert.deepEqual([icon().pressButton, cx.stopped], ["left", true], "a press on it is still kept from what is around it");
  });
}

// Each row is a Mac, what is known of what it is, and what the head says of that, or null for nothing.
for (const [what, known, spec] of [
  ["of which all is known", {}, "Mac mini · M4 Pro · 12 cores"],
  ["with no known model, chip or cores", { model: null, chip: null, cores: null }, null],
] as [string, object, string | null][]) {
  test(`when the chat of a Mac ${what} can't start, the head says why in red in place of what the Mac is, whatever is read of it since, until a chat starts`, async (t) => {
    const { answer, round, rounds, draw } = await start(t, { spaces: [API], hcEnds: { code: 1, stdout: "", stderr: "no room\nend a chat first\n" } });
    /** Clicks the icon, and gives the number of the first read of the chat that this starts, for endReads. */
    const click = () => {
      const from = world.asked.length;
      draw().ids.get("mac-tile-chat").click({}, context());
      return from;
    };
    const says = () => {
      const box = draw().ids.get("mac-tile-spec");
      return [drawn(box).texts, "tip" in box ? box.tip : null, box.cut];
    };
    const usual = [spec === null ? [] : [{ text: spec, color: undefined }], spec, true];
    await answer(mac({ ...known, cpu: ok(80) }));
    assert.deepEqual(says(), usual);
    await endReads(click());
    const failed = [[{ text: "Couldn't start a chat: no room end a chat first", color: "ansi1" }], "Couldn't start a chat: no room\nend a chat first", true];
    assert.deepEqual(says(), failed, "on one line, and as it is in its tooltip");

    /** What the verdict says, in words, now that nothing is counted. */
    const verdict = () => words(draw(), "mac-tile-verdict");
    await rounds(1, mac(known));
    assert.deepEqual([verdict(), says()], [["all fine"], failed]);
    await rounds(1, NO);
    assert.deepEqual([verdict(), says()], [["can't tell"], failed], "a Mac that can't be read at all");
    round(61_000);
    assert.deepEqual([verdict(), says()], [["reading…"], failed], "a Mac that has slept, and wasn't read since");

    await answer(mac({ ...known, cpu: ok(80) }));
    world.hcEnds = null;
    const from = click();
    assert.deepEqual(says(), failed, "after a click whose chat hasn't started yet");
    await endReads(from);
    assert.equal(world.hcs.length, 2);
    assert.deepEqual(says(), usual);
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
  assert.deepEqual(cx.timers.map(({ ms }: { ms: number }) => ms), [5000], "it reads this Mac every 5 seconds");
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

test("after more than a minute with no round, as when the Mac slept, the charts start anew, and a read that began before that and ends after it counts for nothing", async (t) => {
  const { answer, round, asked, draw } = await start(t);
  await answer(mac({ cpu: ok(50) }));
  round();
  const [before] = world.reads.slice(-1);
  round(61_000);
  assert.equal(asked(), 3, "it reads at once, though the read before still runs");
  const stands = () => [words(draw(), "mac-tile-cpu-share"), bars(draw(), "cpu")];
  assert.deepEqual(stands(), [["–"], []]);
  before({ code: 0, stdout: JSON.stringify(mac({ cpu: ok(70) })), stderr: "" });
  await new Promise(setImmediate);
  assert.deepEqual(stands(), [["–"], []]);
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
