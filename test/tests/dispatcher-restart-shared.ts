// What the dispatcher-restart-*.test.ts files share: their test and until, the
// runs that keep every computer busy, and the dispatcher of a clone of hive. It
// calls no test(), since test/count.ts loads it only once for them all.

import assert from "node:assert/strict";
import { test as anyTest } from "node:test";
import type { TestContext } from "node:test";
import { git } from "../../src/git/git.ts";
import { LIMIT, WAITS, dispatcherIn, hasBegun, letEnd, otherComputer, ownHome, startNamed, startWorker, tokenOf } from "../dispatching.ts";
import type { Computer, Named, Working } from "../dispatching.ts";
import { clonedHive, until as untilIn } from "../fake-claude.ts";

/** Each test here starts many processes, which takes long on a busy machine. */
export const until = (what: string, isSo: () => boolean, seconds = 30) => untilIn(what, isSo, seconds);

/** A test that fails when it isn't done in time, as in dispatcher.test.ts. */
export const test = (name: string, work: (t: TestContext) => Promise<void>) => anyTest(name, { timeout: 2 * LIMIT }, work);

export interface Busy {
  /** Runs here. */
  a: Named;
  /** Runs on mini. */
  b: Named;
  /** Waits. */
  c: Named;
  mini: Computer;
  worker: Working;
}

/** Has a run on the dispatcher's own computer, one on another computer and one that waits. The second is of all the tests, and the others of some areas. `home` and `port` are the dispatcher's. */
export async function keepAllBusy(t: TestContext, home: string, port: number): Promise<Busy> {
  const a = startNamed(t, "a", "tests", "step");
  await until("a runs here", () => hasBegun(home, "a"));
  const mini = otherComputer(t, tokenOf(home));
  const worker = startWorker(mini, port, "mini");
  const b = startNamed(t, "b");
  await until("b runs on mini", () => hasBegun(mini.home, "b"));
  const c = startNamed(t, "c", "queue");
  await until("c waits", () => c.said() === WAITS);
  return { a, b, c, mini, worker };
}

/** Lets a run end on whichever computer it is. */
export async function finish({ name, ended, said }: Named, code: number, ...homes: string[]): Promise<void> {
  for (const home of homes) letEnd(home, name);
  assert.equal(await ended, code, said());
}

export const CHANGED = "\nhive itself has changed, so the dispatcher starts again.\n";

/** How many times a dispatcher has begun to take runs, by what it said. */
export const starts = (said: string) => said.split("Running what hive test hands in").length - 1;

/** Starts the dispatcher of a clone of hive. `merge` puts a file on origin's main and pulls that into the clone. */
export async function dispatcherOfClone(t: TestContext, just: string) {
  const home = ownHome(t, just);
  const { checkout, commitToOrigin } = clonedHive(t);
  const merge = (file: string, text?: string) => {
    commitToOrigin(file, text);
    git(checkout, "pull", "--quiet", "--ff-only");
  };
  return { ...(await dispatcherIn(home, undefined, checkout)), checkout, merge };
}
