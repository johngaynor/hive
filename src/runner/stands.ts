// How each machine that runs the tests stands, as the dispatcher of this computer
// has it, for the watch and for the Herdr panel.

import { once } from "node:events";
import type { IncomingMessage } from "node:http";
import { hostname } from "node:os";
import path from "node:path";
import { HiveError } from "../error.ts";
import { OWN, ask, bare, dispatcherFile, dispatcherHere, ownNameOrOwn } from "./reach.ts";
import type { Dispatcher, RentingState, State, WorkerState } from "./reach.ts";

/** How long the dispatcher has to answer, in milliseconds. */
const LIMIT = 5000;

/** A machine, with the areas, the shard and the number of its run when the dispatcher says them. No one knows since when this computer is idle until its own worker has asked for a run. */
export type Stand = Omit<WorkerState, "since"> & {
  since: number | null;
  /** Whether the dispatcher's own worker stands so, and not one that was started with hive worker, on this computer or another. */
  isOwn: boolean;
};

/** How many runs wait for the one machine that they are pinned to. */
export interface WaitingFor {
  name: string;
  runs: number;
}

export interface Stands {
  /** This computer, and then the others by name. */
  machines: Stand[];
  /** The checkout of each run that goes on. Unlike `machines`, it has both runs when two workers on this computer have one. */
  running: string[];
  /** How many runs wait. */
  waiting: number;
  /** How many of those are pinned to one machine, which is left out as in State. */
  pinned?: State["pinned"];
  /** How many of those wait for each machine, sorted by name. A machine has the name that it has in `machines`, or the one in the repo's hive.yaml when it isn't there. It is left out as `pinnedTo` is in State. */
  waitingFor?: WaitingFor[];
  /** What all rented machines cost, or undefined when the dispatcher is of an older hive. */
  rentedCost: State["rentedCost"];
  /** How the dispatcher rents machines by itself. It is left out when the dispatcher is of an older hive. */
  renting?: State["renting"];
  /** Why it rents no machine for a run that waits, whatever the level, or null when nothing but the level keeps it from that, as at off. It is left out as `cantRent` is in State. */
  cantRent?: State["cantRent"];
  /** That it rents for each shard that waits. It is left out as `rentsEachShard` is in State. */
  rentsEachShard?: State["rentsEachShard"];
  /** How many machines a run could still get beside those that are connected. It is left out as `mayCome` is in State. */
  mayCome?: State["mayCome"];
  /** The level at which it rents them. It is left out when the dispatcher is of an older hive. */
  level?: State["level"];
}

/** That the dispatcher is of a hive so old that it can't say how its machines stand. */
export class OlderDispatcher extends HiveError {}

/** How the machines of this computer's dispatcher stand, or null when none runs. It throws a HiveError when the dispatcher can't say, and an OlderDispatcher when that is since its hive is too old for it. */
export async function standsHere(limit = LIMIT): Promise<Stands | null> {
  let dispatcher: Dispatcher | null;
  try {
    dispatcher = dispatcherHere();
  } catch (error) {
    if (error instanceof HiveError) throw error;
    throw new HiveError(`The dispatcher can't be reached, since one of its files in ${path.dirname(dispatcherFile("port"))} can't be read: ${(error as Error).message}`);
  }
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
  if (status === 404) throw new OlderDispatcher("The dispatcher is of an older hive, so it can't say which machines run the tests. Stop it, then start it again.");
  if (status !== 200) throw new HiveError(`The dispatcher didn't say how its machines stand. It answered with ${status}.`);
  return standsIn(JSON.parse(said) as State);
}

/** For which shards that wait the dispatcher rents by itself, also while a machine has another shard of the run: `each` is whether it does for those of any run, and `set` whether it does for those of hive rent shards. */
export interface ForShards {
  each: boolean;
  set: boolean;
}

/** For which shards the dispatcher rents, from what standsHere gives or throws. One of an older hive leaves `rentsEachShard` out, and one that is older still `cantRent` too, or it is an OlderDispatcher. Both are true when none runs, or when it can't be told, since this hive's own does both. */
export function rentsForShards(stands: Stands | HiveError | null): ForShards {
  if (stands instanceof OlderDispatcher) return { each: false, set: false };
  if (stands === null || stands instanceof HiveError) return { each: true, set: true };
  return { each: stands.rentsEachShard === true, set: stands.cantRent !== undefined };
}

/** What the dispatcher says of how it rents and of why it can't, as Stands has both, and what the user is to know when none goes by the level and the idle time. `forShards` is as rentsForShards has it. */
export async function asked(): Promise<{ note: string[]; renting?: RentingState; cantRent?: State["cantRent"]; forShards: ForShards }> {
  try {
    const stands = await standsHere();
    const forShards = rentsForShards(stands);
    if (stands === null) return { note: ["No dispatcher is running, so this counts once one runs."], forShards };
    if (stands.renting === undefined) return { note: ["The dispatcher is of an older hive, so it doesn't go by the level. Stop it, then start it again."], forShards };
    return { note: [], renting: stands.renting, cantRent: stands.cantRent, forShards };
  } catch (error) {
    if (!(error instanceof HiveError)) throw error;
    return { note: [error.message], forShards: rentsForShards(error) };
  }
}

/** The machines of the dispatcher on the computer whose hostname is `host`, and which is shown as `name`. A worker that was started there too has that hostname, and is no other machine: it only counts when it alone has a run. */
export function standsIn({ workers, waiting, pinned, pinnedTo, rentedCost, renting, cantRent, rentsEachShard, mayCome, level }: State, host = hostname(), name = ownNameOrOwn()): Stands {
  const own: Stand = { state: "idle", why: null, isOff: false, tier: 1, since: null, checkout: null, ...workers.find((worker) => worker.name === OWN), name, isOwn: true };
  const isHere = ({ name }: WorkerState) => bare(name) === bare(host);
  const beside = workers.find((worker) => isHere(worker) && worker.state === "busy");
  const here = own.state !== "busy" && beside !== undefined ? { ...beside, name, isOwn: false } : own;
  const others = workers
    .filter((worker) => worker.name !== OWN && !isHere(worker))
    .sort((a, b) => (a.name < b.name ? -1 : 1))
    .map((worker) => ({ ...worker, isOwn: false }));
  /** The name on the row of the machine that hive.yaml names so, which may leave out the user in front, or what hive.yaml has when it has no row. */
  const nameOn = (pin: string) => (pin === OWN || [name, host].some((own) => bare(own) === bare(pin)) ? name : (others.find((other) => bare(other.name) === bare(pin))?.name ?? pin));
  const waitingFor = pinnedTo === undefined ? {} : { waitingFor: countEach(pinnedTo.map(nameOn)) };
  return { machines: [here, ...others], running: workers.flatMap(({ checkout }) => checkout ?? []), waiting: waiting.length, ...(pinned === undefined ? {} : { pinned }), ...waitingFor, rentedCost, ...(renting === undefined ? {} : { renting }), ...(cantRent === undefined ? {} : { cantRent }), ...(rentsEachShard === undefined ? {} : { rentsEachShard }), ...(mayCome === undefined ? {} : { mayCome }), ...(level === undefined ? {} : { level }) };
}

/** How often each name is there, sorted by name. */
function countEach(names: string[]): WaitingFor[] {
  return [...new Set(names)].sort((a, b) => (a < b ? -1 : 1)).map((name) => ({ name, runs: names.filter((one) => one === name).length }));
}
