// The Watch section: whether `hive watch` is running for the repo you are in,
// with a button that starts it in a tab of its own, or shows the tab it runs
// in. Ctrl-C in that tab stops it.
//
// The cards' part of the panel reads this along with the cards, and shares it,
// so that the two don't each ask for it all the time. This only draws it.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { panes, run, setShared, shared, terminals } from "herdr";

const KEY = "hive-watch";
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

/** Tells the section what was read: the repo, its watch, or why that couldn't be read. */
export function tellWatch(repo, watch, problem) {
  setShared(KEY, { repo, watch, problem });
}

export class WatchSection {
  starting = null; // The repo whose watch Start has just started.

  draw(t, narrow) {
    const { repo, watch, problem } = shared(KEY) ?? {};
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

/** The tab that the process runs in, or null when that is no tab of this Herdr. */
function tabOf(pid) {
  // Another computer's terminals have its name and a / in their address. The same id is another process there.
  const terminal = terminals().find(({ address, foreground }) => !address.includes("/") && foreground?.pid === pid);
  return panes().find((pane) => pane.terminal === terminal?.address)?.tab ?? null;
}

/** The dot's colour, the word beside it, the line below, and the button, if any. */
function look(t, at, start) {
  if (at === null) return { color: t.dim, word: "Looking…", line: "" };
  if (at.problem) return { color: t.blocked, word: "Unknown", line: at.problem };
  if (at.repo === null) return { color: t.dim, word: "No repo", line: "Open a terminal in a repo to watch it." };
  const name = at.repo.split("/").at(-1);
  if (at.running) {
    const since = `${name}, since ${new Date(at.running.since).toTimeString().slice(0, 5)}`;
    if (at.tab === null) return { color: t.ansi2, word: "Running", line: `${since}, outside Herdr` };
    return { color: t.ansi2, word: "Running", line: since, button: ["Show", "Show the tab it runs in. Ctrl-C there stops it.", () => run("tab.select", { id: at.tab })] };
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
    .child(div().id("watch-line").min_w(0).truncate().text_color(at?.problem ? t.blocked : t.muted).tooltip(line).child(line))
    .when(button !== undefined, (el) => el.child(h_flex().flex_none().child(small(t, ...button))));
}

/** With nothing to do on a click, it is dimmed. */
function small(t, label, tip, click) {
  const button = h_flex().id("watch-button").h(18).px(8).items_center().rounded(5).border_1().border_color(t.input).bg(t.raised).child(label);
  if (click === undefined) return button.text_color(t.muted).opacity(0.6);
  return button.text_color(t.foreground).cursor_pointer().tooltip(tip).hover((s) => s.bg(t.hover)).on_click(click);
}
