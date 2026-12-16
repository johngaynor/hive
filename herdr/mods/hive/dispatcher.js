// The Dispatcher section: whether `hive dispatcher` is running on this computer,
// on one row, with the buttons on its right. Start runs it in a tab of its own.
// While it runs, Show goes to that tab, and Stop interrupts it as Ctrl-C does.
// switch.js draws it, as it does the Watch section.
//
// There is one dispatcher for the computer, so this is the same in every space,
// whatever repo you are in. main.js reads it along with the cards.
import { run, spaces } from "herdr";
import { seen } from "./seen.js";
import { Switch, interrupt, samplesOf } from "./switch.js";
import { hereName } from "./tests.js";
import { dispatcherTip } from "./watching.js";

const WORDS = { title: "Dispatcher", tip: (at) => dispatcherTip(at, hereName()), start: "Run hive dispatcher in a tab of its own" };
const ELSEWHERE = "Open a space on this computer to start it in.";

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
    const { running, problem, start, folder } = dispatcher;
    const { cant, space } = opensIn();
    return this.row(t, narrow, { running, problem, cant }, {
      of: "dispatcher",
      start: () => void run("tab.new", { name: "hive dispatcher", space, folder, argv: start, focus: false }),
      stop: ({ pid }) => interrupt(pid),
    });
  }
}

/** The space of this computer that Start opens its tab in, the one you are in if that is one, or why it can't. In a space on another computer, the tab would run there. With no space at all, Herdr says where. */
function opensIn() {
  const all = spaces();
  const here = all.filter(({ machine }) => !machine);
  if (all.length > 0 && here.length === 0) return { cant: ELSEWHERE };
  return { space: (here.find(({ active }) => active) ?? here[0])?.id };
}

export function samples(t) {
  return samplesOf(t, WORDS, SAMPLES);
}
