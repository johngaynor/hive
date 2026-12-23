// The Machines tab, over the side that your terminals are on: a card for this
// Mac, and after it one for each of the other machines that run tests, with what
// it is doing, what it is, its five readings and a last line. machine.ts takes
// the readings, of this Mac every few seconds and of the others less often, over
// SSH. readings.js says what they mean. This only draws them.
//
// The tab above says how much there is to do on all of them. It has that from
// the shared verdict, which this keeps.
//
// While a dispatcher runs, each card has an On / Off pair in its head row,
// which switches the machine on or off for test runs through turn.ts, as hive
// machine on and off do. The card shows the new state once the Tests section
// has read it again. Its first tag then is the machine's tier, such as tier 2,
// which hive machine tier sets.
//
// The rows of the Rented tab's table are drawn with two of the same pieces: head
// and about.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { appHome, checking, exec, spaces, window } from "herdr";
import { workingCount } from "./pieces.js";
import { CRITICAL, WARNING, keepRead, machineCards, runningTests, sumOf, thisMac } from "./readings.js";
import { reads, seen, sent, tellRead, tellVerdict } from "./seen.js";
import { choice } from "./switch.js";
import { closedHere } from "./tabs.js";
import { hereName, light, machines, otherNames } from "./tests.js";
import { asked, show, shown } from "./views.js";

/** How often this Mac is read, and each of the others, which is a multiple of it. */
const READ_MS = 5000;
const OTHERS_MS = 15_000;
/** From this wide there are two cards side by side, and below it one. */
const HALF = 640;
const GB = 1024 ** 3;
/** How faint a control is while it waits, as the design's opacity-waiting has it. */
const WAITING = 0.45;

/** What `herdr-app check` draws, so that a mistake in any of the states fails it. */
const ok = (value) => ({ value });
const MAC = {
  chip: "M5 Max", cores: 18, memory: 36 * GB, up: 7 * 3600 + 53 * 60, diskSize: 500277792768,
  cpu: ok(31), gpu: ok({ use: 9, cores: 32 }), mem: ok({ used: 25.8 * GB, total: 36 * GB }), swap: ok({ used: 0, total: 0 }),
  disk: ok({ total: 483e9, free: 391e9 }), os: ok("27.2.1"), update: ok(null),
};
const FULL_DISK = { disk: ok({ total: 494e9, free: 44e9 }) };
const HIGH = { ...MAC, cpu: ok(79), swap: ok({ used: 1.2 * GB, total: 4 * GB }) };
const MINI = { ...MAC, chip: "M4", cores: 10, memory: 24 * GB, gpu: ok({ use: 3, cores: 10 }), mem: ok({ used: 14.9 * GB, total: 24 * GB }) };
const OFF = { unreachable: "ssh: connect to host mini-3 port 22: Operation timed out" };
const SWITCHED_OFF = { state: "off", text: "off", more: "switched off for test runs", since: 0, isOff: true, tier: 1 };
// Each is another machine as the Tests section has it while a dispatcher runs, and what it said each time that it was read, which is nothing yet for the last one.
const OTHERS = {
  "you@mini-1": [{ state: "busy", text: "add-a-json-flag · build", more: "add-a-json-flag · build, in /code/add-a-json-flag", since: 0, isOff: false, tier: 2 }, MINI],
  "mini-2": [{ state: "idle", text: "idle", more: null, since: 0, isOff: false, tier: 1 }, { ...MINI, ...FULL_DISK, os: ok("27.1"), update: ok("27.2.1") }],
  "mini-3": [{ state: "idle", text: "idle", more: null, since: 0, isOff: false, tier: 1 }, MINI, OFF],
  "mini-4": [{ state: "unreachable", text: "unreachable", more: "can't run the tests: the connection to its worker broke", since: 0, isOff: false, tier: 2 }, OFF],
  "mini-5": [{ state: "unreachable", text: "unreachable", more: "can't run the tests: just isn't installed", since: 0, isOff: false, tier: 1 }, MINI],
  "mini-6": [{ state: "idle", text: "idle", more: null, since: null, isOff: false, tier: 1 }, { ...MINI, chip: null, cores: null, memory: null, up: null, cpu: { problem: "top isn't there" } }],
  "mini-7": [{ state: "idle", text: "idle", more: null, since: 0, isOff: false, tier: 1 }, { problem: "bash: not found" }],
  "mini-8": [{ state: "idle", text: "idle", more: null, since: 0, isOff: false, tier: 3 }],
  "mini-9": [SWITCHED_OFF, MINI],
  "mini-10": [{ state: "busy", text: "export-orders · build", more: "export-orders · build, in /code/export-orders", since: 0, isOff: true, tier: 3 }, MINI],
};
/** How the switch of a machine of the samples stands, by its name: being clicked, or failed. The others are as ever. */
const TURNING = {
  "mini-2": { busy: true, why: null },
  "mini-3": { busy: false, why: "The dispatcher gave no answer in 5 seconds." },
};

/** Has turn.ts switch the machine of this name off or on for test runs, and gives back why it couldn't, or null. */
async function turn(name, off) {
  try {
    const { code, stderr } = await exec("node", [`${appHome()}/mods/hive/turn.ts`, off ? "off" : "on", name]);
    return code === 0 ? null : stderr.trim() || `node ended with ${code}`;
  } catch (error) {
    return error.message;
  }
}

/** What machine.ts says of the machine of this name, or of this Mac when it has none, or `{ problem }` when it couldn't run. An old figure would pass for the one now. The tile This Mac of hive-v3 reads with it too. */
export async function take(...name) {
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
  /** How the switch of each machine stands, by its name in the Tests section: whether a click is under way, and why the last one failed, or null. */
  turning = new Map();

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
    return machineCards(mine, stands.slice(1), reads(), now).map((card, i) => ({ ...card, stand: stands[i]?.name, turning: this.turning.get(stands[i]?.name) }));
  }

  /** Switches the machine of this name off or on, once at a time. A click can come before the pair is drawn as dimmed. */
  turn(name, off, cx) {
    if (this.turning.get(name)?.busy) return;
    this.turning.set(name, { busy: true, why: null });
    cx.notify();
    cx.spawn(async (cx) => {
      const why = await turn(name, off);
      this.turning.set(name, { busy: false, why });
      cx.notify();
    });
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
    return page(t, "machines", this.cards(), width, (name, off, cx) => this.turn(name, off, cx));
  }
}

/** Herdr's check gives all the samples together little time, and a card has much to draw. So the wide one has nearly all the states, each on one machine, and the narrow one the rest. */
export function samples(t) {
  const kept = Object.fromEntries(Object.entries(OTHERS).map(([name, [, ...said]]) => [name, said.reduce((before, read) => keepRead(before, read, 0), undefined)]));
  const stands = Object.entries(OTHERS).map(([name, [stand]]) => ({ name, ...stand }));
  const mine = thisMac(MAC, 0, false, { name: "john-ms-m5m", ...SWITCHED_OFF, since: 9 * 60_000 }, 22 * 60_000, "john-ms-m5m");
  const all = machineCards(mine, stands, kept, 22 * 60_000).map((card, i) => ({ ...card, stand: i === 0 ? "john-ms-m5m" : stands[i - 1].name, turning: TURNING[stands[i - 1]?.name] }));
  const views = [[all, 1000], [[thisMac(HIGH, 1, true), all[1]], 420]];
  return views.map(([cards, width], i) => div().id(`machines-sample-${i}`).h(440).flex_none().child(page(t, `machines-sample-${i}-view`, cards, width, () => {})));
}

/** The cards side by side in twos, each as high as the one beside it, or all in one column, as the rows of them. `draw` draws a card. */
function rowsOf(cards, width, draw) {
  const across = width >= HALF ? 2 : 1;
  const rows = Array.from({ length: Math.ceil(cards.length / across) }, (_, i) => cards.slice(i * across, (i + 1) * across));
  return rows.map((row) => div().flex().flex_row().items_stretch().flex_none().w_full().gap(12)
    .children(row.map(draw))
    .when(row.length < across, (el) => el.child(div().flex_1().min_w(0))));
}

/** The box of a card, with nothing in it yet. */
const box = (t, id) => v_flex().id(id).flex_1().min_w(0).p(16).gap(12).rounded(4).border_1().border_color(t.border).bg(t.chrome).text_size(12).text_color(t.muted);

/** The first row of a card: the machine's light and its name, which is whole in the tooltip, since it can be cut off or lack the user in front. What a tab adds goes at its right end. */
export function head(t, id, { name, full, state }) {
  return h_flex().gap(8).items_center()
    .child(light(t, { state }))
    .child(div().id(`${id}-name`).flex_1().min_w(0).truncate().text_size(13).font_semibold().text_color(t.foreground).tooltip(full).child(name));
}

/** The line of what a machine is doing, in red for one that is unreachable. */
export function about(t, id, { state, about, tip }) {
  return div().id(`${id}-about`).truncate().when(state === "unreachable", (el) => el.text_color(t.ansi1)).when(tip !== "", (el) => el.tooltip(tip)).child(about);
}

/** All the cards. `turn` switches a machine off or on, by its name in the Tests section. */
function page(t, id, cards, width, turn) {
  return v_flex().id(id).size_full().overflow_y_scrollbar().bg(t.background).p(16).gap(12)
    .children(rowsOf(cards, width, (each) => card(t, `${id}-${each.full}`, each, turn)));
}

/** One machine, as readings.js has it, with its switch and its tier, the first of its tags, while a dispatcher runs, and why the last click on that switch failed, in red. */
function card(t, id, machine, turn) {
  const { verdict, tags, rows, last, isOff, tier, stand, turning } = machine;
  // Herdr has no name of its own for a warning. The colour of what needs you is the same orange.
  const ink = { ok: t.foreground, warning: t.blocked, critical: t.ansi1 };
  const why = turning?.why ?? null;
  return box(t, id)
    .child(head(t, id, machine)
      .child(div().flex_none().font_semibold().text_color(verdict.level === "ok" ? t.dim : ink[verdict.level] ?? t.dim).child(verdict.text))
      .when(typeof isOff === "boolean" && stand !== undefined, (el) => el.child(pair(t, id, isOff, turning?.busy === true, (off, cx) => turn(stand, off, cx)))))
    .child(v_flex().gap(6)
      .child(about(t, id, machine))
      .when(why !== null, (el) => el.child(div().id(`${id}-why`).truncate().text_color(t.ansi1).tooltip(why).child(why)))
      .child(h_flex().id(`${id}-tags`).flex_wrap().gap(6)
        .when(typeof tier === "number", (el) => el.child(tagOf(t, `tier ${tier}`).id(`${id}-tier`)))
        .children(tags.map((tag) => tagOf(t, tag)))))
    .child(v_flex().flex_1().justify_around().gap(10).py(10).border_t(1).border_b(1).border_color(t.border).children(rows.map((row) => reading(t, `${id}-${row.name}`, row, ink))))
    .child(div().truncate().text_size(11).text_color(last.warning ? t.blocked : t.dim).child(last.text));
}

/** A tag of a card, as the design's Tag has it. */
const tagOf = (t, text) => div().flex_none().px(6).py(1).bg(t.surface).border_1().border_color(t.border).text_size(11).child(text);

/** The On / Off pair of a card, with the one that is so lit. A click on the other switches the machine. While a click is under way, the pair is dimmed and takes no other. */
function pair(t, id, isOff, busy, turn) {
  const one = (label, off) => choice(t, `${id}-${label.toLowerCase()}`, label, isOff === off, (_event, cx) => {
    if (!busy && isOff !== off) turn(off, cx);
  });
  return h_flex().id(`${id}-turn`).flex_none().gap(4).items_center().opacity(busy ? WAITING : 1).child(one("On", false)).child(one("Off", true));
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
