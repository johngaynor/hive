// The Machines tab, over the side that your terminals are on: a card for this
// Mac, with what it is doing, what it is, its five readings and a last line.
// machine.ts takes the readings, every few seconds, and readings.js says what
// they mean. This only draws them.
//
// The tab above says how many of the readings are past a limit, with a ready
// update. It has that from the shared verdict, which this keeps.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { appHome, checking, exec, spaces, window } from "herdr";
import { workingCount } from "./pieces.js";
import { CRITICAL, WARNING, aboutOf, lastLineOf, readingsOf, runningTests, specTagsOf, verdictOf } from "./readings.js";
import { seen, sent, tellVerdict } from "./seen.js";
import { closedHere } from "./tabs.js";
import { light, machines } from "./tests.js";
import { asked, show, shown } from "./views.js";

const READ_MS = 5000;
/** From this wide the card takes half of the view, and below it all. */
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

export class MachinesView {
  /** What machine.ts last said, `{ problem }` when it couldn't run, and null before it has. */
  data = null;
  busy = false;
  /** The space and the tab that this was last drawn over, and how often a view had been asked for by then. */
  over = {};

  constructor(cx) {
    if (checking()) return;
    cx.timer.every(READ_MS, (cx) => this.read(cx));
    this.read(cx);
  }

  /** The tab counts from this, so it reads while another view shows. A hidden window puts it off, but never the first read. */
  read(cx) {
    if (this.busy || (this.data !== null && window()?.visible === false)) return;
    this.busy = true;
    cx.spawn(async (cx) => {
      try {
        const { code, stdout, stderr } = await exec("node", [`${appHome()}/mods/hive/machine.ts`]);
        if (code !== 0) throw new Error(stderr.split("\n").find((line) => line.includes("Error: "))?.split("Error: ")[1] ?? `node ended with ${code}`);
        this.data = JSON.parse(stdout);
      } catch (error) {
        this.data = { problem: error.message }; // An old figure would pass for the one now.
      }
      this.busy = false;
      tellVerdict(verdictOf(readingsOf(this.data), this.data.update));
      cx.notify();
    });
  }

  draw(t, _narrow, width) {
    const space = spaces().find((space) => space.active);
    const now = { space: space?.id, tab: space?.tabs.find((tab) => tab.active)?.id, asked };
    const { over } = this;
    this.over = now;
    if (shown() === "machines" && over.asked === asked && over.space === now.space && over.tab !== now.tab && !closedHere(over.tab)) show("work");
    const cards = seen().cards ?? [];
    return page(t, "machines", this.data, workingCount(cards, new Set(Object.keys(sent()))), machines()[0]?.state === "busy" || runningTests(cards), width);
  }
}

export function samples(t) {
  return SAMPLES.map(([data, working, tests, width], i) => div().id(`machines-sample-${i}`).h(440).flex_none().child(page(t, `machines-sample-${i}-view`, data, working, tests, width)));
}

function page(t, id, data, working, tests, width) {
  const rows = readingsOf(data);
  const verdict = verdictOf(rows, data?.update);
  const last = lastLineOf(data);
  // Herdr has no name of its own for a warning. The colour of what needs you is the same orange.
  const ink = { ok: t.foreground, warning: t.blocked, critical: t.ansi1, problem: t.dim, pending: t.dim };
  const card = v_flex().id(`${id}-card`).flex_none().w(width >= HALF ? "50%" : "100%").p(16).gap(12).rounded(4).border_1().border_color(t.border).bg(t.chrome).text_size(12).text_color(t.muted)
    .child(h_flex().gap(8).items_center()
      .child(light(t, { state: working > 0 || tests ? "busy" : "idle" }))
      .child(div().flex_1().min_w(0).truncate().text_size(13).font_semibold().text_color(t.foreground).child("This Mac"))
      .child(div().flex_none().font_semibold().text_color(verdict.level === "ok" || verdict.level === "pending" || verdict.level === "problem" ? t.dim : ink[verdict.level]).child(verdict.text)))
    .child(v_flex().gap(6)
      .child(div().truncate().child(aboutOf(working, tests)))
      .child(h_flex().flex_wrap().gap(6).children(specTagsOf(data).map((tag) => div().flex_none().px(6).py(1).bg(t.surface).border_1().border_color(t.border).text_size(11).child(tag)))))
    .child(v_flex().gap(10).py(10).border_t(1).border_b(1).border_color(t.border).children(rows.map((row) => reading(t, `${id}-${row.name}`, row, ink))))
    .child(div().truncate().text_size(11).text_color(last.warning ? t.blocked : t.dim).child(last.text));
  return v_flex().id(id).size_full().overflow_y_scrollbar().bg(t.background).p(16).child(card);
}

/** A reading: its name, what it is out of and its figure, over its meter, which has a tick at each limit. */
function reading(t, id, { name, figure, of, share, level, limits, problem }, ink) {
  const color = { ok: t.accent, warning: t.blocked, critical: t.ansi1 }[level] ?? t.dim;
  return v_flex().flex_none().gap(3)
    .child(h_flex().gap(8).items_baseline().text_size(11)
      .child(div().flex_none().w(36).child(name))
      .child(div().id(`${id}-of`).flex_1().min_w(0).truncate().text_color(problem === null ? t.dim : t.ansi1).tooltip(of).child(of))
      .child(div().flex_none().font_family("JetBrains Mono").text_size(13).font_medium().text_color(ink[level]).child(figure)))
    .child(div().relative().w_full().h(8).rounded(2).bg(t.surface)
      .child(div().h_full().w(`${share}%`).rounded(2).bg(color))
      .when(limits, (el) => el.children([WARNING, CRITICAL].map((at) => div().absolute().top(-2).left(`${at}%`).w(1).h(12).bg(t.dim))))
      .when(problem !== null, (el) => el.opacity(0.5)));
}
