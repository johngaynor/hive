// The Watch section: whether `hive watch` is running for the repo you are in,
// on one row, with the buttons on its right. Start runs it in a tab of its own.
// While it runs, Show goes to that tab, and Stop interrupts it as Ctrl-C does.
//
// main.js reads this along with the cards. This draws it, and starts and stops
// the watch for the Dashboard too, which goes by what was pressed in either. The
// section itself goes only by its own buttons.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { appHome, checking, exec, run } from "herdr";
import { presses, seen, tabOf, tellPresses } from "./seen.js";
import { show } from "./views.js";
import { STARTS_MS, heightOf, keyOf, tipOf } from "./watching.js";

/** Runs a watch over the repo in a tab of its own, as `watch`, which cards.ts gave, says to. The Dashboard's Start does this too. */
export function startWatch(repo, watch) {
  run("tab.new", { name: "hive watch", folder: repo, argv: watch.start, focus: false });
  const { starts, stops } = presses();
  tellPresses({ starts: { ...starts, [repo]: Date.now() }, stops });
}

/** Interrupts the repo's watch, as Ctrl-C does, and gives back why it couldn't, or null. The Dashboard's Stop does this too. */
export async function stopWatch(repo, running) {
  const { starts: { [repo]: _started, ...starts }, stops } = presses();
  const pressed = { at: Date.now() };
  tellPresses({ starts, stops: { ...stops, [keyOf(running)]: pressed } });
  let why = null;
  try {
    const { code, stderr } = await exec("node", [`${appHome()}/mods/hive/stop.ts`, String(running.pid)]);
    if (code !== 0) why = stderr.trim() || `Couldn't stop it: node ended with ${code}`;
  } catch (error) {
    why = `Couldn't stop it: ${error.message}`;
  }
  if (why !== null) tellPresses({ ...presses(), stops: { ...presses().stops, [keyOf(running)]: { ...pressed, why } } });
  return why;
}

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
    const key = running && keyOf(running);
    const at = { repo, problem, running, tab: running && tabOf(running.pid), starting: this.starting.has(repo), stopping: !!running && this.stopping.has(key) };
    this.fit(at, narrow);
    return section(t, narrow, at, {
      start: (cx) => {
        const start = ++this.starts;
        startWatch(repo, watch);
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
          const why = await stopWatch(repo, running);
          // One that couldn't be interrupted can be tried again. A second Ctrl-C would make a watch that is on its way out quit without waiting.
          if (why !== null) this.stopping.delete(key);
          cx.notify();
        });
      },
    });
  }
}

export function samples(t) {
  return [false, true].flatMap((narrow) => SAMPLES.map((sample, i) => div().id(`sample-${narrow}-${i}`).h(heightOf(sample, narrow)).flex_none().child(section(t, narrow, sample))));
}

/** The dot's colour, the word beside it, what the word says when hovered, and the buttons, each as `small` takes them. */
function look(t, at, on = {}) {
  const tip = at === null ? "" : tipOf(at);
  if (at === null) return { color: t.dim, word: "Looking…", tip, buttons: [] };
  if (at.problem) return { color: t.ansi1, word: "Unknown", tip, buttons: [] };
  if (at.repo === null) return { color: t.dim, word: "No repo", tip, buttons: [] };
  if (at.running) {
    const stop = at.stopping ? ["Stop"] : ["Stop", "Interrupt it, as Ctrl-C does", (_event, cx) => on.stop(cx)];
    const go = ["Show", "Show the tab it runs in", () => {
      show("work");
      run("tab.select", { id: at.tab });
    }];
    return { color: t.ansi2, word: "Running", tip, buttons: at.tab === null ? [stop] : [go, stop] };
  }
  if (at.starting) return { color: t.ansi3, word: "Starting…", tip, buttons: [["Start"]] };
  return { color: t.dim, word: "Off", tip, buttons: [["Start", "Run hive watch in a tab of its own", (_event, cx) => on.start(cx)]] };
}

function section(t, narrow, at, on) {
  const { color, word, tip, buttons } = look(t, at, on);
  const box = v_flex().size_full().overflow_hidden().justify_center().bg(t.chrome).border_t(1).border_color(t.border);
  if (narrow) return box.items_center().child(div().id("watch-dot").size(8).rounded_full().bg(color).tooltip(`Watch: ${word}. ${tip}`));
  // It has a line height of its own, so that its one row fits in the 36px that watching.js gives it.
  return box.px(16).py(6).line_height(1.25).text_size(11)
    .child(h_flex().flex_none().gap(6).items_center()
      .child(h_flex().id("watch-status").flex_none().gap(6).items_center().when(tip !== "", (el) => el.tooltip(tip))
        .child(div().text_color(t.muted).child("Watch"))
        .child(div().size(6).rounded_full().bg(color))
        .child(div().text_color(at?.running ? t.foreground : t.dim).child(word)))
      .child(div().flex_1())
      .child(h_flex().flex_none().gap(6).children(buttons.map((button) => small(t, `watch-${button[0].toLowerCase()}`, ...button)))));
}

/** With nothing to do on a click, it is dimmed. */
export function small(t, id, label, tip, click) {
  const button = h_flex().id(id).h(18).px(8).items_center().rounded(5).border_1().border_color(t.input).bg(t.raised).child(label);
  if (click === undefined) return button.text_color(t.muted).opacity(0.6);
  return button.text_color(t.foreground).cursor_pointer().tooltip(tip).hover((s) => s.bg(t.hover)).on_click(click);
}
