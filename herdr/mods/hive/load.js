// The Memory and CPU sections: how busy this Mac is, with a bar for each
// reading, the newest at the right. Memory's bars turn orange, then red, when
// macOS says that it runs short. load.ts takes the readings. This only draws them.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { appHome, checking, exec, window } from "herdr";

const READ_MS = 2000;
/** How many readings are kept, which is more than the sidebar has room for at its widest. */
const KEPT = 80;
const GB = 1024 ** 3;
/** The time that macOS itself takes is drawn in the same colour as the programs', at this strength. */
const SYS = 0.5;

/** What `herdr-app check` draws, so that a mistake in any of the states fails it. */
const SAMPLE = ["normal", "warning", "critical"].map((pressure, i) => ({
  memory: { total: 36 * GB, used: (25.8 + 4 * i) * GB, pressure, swap: i * GB, claude: 1.1 * GB },
  cpu: { user: 36, sys: 43 },
}));

export class LoadSection {
  readings = [];
  problem = null;
  busy = false;

  constructor(cx) {
    if (checking()) return;
    cx.timer.every(READ_MS, (cx) => this.read(cx));
    this.read(cx);
  }

  read(cx) {
    if (this.busy || window()?.visible === false) return;
    this.busy = true;
    cx.spawn(async (cx) => {
      try {
        const { code, stdout, stderr } = await exec("node", [`${appHome()}/mods/hive/load.ts`]);
        if (code !== 0) throw new Error(stderr.split("\n").find((line) => line.includes("Error: "))?.split("Error: ")[1] ?? `node ended with ${code}`);
        this.readings = [...this.readings, JSON.parse(stdout)].slice(-KEPT);
        this.problem = null;
      } catch (error) {
        this.problem = error.message;
      }
      this.busy = false;
      cx.notify();
    });
  }

  draw(t, narrow) {
    return sections(t, narrow, this.readings, this.problem);
  }
}

export function samples(t) {
  return [false, true].flatMap((narrow) => [[SAMPLE, null], [[], null], [SAMPLE, "macOS didn't say its memory pressure"]]
    .map(([readings, problem], i) => div().id(`load-sample-${narrow}-${i}`).h(128).flex_none().child(sections(t, narrow, readings, problem))));
}

function sections(t, narrow, readings, problem) {
  const now = problem === null ? readings.at(-1) : undefined; // An old figure would pass for the one now.
  const memory = now?.memory;
  const cpu = now?.cpu;
  // Herdr has no name of its own for a warning. The colour of what needs you is the same orange.
  const colors = { normal: t.accent, warning: t.blocked, critical: t.ansi1 };
  return v_flex().size_full()
    .child(section(t, narrow, "MEM", {
      figure: memory && gb(memory.used), unit: memory && `/ ${Math.round(memory.total / GB)} GB`, short: memory && percent((100 * memory.used) / memory.total), problem,
      legend: [`claude ${gb(memory?.claude)}`, `swap ${gb(memory?.swap)}`],
      bars: readings.map(({ memory: { used, total, pressure } }) => [[(100 * used) / total, colors[pressure]]]),
    }))
    .child(section(t, narrow, "CPU", {
      figure: cpu && percent(cpu.user + cpu.sys), short: cpu && percent(cpu.user + cpu.sys), problem,
      legend: [key(t.accent, `user ${percent(cpu?.user)}`), key(t.accent, `sys ${percent(cpu?.sys)}`, SYS)],
      bars: readings.map(({ cpu: { user, sys } }) => [[sys, t.accent, SYS], [user, t.accent]]),
    }));
}

function section(t, narrow, name, { figure = "–", unit, short = "–", problem, legend, bars }) {
  const box = h_flex().id(name).flex_1().w_full().overflow_hidden().items_center().bg(t.chrome).border_t(1).border_color(t.border).text_size(11).line_height(1.25).text_color(t.muted);
  if (narrow) return box.justify_center().child(v_flex().items_center().child(name).child(div().text_color(t.foreground).child(short)));
  return box.px(16).py(8).gap(12)
    .child(v_flex().flex_none().w(132).gap(2)
      .child(h_flex().gap(8).items_baseline()
        .child(name)
        .child(div().font_family("JetBrains Mono").text_size(20).line_height(1.1).font_semibold().text_color(t.foreground).child(figure))
        .when(unit !== undefined, (el) => el.child(unit)))
      .child(problem === null ? h_flex().gap(10).children(legend) : div().id(`${name}-problem`).truncate().text_color(t.ansi1).tooltip(problem).child(problem)))
    .child(h_flex().flex_1().h_full().min_w(0).overflow_hidden().items_end().justify_end().gap(1).rounded(4).bg(t.surface)
      .children(bars.map((parts) => v_flex().flex_none().w(3).h_full().justify_end()
        .children(parts.map(([share, color, opacity = 1]) => div().flex_none().h(`${share}%`).bg(color).opacity(opacity))))));
}

function key(color, text, opacity = 1) {
  return h_flex().gap(6).items_center().child(div().flex_none().size(6).bg(color).opacity(opacity)).child(text);
}

const percent = (share) => (share === undefined ? "–" : `${Math.round(share)}%`);
/** None at all is 0, so that it isn't taken for an amount too small to show. */
const gb = (bytes) => (bytes === undefined ? "–" : bytes === 0 ? "0" : (bytes / GB).toFixed(1));
