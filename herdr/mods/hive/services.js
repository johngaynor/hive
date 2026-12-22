// The Services section of the sidebar: one row with an icon for the watch of the
// repo you are in, or for those of all the repos in the folder of a space with
// several, which the button then leaves alone, one for this computer's dispatcher and one for its notifier,
// and one button for all three. Start runs each of those that is off in a tab of
// its own, and Stop interrupts each that runs, as Ctrl-C does. A notifier that is
// off doesn't keep it from Stop, since only those who use Telegram need one: the
// Services tab starts it on its own then. Folded, it is only
// the three icons, one above the other. switch.js draws the icons and the button,
// and watching.js has what the icons say and how high this is. ServicesSwitch
// has what the button does, and the bar's Services widget, which bar.js draws,
// has one of its own at Regular, which does the same.
//
// main.js reads them along with the cards. The section goes only by its own
// button. The Services tab goes by what was pressed here too, since
// watch.js, dispatcher.js and notifier.js start and stop for both.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { checking, run } from "herdr";
import { ELSEWHERE, opensIn, startDispatcher, stopDispatcher } from "./dispatcher.js";
import { startNotifier, stopNotifier } from "./notifier.js";
import { seen, tabOf } from "./seen.js";
import { small, statusIcon } from "./switch.js";
import { hereName } from "./tests.js";
import { startWatch, stopWatch } from "./watch.js";
import { SOME_WATCHED, STARTS_MS, dispatcherTip, heightOf, keyOf, listed, notifierTip, tipOf } from "./watching.js";

/**
 * Each service has its `title`, its `icon`, as the name of its file without .svg, the `tip` of how it stands, and the `command` that runs it, when the button does.
 * One that is `optional` is for some only, as the notifier is for those who use Telegram, so that one that is off doesn't keep the button from Stop.
 */
const WATCH = { title: "Watch", icon: "eye", tip: tipOf, command: "hive watch" };
const DISPATCHER = { title: "Dispatcher", icon: "queue", tip: (at) => dispatcherTip(at, hereName()), command: "hive dispatcher" };
const NOTIFIER = { title: "Notifier", icon: "bell", tip: notifierTip, command: "hive notifier", optional: true };

/**
 * The services, the watch first. `at` is what was last read of it: null before
 * the first look, else what runs, if anything does, with `problem` when that
 * isn't known, `away` when that is only since the space is on another computer,
 * and `cant` when it can't be started from here. The watch has `watches` in the
 * folder of a space with several repos, where there is no one repo. `of` tells what Start starts
 * from what else it can, since each repo has a watch of its own. `start` and
 * `stop` do it, and `stop` gives back why it couldn't, or null.
 */
function services() {
  const { repo, noRepo, watch, watches, problem, away, dispatcher, notifier } = seen();
  const cant = opensIn().cant;
  return [
    {
      words: WATCH,
      at: repo === undefined ? null : { repo, noRepo, watches, problem, away, running: watch?.running },
      of: repo,
      start: () => startWatch(repo, watch),
      stop: (running) => stopWatch(repo, running),
    },
    {
      words: DISPATCHER,
      at: dispatcher === undefined ? null : { running: dispatcher.running, problem: dispatcher.problem, cant },
      of: "dispatcher",
      start: () => startDispatcher(dispatcher),
      stop: stopDispatcher,
    },
    {
      words: NOTIFIER,
      at: notifier === undefined ? null : { running: notifier.running, problem: notifier.problem, cant },
      of: "notifier",
      start: () => startNotifier(notifier),
      stop: stopNotifier,
    },
  ];
}

/**
 * The one button for all three services, as the sidebar's Services section has
 * it, and the bar's Services widget at Regular, each with one of its own: what
 * it starts and stops, and what is on its way up or out after its clicks.
 */
export class ServicesSwitch {
  starting = new Map(); // What Start has just started, with a number for that Start, so that only its own timer ends it.
  stopping = new Set(); // What Stop has interrupted, each by its keyOf, until it has ended.
  starts = 0;

  /** The services, as services() has them, each with the tab it runs in, and whether a click here has it on its way up or out. */
  marked() {
    return services().map((service) => {
      const { at, of } = service;
      const running = at?.running;
      return { ...service, at: at && { ...at, tab: running && tabOf(running.pid), starting: !running && this.starting.has(of), stopping: !!running && this.stopping.has(keyOf(running)) } };
    });
  }

  /** What the button's clicks do, by its word. */
  clicks() {
    return { Start: (these, cx) => this.start(these, cx), Stop: (these, cx) => this.stop(these, cx) };
  }

  /** The button for `all`, as marked() gives them: its word, the services a click is for, whether it can be pressed, its tip, and what a click does. */
  button(all = this.marked()) {
    const { label, these, can } = buttonOf(all);
    return { label, can, tip: tipFor(label, these), click: (cx) => this.clicks()[label](these, cx) };
  }

  start(these, cx) {
    const off = these.filter(({ of }) => !this.starting.has(of)); // A click can come before the button is drawn as dimmed.
    if (off.length === 0) return;
    const own = ++this.starts;
    for (const { of, start } of off) {
      start();
      this.starting.set(of, own);
    }
    cx.notify();
    cx.timer.after(STARTS_MS, (cx) => {
      for (const { of } of off) if (this.starting.get(of) === own) this.starting.delete(of);
      cx.notify();
    });
  }

  stop(these, cx) {
    const on = these.filter(({ at }) => !this.stopping.has(keyOf(at.running))); // A second Ctrl-C would make one that is on its way out quit without waiting.
    if (on.length === 0) return;
    for (const { at, of } of on) {
      this.starting.delete(of); // One that was started a moment ago and has ended since is Off, not Starting….
      this.stopping.add(keyOf(at.running));
    }
    cx.notify();
    cx.spawn((cx) => Promise.all(on.map(async ({ at: { running }, stop }) => {
      // One that couldn't be interrupted can be tried again.
      if ((await stop(running)) !== null) this.stopping.delete(keyOf(running));
      cx.notify();
    })));
  }
}

export class ServicesSection {
  switch = new ServicesSwitch();
  height = null; // What the layout was last asked for, so that the first draw always asks.

  draw(t, narrow) {
    this.fit(narrow);
    return section(t, narrow, this.switch.marked(), this.switch.clicks());
  }

  /** Herdr is asked to resize the section's block when the sidebar is folded or unfolded. */
  fit(narrow) {
    const height = heightOf(narrow);
    if (height === this.height) return;
    this.height = height;
    if (!checking()) run("layout.resize", { id: "hive-services", px: height });
  }
}

/** What the button says and which services a click is for, of those that it starts and stops. It is Stop only when one of them runs and all that can be started does, but for those that are optional. It can be pressed when there is something to do, and nothing is on its way up or out. */
function buttonOf(all) {
  const both = all.filter(({ words }) => words.command !== undefined);
  const on = both.filter(({ at }) => at?.running);
  const off = both.filter(({ at }) => at && !at.problem && at.repo !== null && !at.running && !at.cant);
  const [label, these] = on.length > 0 && off.every(({ words }) => words.optional) ? ["Stop", on] : ["Start", off];
  return { label, these, can: these.length > 0 && !both.some(({ at }) => at?.starting || at?.stopping) };
}

/** What hovering the button says it does. */
function tipFor(label, these) {
  const commands = listed(these.map(({ words }) => words.command));
  if (label === "Stop") return `Interrupt ${commands}, as Ctrl-C does`;
  return `Run ${commands}${these.length > 1 ? ", each" : ""} in a tab of its own`;
}

function section(t, narrow, both, clicks = {}) {
  const box = v_flex().size_full().overflow_hidden().justify_center().bg(t.chrome).border_t(1).border_color(t.border);
  const icons = both.map(({ words, at }) => statusIcon(t, words, at));
  if (narrow) return box.items_center().gap(8).children(icons);
  const { label, these, can } = buttonOf(both);
  // It has a line height of its own, so that its one row fits in the 36px that watching.js gives it.
  return box.px(16).py(6).line_height(1.25).text_size(11)
    .child(h_flex().flex_none().gap(8).items_center()
      .child(div().text_color(t.muted).child("Services"))
      .children(icons)
      .child(div().flex_1())
      .child(small(t, `services-${label.toLowerCase()}`, label, ...(can ? [tipFor(label, these), (_event, cx) => clicks[label](these, cx)] : []))));
}

/** What `herdr-app check` draws, the watch, the dispatcher and then the notifier, so that a mistake in any of the states fails it. They are few, since the check stops a drawing that takes too long. */
const [API, SINCE] = ["/code/api", new Date(2026, 0, 5, 14, 2).getTime()];
const SAMPLES = [
  [null, null, null],
  [{ repo: API }, {}, { starting: true }],
  [{ repo: API, starting: true }, { cant: ELSEWHERE }, { cant: ELSEWHERE }],
  [{ repo: API, running: { since: SINCE }, tab: "t1" }, { running: { since: SINCE }, tab: null }, { running: { since: SINCE }, tab: "t2" }],
  [{ repo: null, watches: SOME_WATCHED }, {}, {}],
  [{ repo: null }, { problem: "node ended with 1" }, { problem: "EISDIR: illegal operation on a directory, read" }],
];

export function samples(t) {
  const sample = ([watch, dispatcher, notifier], narrow, name) => div().id(`services-sample-${name}`).h(heightOf(narrow)).flex_none()
    .child(section(t, narrow, [{ words: WATCH, at: watch }, { words: DISPATCHER, at: dispatcher }, { words: NOTIFIER, at: notifier }]));
  return [...SAMPLES.map((at, i) => sample(at, false, i)), sample(SAMPLES.at(-1), true, "narrow")];
}
