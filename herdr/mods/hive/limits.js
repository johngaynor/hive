// The Usage section: how much of the Claude subscription's five-hour and
// weekly limits is used, and when each starts again. A bar turns orange, then
// red, as little is left. limits.ts reads them. This only draws them.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { appHome, checking, exec, window } from "herdr";

const MINUTE = 60_000;
const READ_MS = 2 * MINUTE;
/** Figures older than this say how old they are. Claude Code keeps them for some minutes, and for longer with no connection. */
const OLD_MS = 15 * MINUTE;
/** From how much used a bar is in each colour, in percent. */
const WARNING = 75;
const CRITICAL = 90;
const NO_LIMITS = "None: Claude Code has no subscription.";

/** What `herdr-app check` draws, so that a mistake in any of the states fails it. */
const limit = (used, resets, resetsAt = Infinity) => ({ used, resets, resetsAt });
const SAMPLES = [
  [undefined, null],
  [null, null],
  [{ asOf: Infinity, fiveHour: null, weekly: limit(56, "Mon 6am") }, null],
  [{ asOf: Infinity, fiveHour: limit(76, "3:40pm"), weekly: limit(100, "Dec 21 12:30pm") }, null],
  [{ asOf: 0, fiveHour: limit(40, "3pm", 0), weekly: limit(2, "Sun 9am") }, null],
  [undefined, "claude isn't installed, or isn't on your PATH"],
];

export class LimitsSection {
  limits = undefined; // Null once it is known that there are none.
  problem = null;
  busy = false;

  constructor(cx) {
    if (checking()) return;
    cx.timer.every(READ_MS, (cx) => this.read(cx));
    this.read(cx);
  }

  read(cx) {
    const first = this.limits === undefined && this.problem === null; // The first look is never put off.
    if (this.busy || (!first && window()?.visible === false)) return;
    this.busy = true;
    cx.spawn(async (cx) => {
      try {
        const { code, stdout, stderr } = await exec("node", [`${appHome()}/mods/hive/limits.ts`]);
        if (code !== 0) throw new Error(stderr.split("\n").find((line) => line.includes("Error: "))?.split("Error: ")[1] ?? `node ended with ${code}`);
        this.limits = JSON.parse(stdout);
        this.problem = null;
      } catch (error) {
        this.limits = undefined; // Old figures would pass for the ones now.
        this.problem = error.message;
      }
      this.busy = false;
      cx.notify();
    });
  }

  draw(t, narrow) {
    return section(t, narrow, this.limits, this.problem);
  }
}

export function samples(t) {
  return [false, true].flatMap((narrow) => SAMPLES.map(([limits, problem], i) => div().id(`limits-sample-${narrow}-${i}`).h(64).flex_none().child(section(t, narrow, limits, problem))));
}

function section(t, narrow, limits, problem) {
  const rows = [row(t, "5-hour", limits?.fiveHour), row(t, "Weekly", limits?.weekly)];
  const note = problem ?? (limits === null ? NO_LIMITS : null);
  const box = v_flex().id("limits").size_full().overflow_hidden().justify_center().bg(t.chrome).border_t(1).border_color(t.border).text_size(11).line_height(1.25).text_color(t.muted);
  if (narrow) {
    return box.items_center().tooltip(`Usage. ${note ?? rows.map(({ name, figure, resets }) => `${name}: ${figure}${resets && `, resets ${resets}`}`).join(". ")}`)
      .child("Usage").children(rows.map(({ figure, ink }) => div().text_color(ink).child(figure)));
  }
  const age = limits ? Date.now() - limits.asOf : 0;
  return box.px(16).py(6).gap(2)
    .child(h_flex().flex_none().justify_between()
      .child("Usage")
      .when(age > OLD_MS, (el) => el.child(div().text_color(t.dim).child(`from ${ago(age)} ago`))))
    .child(note === null ? meters(t, rows) : div().id("limits-note").h(32).truncate().text_color(problem === null ? t.dim : t.ansi1).tooltip(note).child(note));
}

/** What to draw of a limit. One that has started again since has no figure, as one that isn't known. */
function row(t, name, limit) {
  if (!limit || limit.resetsAt <= Date.now()) return { name, figure: "–", ink: t.dim, used: 0, color: t.ansi2, resets: "" };
  const used = Math.min(100, Math.round(limit.used));
  // Herdr has no name of its own for a warning. The colour of what needs you is the same orange.
  const color = used >= CRITICAL ? t.ansi1 : used >= WARNING ? t.blocked : t.ansi2;
  return { name, figure: `${used}%`, ink: t.foreground, used, color, resets: limit.resets };
}

/** In columns, so that the two bars start and end at the same place. */
function meters(t, rows) {
  const column = (cell) => v_flex().flex_none().gap(2).children(rows.map((row) => h_flex().h(15).items_center().child(cell(row))));
  return h_flex().flex_none().gap(8)
    .child(column(({ name }) => name))
    .child(column(({ figure, ink }) => div().text_size(12).font_semibold().text_color(ink).child(figure)))
    .child(column(({ used, color }) => div().w_full().h(4).rounded(2).overflow_hidden().bg(t.surface).child(div().h_full().w(`${used}%`).rounded(2).bg(color))).flex_1().min_w(0))
    .child(column(({ resets }) => resets));
}

function ago(ms) {
  const minutes = Math.floor(ms / MINUTE);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours}h` : `${Math.floor(hours / 24)}d`;
}
