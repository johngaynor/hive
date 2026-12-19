// The Watch tab, over the side that your terminals are on: whether the repo you
// are in has a watch, since when, and when it last looked, with Start or Stop,
// for the watch alone. watching.js has its words, and when each can be pressed.
// Under it is what the repo's watches did, as cards.ts reads it, the newest
// first. It is dimmed while none runs. The sidebar's Services section, which
// services.js draws, has one button for the watch and the dispatcher.
//
// statusRow and didList know of no watch, so that another page can have them.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { checking, spaces, window } from "herdr";
import { panel } from "./dashboard.js";
import { presses, seen } from "./seen.js";
import { small } from "./switch.js";
import { closedHere } from "./tabs.js";
import { asked, show, shown } from "./views.js";
import { startWatch, stopWatch } from "./watch.js";
import { NO_REPO, STARTS_MS, STOPS_MS, keyOf, watchLine, whenOf } from "./watching.js";

/** How often it is drawn again while it shows, as when the watch last looked is in seconds. */
const LOOKED_MS = 10_000;
const WORDS = { title: "Watch", tips: { Start: "Run hive watch in a tab of its own", Stop: "Interrupt it, as Ctrl-C does" } };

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
const NONE = { starts: {}, stops: {} };
const watched = (watch) => ({ repo: "/code/api", watch: { running: RUNS, looked: NOW - 20_000, start: [], ...watch } });
const stopped = (seconds, why) => ({ starts: {}, stops: { [keyOf(RUNS)]: { at: NOW - seconds * 1000, why } } });
// Herdr's check gives all the samples together little time, so each has a state that no other has.
const SAMPLES = [
  [{}, NONE],
  [{ repo: null, watch: null }, NONE],
  [{ repo: null, watch: null, noRepo: NO_REPO }, NONE],
  [{ repo: "/code/api", watch: null, problem: "this space is on another computer" }, NONE],
  [watched({ looked: null }), NONE],
  [watched({}), stopped(1)],
  [watched({}), stopped(30)],
  [watched({}), stopped(1, "Couldn't stop it: kill EPERM")],
  [watched({ running: null, looked: null }), NONE],
  [watched({ did: [...DID, ...OLD] }), NONE],
  [watched({ running: null, did: DID.slice(0, 1) }), NONE],
  [watched({ running: null }), { starts: { "/code/api": NOW - 1000 }, stops: {} }],
];

export function samples(t) {
  return SAMPLES.map(([at, pressed], i) => div().id(`watches-sample-${i}`).h(400).flex_none().child(page(t, at, pressed, NOW)));
}

export class WatchView {
  /** The space and the tab that this was last drawn over, and how often a view had been asked for by then. */
  over = {};

  constructor(cx) {
    if (checking()) return;
    cx.timer.every(LOOKED_MS, (cx) => {
      if (shown() === "watches" && window()?.visible !== false) cx.notify();
    });
  }

  draw(t) {
    const space = spaces().find((space) => space.active);
    const now = { space: space?.id, tab: space?.tabs.find((tab) => tab.active)?.id, asked };
    const { over } = this;
    this.over = now;
    if (shown() === "watches" && over.asked === asked && over.space === now.space && over.tab !== now.tab && !closedHere(over.tab)) show("work");
    return page(t, seen(), presses(), Date.now(), press);
  }
}

/** Starts a watch over the repo, or stops the one it has, unless that was pressed a moment ago, since a click can come before the button is drawn as dimmed. */
function press(cx) {
  const at = seen();
  const { button, can } = watchLine(at, presses(), Date.now());
  if (!can) return;
  const { repo, watch } = at;
  if (button === "Start") startWatch(repo, watch);
  else cx.spawn(async (cx) => {
    await stopWatch(repo, watch.running); // Why it couldn't is among the presses.
    cx.notify();
  });
  cx.notify();
  cx.timer.after(button === "Start" ? STARTS_MS : STOPS_MS, (cx) => cx.notify());
}

function page(t, at, pressed, now, click) {
  const did = at.watch?.did ?? []; // An older cards.ts gives none.
  return v_flex().id("watches").size_full().overflow_y_scrollbar().bg(t.background).p(16).gap(12).text_size(13).text_color(t.foreground)
    .child(statusRow(t, "watches", WORDS, watchLine(at, pressed, now), click))
    .when(did.length > 0, (el) => el.child(didList(t, "watches-did", did, at.watch.running !== null, now)));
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

/** What something of hive's `did`, a line for each thing, in the form that log.ts has them, dimmed unless it `runs` now. */
export function didList(t, id, did, runs, now) {
  const whens = did.map(({ time }) => whenOf(time, now));
  const width = whens.some((when) => when.includes(" ")) ? 92 : 60; // With a day in front of some, all need more room.
  return panel(t, id).p(6).gap(0).when(!runs, (el) => el.opacity(0.45))
    .children(did.map(({ name, text, pull }, i) => {
      const [before, after] = pull !== undefined && text.includes(pull) ? [text.slice(0, text.indexOf(pull)), text.slice(text.indexOf(pull) + pull.length)] : ["", text];
      return h_flex().w_full().px(10).py(5).gap(10).text_size(12)
        .child(div().flex_none().w(width).text_color(t.dim).child(whens[i]))
        .child(div().id(`${id}-name-${i}`).flex_none().w(60).truncate().text_color(t.dim).tooltip(name).child(name))
        .child(h_flex().id(`${id}-text-${i}`).flex_1().min_w(0).overflow_hidden().text_color(t.muted).tooltip(text)
          .when(before !== "", (el) => el.child(div().flex_none().child(before)))
          .when(after !== text, (el) => el.child(div().flex_none().text_color(t.foreground).child(pull)))
          .child(div().flex_1().min_w(0).truncate().child(after)));
    }));
}
