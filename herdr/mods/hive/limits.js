// The Usage section: how much of the Claude subscription's five-hour and
// weekly limits is used, and when each starts again. A bar turns orange, then
// red, as little is left. With several accounts, each has a section of its own,
// and their place in the layout grows with them. The first one also says how
// hive's agents are billed, which settings.js shares, so that a choice made in
// the settings shows at once. limits.ts reads all of it. This only draws it.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { appHome, checking, exec, run, window } from "herdr";
import { isWork } from "./layout.js";
import { billing, tellBilling } from "./settings.js";

const MINUTE = 60_000;
const READ_MS = 2 * MINUTE;
/** How high one section is, as the layout has it. */
const HEIGHT = 64;
/** Figures older than this say how old they are. With no connection, Claude Code gives the last ones it got. */
const OLD_MS = 15 * MINUTE;
/** From how much used a bar is in each colour, in percent. */
const WARNING = 75;
const CRITICAL = 90;
const NO_LIMITS = "None: signed out, or on an API key.";

/** What the first section says of how hive's agents are billed, by the mode, and what its tooltip does. */
const BILLED = {
  subscription: { text: "Agents: subscription", tip: "hive's agents are billed to your Claude subscription." },
  api: { text: "Agents: API", tip: "hive's agents are billed to your Anthropic API key, not to your Claude subscription." },
};
const NOT_KNOWN = { text: "Billing not known", tip: "It isn't known how hive's agents are billed. The settings, behind the gear, say why.", bad: true };

/** What `herdr-app check` draws, so that a mistake in any of the states fails it. Each is an account and the billing, as `section` takes them. */
const limit = (used, resets, resetsAt = Infinity) => ({ used, resets, resetsAt });
const account = (limits, problem = null, name = "you@example.com") => ({ name, limits, problem });
const SAMPLES = [
  [account(null, null, null), null],
  [account({ asOf: Infinity, fiveHour: null, weekly: limit(56, "Mon 6am") }), "api"],
  [account({ asOf: Infinity, fiveHour: limit(76, "3:40pm"), weekly: limit(100, "Dec 21 12:30pm") }, null, "someone.with.a.long.name@a-long-company-name.example.com"), "subscription"],
  [account(null, "claude isn't installed, or isn't on your PATH", "second")],
];
/** Those that a narrow section draws as it does one of the others. The check stops a drawing that takes too long, so they are only drawn wide. */
const WIDE_SAMPLES = [
  [undefined],
  [account({ asOf: 0, fiveHour: limit(40, "3pm", 0), weekly: limit(2, "Sun 9am") }), "subscription"],
];

export class LimitsSection {
  accounts = [undefined]; // One that isn't known yet.
  height = null;
  busy = false;
  /** Whether a read was left out while the sidebar was in Work. */
  missed = false;

  constructor(cx) {
    if (checking()) return;
    cx.timer.every(READ_MS, (cx) => this.read(cx));
    this.read(cx);
  }

  read(cx) {
    const first = this.height === null; // The first look is never put off.
    if (isWork()) {
      this.missed = true; // Work hides the section. Once it shows again, it reads at once, and not two minutes on.
      return;
    }
    if (this.busy || (!first && window()?.visible === false)) return;
    this.busy = true;
    cx.spawn(async (cx) => {
      let mode = null; // As with the figures, an old one would pass for the one now.
      try {
        const { code, stdout, stderr } = await exec("node", [`${appHome()}/mods/hive/limits.ts`]);
        if (code !== 0) throw new Error(stderr.split("\n").find((line) => line.includes("Error: "))?.split("Error: ")[1] ?? `node ended with ${code}`);
        ({ billing: mode, accounts: this.accounts } = JSON.parse(stdout));
      } catch (error) {
        this.accounts = [{ name: null, limits: null, problem: error.message }]; // Old figures would pass for the ones now.
      }
      this.busy = false;
      const height = HEIGHT * this.accounts.length;
      if (height !== this.height) run("layout.resize", { id: "hive-limits", px: height });
      this.height = height;
      tellBilling(mode);
      cx.notify();
    });
  }

  draw(t, narrow, _width, _height, cx) {
    if (this.missed && !isWork() && cx !== undefined) {
      this.missed = false;
      this.read(cx);
    }
    // Before the first read, no billing means only that it hasn't been read.
    const mode = billing() ?? (this.accounts[0] === undefined ? undefined : null);
    return v_flex().size_full().overflow_hidden().children(this.accounts.map((account, i) => section(t, narrow, account, i, i === 0 ? mode : undefined)));
  }
}

/** Folded, only one with no figures and one with both are drawn: the check stops a drawing that takes too long. */
export function samples(t) {
  const wide = [...SAMPLES, ...WIDE_SAMPLES].map(([account, mode], i) => section(t, false, account, `sample-${i}`, mode));
  // One with both figures and the billing, and one with no figures and a problem.
  const narrow = [2, 3].map((i) => section(t, true, SAMPLES[i][0], `sample-narrow-${i}`, SAMPLES[i][1]));
  return [...wide, ...narrow];
}

/** `mode` is how hive's agents are billed, null when that isn't known, and undefined for a section that says nothing of it. */
function section(t, narrow, account, id, mode) {
  const billed = mode === undefined ? null : BILLED[mode] ?? NOT_KNOWN;
  const { name = null, limits, problem = null } = account ?? {};
  const rows = [row(t, "5-hour", limits?.fiveHour), row(t, "Weekly", limits?.weekly)];
  const note = problem ?? (limits === null ? NO_LIMITS : null);
  const box = v_flex().id(`limits-${id}`).flex_none().w_full().h(HEIGHT).overflow_hidden().justify_center().bg(t.chrome).border_t(1).border_color(t.border).text_size(11).line_height(1.25).text_color(t.muted);
  if (narrow) {
    const said = note ?? rows.map(({ name, figure, resets }) => `${name}: ${figure}${resets && `, resets ${resets}`}`).join(". ");
    return box.items_center().tooltip(`Usage${name === null ? "" : ` of ${name}`}. ${said}${billed === null ? "" : `${said.endsWith(".") ? "" : "."} ${billed.tip}`}`)
      .child("Usage").children(rows.map(({ figure, ink }) => div().text_color(ink).child(figure)));
  }
  const age = limits ? Date.now() - limits.asOf : 0;
  return box.px(16).py(6).gap(2)
    .child(h_flex().flex_none().gap(8)
      .child(div().flex_none().child("Usage"))
      .when(billed !== null, (el) => el.child(div().id(`limits-billing-${id}`).flex_none().text_color(billed.bad ? t.ansi1 : t.muted).tooltip(billed.tip).child(billed.text)))
      .child(h_flex().flex_1().min_w(0).justify_end().text_color(t.dim)
        .when(name !== null, (el) => el.child(div().id(`limits-name-${id}`).min_w(0).truncate().tooltip(name).child(name))))
      .when(age > OLD_MS, (el) => el.child(div().flex_none().text_color(t.dim).child(`${ago(age)} ago`))))
    .child(note === null ? meters(t, rows) : div().id(`limits-note-${id}`).h(32).truncate().text_color(problem === null ? t.dim : t.ansi1).tooltip(note).child(note));
}

/** What to draw of a limit. One that has started again since has no figure, as one that isn't known. */
function row(t, name, limit) {
  if (!limit || limit.resetsAt <= Date.now()) return { name, figure: "–", ink: t.dim, used: 0, color: t.accent, resets: "" };
  const used = Math.min(100, Math.round(limit.used));
  // Herdr has no name of its own for a warning. The colour of what needs you is the same orange.
  const color = used >= CRITICAL ? t.ansi1 : used >= WARNING ? t.blocked : t.accent;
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
