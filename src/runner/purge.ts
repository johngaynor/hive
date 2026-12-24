// Cancels every run that the dispatcher of this computer has, waiting or
// running, for hive dispatcher purge, or with --waiting only the runs that wait,
// and only the run of one number for hive dispatcher cancel. The dispatcher tells
// each run's hive test why, and that ends as failed.

import { once } from "node:events";
import type { IncomingMessage } from "node:http";
import { HiveError } from "../error.ts";
import { ask, dispatcherHere } from "./reach.ts";
import type { CancelledRun, Purged } from "./reach.ts";

/** How long the dispatcher has to answer, in milliseconds. */
const LIMIT = 10_000;

/** Why nothing is purged or cancelled when no dispatcher runs. */
export const NO_DISPATCHER = "No dispatcher runs on this computer, so there is nothing to purge.";

/** Asks the dispatcher of this computer for `route`, and gives back its answer, which is JSON. It throws a HiveError when none runs, or it can't be asked, or it refuses, with `what` for what it was to do, such as "cancel a run". `gone` is what to say when it answers with 410, on a route that does. */
async function askHere(route: string, query: Record<string, string>, what: string, limit: number, gone?: string): Promise<unknown> {
  const dispatcher = dispatcherHere();
  if (dispatcher === null) throw new HiveError(NO_DISPATCHER);
  const signal = AbortSignal.timeout(limit);
  let status: number | undefined;
  let said: string;
  try {
    const request = ask(dispatcher, "POST", route, query, signal);
    request.end();
    const [answer] = (await once(request, "response")) as [IncomingMessage];
    status = answer.statusCode;
    said = Buffer.concat((await answer.toArray()) as Buffer[]).toString();
  } catch (error) {
    if (signal.aborted) throw new HiveError(`The dispatcher gave no answer in ${limit / 1000} seconds.`);
    if (dispatcherHere() === null) throw new HiveError(NO_DISPATCHER); // It has just ended.
    throw new HiveError(`The dispatcher can't be reached: ${(error as Error).message}`);
  }
  if (status === 404) throw new HiveError(`The dispatcher is of an older hive, so it can't ${what}. Stop it, then start it again.`);
  if (status === 401) throw new HiveError(`The dispatcher refused to ${what}, since it is of an older hive or its own token has changed since it started. Stop it, then start it again.`); // An older one takes only the workers' token there.
  if (status === 410 && gone !== undefined) throw new HiveError(gone);
  if (status !== 200) throw new HiveError(`The dispatcher didn't ${what}. It answered with ${status}.`);
  return JSON.parse(said);
}

/** Has the dispatcher cancel every run that it has, or with `waiting` only those that no machine has, and says how many of each name. It throws a HiveError when none runs, or it can't. */
export async function purgeRuns(waiting = false, limit = LIMIT): Promise<string> {
  const { cancelled } = (await askHere("/purge", waiting ? { waiting: "" } : {}, "purge its runs", limit)) as Purged;
  if (cancelled.length === 0) return "The dispatcher has no runs to cancel.";
  const runs = (n: number) => `${n} ${n === 1 ? "run" : "runs"} cancelled`;
  const total = cancelled.reduce((all, { runs }) => all + runs, 0);
  return [...cancelled.map(({ name, runs: n }) => `${name}: ${runs(n)}`), `${runs(total)}. Each hive test has ended as failed, and says to run the tests again.`].join("\n");
}

/** Has the dispatcher cancel the run of that number, which is its id in the dispatcher's runs.db, waiting or running, and says whose it was. It throws a HiveError when none runs, or it has no such run, or it can't. */
export async function cancelOne(number: string, limit = LIMIT): Promise<string> {
  const { name } = (await askHere("/cancel", { run: number }, "cancel a run", limit, `The dispatcher has no run ${number}. It may have ended already.`)) as CancelledRun;
  return `Cancelled run ${number}, of ${name}.`;
}
