// The Dispatcher tab, over the side that your terminals are on: whether this
// computer has a dispatcher, and since when, with Start or Stop for the
// dispatcher alone. watching.js has its words, and when each can be pressed.
// Under it is what the dispatcher did, as cards.ts reads it, the newest first. It
// is dimmed while none runs. There is one dispatcher for the computer, so this is
// the same in every space. The sidebar's Services section, which services.js
// draws, has one button for the watch and the dispatcher. The status row and the
// list are the Watch tab's, from watches.js.
import { div } from "gpui-kit";
import { v_flex } from "gpui-base";
import { checking, spaces, window } from "herdr";
import { ELSEWHERE, opensIn, startDispatcher, stopDispatcher } from "./dispatcher.js";
import { presses, seen } from "./seen.js";
import { closedHere } from "./tabs.js";
import { hereName } from "./tests.js";
import { asked, show, shown } from "./views.js";
import { didList, statusRow } from "./watches.js";
import { STARTS_MS, STOPS_MS, dispatcherLine } from "./watching.js";

/** How often it is drawn again while it shows, since a press in the sidebar counts here only for a while. */
const DRAWS_MS = 10_000;
const WORDS = { title: "Dispatcher", tips: { Start: "Run hive dispatcher in a tab of its own", Stop: "Interrupt it, as Ctrl-C does" } };

/** What `herdr-app check` draws, so that a mistake in any of the states fails it. They are few, since the check gives all the samples together little time, and the Watch tab's have the rest of what a status row and a list can have. */
const NOW = new Date(2026, 0, 5, 14, 31).getTime();
const NONE = { starts: {}, stops: {} };
const DID = [
  ["LAB-128", "Started on mini-1"],
  ["LAB-128", "Back in the queue: The connection to the worker on mini-3 broke"],
  ["mini-3", "Vanished: the connection to its worker broke"],
].map(([name, text], i) => ({ time: new Date(NOW - i * 60_000).toISOString(), name, text }));
const SAMPLES = [
  [{ running: null }, { cant: ELSEWHERE }],
  [{ running: { pid: 7, since: new Date(2026, 0, 4, 14, 2).getTime() }, did: DID }, {}],
];

export function samples(t) {
  return SAMPLES.map(([dispatcher, here], i) => div().id(`dispatchers-sample-${i}`).h(200).flex_none().child(page(t, dispatcher, dispatcherLine(dispatcher, NONE, NOW, here), NOW)));
}

export class DispatcherView {
  /** The space and the tab that this was last drawn over, and how often a view had been asked for by then. */
  over = {};

  constructor(cx) {
    if (checking()) return;
    cx.timer.every(DRAWS_MS, (cx) => {
      if (shown() === "dispatchers" && window()?.visible !== false) cx.notify();
    });
  }

  draw(t) {
    const space = spaces().find((space) => space.active);
    const now = { space: space?.id, tab: space?.tabs.find((tab) => tab.active)?.id, asked };
    const { over } = this;
    this.over = now;
    if (shown() === "dispatchers" && over.asked === asked && over.space === now.space && over.tab !== now.tab && !closedHere(over.tab)) show("work");
    return page(t, seen().dispatcher, lineNow(), Date.now(), press);
  }
}

function lineNow() {
  return dispatcherLine(seen().dispatcher, presses(), Date.now(), { cant: opensIn().cant, name: hereName() });
}

/** Starts a dispatcher, or stops the one that runs, unless that was pressed a moment ago, since a click can come before the button is drawn as dimmed. */
function press(cx) {
  const { button, can } = lineNow();
  if (!can) return;
  const { dispatcher } = seen();
  if (button === "Start") startDispatcher(dispatcher);
  else cx.spawn(async (cx) => {
    await stopDispatcher(dispatcher.running); // Why it couldn't is among the presses.
    cx.notify();
  });
  cx.notify();
  cx.timer.after(button === "Start" ? STARTS_MS : STOPS_MS, (cx) => cx.notify());
}

function page(t, dispatcher, line, now, click) {
  const did = dispatcher?.did ?? []; // There is none before the first look, when it can't be read, and from an older cards.ts.
  return v_flex().id("dispatchers").size_full().overflow_y_scrollbar().bg(t.background).p(16).gap(12).text_size(13).text_color(t.foreground)
    .child(statusRow(t, "dispatchers", WORDS, line, click))
    .when(did.length > 0, (el) => el.child(didList(t, "dispatchers-did", did, dispatcher.running !== null, now)));
}
