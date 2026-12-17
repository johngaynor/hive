// The Watch section: whether `hive watch` is running for the repo you are in,
// on one row, with the buttons on its right. Start runs it in a tab of its own.
// While it runs, Show goes to that tab, and Stop interrupts it as Ctrl-C does.
// switch.js draws it, and does so for the Dispatcher section too.
//
// main.js reads this along with the cards. This starts and stops the watch for
// the Watch tab too, which watches.js draws and which goes by what was pressed
// in either. The section itself goes only by its own buttons.
import { run } from "herdr";
import { presses, seen, tellPresses } from "./seen.js";
import { Switch, interrupt, samplesOf } from "./switch.js";
import { keyOf, tipOf } from "./watching.js";

/** Runs a watch over the repo in a tab of its own, as `watch`, which cards.ts gave, says to. The Watch tab's Start does this too. */
export function startWatch(repo, watch) {
  run("tab.new", { name: "hive watch", folder: repo, argv: watch.start, focus: false });
  const { starts, stops } = presses();
  tellPresses({ starts: { ...starts, [repo]: Date.now() }, stops });
}

/** Interrupts the repo's watch, as Ctrl-C does, and gives back why it couldn't, or null. The Watch tab's Stop does this too. */
export async function stopWatch(repo, running) {
  const { starts: { [repo]: _started, ...starts }, stops } = presses();
  const pressed = { at: Date.now() };
  tellPresses({ starts, stops: { ...stops, [keyOf(running)]: pressed } });
  const why = await interrupt(running.pid);
  if (why !== null) tellPresses({ ...presses(), stops: { ...presses().stops, [keyOf(running)]: { ...pressed, why } } });
  return why;
}

const WORDS = { title: "Watch", tip: tipOf, start: "Run hive watch in a tab of its own" };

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

export class WatchSection extends Switch {
  constructor() {
    super(WORDS);
  }

  draw(t, narrow) {
    const { repo, watch, problem } = seen();
    if (repo === undefined) return this.row(t, narrow, null);
    // Each repo has a watch of its own, so what was started is kept for each.
    return this.row(t, narrow, { repo, problem, running: watch?.running }, { of: repo, start: () => startWatch(repo, watch), stop: (running) => stopWatch(repo, running) });
  }
}

export function samples(t) {
  return samplesOf(t, WORDS, SAMPLES);
}
