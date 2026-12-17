// The Dispatcher section: whether `hive dispatcher` is running on this computer,
// on one row, with the buttons on its right. Start runs it in a tab of its own.
// While it runs, Show goes to that tab, and Stop interrupts it as Ctrl-C does.
// switch.js draws it, as it does the Watch section.
//
// There is one dispatcher for the computer, so this is the same in every space,
// whatever repo you are in. main.js reads it along with the cards.
//
// This starts and stops the dispatcher for the Dispatcher tab too, which
// dispatchers.js draws and which goes by what was pressed in either. The section
// itself goes only by its own buttons.
import { run, spaces } from "herdr";
import { seen } from "./seen.js";
import { Switch, noteStart, samplesOf, stopNoted } from "./switch.js";
import { hereName } from "./tests.js";
import { dispatcherTip } from "./watching.js";

const OF = "dispatcher";
const WORDS = { title: "Dispatcher", icon: "queue", tip: (at) => dispatcherTip(at, hereName()), start: "Run hive dispatcher in a tab of its own" };
export const ELSEWHERE = "Open a space on this computer to start it in.";

/** Runs a dispatcher in a tab of its own, as `dispatcher`, which cards.ts gave, says to. The Dispatcher tab's Start does this too. */
export function startDispatcher({ start, folder }) {
  run("tab.new", { name: "hive dispatcher", space: opensIn().space, folder, argv: start, focus: false });
  noteStart(OF);
}

/** Interrupts the dispatcher, as Ctrl-C does, and gives back why it couldn't, or null. The Dispatcher tab's Stop does this too. */
export function stopDispatcher(running) {
  return stopNoted(OF, running);
}

/** What `herdr-app check` draws, so that a mistake in any of the states fails it. */
const SINCE = new Date(2026, 0, 5, 14, 2).getTime();
const SAMPLES = [
  null,
  { running: null },
  { running: null, cant: ELSEWHERE },
  { running: null, starting: true },
  { running: { since: SINCE }, tab: "t1" },
  { running: { since: SINCE }, tab: "t1", stopping: true },
  { running: { since: SINCE }, tab: null },
  { running: { since: SINCE }, tab: null, stopping: true },
  { problem: "node ended with 1" },
];

export class DispatcherSection extends Switch {
  constructor() {
    super(WORDS);
  }

  draw(t, narrow) {
    const { dispatcher } = seen();
    if (dispatcher === undefined) return this.row(t, narrow, null);
    const { running, problem } = dispatcher;
    return this.row(t, narrow, { running, problem, cant: opensIn().cant }, { of: OF, start: () => startDispatcher(dispatcher), stop: stopDispatcher });
  }
}

/** The space of this computer that Start opens its tab in, the one you are in if that is one, or why it can't. In a space on another computer, the tab would run there. With no space at all, Herdr says where. */
export function opensIn() {
  const all = spaces();
  const here = all.filter(({ machine }) => !machine);
  if (all.length > 0 && here.length === 0) return { cant: ELSEWHERE };
  return { space: (here.find(({ active }) => active) ?? here[0])?.id };
}

export function samples(t) {
  return samplesOf(t, WORDS, SAMPLES);
}
