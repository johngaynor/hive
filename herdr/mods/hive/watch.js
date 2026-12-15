// The Watch section: whether `hive watch` is running for the repo you are in,
// on one row, with the buttons on its right. Start runs it in a tab of its own.
// While it runs, Show goes to that tab, and Stop interrupts it as Ctrl-C does.
//
// main.js reads this along with the cards. This only draws it.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { appHome, checking, exec, run } from "herdr";
import { seen, tabOf } from "./seen.js";
import { show } from "./views.js";
import { heightOf } from "./watching.js";

/** How long Start reads Starting… at most. The panel sees a new watch within five seconds. */
const STARTS_MS = 10_000;

/** What `herdr-app check` draws, so that a mistake in any of the states fails it. */
const [API, SINCE] = ["/code/api", new Date(2026, 0, 5, 14, 2).getTime()];
const SAMPLES = [
  null,
  { repo: null },
  { repo: API, running: null },
  { repo: API, running: null, starting: true },
  { repo: API, running: { since: SINCE }, tab: "t1" },
  { repo: API, running: { since: SINCE }, tab: "t1", stopping: true },
  { repo: API, running: { since: SINCE }, tab: null },
  { repo: API, running: { since: SINCE }, tab: null, stopping: true },
  { repo: API, problem: "this space is on another computer" },
];

export class WatchSection {
  // Each repo has a watch of its own, so these are kept for each.
  starting = new Map(); // The repo whose watch Start has just started, with a number for that Start, so that only its own timer ends it.
  stopping = new Set(); // The watches that Stop has interrupted, each as its pid and when it started, since a pid comes again.
  starts = 0;
  height = null; // What the layout was last asked for, so that the first draw always asks.

  /** The section is as high as its rows: Herdr is asked to resize its block when that changes. */
  fit(at, narrow) {
    const height = heightOf(at, narrow);
    if (height === this.height) return;
    this.height = height;
    if (!checking()) run("layout.resize", { id: "hive-watch", px: height });
  }

  draw(t, narrow) {
    const { repo, watch, problem } = seen();
    if (repo === undefined) {
      this.fit(null, narrow);
      return section(t, narrow, null);
    }
    const running = watch?.running;
    const key = running && `${running.pid} ${running.since}`;
    const at = { repo, problem, running, tab: running && tabOf(running.pid), starting: this.starting.has(repo), stopping: !!running && this.stopping.has(key) };
    this.fit(at, narrow);
    return section(t, narrow, at, {
      start: (cx) => {
        const start = ++this.starts;
        run("tab.new", { name: "hive watch", folder: repo, argv: watch.start, focus: false });
        this.starting.set(repo, start);
        cx.notify();
        cx.timer.after(STARTS_MS, (cx) => {
          if (this.starting.get(repo) === start) this.starting.delete(repo);
          cx.notify();
        });
      },
      stop: (cx) => {
        // A watch that was started a moment ago and has ended since is Off, not Starting….
        this.starting.delete(repo);
        this.stopping.add(key);
        cx.notify();
        cx.spawn(async (cx) => {
          const { code } = await exec("node", [`${appHome()}/mods/hive/stop.ts`, String(running.pid)]).catch(() => ({ code: 1 }));
          // One that couldn't be interrupted can be tried again. A second Ctrl-C would make a watch that is on its way out quit without waiting.
          if (code !== 0) this.stopping.delete(key);
          cx.notify();
        });
      },
    });
  }
}

export function samples(t) {
  return [false, true].flatMap((narrow) => SAMPLES.map((sample, i) => div().id(`sample-${narrow}-${i}`).h(heightOf(sample, narrow)).flex_none().child(section(t, narrow, sample))));
}

/** The dot's colour, the word beside it, the line below it, or what the word says when hovered while it runs, and the buttons, each as `small` takes them. */
function look(t, at, on = {}) {
  if (at === null) return { color: t.dim, word: "Looking…", line: "", buttons: [] };
  if (at.problem) return { color: t.ansi1, word: "Unknown", line: at.problem, buttons: [] };
  if (at.repo === null) return { color: t.dim, word: "No repo", line: "Open a terminal in a repo to watch it.", buttons: [] };
  const name = at.repo.split("/").at(-1);
  if (at.running) {
    const since = `${name}, since ${new Date(at.running.since).toTimeString().slice(0, 5)}`;
    const tip = at.tab === null ? `${since}, outside Herdr` : since;
    const stop = at.stopping ? ["Stop"] : ["Stop", "Interrupt it, as Ctrl-C does", (_event, cx) => on.stop(cx)];
    const go = ["Show", "Show the tab it runs in", () => {
      show("work");
      run("tab.select", { id: at.tab });
    }];
    return { color: t.ansi2, word: "Running", tip, buttons: at.tab === null ? [stop] : [go, stop] };
  }
  const line = `The pull requests of ${name} wait until it runs.`;
  if (at.starting) return { color: t.ansi3, word: "Starting…", line, buttons: [["Start"]] };
  return { color: t.dim, word: "Off", line, buttons: [["Start", "Run hive watch in a tab of its own", (_event, cx) => on.start(cx)]] };
}

function section(t, narrow, at, on) {
  const { color, word, line, tip, buttons } = look(t, at, on);
  const box = v_flex().size_full().overflow_hidden().justify_center().bg(t.chrome).border_t(1).border_color(t.border);
  if (narrow) return box.items_center().child(div().id("watch-dot").size(8).rounded_full().bg(color).tooltip(`Watch: ${word}. ${line ?? tip}`));
  // It has a line height of its own, so that its two rows fit in the 64px that watching.js gives it, and its one row in 36.
  return box.px(16).py(6).gap(4).line_height(1.25).text_size(11)
    .child(h_flex().flex_none().gap(6).items_center()
      .child(h_flex().id("watch-status").flex_none().gap(6).items_center().when(tip !== undefined, (el) => el.tooltip(tip))
        .child(div().text_color(t.muted).child("Watch"))
        .child(div().size(6).rounded_full().bg(color))
        .child(div().text_color(at?.running ? t.foreground : t.dim).child(word)))
      .child(div().flex_1())
      .child(h_flex().flex_none().gap(6).children(buttons.map((button) => small(t, `watch-${button[0].toLowerCase()}`, ...button)))))
    .when(Boolean(line), (el) => el.child(div().id("watch-line").min_w(0).truncate().text_color(at?.problem ? t.ansi1 : t.muted).tooltip(line).child(line)));
}

/** With nothing to do on a click, it is dimmed. */
export function small(t, id, label, tip, click) {
  const button = h_flex().id(id).h(18).px(8).items_center().rounded(5).border_1().border_color(t.input).bg(t.raised).child(label);
  if (click === undefined) return button.text_color(t.muted).opacity(0.6);
  return button.text_color(t.foreground).cursor_pointer().tooltip(tip).hover((s) => s.bg(t.hover)).on_click(click);
}
