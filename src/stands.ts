// How each machine that runs the tests stands, as the dispatcher of this computer
// has it, for the watch and for the Herdr panel.

import { once } from "node:events";
import type { IncomingMessage } from "node:http";
import { hostname } from "node:os";
import { HiveError } from "./error.ts";
import { OWN, ask, dispatcherHere } from "./reach.ts";
import type { State, WorkerState } from "./reach.ts";

/** How long the dispatcher has to answer, in milliseconds. */
const LIMIT = 5000;

/** A machine. No one knows since when this computer is idle until its own worker has asked for a run. */
export type Stand = Omit<WorkerState, "since"> & {
  since: number | null;
  /** Whether the dispatcher's own worker stands so, and not one that was started with hive worker, on this computer or another. */
  isOwn: boolean;
};

export interface Stands {
  /** This computer, and then the others by name. */
  machines: Stand[];
  /** How many runs wait. */
  waiting: number;
}

/** How the machines of this computer's dispatcher stand, or null when none runs. It throws a HiveError when the dispatcher can't say. */
export async function standsHere(limit = LIMIT): Promise<Stands | null> {
  const dispatcher = dispatcherHere();
  if (dispatcher === null) return null;
  const signal = AbortSignal.timeout(limit);
  let status: number | undefined;
  let said: string;
  try {
    const request = ask(dispatcher, "GET", "/state", {}, signal);
    request.end();
    const [answer] = (await once(request, "response")) as [IncomingMessage];
    status = answer.statusCode;
    said = Buffer.concat((await answer.toArray()) as Buffer[]).toString();
  } catch (error) {
    if (signal.aborted) throw new HiveError(`The dispatcher gave no answer in ${limit / 1000} seconds.`);
    if (dispatcherHere() === null) return null; // It has just ended.
    throw new HiveError(`The dispatcher can't be reached: ${(error as Error).message}`);
  }
  if (status === 404) throw new HiveError("The dispatcher is of an older hive, so it can't say which machines run the tests. Stop it, then start it again.");
  if (status !== 200) throw new HiveError(`The dispatcher didn't say how its machines stand. It answered with ${status}.`);
  return standsIn(JSON.parse(said) as State);
}

/** The machines of the dispatcher on the computer whose hostname is `host`. A worker that was started there too has that name, and is no other machine: it only counts when it alone has a run. */
export function standsIn({ workers, waiting }: State, host = hostname()): Stands {
  const own: Stand = { name: OWN, state: "idle", why: null, since: null, checkout: null, ...workers.find(({ name }) => name === OWN), isOwn: true };
  const isHere = ({ name }: WorkerState) => bare(name) === bare(host);
  const beside = workers.find((worker) => isHere(worker) && worker.state === "busy");
  const here = own.state !== "busy" && beside !== undefined ? { ...beside, name: OWN, isOwn: false } : own;
  const others = workers
    .filter((worker) => worker.name !== OWN && !isHere(worker))
    .sort((a, b) => (a.name < b.name ? -1 : 1))
    .map((worker) => ({ ...worker, isOwn: false }));
  return { machines: [here, ...others], waiting: waiting.length };
}

/** A computer's name in lower case, without the user in front and the .local after it, which a Mac's hostname may have or not. */
function bare(name: string): string {
  return name.split("@").at(-1)!.toLowerCase().replace(/\.local$/, "");
}
