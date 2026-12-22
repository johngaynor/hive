// What the tests of the dispatcher-*.test.ts and machine-held*.test.ts files
// share. It calls no test() itself: test/count.ts loads it once for all of them.

import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { once } from "node:events";
import path from "node:path";
import type { TestContext } from "node:test";
import { setTimeout } from "node:timers/promises";
import { save } from "../../src/files.ts";
import { noteRoutine } from "../../src/routine/routine-note.ts";
import { OWN } from "../../src/runner/reach.ts";
import { TAKES, finish, letEnd, otherComputer, portOf, startNamed, startWorker, tokenOf, until } from "../dispatching.ts";
import type { Computer, Dispatching, Named } from "../dispatching.ts";
import { SAYS_VERSION } from "../fake-claude.ts";
import { remember } from "../leftovers.ts";

/** A test that fails when it isn't done in time. Each one here waits for other processes, and one that never did what it waits for would hold up the whole run. */
export { test } from "../dispatching.ts";

export const MINUTE = 60_000;

/** Starts a run for each name, and what it said without the lines on its turn: they are in test/dispatching.ts, where the purge tests use them too. */
export { butTurns, startAll } from "../dispatching.ts";

/** Notes that `checkout` is of the routine flaky-tests, as hive do does, whose report is in `home`. */
export function ofRoutine(home: string, checkout: string): void {
  const kept = path.join(home, "kept");
  mkdirSync(kept);
  noteRoutine(checkout, { name: "flaky-tests", kept });
}

/** Puts in `folder` a holder that names this process, which goes on while the test does. */
export function holdIn(folder: string): void {
  spawnSync("sh", ["-c", `echo "$0 $(LC_ALL=C TZ=UTC ps -o lstart= -p "$0")" > holder`, String(process.pid)], { cwd: folder });
}

/**
 * A just whose tests end with 7 before any has started, and note the name of
 * their checkout in the file "runs" of the home folder. Files there change that:
 * with "holds" they first wait for "go", with "passes" they pass, and with
 * "reports" they report a test that failed.
 */
export const FAILS = `${SAYS_VERSION}cat name >> "$HOME/runs"; echo >> "$HOME/runs"
[ ! -e "$HOME/holds" ] || until [ -e "$HOME/go" ]; do sleep 0.05; done
[ ! -e "$HOME/passes" ] || exit 0
[ ! -e "$HOME/reports" ] || echo "failed one" >> "$HIVE_TESTS_REPORT"
echo "this just is too old"
exit 7`;

export const put = (home: string, name: string) => writeFileSync(path.join(home, name), "");
export const take = (home: string, name: string) => rmSync(path.join(home, name));

/** The names of the checkouts whose tests began there with FAILS, in order. */
export const ranOn = (home: string) => linesIn(path.join(home, "runs"));

/** The names in one of the dispatcher's files of machines, in that home folder. */
export const namesOf = (home: string, file: "held" | "off") => linesIn(path.join(home, ".hive/dispatcher", file));

const linesIn = (file: string) => (existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean) : []);

export const WHY = "The tests failed on mini before any test started, and mini hasn't shown yet that it can run tests";
export const BACK = `${WHY}, so the run goes back in the queue.\n`;

/** What the dispatcher says in its terminal when it holds that machine. */
export const heldLine = (name: string) => `${name}: gets no more runs: 2 runs failed on it before any test started, and none has shown that it can run tests. Once it is put right, run hive machine on ${name}.\n`;

export const REASON = "2 runs failed on it before any test started";
export const UNABLE = `can't run the tests: ${REASON}`;

export const NO_TOKEN = "The dispatcher refuses this machine, whose token in ~/.hive/dispatcher/token is missing or wrong.";

export const NAME_TAKEN = "the dispatcher's own computer has this name, in its ~/.hive/name. Give this worker another, after the address.";

/** Names the dispatcher's own computer. */
export const nameThisMac = (name: string) => writeFileSync(path.join(process.env.HOME!, ".hive/name"), `${name}\n`);

/** Switches the dispatcher's own computer off, which the dispatcher reads within a second. */
export const switchOff = (home: string) => save(path.join(home, ".hive/dispatcher/off"), `${OWN}\n`);

/** Starts a run called `name`, and waits until it has gone back from mini. */
export async function goesBack(t: TestContext, name: string) {
  const run = startNamed(t, name);
  await until(`${name} goes back`, () => run.said().endsWith(BACK));
  return run;
}

/** Lets all of the runs end on that computer, in whichever order it gets them, and waits until they have. */
export async function finishAll(runs: Named[], home: string): Promise<void> {
  for (const { name } of runs) letEnd(home, name);
  for (const run of runs) await finish(run, home);
}

/** Waits for as long as mini normally takes to ask for another run, once it has looked at its tools. */
export const untilAsked = () => setTimeout(1500);

/** Has a worker called mini, on another computer whose just is FAILS, join the dispatcher. `set` changes that computer before. */
export async function joins(t: TestContext, { home, said }: Pick<Dispatching, "home" | "said">, set: (mini: Computer) => void = () => {}): Promise<Computer> {
  const mini = otherComputer(t, tokenOf(home));
  mini.put("just", FAILS);
  set(mini);
  startWorker(mini, portOf(home), "mini");
  await until("mini takes runs", () => said().includes(TAKES));
  return mini;
}

/** Waits until the dispatcher has mini as gone, once its worker was killed. One that was killed before it had asked for a run has no connection that breaks, and has gone only after the lease of 30 seconds. */
export const untilGone = (said: () => string) => until("mini has gone", () => ["The connection to the worker on mini broke.\n", "The worker on mini hasn't been heard from for 30 seconds.\n"].some((line) => said().includes(line)), 60);

/** Stops the dispatcher as Ctrl-C does, and waits until it has ended. */
export async function stop({ process: dispatcher }: Pick<Dispatching, "process">): Promise<void> {
  remember();
  const ended = once(dispatcher, "exit");
  process.kill(-dispatcher.pid!, "SIGINT");
  await ended;
}
