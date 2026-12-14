// The Watch section: whether `hive watch` is running for the repo you are in,
// with a button that starts it in a tab of its own, or shows the tab it runs
// in. Ctrl-C in that tab stops it.
//
// main.js reads this along with the cards. This only draws it.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { run } from "herdr";
import { closePixel } from "./pixel.js";
import { seen, tabOf } from "./seen.js";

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
  { repo: API, running: { since: SINCE }, tab: null },
  { repo: API, problem: "this space is on another computer" },
];

export class WatchSection {
  starting = null; // The repo whose watch Start has just started.

  draw(t, narrow) {
    const { repo, watch, problem } = seen();
    if (repo === undefined) return section(t, narrow, null);
    const running = watch?.running;
    return section(t, narrow, { repo, problem, running, tab: running && tabOf(running.pid), starting: this.starting === repo }, (cx) => {
      run("tab.new", { name: "hive watch", folder: repo, argv: watch.start, focus: false });
      this.starting = repo;
      cx.notify();
      cx.timer.after(STARTS_MS, (cx) => {
        this.starting = null;
        cx.notify();
      });
    });
  }
}

export function samples(t) {
  return [false, true].flatMap((narrow) => SAMPLES.map((sample, i) => div().id(`sample-${narrow}-${i}`).h(64).flex_none().child(section(t, narrow, sample))));
}

/** The dot's colour, the word beside it, the line below, and the button, if any. */
function look(t, at, start) {
  if (at === null) return { color: t.dim, word: "Looking…", line: "" };
  if (at.problem) return { color: t.ansi1, word: "Unknown", line: at.problem };
  if (at.repo === null) return { color: t.dim, word: "No repo", line: "Open a terminal in a repo to watch it." };
  const name = at.repo.split("/").at(-1);
  if (at.running) {
    const since = `${name}, since ${new Date(at.running.since).toTimeString().slice(0, 5)}`;
    if (at.tab === null) return { color: t.ansi2, word: "Running", line: `${since}, outside Herdr` };
    return { color: t.ansi2, word: "Running", line: since, button: ["Show", "Show the tab it runs in. Ctrl-C there stops it.", () => {
      closePixel();
      run("tab.select", { id: at.tab });
    }] };
  }
  const line = `The pull requests of ${name} wait until it runs.`;
  if (at.starting) return { color: t.ansi3, word: "Starting…", line, button: ["Start"] };
  return { color: t.dim, word: "Off", line, button: ["Start", "Run hive watch in a tab of its own", (_event, cx) => start(cx)] };
}

function section(t, narrow, at, start) {
  const { color, word, line, button } = look(t, at, start);
  const box = v_flex().size_full().overflow_hidden().justify_center().bg(t.chrome).border_t(1).border_color(t.border);
  if (narrow) return box.items_center().child(div().id("watch-dot").size(8).rounded_full().bg(color).tooltip(`Watch: ${word}. ${line}`));
  // It has a line height of its own, so that its three lines fit in the 64px that the layout gives it.
  return box.px(16).py(6).gap(2).line_height(1.25).text_size(11)
    .child(h_flex().flex_none().gap(6).items_center()
      .child(div().text_color(t.muted).child("Watch"))
      .child(div().size(6).rounded_full().bg(color))
      .child(div().text_color(at?.running ? t.foreground : t.dim).child(word)))
    .child(div().id("watch-line").min_w(0).truncate().text_color(at?.problem ? t.ansi1 : t.muted).tooltip(line).child(line))
    .when(button !== undefined, (el) => el.child(h_flex().flex_none().child(small(t, "watch-button", ...button))));
}

/** With nothing to do on a click, it is dimmed. */
export function small(t, id, label, tip, click) {
  const button = h_flex().id(id).h(18).px(8).items_center().rounded(5).border_1().border_color(t.input).bg(t.raised).child(label);
  if (click === undefined) return button.text_color(t.muted).opacity(0.6);
  return button.text_color(t.foreground).cursor_pointer().tooltip(tip).hover((s) => s.bg(t.hover)).on_click(click);
}
