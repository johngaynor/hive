// The Services tab, over the side that your terminals are on. It has a row for
// the watch, which says whether the repo you are in has a watch, since when, and
// when it last looked, or in the folder of a space with several repos, which of
// them have none, where its button is for the watches of them all, and then a row for the dispatcher, which says whether this
// computer has one, and since when, and then the same for the notifier. Each has
// Start or Stop for its service alone, and watching.js has their words, and when
// each can be pressed. There is one dispatcher and one notifier for the computer,
// so their rows are the same in every space.
//
// Under the rows is one list of what the repo's watches and the dispatcher did,
// as cards.ts reads it, the newest first across both. The notifier notes nothing
// there. Each line has the icon of the service that did it, the ones the
// sidebar's Services section has, and is dimmed while that service is off. That
// section, which services.js draws, has one button for all three services. In the
// folder of a space with several repos, the list has what the watches of all of
// them did, each line with its repo's name, and dimmed while that repo has none.
// Over it is a line in red for each repo whose lines can't be read, with why.
//
// Over the list, a toggle shows Both, or only the Watch's lines, or only the
// Dispatcher's. It is Both each time Herdr starts, and stays as chosen while you
// go to other tabs and spaces. With nothing from either, there is no list and no
// toggle.
//
// statusRow and didList know of no watch, so that another page can have them.
import { div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { checking, spaces, window } from "herdr";
import { panel } from "./dashboard.js";
import { ELSEWHERE, opensIn, startDispatcher, stopDispatcher } from "./dispatcher.js";
import { startNotifier, stopNotifier } from "./notifier.js";
import { presses, seen } from "./seen.js";
import { choice, small, tag } from "./switch.js";
import { closedHere } from "./tabs.js";
import { hereName } from "./tests.js";
import { asked, show, shown } from "./views.js";
import { startWatch, stopWatch, stopWatches } from "./watch.js";
import { NO_REPO, ONE_UNREAD, SOME_WATCHED, STARTS_MS, STOPS_MS, dispatcherLine, keyOf, notifierLine, watchLine, whenOf } from "./watching.js";

/** The part of the layout that it is. */
const PART = "services-tab";
/** How often it is drawn again while it shows, as when the watch last looked is in seconds, and a press in the sidebar counts here only for a while. */
const DRAWS_MS = 10_000;
/** The widest that the Tag with a line's repo gets, as in the All spaces tab. */
const REPO_WIDTH = 160;
const WATCH = { title: "Watch", tips: { Start: "Run hive watch in a tab of its own", Stop: "Interrupt it, as Ctrl-C does" } };
/** The same in the folder of a space with several repos. */
const WATCHES = { title: "Watch", tips: { Start: "Run hive watch for every repo of the space, in a tab of its own", Stop: "Interrupt the watch of each repo, as Ctrl-C does" } };
const DISPATCHER = { title: "Dispatcher", tips: { Start: "Run hive dispatcher in a tab of its own", Stop: "Interrupt it, as Ctrl-C does" } };
const NOTIFIER = { title: "Notifier", tips: { Start: "Run hive notifier in a tab of its own", Stop: "Interrupt it, as Ctrl-C does" } };

/** What `herdr-app check` draws, so that a mistake in any of the states fails it. */
const NOW = new Date(2026, 0, 5, 14, 31).getTime();
const RUNS = { pid: 7, since: new Date(2026, 0, 5, 14, 2).getTime() };
/** What the watches did, the newest first, with each kind of line. */
const DID = [
  ["LAB-128", "Sent back to pr, since a check failed on #31: typecheck", "#31"],
  ["LAB-126", "Sent back to pr, since #30 conflicts with main", "#30"],
  ["api", "Has the latest main"],
  ["LAB-125", "Merged, #29. Its worktree and branch are gone.", "#29"],
  ["LAB-133", "Started, since LAB-125 has merged"],
  ["LAB-132", "Not started after LAB-125 merged, since it waits for LAB-130"],
  ["LAB-134", "Couldn't be started after LAB-125 merged: There is a branch card/lab-134-sort-the-orders already."],
  ["LAB-124", "Couldn't read what it blocks, so nothing was started: Couldn't reach Linear."],
  ["LAB-123", "Couldn't be closed, so nothing that it blocks was started"],
  ["LAB-136", "Not started after LAB-120 was closed, since it waits for LAB-130"],
  ["LAB-135", "Started, since LAB-120 is closed"],
  ["LAB-120", "Closed, since its last open sub-issue, LAB-125, has merged"],
  ["LAB-119", "Couldn't be read or closed after LAB-124, a part of it, merged, so nothing that it blocks was started: Couldn't reach Linear."],
  ["LAB-131", "review asks you"],
  ["LAB-131", "build failed: There is no orders table."],
  ["LAB-131", "plan is done, and waits for your answer"],
  ["LAB-130", "Broken down into 2 sub-issues. Its worktree and branch are gone."],
  ["LAB-137", "Started, since LAB-130 was broken down"],
  ["LAB-130", "plan is done, and breaks the card down"],
  ["LAB-129", "build is done, on to review"],
  ["LAB-129", "pr is done"],
  ["mini-3", "Can run the tests again"],
  ["mini-3", "Can't run the tests"],
  ["api", "The watch started"],
  ["api", "The watch stopped"],
  ["api", "hive itself has changed, so the watch starts again"],
].map(([name, text, pull], i) => ({ time: new Date(NOW - i * 120_000).toISOString(), name, text, pull }));
/** One that isn't from today, and one that has no room. */
const OLD = [
  { ...DID[17], time: new Date(2025, 11, 14, 9, 5).toISOString() },
  { ...DID[0], name: "export-orders-as-csv-with-a-header-line", text: `${DID[0].text}, ${"and one more check, ".repeat(20)}` },
];
/** What the dispatcher did, which goes between what the watches did. */
const DISPATCHED = [
  ["LAB-128", "Started on mini-1"],
  ["LAB-128", "Back in the queue: The connection to the worker on mini-3 broke"],
  ["mini-3", "Vanished: the connection to its worker broke"],
].map(([name, text], i) => ({ time: new Date(NOW - 60_000 - i * 120_000).toISOString(), name, text }));
/** What the watches of the repos of SOME_WATCHED did, as cards.ts gives it, by repo, and of one whose name has no room. */
const SPACE_DID = [["api", 0, 3], ["web", 3, 5], ["orders-and-everything-that-goes-with-them", 5, 6]].flatMap(([repo, from, to]) => DID.slice(from, to).map((line) => ({ ...line, repo })));
const NONE = { starts: {}, stops: {} };
const IDLE = { running: null };
const watched = (watch, dispatcher = IDLE, notifier = IDLE) => ({ repo: "/code/api", watch: { running: RUNS, looked: NOW - 20_000, start: [], ...watch }, dispatcher, notifier });
const stopped = (seconds, why) => ({ starts: {}, stops: { [keyOf(RUNS)]: { at: NOW - seconds * 1000, why } } });
/** The folder of a space with several repos, and the same with a watch for each of its two, or for none. */
const across = (watches) => ({ repo: null, watch: null, noRepo: NO_REPO, across: { folder: "/spaces/acme", watch: [] }, watches, dispatcher: IDLE, notifier: IDLE });
const [ALL_ON, ALL_OFF] = [{ running: true, process: RUNS, why: null }, { running: false, process: null, why: null }].map((at) => across(["api", "web"].map((name) => ({ name, ...at }))));
// Herdr's check gives all the samples together little time, so each has a state that no other has. The watch, the dispatcher and the notifier run as the same process in them, so that a Stop shows in each row.
const SAMPLES = [
  [{}, NONE],
  [{ repo: null, watch: null, dispatcher: IDLE, notifier: IDLE }, NONE, { cant: ELSEWHERE }],
  [{ repo: null, watch: null, noRepo: NO_REPO, dispatcher: { problem: "node ended with 1" }, notifier: { problem: "EISDIR: illegal operation on a directory, read" } }, NONE],
  ...[ALL_ON, ALL_OFF, across(SOME_WATCHED), across(ONE_UNREAD)].map((at) => [at, NONE]),
  [ALL_OFF, { starts: { "/spaces/acme": NOW - 1000 }, stops: {} }],
  [across(SOME_WATCHED), stopped(1)],
  [across(SOME_WATCHED), stopped(30)],
  [ALL_ON, stopped(1, "Couldn't stop it: kill EPERM")],
  [{ repo: "/code/api", watch: null, problem: "this space is on another computer", dispatcher: { running: RUNS }, notifier: { running: RUNS } }, NONE],
  [watched({ looked: null }), NONE],
  [watched({}, { running: RUNS }, { running: RUNS }), stopped(1)],
  [watched({}, { running: RUNS }, { running: RUNS }), stopped(30)],
  [watched({}, { running: RUNS }, { running: RUNS }), stopped(1, "Couldn't stop it: kill EPERM")],
  [watched({ running: null, looked: null }), NONE, { name: "john-ms-m5m" }],
  [watched({ did: [...DID, ...OLD] }, { ...IDLE, did: DISPATCHED }), NONE],
  [watched({ running: null, did: DID.slice(0, 1) }, { running: RUNS, did: DISPATCHED.slice(0, 1) }), NONE],
  [watched({ running: null }), { starts: { "/code/api": NOW - 1000, dispatcher: NOW - 1000, notifier: NOW - 1000 }, stops: {} }],
  [watched({ did: DID }, { ...IDLE, did: DISPATCHED }), NONE, undefined, "watch"],
  [watched({ did: DID.slice(0, 3) }, { running: RUNS, did: [] }), NONE, undefined, "dispatcher"],
  [{ repo: null, watch: null, noRepo: NO_REPO, watches: SOME_WATCHED, did: SPACE_DID, didUnread: [{ name: "docs", why: "EISDIR: illegal operation on a directory, read" }], dispatcher: { running: RUNS, did: DISPATCHED }, notifier: IDLE }, NONE],
];

export function samples(t) {
  return SAMPLES.map(([at, pressed, here, show], i) => div().id(`services-sample-${i}`).h(400).flex_none().child(page(t, at, linesOf(at, pressed, NOW, here), NOW, {}, show)));
}

/** The choices of the toggle over the list, by what it shows, with the icon of the lines each keeps. */
const SHOWS = { both: { label: "Both" }, watch: { label: "Watch", icon: "eye" }, dispatcher: { label: "Dispatcher", icon: "queue" } };

export class ServicesView {
  /** The space and the tab that this was last drawn over, and how often a view had been asked for by then. */
  over = {};
  /** Which lines the list shows, as SHOWS has them. */
  show = "both";

  constructor(cx) {
    if (checking()) return;
    cx.timer.every(DRAWS_MS, (cx) => {
      if (shown() === PART && window()?.visible !== false) cx.notify();
    });
  }

  draw(t) {
    const space = spaces().find((space) => space.active);
    const now = { space: space?.id, tab: space?.tabs.find((tab) => tab.active)?.id, asked };
    const { over } = this;
    this.over = now;
    if (shown() === PART && over.asked === asked && over.space === now.space && over.tab !== now.tab && !closedHere(over.tab)) show("work");
    const at = seen();
    const choose = (show, cx) => {
      this.show = show;
      cx.notify();
    };
    return page(t, at, linesOf(at, presses(), Date.now(), here()), Date.now(), { watch: pressWatch, dispatcher: pressDispatcher, notifier: pressNotifier, show: choose }, this.show);
  }
}

/** What is so of this computer for the dispatcher and the notifier: why they can't be started from here, if they can't, and the computer's name. */
function here() {
  return { cant: opensIn().cant, name: hereName() };
}

/** How the watch, the dispatcher and the notifier stand, in the form that watchLine gives. */
function linesOf(at, pressed, now, here) {
  return { watch: watchLine(at, pressed, now), dispatcher: dispatcherLine(at.dispatcher, pressed, now, here), notifier: notifierLine(at.notifier, pressed, now, here) };
}

/** Starts a watch over the repo, or stops the one it has, unless that was pressed a moment ago, since a click can come before the button is drawn as dimmed. In the folder of a space with several repos, it starts one over each, or stops each that runs. */
function pressWatch(cx) {
  const at = seen();
  const { button, can } = watchLine(at, presses(), Date.now());
  if (!can) return;
  const { watches, across } = at;
  const of = watches ? across.folder : at.repo;
  if (button === "Start") startWatch(of, watches ? { start: across.watch } : at.watch);
  else cx.spawn(async (cx) => {
    // Why it couldn't is among the presses.
    if (watches) await stopWatches(of, watches.flatMap(({ process }) => process ?? []));
    else await stopWatch(of, at.watch.running);
    cx.notify();
  });
  cx.notify();
  cx.timer.after(button === "Start" ? STARTS_MS : STOPS_MS, (cx) => cx.notify());
}

/** Starts a dispatcher, or stops the one that runs, as pressWatch does the watch. */
function pressDispatcher(cx) {
  const { dispatcher } = seen();
  pressComputer(cx, dispatcher, dispatcherLine(dispatcher, presses(), Date.now(), here()), startDispatcher, stopDispatcher);
}

/** Starts a notifier, or stops the one that runs, as pressDispatcher does the dispatcher. */
function pressNotifier(cx) {
  const { notifier } = seen();
  pressComputer(cx, notifier, notifierLine(notifier, presses(), Date.now(), here()), startNotifier, stopNotifier);
}

/** Starts or stops `at`, a service of which the computer has one, as its `line` says, with `start` and `stop`. */
function pressComputer(cx, at, { button, can }, start, stop) {
  if (!can) return;
  if (button === "Start") start(at);
  else cx.spawn(async (cx) => {
    await stop(at.running); // Why it couldn't is among the presses.
    cx.notify();
  });
  cx.notify();
  cx.timer.after(button === "Start" ? STARTS_MS : STOPS_MS, (cx) => cx.notify());
}

/** What the watches and the dispatcher did, the newest first, each line with the icon of its service and whether that runs. Either has none before the first look, when it can't be read, and from an older cards.ts. In the folder of a space with several repos, `space` has the lines of all their watches, each with its `repo`, whose own watch counts, and one that can't be read counts as none. */
function didOf({ watch, watches, did: space, dispatcher }) {
  const of = (service, icon) => (service?.did ?? []).map((line) => ({ ...line, icon, runs: service.running !== null }));
  const watched = (watches ?? []).filter(({ running }) => running === true).map(({ name }) => name);
  const eye = space ? space.map((line) => ({ ...line, icon: "eye", runs: watched.includes(line.repo) })) : of(watch, "eye");
  // The sort keeps the order of lines from the same time, and ISO times sort as words do.
  return [...eye, ...of(dispatcher, "queue")].sort((a, b) => (a.time < b.time ? 1 : a.time > b.time ? -1 : 0));
}

/** The tab, with the lines of the list that `chosen` keeps, as SHOWS has it. */
function page(t, at, lines, now, clicks = {}, chosen = "both") {
  const did = didOf(at);
  const { icon } = SHOWS[chosen];
  const kept = icon === undefined ? did : did.filter((line) => line.icon === icon);
  const unread = at.didUnread ?? []; // Of the repos of a space with several.
  const unknown = chosen === "watch" && unread.length > 0; // Those watches may have done something.
  return v_flex().id("services").size_full().overflow_y_scrollbar().bg(t.background).p(16).gap(12).text_size(13).text_color(t.foreground)
    .child(statusRow(t, "watches", at.watches ? WATCHES : WATCH, lines.watch, clicks.watch))
    .child(statusRow(t, "dispatchers", DISPATCHER, lines.dispatcher, clicks.dispatcher))
    .child(statusRow(t, "notifiers", NOTIFIER, lines.notifier, clicks.notifier))
    .when(unread.length > 0, (el) => el.child(div().id("services-did-unread").flex_none().text_size(12).text_color(t.ansi1)
      .child(unread.map(({ name, why }) => `Couldn't read what the watch of ${name} did: ${why}`).join("\n"))))
    .when(did.length > 0, (el) => el.child(toggle(t, chosen, clicks.show))
      .when(kept.length > 0, (el) => el.child(didList(t, "services-did", kept, now)))
      .when(kept.length === 0 && !unknown, (el) => el.child(div().id("services-did-none").px(16).text_size(12).text_color(t.dim).child(`Nothing from the ${chosen} yet.`))));
}

/** The choices of which lines the list shows, with the `chosen` one lit. A click on one gives `choose` its name. */
function toggle(t, chosen, choose) {
  return h_flex().id("services-show").flex_none().gap(6).text_size(12)
    .children(Object.entries(SHOWS).map(([name, { label }]) =>
      choice(t, `services-show-${name}`, label, name === chosen, (_event, cx) => choose?.(name, cx))));
}

/** Whether something of hive's runs, as `line` says it in the form that watchLine gives, with the button that starts or stops it. `words` has its `title`, and the `tips` of the buttons by their labels. */
export function statusRow(t, id, { title, tips }, { color, words, button, can, below, fault }, click) {
  return v_flex().id(`${id}-status`).flex_none().w_full().gap(4)
    .child(h_flex().gap(8).items_center()
      .child(div().flex_none().size(8).rounded_full().bg(t[color]))
      .child(div().flex_none().font_semibold().text_color(t.muted).child(title))
      .child(div().flex_1().min_w(0).text_size(12).text_color(t.dim).child(words))
      .when(button !== null, (el) => el.child(small(t, `${id}-button`, button, ...(can ? [tips[button], (_event, cx) => click(cx)] : [])))))
    .when(below !== null, (el) => el.child(div().text_size(12).text_color(fault ? t.ansi1 : t.muted).child(below)));
}

/** What things of hive's `did`, a line for each thing, in the form that log.ts has them, with the `icon` of the one that did it, and dimmed unless that `runs` now. One with a `repo` has its name as a Tag. */
export function didList(t, id, did, now) {
  const whens = did.map(({ time }) => whenOf(time, now));
  const width = whens.some((when) => when.includes(" ")) ? 92 : 60; // With a day in front of some, all need more room.
  return panel(t, id).p(6).gap(0)
    .children(did.map(({ name, text, pull, icon, runs, repo }, i) => {
      const [before, after] = pull !== undefined && text.includes(pull) ? [text.slice(0, text.indexOf(pull)), text.slice(text.indexOf(pull) + pull.length)] : ["", text];
      return h_flex().id(`${id}-line-${i}`).w_full().px(10).py(5).gap(10).text_size(12).when(!runs, (el) => el.opacity(0.45))
        .child(h_flex().flex_none().items_center().text_color(t.dim).child(svg(`mods/hive/${icon}.svg`).size(14)))
        .child(div().flex_none().w(width).text_color(t.dim).child(whens[i]))
        .child(div().id(`${id}-name-${i}`).flex_none().w(60).truncate().text_color(t.dim).tooltip(name).child(name))
        .when(Boolean(repo), (el) => el.child(tag(t, `${id}-repo-${i}`, repo).max_w(REPO_WIDTH).truncate().tooltip(repo)))
        .child(h_flex().id(`${id}-text-${i}`).flex_1().min_w(0).overflow_hidden().text_color(t.muted).tooltip(text)
          .when(before !== "", (el) => el.child(div().flex_none().child(before)))
          .when(after !== text, (el) => el.child(div().flex_none().text_color(t.foreground).child(pull)))
          .child(div().flex_1().min_w(0).truncate().child(after)));
    }));
}
