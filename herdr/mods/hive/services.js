// The three services, which are the watch of the repo you are in, or those of all the
// repos in the folder of a space with several, this computer's dispatcher and its
// notifier, and the one button for all three. Start runs each of those that is off in
// a tab of its own, and Stop interrupts each that runs, as Ctrl-C does. A notifier
// that is off doesn't keep it from Stop, since only those who use Telegram need one:
// `hive notifier` in a terminal starts it on its own then. The button is in the bar's
// Services widget at Regular, which bar.js draws, and a ServicesSwitch has what it does.
// The tile Services, which services-tile.js draws, has no such button, and only takes how
// the services stand from a ServicesSwitch of its own. watching.js has what the tile's
// icons say, and switch.js draws them.
//
// The tile has a fourth icon, for `hive remote`. remoteService() gives it apart from the
// three, so that the button neither starts nor stops it, nor goes by how it stands.
//
// main.js reads them along with the cards. A ServicesSwitch goes only by the clicks on
// its own button, but for the watches of a space with several repos, for which it goes
// by the presses that seen.js keeps, so that the button is also dimmed in a bar that
// Herdr has made anew since. watch.js, dispatcher.js and notifier.js start and stop them.
//
// With ALL chosen in the space selector, the watch is that of every space, for how it stands
// alone: the button then is for the dispatcher and the notifier, and services-tile.js draws a
// row for each space, with a button of its own.
import { watchesSeen } from "./all-spaces.js";
import { opensIn, startDispatcher, stopDispatcher } from "./dispatcher.js";
import { startNotifier, stopNotifier } from "./notifier.js";
import { presses, seen, tabOf } from "./seen.js";
import { hereName } from "./tests.js";
import { startWatch, stopWatch, stopWatches } from "./watch.js";
import { STARTS_MS, dispatcherTip, everyWatch, keyOf, listed, notifierTip, remoteTip, tipOf, watchLine } from "./watching.js";

/**
 * Each service has its `title`, its `icon`, as the name of its file without .svg, the `tip` of how it stands, and the `command` that runs it.
 * One that is `optional` is for some only, as the notifier is for those who use Telegram, so that one that is off doesn't keep the button from Stop.
 */
export const WATCH = { title: "Watch", icon: "eye", tip: tipOf, command: "hive watch" };
export const DISPATCHER = { title: "Dispatcher", icon: "queue", tip: (at) => dispatcherTip(at, hereName()), command: "hive dispatcher" };
export const NOTIFIER = { title: "Notifier", icon: "bell", tip: notifierTip, command: "hive notifier", optional: true };
export const REMOTE = { title: "Remote", icon: "plug", tip: remoteTip, command: "hive remote" };

/**
 * The services, the watch first. `at` is what was last read of it: null before
 * the first look, else what runs, if anything does, with `problem` when that
 * isn't known, `away` when that is only since the space is on another computer,
 * and `cant` when it can't be started from here. In the folder of a space with
 * several repos, the watch is as spaceWatches has it. With ALL chosen, its `at` has only `every`, as
 * everySpace gives it, and nothing starts or stops it here. `of` tells what Start starts
 * from what else it can, since each repo has a watch of its own. `start` and
 * `stop` do it. `stop` is given the processes to interrupt, and gives back those that it couldn't.
 */
function services() {
  const { repo, noRepo, watch, watches, problem, away, dispatcher, notifier } = seen();
  const cant = opensIn().cant;
  const every = everySpace();
  return [
    every !== null ? { words: WATCH, at: { every } } : watches ? spaceWatches() : {
      words: WATCH,
      at: repo === undefined ? null : { repo, noRepo, problem, away, running: watch?.running, pressed: pressedFor() },
      of: repo,
      start: () => startWatch(repo, watch),
      stop: one((running) => stopWatch(repo, running)),
    },
    {
      words: DISPATCHER,
      at: dispatcher === undefined ? null : { running: dispatcher.running, problem: dispatcher.problem, cant },
      of: "dispatcher",
      start: () => startDispatcher(dispatcher),
      stop: one(stopDispatcher),
    },
    {
      words: NOTIFIER,
      at: notifier === undefined ? null : { running: notifier.running, problem: notifier.problem, cant },
      of: "notifier",
      start: () => startNotifier(notifier),
      stop: one(stopNotifier),
    },
  ];
}

/** Start or Stop while that is under way for the one watch of the repo, by what was pressed, as seen.js keeps it, or null. So the button also goes by a press in the row that services-tile.js draws for the repo's space with ALL chosen. */
function pressedFor() {
  const { button, can } = watchLine(seen(), presses(), Date.now());
  return can ? null : button;
}

/** How the watches of every space stand together, as everyWatch in watching.js gives it, or null with ALL not chosen. The light of the bar goes by it too. */
export function everySpace() {
  const all = watchesSeen();
  return all && everyWatch(all);
}

/** This computer's hive remote for its icon in the tile, with `words` and `at` as marked() gives those of a service, and nothing to start or stop it with. */
export function remoteService() {
  const { remote } = seen();
  if (remote === undefined) return { words: REMOTE, at: null };
  const { running, problem } = remote;
  return { words: REMOTE, at: { running, problem, tab: running && tabOf(running.pid) } };
}

/** The `stop` of a service that has one process, from what interrupts that and gives back why it couldn't, or null. */
function one(stop) {
  return async ([running]) => ((await stop(running)) === null ? [] : [running]);
}

/**
 * The watches of a space with several repos, as one of the services. Its `at` has the `watches`,
 * and the `button` that watchLine gives for them, with whether it `can` be pressed, by what was pressed, as seen.js keeps
 * it, so that a bar that Herdr makes anew goes by it too. That is null when they are to be left alone, as when one can't be read.
 * `processes` has those that Stop is for.
 */
function spaceWatches() {
  const { repo, noRepo, watches, across, problem, away } = seen();
  const { button, can } = watchLine(seen(), presses(), Date.now());
  const processes = button === "Stop" ? watches.flatMap(({ process }) => process ?? []) : [];
  return {
    words: WATCH,
    at: { repo, noRepo, watches, problem, away, button, can, processes },
    of: across?.folder,
    start: () => startWatch(across.folder, { start: across.watch }),
    stop: async (all) => {
      const whys = await stopWatches(across.folder, all);
      return all.filter(({ pid }) => whys.has(pid));
    },
  };
}

/** The processes of a service that a Stop is for, from its `at`: that of the one that runs, if any, or those of a space's watches. */
function processesOf(at) {
  return at?.processes ?? (at?.running ? [at.running] : []);
}

/**
 * The one button for all three services, which the bar's Services widget has at
 * Regular: what it starts and stops, and what is on its way up or out after its
 * clicks. The tile Services has one too, only for how the services stand.
 */
export class ServicesSwitch {
  starting = new Map(); // What Start has just started, with a number for that Start, so that only its own timer ends it.
  stopping = new Set(); // What Stop has interrupted, each by its keyOf, until it has ended.
  starts = 0;

  /** The services, as services() has them, each with the tab it runs in, and whether a click here has it on its way up or out, or for a watch a click in the tile Services. */
  marked() {
    return services().map((service) => {
      const { at, of } = service;
      if (at?.every) return service;
      const stopping = processesOf(at).some((running) => this.stopping.has(keyOf(running)));
      if (at?.watches) return { ...service, at: { ...at, starting: at.button === "Start" && (!at.can || this.starting.has(of)), stopping: at.button === "Stop" && (!at.can || stopping) } };
      const running = at?.running;
      return { ...service, at: at && { ...at, tab: running && tabOf(running.pid), starting: !running && (this.starting.has(of) || at.pressed === "Start"), stopping: stopping || at.pressed === "Stop" } };
    });
  }

  /** What the button's clicks do, by its word. */
  clicks() {
    return { Start: (these, cx) => this.start(these, cx), Stop: (these, cx) => this.stop(these, cx) };
  }

  /** The button for `all`, as marked() gives them, but for the watches of every space: its word, the services a click is for, whether it can be pressed, its tip, and what a click does. */
  button(all = this.marked()) {
    const { label, these, can } = buttonOf(all.filter(({ at }) => !at?.every));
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
    const on = these
      .map(({ at, of, stop }) => ({ of, stop, all: processesOf(at).filter((running) => !this.stopping.has(keyOf(running))) })) // A second Ctrl-C would make one that is on its way out quit without waiting.
      .filter(({ all }) => all.length > 0);
    if (on.length === 0) return;
    for (const { of, all } of on) {
      this.starting.delete(of); // One that was started a moment ago and has ended since is Off, not Starting….
      for (const running of all) this.stopping.add(keyOf(running));
    }
    cx.notify();
    cx.spawn((cx) => Promise.all(on.map(async ({ stop, all }) => {
      // One that couldn't be interrupted can be tried again.
      for (const running of await stop(all)) this.stopping.delete(keyOf(running));
      cx.notify();
    })));
  }
}

/** What the button says and which services a click is for, of `all` of them. It is Stop only when one of them runs and all that can be started does, but for those that are optional. It can be pressed when there is something to do, and nothing is on its way up or out. */
function buttonOf(all) {
  const on = all.filter(({ at }) => processesOf(at).length > 0);
  const off = all.filter(({ at }) => (at?.watches ? at.button === "Start" : at && !at.problem && at.repo !== null && !at.running && !at.cant));
  const [label, these] = on.length > 0 && off.every(({ words }) => words.optional) ? ["Stop", on] : ["Start", off];
  return { label, these, can: these.length > 0 && !all.some(({ at }) => at?.starting || at?.stopping) };
}

/** What hovering the button says it does. */
function tipFor(label, these) {
  const commands = listed(these.map(({ words }) => words.command));
  if (label === "Stop") return `Interrupt ${commands}, as Ctrl-C does`;
  return `Run ${commands}${these.length > 1 ? ", each" : ""} in a tab of its own`;
}