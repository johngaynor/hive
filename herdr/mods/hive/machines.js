// The Machines tab, over the side that your terminals are on: a card for this
// Mac, and after it one for each of the other machines that run tests, with what
// it is doing, what it is, its five readings and a last line. machine.ts takes
// the readings, of this Mac every few seconds and of the others less often, over
// SSH. readings.js says what they mean. This only draws them.
//
// The tab above says how much there is to do on all of them. It has that from
// the shared verdict, which this keeps.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { appHome, checking, exec, spaces, window } from "herdr";
import { workingCount } from "./pieces.js";
import { CRITICAL, WARNING, keepRead, machineCards, runningTests, sumOf, thisMac } from "./readings.js";
import { reads, seen, sent, tellRead, tellVerdict } from "./seen.js";
import { closedHere } from "./tabs.js";
import { hereName, light, machines, otherNames } from "./tests.js";
import { asked, show, shown } from "./views.js";

/** How often this Mac is read, and each of the others, which is a multiple of it. */
const READ_MS = 5000;
const OTHERS_MS = 15_000;
/** From this wide there are two cards side by side, and below it one. */
const HALF = 640;
const GB = 1024 ** 3;

/** What `herdr-app check` draws, so that a mistake in any of the states fails it. */
const ok = (value) => ({ value });
const MAC = {
  chip: "M5 Max", cores: 18, memory: 36 * GB, up: 7 * 3600 + 53 * 60, diskSize: 500277792768,
  cpu: ok(31), gpu: ok({ use: 9, cores: 32 }), mem: ok({ used: 25.8 * GB, total: 36 * GB }), swap: ok({ used: 0, total: 0 }),
  disk: ok({ total: 483e9, free: 391e9 }), os: ok("27.2.1"), update: ok(null),
};
const FULL_DISK = { disk: ok({ total: 494e9, free: 44e9 }) };
// Each is the Mac as it was read, how many cards are working, whether it runs tests, and how wide the view is.
const SAMPLES = [
  [null, 0, false, 1000],
  [MAC, 0, false, 1000],
  [{ ...MAC, cpu: ok(79), swap: ok({ used: 1.2 * GB, total: 4 * GB }) }, 3, false, 1000],
  [{ ...MAC, ...FULL_DISK, cpu: ok(79), mem: ok({ used: 34 * GB, total: 36 * GB }) }, 1, true, 1000],
  [{ ...MAC, os: ok("27.1"), update: ok("27.2.1"), up: 23 * 86400 }, 0, true, 1000],
  [{ ...MAC, gpu: { problem: "macOS didn't say how busy the GPU is" } }, 2, false, 1000],
  [{ problem: "node ended with 1" }, 0, false, 1000],
  [{ ...MAC, ...FULL_DISK, update: ok("27.2.1") }, 1, false, 420],
];
const MINI = { ...MAC, chip: "M4", cores: 10, memory: 24 * GB, gpu: ok({ use: 3, cores: 10 }), mem: ok({ used: 14.9 * GB, total: 24 * GB }) };
const OFF = { unreachable: "ssh: connect to host mini-3 port 22: Operation timed out" };
// Each is another machine as the Tests section has it, and what it said each time that it was read, which is nothing yet for the last one.
const OTHERS = {
  "you@mini-1": [{ state: "busy", text: "add-a-json-flag · build", more: "add-a-json-flag · build, in /code/add-a-json-flag", since: 0 }, MINI],
  "mini-2": [{ state: "idle", text: "idle", more: null, since: 0 }, { ...MINI, ...FULL_DISK, os: ok("27.1"), update: ok("27.2.1") }],
  "mini-3": [{ state: "idle", text: "idle", more: null, since: 0 }, MINI, OFF],
  "mini-4": [{ state: "unreachable", text: "unreachable", more: "can't run the tests: the connection to its worker broke", since: 0 }, OFF],
  "mini-5": [{ state: "unreachable", text: "unreachable", more: "can't run the tests: just isn't installed", since: 0 }, MINI],
  "mini-6": [{ state: "idle", text: "idle", more: null, since: null }, { ...MINI, chip: null, cores: null, memory: null, up: null, cpu: { problem: "top isn't there" } }],
  "mini-7": [{ state: "idle", text: "idle", more: null, since: 0 }, { problem: "bash: not found" }],
  "mini-8": [{ state: "idle", text: "idle", more: null, since: 0 }],
};

/** What machine.ts says of the machine of this name, or of this Mac when it has none, or `{ problem }` when it couldn't run. An old figure would pass for the one now. */
async function take(...name) {
  try {
    const { code, stdout, stderr } = await exec("node", [`${appHome()}/mods/hive/machine.ts`, ...name]);
    if (code !== 0) throw new Error(stderr.split("\n").find((line) => line.includes("Error: "))?.split("Error: ")[1] ?? `node ended with ${code}`);
    return JSON.parse(stdout);
  } catch (error) {
    return { problem: error.message };
  }
}

export class MachinesView {
  /** What machine.ts last said of this Mac, and null before it has. */
  data = null;
  busy = false;
  /** How many times the timer has come round, and by then when each of the others was last asked. */
  rounds = 0;
  askedAt = new Map();
  /** Those of the others that are being asked, so that one that gives no answer holds up none of the rest. */
  asking = new Set();
  /** The space and the tab that this was last drawn over, and how often a view had been asked for by then. */
  over = {};

  constructor(cx) {
    if (checking()) return;
    cx.timer.every(READ_MS, (cx) => {
      this.rounds += 1;
      this.read(cx);
      this.readOthers(cx);
    });
    this.read(cx);
    this.readOthers(cx);
  }

  /** The tab counts from this, so it reads while another view shows. A hidden window puts it off, but never the first read. */
  read(cx) {
    if (this.busy || (this.data !== null && window()?.visible === false)) return;
    this.busy = true;
    cx.spawn(async (cx) => {
      this.data = await take();
      this.busy = false;
      this.count();
      cx.notify();
    });
  }

  /** Reads each of the others whose turn it is. One that is new, such as a worker that has just started, is read at once. */
  readOthers(cx) {
    for (const name of otherNames()) {
      const isDue = this.rounds - (this.askedAt.get(name) ?? -Infinity) >= OTHERS_MS / READ_MS;
      if (!isDue || this.asking.has(name) || (reads()[name] !== undefined && window()?.visible === false)) continue;
      this.askedAt.set(name, this.rounds);
      this.asking.add(name);
      cx.spawn(async (cx) => {
        const read = await take(name);
        this.asking.delete(name);
        tellRead(name, keepRead(reads()[name], read, Date.now()));
        this.count();
        cx.notify();
      });
    }
  }

  cards() {
    const cards = seen().cards ?? [];
    const stands = machines();
    const [name, now] = [hereName(), Date.now()];
    const mine = thisMac(this.data, workingCount(cards, sent()), stands[0]?.state === "busy" || runningTests(cards, name), stands[0], now, name);
    return machineCards(mine, stands.slice(1), reads(), now);
  }

  count() {
    tellVerdict(sumOf(this.cards().map(({ verdict }) => verdict)));
  }

  draw(t, _narrow, width) {
    const space = spaces().find((space) => space.active);
    const now = { space: space?.id, tab: space?.tabs.find((tab) => tab.active)?.id, asked };
    const { over } = this;
    this.over = now;
    if (shown() === "machines" && over.asked === asked && over.space === now.space && over.tab !== now.tab && !closedHere(over.tab)) show("work");
    return page(t, "machines", this.cards(), width);
  }
}

export function samples(t) {
  const kept = Object.fromEntries(Object.entries(OTHERS).map(([name, [, ...said]]) => [name, said.reduce((before, read) => keepRead(before, read, 0), undefined)]));
  const stands = Object.entries(OTHERS).map(([name, [stand]]) => ({ name, ...stand }));
  const all = machineCards(thisMac(MAC, 3, false, undefined, 0, "john-ms-m5m"), stands, kept, 22 * 60_000);
  const views = [...SAMPLES.map(([data, working, tests, width]) => [[thisMac(data, working, tests)], width]), [all, 1000], [all, 420]];
  return views.map(([cards, width], i) => div().id(`machines-sample-${i}`).h(440).flex_none().child(page(t, `machines-sample-${i}-view`, cards, width)));
}

/** The cards side by side in twos, each as high as the one beside it, or all in one column. */
function page(t, id, cards, width) {
  const across = width >= HALF ? 2 : 1;
  const rows = Array.from({ length: Math.ceil(cards.length / across) }, (_, i) => cards.slice(i * across, (i + 1) * across));
  return v_flex().id(id).size_full().overflow_y_scrollbar().bg(t.background).p(16).gap(12)
    .children(rows.map((row) => div().flex().flex_row().items_stretch().flex_none().w_full().gap(12)
      .children(row.map((each) => card(t, `${id}-${each.full}`, each)))
      .when(row.length < across, (el) => el.child(div().flex_1().min_w(0)))));
}

/** One machine, as readings.js has it. */
function card(t, id, { name, full, state, about, tip, verdict, tags, rows, last }) {
  // Herdr has no name of its own for a warning. The colour of what needs you is the same orange.
  const ink = { ok: t.foreground, warning: t.blocked, critical: t.ansi1 };
  return v_flex().id(id).flex_1().min_w(0).p(16).gap(12).rounded(4).border_1().border_color(t.border).bg(t.chrome).text_size(12).text_color(t.muted)
    .child(h_flex().gap(8).items_center()
      .child(light(t, { state }))
      .child(div().id(`${id}-name`).flex_1().min_w(0).truncate().text_size(13).font_semibold().text_color(t.foreground).when(full !== name, (el) => el.tooltip(full)).child(name))
      .child(div().flex_none().font_semibold().text_color(verdict.level === "ok" ? t.dim : ink[verdict.level] ?? t.dim).child(verdict.text)))
    .child(v_flex().gap(6)
      .child(div().id(`${id}-about`).truncate().when(state === "unreachable", (el) => el.text_color(t.ansi1)).when(tip !== "", (el) => el.tooltip(tip)).child(about))
      .child(h_flex().flex_wrap().gap(6).children(tags.map((tag) => div().flex_none().px(6).py(1).bg(t.surface).border_1().border_color(t.border).text_size(11).child(tag)))))
    .child(v_flex().flex_1().justify_around().gap(10).py(10).border_t(1).border_b(1).border_color(t.border).children(rows.map((row) => reading(t, `${id}-${row.name}`, row, ink))))
    .child(div().truncate().text_size(11).text_color(last.warning ? t.blocked : t.dim).child(last.text));
}

/** A reading: its name, what it is out of and its figure, over its meter, which has a tick at each limit. One with no level of its own, such as one from before the machine was lost, is grey. */
function reading(t, id, { name, figure, of, share, level, limits, problem }, ink) {
  const color = { ok: t.accent, warning: t.blocked, critical: t.ansi1 }[level] ?? t.dim;
  return v_flex().flex_none().gap(3)
    .child(h_flex().gap(8).items_baseline().text_size(11)
      .child(div().flex_none().w(36).child(name))
      .child(div().id(`${id}-of`).flex_1().min_w(0).truncate().text_color(problem === null ? t.dim : t.ansi1).tooltip(of).child(of))
      .child(div().flex_none().font_family("JetBrains Mono").text_size(13).font_medium().text_color(ink[level] ?? t.dim).child(figure)))
    .child(div().relative().w_full().h(8).rounded(2).bg(t.surface)
      .child(div().h_full().w(`${share}%`).rounded(2).bg(color))
      .when(limits, (el) => el.children([WARNING, CRITICAL].map((at) => div().absolute().top(-2).left(`${at}%`).w(1).h(12).bg(t.dim))))
      .when(problem !== null, (el) => el.opacity(0.5)));
}
