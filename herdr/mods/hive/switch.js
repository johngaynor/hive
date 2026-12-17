// A section of the sidebar that says on one row whether something of hive's
// runs, with the buttons that start, show and stop it on its right. The Watch
// section, in watch.js, and the Dispatcher section, in dispatcher.js, are each
// one of these. watching.js has their words and their height.
import { div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { appHome, checking, exec, run } from "herdr";
import { presses, tabOf, tellPresses } from "./seen.js";
import { show } from "./views.js";
import { STARTS_MS, heightOf, keyOf } from "./watching.js";

/** Notes that `of` was told to start, for the Watch and Dispatcher tabs: the repo of a watch, or `dispatcher`. */
export function noteStart(of) {
  const { starts, stops } = presses();
  tellPresses({ starts: { ...starts, [of]: Date.now() }, stops });
}

/** Interrupts what runs for `of`, as noteStart has that, and notes it for those tabs. It gives back why it couldn't, or null. */
export function stopNoted(of, running) {
  const { starts: { [of]: _started, ...starts }, stops } = presses();
  tellPresses({ starts, stops });
  return stopRunning(running);
}

/** Interrupts the process, as Ctrl-C does, and gives back why it couldn't, or null. */
async function interrupt(pid) {
  try {
    const { code, stderr } = await exec("node", [`${appHome()}/mods/hive/stop.ts`, String(pid)]);
    return code === 0 ? null : stderr.trim() || `Couldn't stop it: node ended with ${code}`;
  } catch (error) {
    return `Couldn't stop it: ${error.message}`;
  }
}

/** Interrupts a watch or a routine, as its pid and since when it runs, and gives back why it couldn't, or null. The press is noted in seen.js, with that reason. */
export async function stopRunning(running) {
  const pressed = { at: Date.now() };
  const note = (press) => tellPresses({ ...presses(), stops: { ...presses().stops, [keyOf(running)]: press } });
  note(pressed);
  const why = await interrupt(running.pid);
  if (why !== null) note({ ...pressed, why });
  return why;
}

/** One section. `words` has its `title`, its `icon` in the folded sidebar, as the name of its file without .svg, the `tip` of its status for what it draws, and what its Start says when hovered, as `start`. */
export class Switch {
  starting = new Map(); // What Start has just started, with a number for that Start, so that only its own timer ends it.
  stopping = new Set(); // What Stop has interrupted, each as its pid and when it started, since a pid comes again.
  starts = 0;
  height = null; // What the layout was last asked for, so that the first draw always asks.

  constructor(words) {
    this.words = words;
  }

  /** The section is as high as its rows: Herdr is asked to resize its block when that changes. */
  fit(at, narrow) {
    const height = heightOf(at, narrow);
    if (height === this.height) return;
    this.height = height;
    if (!checking()) run("layout.resize", { id: `hive-${idOf(this.words)}`, px: height });
  }

  /**
   * `read` is what was last read: null before the first look, else what runs, if
   * anything does, with `problem` when that isn't known, `away` when that is only
   * since the space is on another computer, and `cant` when it can't be started
   * from here. `of` tells what Start starts from what else it can, and
   * `start` and `stop` do it. `stop` gives back why it couldn't, or null.
   */
  row(t, narrow, read, { of, start, stop } = {}) {
    const running = read?.running;
    const key = running && keyOf(running);
    const at = read && { ...read, tab: running && tabOf(running.pid), starting: this.starting.has(of), stopping: !!running && this.stopping.has(key) };
    this.fit(at, narrow);
    return section(t, narrow, this.words, at, {
      start: (cx) => {
        if (this.starting.has(of)) return; // A click can come before the button is drawn as dimmed.
        const own = ++this.starts;
        start();
        this.starting.set(of, own);
        cx.notify();
        cx.timer.after(STARTS_MS, (cx) => {
          if (this.starting.get(of) === own) this.starting.delete(of);
          cx.notify();
        });
      },
      stop: (cx) => {
        if (this.stopping.has(key)) return; // A second Ctrl-C would make one that is on its way out quit without waiting.
        // One that was started a moment ago and has ended since is Off, not Starting….
        this.starting.delete(of);
        this.stopping.add(key);
        cx.notify();
        cx.spawn(async (cx) => {
          // One that couldn't be interrupted can be tried again.
          if ((await stop(running)) !== null) this.stopping.delete(key);
          cx.notify();
        });
      },
    });
  }
}

const idOf = ({ title }) => title.toLowerCase();

/** What `herdr-app check` draws, so that a mistake in any of the states fails it. Folded, they are all the same icon in another colour, so one is enough: the check stops a drawing that takes too long. */
export function samplesOf(t, words, states) {
  const sample = (at, narrow, name) => div().id(`${idOf(words)}-sample-${name}`).h(heightOf(at, narrow)).flex_none().child(section(t, narrow, words, at));
  return [...states.map((at, i) => sample(at, false, i)), sample(states.at(-1), true, "narrow")];
}

/** The dot's colour, the word beside it, what the word says when hovered, and the buttons, each as `small` takes them. */
function look(t, words, at, on = {}) {
  const tip = words.tip(at);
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
  return { color: t.dim, word: "Off", tip, buttons: [at.cant ? ["Start", at.cant] : ["Start", words.start, (_event, cx) => on.start(cx)]] };
}

/** The icon that stands for a section, in the colour of how it stands, with a tip that says which it is and how it stands. `words` and `at` are as `Switch` has them. With the space on another computer it is grey, since nothing is wrong. */
export function statusIcon(t, words, at) {
  const { color, word, tip } = look(t, words, at);
  return div().id(`${idOf(words)}-icon`).flex_none().text_color(at?.away ? t.dim : color).tooltip(`${words.title}: ${word}. ${tip}`)
    .child(svg(`mods/hive/${words.icon}.svg`).size(16));
}

function section(t, narrow, words, at, on) {
  const box = v_flex().size_full().overflow_hidden().justify_center().bg(t.chrome).border_t(1).border_color(t.border);
  if (narrow) return box.items_center().child(statusIcon(t, words, at));
  const id = idOf(words);
  const { color, word, tip, buttons } = look(t, words, at, on);
  // It has a line height of its own, so that its one row fits in the 36px that watching.js gives it.
  return box.px(16).py(6).line_height(1.25).text_size(11)
    .child(h_flex().flex_none().gap(6).items_center()
      .child(h_flex().id(`${id}-status`).flex_none().gap(6).items_center().when(tip !== "", (el) => el.tooltip(tip))
        .child(div().text_color(t.muted).child(words.title))
        .child(div().size(6).rounded_full().bg(color))
        .child(div().text_color(at?.running ? t.foreground : t.dim).child(word)))
      .child(div().flex_1())
      .child(h_flex().flex_none().gap(6).children(buttons.map((button) => small(t, `${id}-${button[0].toLowerCase()}`, ...button)))));
}

/** With nothing to do on a click, it is dimmed. `tip` can say why. */
export function small(t, id, label, tip, click) {
  const button = h_flex().id(id).h(18).px(8).items_center().rounded(5).border_1().border_color(t.input).bg(t.raised).child(label).when(tip !== undefined, (el) => el.tooltip(tip));
  if (click === undefined) return button.text_color(t.muted).opacity(0.6);
  return button.text_color(t.foreground).cursor_pointer().hover((s) => s.bg(t.hover)).on_click(click);
}
