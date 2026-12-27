// The dispatcher: takes the runs that hive test hands in, has their queues take
// turns, and gives each run to the next worker that is free. It starts one worker
// beside it, and any other computer that has the workers' token can run more.
// Runs are handed in only from this computer, with a token that no other one has.
//
// A run is wanted for as long as its hive test is connected. One that was killed
// doesn't come back, and its run is cancelled after a while. A worker only
// borrows a run. When it isn't heard from for as long as the lease, or its
// connection breaks, the run goes back in its queue. A run that fails before any
// test goes back too, once at most, when its machine hasn't shown yet that it can
// run tests and another one could take the run. Once 2 such runs of 2 queues have
// gone back from a machine, it is held: it gets no more runs until hive machine on.
//
// The dispatcher can stop at any moment, also by being killed, and the next one
// goes on with its runs, from the queue and from what is kept of each. Each hive
// test and each worker comes back by itself then, and says how far it got. That is
// also how hive goes on with new code of its own: it stops this dispatcher, and
// starts again in the same process.
//
// It tells each hive test that waits its place in line, and whoever asks on this
// computer how the workers stand, and how far the run of each is, as the marks in
// its output say. One that has gone is told of until it is back, or until AWS
// lists its machine no more when that was a rented one.
//
// It also notes what it did, for the Services tile of hive-v3 in Herdr: how each
// run was queued, what became of it and of each worker, how many machines it
// rented by itself, which it gave back and why it couldn't rent one. It decides
// nothing by that.

import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { EventEmitter, once } from "node:events";
import { chmodSync, existsSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { headOf } from "../card/card.ts";
import { HiveError } from "../error.ts";
import { DamagedLog, allKept, forget, keep, keptOf } from "./kept.ts";
import type { Kept } from "./kept.ts";
import { FROM_LAUNCHD } from "../launchd.ts";
import { everyTick } from "./lease.ts";
import { NEVER_SET, endsBy, keepEnds, levelAt, readLevels } from "./level.ts";
import { openLoads } from "./load.ts";
import type { Counts } from "./load.ts";
import { noteDispatched } from "../card/log.ts";
import { plain } from "../plain.ts";
import { openQueue } from "./queue.ts";
import type { End, Queue } from "./queue.ts";
import { AREA, AREAS, DISPATCHING, HOST, IS_SHARD, LIMIT, LONGEST_LINE, MOST_WAITING, OTHER_HIVE, OWN, PINNED, PORT, PROTOCOL, SHARD, SHARDS, WITHOUT, addressFile, areasIn, checkOwnName, dispatcherFile, isName, isOwnName, ownAddress, ownName, shownName, textsFrom, tokenHere, workerKey, workerLine } from "./reach.ts";
import type { CancelledRun, Line, Purged, State, WorkerState } from "./reach.ts";
import { hiveFolder, save } from "../files.ts";
import { lock } from "../lock.ts";
import { readRun } from "../card/run-file.ts";
import { asArgument, heldText, isHeldIn, isOffIn, keepHeld, namesIn, offText } from "./off.ts";
import { hasShown, noteShown, readShown, toolsIn } from "./shown.ts";
import { inTierOrder, isOf, tierIn, tierLines, tiersText } from "./tiers.ts";
import { pricedNames, pricesIn, pricesText } from "./prices.ts";
import { costOf, openTimes } from "./rented.ts";
import { rentedNameOf, rentedNamesOf } from "./instances.ts";
import { openScalerLog } from "./scaler-log.ts";
import type { GaveBack, Refused, Rented } from "./scaler-log.ts";
import { ASKS, openScaler, reasonOf } from "./scaler.ts";
import type { Facts, Noted, WorkerFact } from "./scaler.ts";

const OWN_WORKER = path.join(import.meta.dirname, "own-worker.ts");

/** How long a worker's request for a run is held open while none waits, in milliseconds. A worker gives up on it after 40 seconds. */
const HOLD = 25_000;

/** How long a worker that isn't heard from has its run, in milliseconds. It sends a heartbeat every third of that. */
const LEASE = 30_000;

/** How long a run is kept whose hive test isn't connected, in milliseconds. When the dispatcher starts again, each is so at first. */
const ALONE = 30_000;

/** How long no run is given out after a start while the hive test of one that waits isn't back, in milliseconds. Each looks every second. So the queues keep their turns, and no run starts whose hive test is gone. */
const BACK = 5000;

/** How long a machine is kept for pinned runs after the last run that is pinned to it was handed in, in milliseconds. */
const KEPT = 24 * 60 * 60_000;

/** How long until another worker starts when one has died, in milliseconds. */
const START_AGAIN = 1000;

/** The most names that are remembered of those that were refused, since anyone on the network can send any. */
const MOST_REFUSED = 100;

/** Why a worker gets no runs whose PROTOCOL is another. */
const NO_MATCH = "its hive doesn't match the dispatcher's. Update hive on both computers, then start both again.";

/** Why a worker gets no runs that has the name of this computer. */
const NAME_TAKEN = "the dispatcher's own computer has this name, in its ~/.hive/name. Give this worker another, after the address.";

/** Why a worker gets no runs that is held. */
const HELD = "2 runs failed on it before any test started";

/** Why a worker doesn't get a run again of which it sent a line that no worker sends, such as one that is too long. It has nothing of that line. */
const BAD_LINE = "sent a line that isn't valid";

/** Of how many queues a run has to go back from a machine, since it failed there before any test, until the machine is held. HELD says it too. */
const MOST_BACK = 2;

/** Why a run starts from the beginning after a start, when the dispatcher's own worker had it, and when another one did whose hive can't go on with it. */
const RESTARTED = "The dispatcher was started again, and its own worker had stopped with it, so the run starts from the beginning.";
const UPDATED = "The dispatcher was started again with another version of hive, so the run starts from the beginning.";

/** What the hive test of a run that has reached it says. */
const TIMED_OUT = "The run went on for 1 hour. So hive ended it as failed, with all that it started.\n";

/** What the hive test of each run that `hive dispatcher purge` cancelled says. */
export const PURGED = "The dispatcher's runs were purged, so this run was cancelled. Run the tests again.";

/** What the hive test of a run says that was cancelled by its number, with `hive dispatcher cancel` or the X on its row in Herdr's tile Test runs, which asks for the same. */
export const BY_HAND = "This run was cancelled by hand, with hive dispatcher cancel or the X in Herdr. Don't run the tests again. In a step, end the step as needs-human, and say that the run of the tests was cancelled.";

/** How often the dispatcher looks for such a run, in milliseconds. */
const LOOK = 1000;

/** Why a dispatcher doesn't start while another one runs on this computer, nor a notifier while another one runs. */
export class AlreadyRuns extends HiveError {}

/** What is told of a dispatcher while it runs. */
interface Told {
  /** It can take runs, from other computers only on `address`, or from none when that is null, since it listens on HOST alone then. */
  listening?: (port: number, address: string | null) => void;
  /** How a worker stands now, or what became of it. A worker may have written some of it. */
  says?: (text: string) => void;
  /** It has looked whether to rent machines, and any that it rented then are launched. `leaving` are the names of those that it is giving back. */
  looked?: (leaving: string[]) => void;
}

/** Notes one thing that the dispatcher did, for Herdr: the card, checkout or machine it is about, or `Scaler`, and what, of which only the first line counts. A worker may have written some of it. `tests` marks it as on a test run, for the Services tile's pill Tests. */
type Recorder = (name: string, text: string, tests?: true) => void;

/** A run that waits or runs, or that has ended while its hive test hasn't read all of it. */
interface Run {
  /** The queue that it is in. */
  agent: string;
  checkout: string;
  /** What the run is called in those notes, once there is one. It is kept, since the checkout may be gone by the end. */
  name?: string;
  /** The areas of the tests that it is of, or none when it is of them all. */
  areas: string[];
  /** The shard of `areas`, or of all the tests with none, that it is, such as 2/4, or "" when it is no shard. */
  shard: string;
  /** The areas that its tests are to leave out, since each is pinned to a machine and is a run of its own, or none. */
  without: string[];
  /** The only machine that it is to go to, as the repo's hive.yaml names it, or "" when it may go to any. */
  pinned: string;
  /** Whether it is a shard that came of hive rent shards, for which a machine is rented however short it has waited. */
  rents: boolean;
  /** When it was handed in, in milliseconds since 1970, also once it has gone back in the queue. */
  handedIn: number;
  /** The id that the shards of its hive test share, by which they are summed up. Any other run has none, and neither has one that an earlier dispatcher left. */
  split?: string;
  kept: Kept;
  /** The hive test that waits for it, or null while none is connected. */
  to: ServerResponse | null;
  /** How much of the log that was sent, in bytes. */
  sent: number;
  /** Since when no hive test is connected, in milliseconds since 1970, which counts only then. */
  alone: number;
  /** Says "change" when any of this has changed. */
  news: EventEmitter;
  /** The workers that couldn't start it, or sent a line of it that isn't valid, which don't get it again, each with why. */
  notBy: Map<string, string>;
  /** The worker that it went back from since it failed there before any test, or null when it never did. It doesn't get the run again while another could take it. */
  backFrom: string | null;
  /** How many runs go out before it, as its hive test was last told, or null while it runs or none was told. */
  place: number | null;
}

/** What the shards of one hive test did so far, from the hand-in of the first of them. */
interface Shards {
  /** How many there are, also those that are still to be handed in. */
  count: number;
  /** When a worker first got one of them, also one that went back in the queue later, in milliseconds since 1970, or null before that. */
  began: number | null;
  /** Those that have ended, by their number: whether each passed, and for how many milliseconds the worker that it ended on had it, or null when none had it. */
  ended: Map<number, { hasPassed: boolean; took: number | null }>;
}

/** A run that a worker has. Each time that one is given out, it is another one of these, so that what comes late from an earlier time isn't taken for this one's. */
interface Take {
  run: number;
  worker: string;
  /** When the worker got it, in milliseconds since 1970. */
  since: number;
  /** The request that the worker sends the output in, the last one if there were more. */
  output: ServerResponse | null;
  /** The worker was heard since this dispatcher started. */
  isBack: boolean;
  /** Its tests have ended, and only the rest of what they told is still to come. */
  isOver: boolean;
  /** Tells the worker that it no longer has the run. */
  stop: () => void;
}

/** A worker, under its name. One that has gone stays until it asks again or the dispatcher ends, but for one on a rented machine that was given back. */
interface Standing {
  /** Tells its process from another one with the same name. */
  id: string;
  /** When it was last heard from, in milliseconds since 1970. */
  heard: number;
  /** It was heard from since this dispatcher started. One that had a run then may be gone, also once that run is cancelled. */
  isHeard: boolean;
  isGone: boolean;
  /** Why it can't do any runs, or how it has gone, or null when it can. */
  why: string | null;
  /** Since when it stands so with no run, in milliseconds since 1970. */
  since: number;
  /** When it last ended a run, in milliseconds since 1970, or null when it has ended none since it connected. */
  ranAt: number | null;
  /** What it runs the tests with, as it said when it last asked for work, or "" when it didn't. A run that it has began with that. */
  tools: string;
}

/** The port that HIVE_DISPATCHER_PORT has in `env`, where 0 is any that is free, or PORT when it isn't set. */
export function portIn(env: NodeJS.ProcessEnv): number {
  const said = env.HIVE_DISPATCHER_PORT ?? String(PORT);
  const port = /^\d+$/.test(said) ? Number(said) : Infinity;
  if (port > 65535) throw new HiveError(`HIVE_DISPATCHER_PORT is to be a port, from 0 to 65535, and not ${said || "empty"}.`);
  return port;
}

/** Runs the dispatcher of this computer until `stop`, which also comes when hive's own code has changed, and then until its own worker has stopped the tests. The runs that have not ended stay, for the next one. A request for a run is held for `hold` milliseconds, a worker that isn't heard from has its run for `lease`, and a run whose hive test isn't connected is kept for `alone`. */
export async function dispatch(port: number, on: Told, stop: AbortSignal, { hold = HOLD, lease = LEASE, alone = ALONE } = {}): Promise<void> {
  checkOwnName();
  const address = ownAddress();
  hiveFolder("dispatcher");
  const free = lock(dispatcherFile("lock"), DISPATCHING);
  if (free === null) throw new AlreadyRuns("A dispatcher is running already on this computer, and one sees to every card. To run it here instead, stop that one first.");
  const [isAt, did] = [dispatcherFile("port"), dispatcherFile("did.jsonl")];
  let looking: NodeJS.Timeout | undefined;
  /** What it did before it listens, which is noted only once it does. */
  let early: (() => void)[] | null = [];
  const record: Recorder = (name, text, tests) => {
    const note = () => noteDispatched(did, { name: plain(name), text: plain(text.split("\n")[0]!), ...(tests && { tests }) });
    if (early === null) note();
    else early.push(note);
  };
  try {
    rmSync(isAt, { force: true }); // Of one that was killed. This one can't take a run yet.
    const tokens: Tokens = { workers: madeToken("token"), own: madeToken("own-token") };
    const queue = openQueue(dispatcherFile("runs.db"));
    try {
      const desk = openDesk(queue, on, record, hold, lease, alone);
      const hosts = [...new Set([address ?? HOST, HOST])]; // With no address named, no other computer reaches it.
      const servers = hosts.map((host) => ({ host, server: serve(tokens, desk) }));
      const close = () => {
        for (const { server } of servers) server.close();
        desk.close();
        for (const { server } of servers) server.closeAllConnections(); // Each hive test says so at once, and each worker goes on without it.
      };
      try {
        let own = port;
        for (const { host, server } of servers) own = await listen(server, own, host);
        save(isAt, String(own));
        const before = early;
        early = null;
        record(shownName(OWN), "The dispatcher started");
        for (const note of before) note();
        const worker = keepWorker(desk.lost);
        looking = setInterval(() => {
          desk.endLong();
          desk.lookOff();
          desk.lookHeld();
          desk.lookTiers();
          desk.lookPrices();
          desk.lookLoad();
          desk.lookRented();
        }, LOOK);
        on.listening?.(own, address);
        if (!stop.aborted) await once(stop, "abort");
        rmSync(isAt, { force: true });
        close();
        await worker.stop();
        record(shownName(OWN), "The dispatcher stopped"); // With the lock still held, so that no other one writes there.
      } finally {
        close(); // Also when only one of them could listen, or it would keep this process going.
        await desk.rentsNoMore(); // New code in this same process would take a lock that is left for another hive's.
      }
    } finally {
      clearInterval(looking); // It can't ask the queue from here on.
      queue.close();
    }
  } finally {
    rmSync(isAt, { force: true });
    free();
  }
}

/** The tokens of which each request has to have the one that its route is for. */
interface Tokens {
  /** For taking runs and reporting on them. Each worker's computer has a copy. */
  workers: string;
  /** For handing in runs and asking how all stands, which only this computer can do. */
  own: string;
}

/** The token in that file. It is made on the first start, and only the user can read it. */
function madeToken(name: "token" | "own-token"): string {
  const file = dispatcherFile(name);
  if (!existsSync(file)) {
    const made = `${file}.new`;
    rmSync(made, { force: true }); // Or one that is left would keep the mode it has.
    writeFileSync(made, randomBytes(32).toString("hex"), { mode: 0o600 });
    renameSync(made, file); // Whole or not at all.
  }
  chmodSync(file, 0o600);
  const token = tokenHere(name);
  if (token === "") throw new HiveError(`There is no token in ${file}. Remove that file, and the dispatcher makes a new one.`); // Or a request with none would do.
  return token;
}

/** Listens on that address of this computer. Gives back the port, which is another one when `port` is 0. */
async function listen(server: Server, port: number, host: string): Promise<number> {
  server.listen(port, host);
  try {
    await once(server, "listening");
  } catch (error) {
    const { code, message } = error as NodeJS.ErrnoException;
    if (code === "EADDRINUSE") throw new HiveError(`The dispatcher can't listen on port ${port}, since something else does. Set HIVE_DISPATCHER_PORT to another port.`);
    if (code === "EADDRNOTAVAIL") throw new HiveError(`The dispatcher can't listen on ${host}, which is in ${addressFile()}, since this computer doesn't have that address now. If it is a Tailscale address, see that Tailscale is on.`);
    throw new HiveError(`The dispatcher can't listen on ${host}: ${message}`);
  }
  return (server.address() as AddressInfo).port;
}

/** What each route does. */
interface Desk {
  handIn: (request: IncomingMessage, to: ServerResponse, query: URLSearchParams) => Promise<void>;
  /** Goes on telling the hive test of a run, from how far it got. */
  goOn: (to: ServerResponse, run: number, query: URLSearchParams) => void;
  /** No one wants the run any more. */
  drop: (to: ServerResponse, run: number) => void;
  /** Hears how a worker stands, and gives it a run once there is one when it is ready. Only a request from this computer can have the name of its own worker. */
  giveWork: (to: ServerResponse, query: URLSearchParams, isFromHere: boolean) => void;
  /** Takes what a worker tells of its run, from the line on whose number it gives. */
  takeOutput: (request: IncomingMessage, to: ServerResponse, take: string, query: URLSearchParams) => Promise<void>;
  /** Hears that a worker still has its run, and says how many lines of its output are here. */
  heartbeat: (to: ServerResponse, take: string, query: URLSearchParams) => void;
  /** A worker was stopped by whoever runs it. Only a request from this computer can say so of its own worker. */
  leave: (to: ServerResponse, query: URLSearchParams, isFromHere: boolean) => void;
  /** Says how the workers stand, and which runs wait. */
  tellState: (to: ServerResponse) => void;
  /** Cancels every run, waiting or running, and says how many of each name. Each hive test is told why. */
  purge: (to: ServerResponse, query: URLSearchParams) => void;
  /** Cancels only the run of the number that `query` has, waiting or running, and says its name. Its hive test is told why. */
  cancel: (to: ServerResponse, query: URLSearchParams) => void;
  /** Something that calls itself by the name of a worker has no token, or a wrong one. */
  refused: (name: string, hasToken: boolean) => void;
  /** The worker that this dispatcher started has died, which `how` says after its name. */
  lost: (how: string) => void;
  /** Ends each run that a worker has had for too long, as timed out. */
  endLong: () => void;
  /** Reads again which machines are switched off, and gives out or gives up runs when that has changed. */
  lookOff: () => void;
  /** Reads again which machines are held, and gives out runs when that has changed. */
  lookHeld: () => void;
  /** Reads again the tier of each machine, and gives out runs when that has changed. */
  lookTiers: () => void;
  /** Reads again the level and the price of each rented machine, and brings the times that the workers are up to now. */
  lookPrices: () => void;
  /** Keeps how many machines and runs there are, once in each minute, and drops the old lines on that and on what was rented, once a day. */
  lookLoad: () => void;
  /** Rents machines at AWS or gives them back when it is time to look, by the level that the user set. It doesn't wait for that. */
  lookRented: () => void;
  /** Does nothing more, and leaves every run as it is. */
  close: () => void;
  /** Waits until the renting and giving back that went on has ended, which close stops. */
  rentsNoMore: () => Promise<void>;
}

/** The addresses from which only this computer itself can reach it, as node gives them. They are compared as text, since one that can't be parsed must not end the dispatcher. */
const FROM_HERE = [HOST, `::ffff:${HOST}`, "::1"];
const isFromHere = ({ socket }: IncomingMessage) => FROM_HERE.includes(socket.remoteAddress ?? "");

function serve(tokens: Tokens, desk: Desk): Server {
  const has = ({ headers }: IncomingMessage, token: string) => {
    const [given, expected] = [headers.authorization ?? "", `Bearer ${token}`].map((text) => Buffer.from(text)) as [Buffer, Buffer];
    return given.length === expected.length && timingSafeEqual(given, expected);
  };
  /** Whether the request may do what its route does. `isOfRun` is whether that is about a run that was handed in, for which an older hive test sends the workers' token. */
  const isKnown = (request: IncomingMessage, pathname: string, isOfRun: boolean) => {
    if (!/^\/(?:runs(?:\/.*)?|state|purge|cancel)$/.test(pathname)) return has(request, tokens.workers);
    return isFromHere(request) && (has(request, tokens.own) || (isOfRun && has(request, tokens.workers)));
  };
  const handle = async (request: IncomingMessage, to: ServerResponse) => {
    const { pathname, searchParams } = URL.parse(request.url!, `http://${HOST}`) ?? { pathname: "", searchParams: new URLSearchParams() }; // Anyone on the network can send one that can't be read.
    const route = `${request.method} ${pathname}`;
    const run = Number(/^(?:GET|DELETE) \/runs\/(\d{1,15})$/.exec(route)?.[1] ?? NaN);
    if (!isKnown(request, pathname, !Number.isNaN(run))) { // Nothing else of such a request counts.
      if (route === "GET /work") desk.refused(searchParams.get("worker") ?? "", request.headers.authorization !== undefined);
      return refuse(to, 401);
    }
    const [, take, what] = /^POST \/takes\/([\da-f-]+)\/(output|heartbeat)$/.exec(route) ?? [];
    if (route === "POST /runs") await desk.handIn(request, to, searchParams);
    else if (!Number.isNaN(run)) request.method === "GET" ? desk.goOn(to, run, searchParams) : desk.drop(to, run);
    else if (route === "GET /work") desk.giveWork(to, searchParams, isFromHere(request));
    else if (route === "POST /leave") desk.leave(to, searchParams, isFromHere(request));
    else if (route === "GET /state") desk.tellState(to);
    else if (route === "POST /purge") desk.purge(to, searchParams);
    else if (route === "POST /cancel") desk.cancel(to, searchParams);
    else if (what === "output") await desk.takeOutput(request, to, take!, searchParams);
    else if (what === "heartbeat") desk.heartbeat(to, take!, searchParams);
    else refuse(to, 404);
  };
  // Without this limit off, node ends a request that is still being sent after 5 minutes, as the output of a run is.
  return createServer({ requestTimeout: 0 }, (request, to) => {
    to.on("error", () => {}); // Whoever asked has gone.
    handle(request, to).catch((error: unknown) => {
      if (request.complete) throw error;
      to.destroy(); // The connection broke partway.
    });
  });
}

/** Answers with no more than `status`, and with `why` and `headers` when there is something to say. */
function refuse(to: ServerResponse, status: number, why?: string, headers: Record<string, string> = {}): void {
  to.writeHead(status, { connection: "close", ...headers }).end(why);
}

/** What the run of that checkout is called in the notes for Herdr: the issue's name when it is of a card that has one, and the checkout's otherwise. */
function nameOf(checkout: string): string {
  try {
    const run = readRun(checkout);
    return (run && headOf(run.card).id) ?? path.basename(checkout);
  } catch {
    return path.basename(checkout); // Such as one that is being removed.
  }
}

/** What hive test tells of how it split a run: the id that its runs share, how many shards the run wanted, and why it got fewer. The last is shown as it is, so it is short and in one line. */
const IS_SPLIT = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/;
const IS_WANTED = /^[1-9]\d{0,8}$/;
const IS_WHY = /^\P{Cc}{1,200}$/u;

/** How a run was queued, for those notes: as how many shards, or as one run, of how many `wanted`, and why it got fewer, when its hive test said so. */
function queuedAs(shards: number, wanted: number, why: string | null): string {
  if (wanted === 1) return "Queued as one run";
  if (shards === wanted) return `Queued as ${shards} shards, as wanted`;
  return `Queued as ${shards === 1 ? "one run" : `${shards} shards`} of ${wanted} wanted${why === null ? "" : `: ${why}`}`;
}

/** How the shards of a run went that have all ended by `now`, for those notes, or null when no worker had any of them as it ended. The slowest is the lowest of those that took as long. */
function summedUp({ count, began, ended }: Shards, now: number): string | null {
  const [slowest] = [...ended].flatMap(([shard, { took }]) => (took === null ? [] : [{ shard, took }])).sort((a, b) => b.took - a.took || a.shard - b.shard);
  if (slowest === undefined || began === null) return null;
  const how = [...ended.values()].every(({ hasPassed }) => hasPassed) ? "passed" : "failed";
  return `${count} shards ${how} in ${lasted(now - began)}, slowest: shard ${slowest.shard} at ${lasted(slowest.took)}`;
}

/** So many milliseconds, such as 0m 35s, 7m 05s or 1h 05m, as ranFor in herdr/mods/hive/runs-tile.js gives how long a run has run. */
function lasted(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000)); // The clock may have been set back.
  const two = (figure: number) => String(figure).padStart(2, "0");
  const minutes = Math.floor(seconds / 60);
  return minutes < 60 ? `${minutes}m ${two(seconds % 60)}s` : `${Math.floor(minutes / 60)}h ${two(minutes % 60)}m`;
}

/** How a run ended, for those notes. `worker` is the one that had it, if any, and `last` the last line that its hive test is told. */
function howEnded(how: End, worker?: string, last?: Line): string {
  if (how === "cancelled") {
    if (last === undefined) return "Cancelled, since its hive test has ended";
    return "failed" in last && last.failed === BY_HAND ? "Cancelled by hand" : "Cancelled, since the dispatcher's runs were purged";
  }
  const on = worker === undefined ? "" : ` on ${shownName(worker)}`;
  if (how === "timed out") return `Timed out${on}, after 1 hour`;
  return `${how === "passed" ? "Passed" : "Failed"}${on}${last !== undefined && "failed" in last ? `: ${last.failed}` : ""}`;
}

function openDesk(queue: Queue, on: Told, record: Recorder, hold: number, lease: number, alone: number): Desk {
  const runs = new Map<number, Run>();
  /** The runs that have ended and whose hive test hasn't read all of it. */
  const over = new Map<number, Run>();
  /** The runs that wait since before this dispatcher, whose hive test is still to come back. */
  const missing = new Set<number>();
  const takes = new Map<string, Take>();
  /** The shards of each hive test that are still to be summed up, by its split. Those of which one was cancelled or couldn't be kept have gone, and those that were first handed in to an earlier dispatcher were never there. */
  const splits = new Map<string, Shards>();
  const workers = new Map<string, Standing>();
  /** The workers that this dispatcher has heard from, also those that have gone or are listed no more. One goes once it isn't connected and the scaler knows of no rented machine that it is on, since a later machine may have the same name. */
  const heardFrom = new Set<string>();
  /** The requests for work that are held open, the oldest first. */
  let free: { worker: string; to: ServerResponse; done: () => void }[] = [];
  /** Why each name was refused last, so that it is said once and not each time that it tries again. */
  const refusals = new Map<string, string>();
  /** The process of each worker that sent a line that isn't valid, by the worker's name, so that it is said once and not for each run. */
  const badLines = new Map<string, string>();
  let closed = false;
  /** The file of the machines that are switched off, as it was last read, and the names in it. One that can't be read counts as none. */
  let offNow = ifRead(offText) ?? "";
  let off = namesIn(offNow);
  const isOff = (worker: string) => isOffIn(off, worker);
  const says = (text: string) => on.says?.(text);
  /** Why the file of the machines that are held couldn't be read last, so that it is said once and not each second, or null when it could. */
  let unread: string | null = null;
  /** That file, or null when it can't be read, which leaves things as they were. */
  const readHeld = () => {
    try {
      const text = heldText();
      unread = null;
      return text;
    } catch (error) {
      const why = (error as Error).message;
      if (why !== unread) says(`Which machines are held can't be read from ${dispatcherFile("held")}: ${why}. Until it can, only those that this dispatcher knows of already get no runs.`);
      unread = why;
      return null;
    }
  };
  /** That file, as it was last read or written, the machines whose hold couldn't be kept there, and the names of both. */
  let heldNow = readHeld() ?? "";
  let unkept: string[] = [];
  let held = namesIn(heldNow);
  const isHeld = (worker: string) => isHeldIn(held, worker);
  /** Why the worker can't do any runs, or null when it can, where `why` is what its Standing has. */
  const whyOf = (worker: string, why: string | null) => (isHeld(worker) ? HELD : why);
  /** The queues whose runs went back from each machine since they failed there before any test, with none shown there since, by workerKey(). Another dispatcher begins anew. */
  const wentBack = new Map<string, Set<string>>();
  /** The file of the tiers, as it was last read, and the tiers in it. One that can't be read counts as none, so that every machine is in tier 1. */
  let tiersNow = ifRead(tiersText) ?? "";
  let tiers = tierLines(tiersNow);
  const tierOf = (worker: string) => tierIn(tiers, worker);
  /** The file of the prices, as it was last read, or null when it couldn't be read yet, which leaves each worker the price that it had. */
  let pricesNow = ifRead(pricesText);
  /** The levels at which it rents, as it last read them, or off when it couldn't read them yet. */
  let levels = NEVER_SET;
  const scalerLog = openScalerLog(says);
  /** The last end of a level's time that was gone through, so that scaler.jsonl is only read once another has passed. */
  let lastEnd = -Infinity;
  /** Reads the levels, and keeps the ends that have passed since the last look. */
  const lookLevels = () => {
    try {
      levels = readLevels();
    } catch {
      return; // They stay as they were. The scaler says so. One of them may have been replaced, so no end is kept until the file can be read.
    }
    const now = Date.now();
    const end = endsBy(levels, now).at(-1) ?? -Infinity;
    if (end <= lastEnd) return;
    lastEnd = end; // Also when it can't be kept, or it would be tried each second.
    scalerLog.tries((add) => keepEnds(levels, now, add));
  };
  lookLevels();
  const times = openTimes(() => levelAt(levels, Date.now()));
  const isThere = ({ isGone, isHeard }: Standing) => !isGone && isHeard;
  /** Lists those workers, which are on rented machines that were given back, no more, and gives back the names of their machines. */
  const listNoMore = (gone: string[]): string[] => {
    for (const worker of gone) workers.delete(worker);
    const names = rentedNamesOf(gone); // Two workers can be on one machine.
    for (const name of names) says(`${name} was given back, so it is listed no more.`);
    return names;
  };
  /** The workers on rented machines that had a price at an earlier look. */
  const hadPrice = new Set<string>();
  /** Lists each worker no more that has gone and whose price is gone too, at off once no rented machine has a price. AWS isn't asked any more then, so dropGivenBack isn't called. */
  const dropUnpriced = (text: string) => {
    const priceOf = pricesIn(text);
    for (const worker of [...hadPrice]) if (!workers.has(worker)) hadPrice.delete(worker);
    for (const worker of workers.keys()) if (rentedNameOf(worker) !== null && priceOf(worker) !== null) hadPrice.add(worker);
    if (levelAt(levels, Date.now()) !== "off" || rentedNamesOf(pricedNames(text)).length > 0) return;
    listNoMore([...hadPrice].filter((worker) => workers.get(worker)!.isGone));
  };
  const lookPrices = () => {
    if (closed) return;
    lookLevels();
    pricesNow = ifRead(pricesText) ?? pricesNow;
    const there = [...workers].flatMap(([worker, standing]) => (worker !== OWN && isThere(standing) ? [worker] : []));
    times.look(Date.now(), there, pricesNow === null ? () => undefined : pricesIn(pricesNow));
    if (pricesNow !== null) dropUnpriced(pricesNow);
  };
  /** Notes that a worker that is listed was heard from, so it is there, also when it had gone. When it wasn't there before, its time goes on at once, with the price that it has by then. */
  const hear = (worker: string) => {
    const standing = workers.get(worker)!;
    const wasThere = isThere(standing);
    Object.assign(standing, { heard: Date.now(), isHeard: true, isGone: false });
    heardFrom.add(worker);
    if (!wasThere) lookPrices();
  };
  /** When this dispatcher started, in milliseconds since 1970. */
  const began = Date.now();

  /** The machines that have shown that they can run tests. */
  const shown = readShown(says);
  const recordRun = (run: Run, text: string) => record((run.name ??= nameOf(run.checkout)), text, true);
  const recordBack = (run: Run, why: string) => recordRun(run, `Back in the queue: ${why}`);
  const recordUnable = (worker: string, why: string) => record(shownName(worker), `Can't run the tests: ${why}`);
  const takeOf = (run: number) => [...takes].find(([, take]) => take.run === run);
  const isWaiting = (run: number) => takeOf(run) === undefined;
  /** The worker no longer has the run. */
  const drop = (number: string) => {
    const { worker } = takes.get(number)!;
    const standing = workers.get(worker);
    if (standing !== undefined) standing.since = standing.ranAt = Date.now();
    takes.delete(number);
    lookPrices(); // So that its time goes up to now.
    times.ran(worker, Date.now());
  };

  /** Goes by that text of the file of those that are held. A machine that is held no more, and is there and can take runs, is said to. */
  const setHeld = (text: string) => {
    const before = [...workers].filter(([name]) => isHeld(name));
    heldNow = text;
    held = [...namesIn(text), ...unkept];
    for (const [name, { why }] of before) {
      if (isHeld(name)) continue;
      wentBack.delete(workerKey(name));
      if (why === null) saysTakes(name);
    }
  };
  const saysTakes = (worker: string) => {
    says(`${shownName(worker)}: takes runs.`);
    record(shownName(worker), "Takes runs");
  };
  /** Gives the worker no more runs, until its name is taken out of the file. */
  const holdBack = (worker: string) => {
    const name = shownName(worker);
    wentBack.delete(workerKey(worker));
    unkept.push(worker);
    let text = heldNow;
    let failed: string | null = null;
    try {
      text = keepHeld(unkept);
      unkept = [];
    } catch (error) { // Such as with a full disk. The next one that is held writes them all.
      failed = (error as Error).message;
    }
    says(`${name}: gets no more runs: ${HELD}, and none has shown that it can run tests. Once it is put right, run hive machine on ${asArgument(name)}.`); // Once the file has it, so that the command finds it there.
    if (failed !== null) says(`That ${name} gets no more runs can't be kept in ${dispatcherFile("held")}: ${failed}. It counts until the dispatcher stops.`);
    recordUnable(worker, HELD);
    setHeld(text);
  };
  /** Notes that a run on the worker has passed or reported a test. */
  const hasRunTests = (worker: string) => {
    wentBack.delete(workerKey(worker));
    noteShown(shown, worker, workers.get(worker)!.tools, says);
  };

  const newRun = (agent: string, checkout: string, areas: string[], shard: string, without: string[], pinned: string, rents: boolean, handedIn: number, kept: Kept, backFrom: string | null = null): Run => ({ agent, checkout, areas, shard, without, pinned, rents, handedIn, kept, to: null, sent: 0, alone: Date.now(), news: new EventEmitter(), notBy: new Map(), backFrom, place: null });

  /** Notes how the shards of the run's hive test went, once this one is the last of them to end. `took` is as in Shards. */
  const sumUp = (run: Run, how: End, took: number | null) => {
    const shards = run.split === undefined ? undefined : splits.get(run.split);
    if (shards === undefined) return;
    if (how !== "cancelled") {
      shards.ended.set(Number(run.shard.split("/")[0]), { hasPassed: how === "passed", took });
      if (shards.ended.size < shards.count) return;
      const line = summedUp(shards, Date.now());
      if (line !== null) recordRun(run, line);
    }
    splits.delete(run.split!);
  };
  /** Ends the run. Its hive test is told the last line, when there is one, and is gone otherwise. */
  const end = (id: number, how: End, last?: Line) => {
    const run = runs.get(id)!;
    runs.delete(id);
    missing.delete(id);
    const [number, take] = takeOf(id) ?? [];
    if (number !== undefined) drop(number);
    if (last === undefined) run.kept.remove();
    else {
      run.kept.finish(last);
      over.set(id, run);
    }
    queue.end(id, how); // After the log has it, from which another dispatcher would know.
    recordRun(run, howEnded(how, take?.worker, last));
    sumUp(run, how, take === undefined ? null : Date.now() - take.since);
    if (last === undefined) run.to?.destroy();
    run.news.emit("change");
  };
  /** Cancels the run, and stops its tests when a worker has it. With `why`, its hive test is told that, also one that comes back, since the run is kept in over then. Without it, no hive test wants the run any more. */
  const cancel = (id: number, why?: string) => {
    const [, take] = takeOf(id) ?? [];
    end(id, "cancelled", why === undefined ? undefined : { failed: why });
    take?.stop();
  };
  /** Has the hive test of the run told this, by way of the log. When that can't be kept, the run has failed. */
  const tell = (id: number, line: Line) => {
    const run = runs.get(id)!;
    try {
      run.kept.add(line);
      run.news.emit("change");
    } catch (error) {
      const [, take] = takeOf(id) ?? [];
      end(id, "failed", { failed: `What the tests print couldn't be kept: ${(error as Error).message}` });
      take?.stop();
    }
  };

  /** Sends the log to a hive test from there on, as it grows, until the run has ended. */
  const follow = async (id: number, run: Run, to: ServerResponse, from: number) => {
    run.to?.destroy(); // It asks anew, so that connection has broken.
    Object.assign(run, { to, sent: from });
    to.on("close", () => {
      if (run.to !== to) return;
      Object.assign(run, { to: null, alone: Date.now() });
      if (to.writableFinished && over.delete(id)) run.kept.remove(); // It has read all of it.
      run.news.emit("change");
    });
    while (run.to === to) {
      const part = run.kept.read(run.sent);
      if (part.length > 0) {
        run.sent += part.length;
        run.news.emit("change");
        if (!to.write(part)) await drained(to); // Whoever reads it is slower than the tests.
      } else if (over.has(id)) return void to.end();
      else await once(run.news, "change");
    }
  };
  const startFollowing = (id: number, run: Run, to: ServerResponse, from: number) => {
    follow(id, run, to, from).catch(() => to.destroy()); // Such as when someone removed the log.
  };

  /** Whether both are names of one worker, which may start again with another form of its name. */
  const isOneWorker = (one: string, other: string) => workerKey(one) === workerKey(other);
  /** Whether the worker has said that it couldn't start the run, or sent a line of it that isn't valid. */
  const couldNotStart = ({ notBy }: Run, worker: string) => [...notBy.keys()].some((name) => isOneWorker(name, worker));
  /** Whether what a run is pinned to is that machine, by the dispatcher's name for its worker, or another one for it, where this computer's name counts as it is now, as in hive machine off. */
  const isPinOf = (pinned: string, name: string) => isOf(pinned === OWN || isOwnName(pinned) ? OWN : pinned, name);
  /** Whether the run may go to that machine: a pinned run only to the one that it is pinned to. */
  const mayGoTo = ({ pinned }: Run, name: string) => pinned === "" || isPinOf(pinned, name);
  /** When the last run that is pinned to each machine was handed in, by the name that it was pinned to, also to an earlier dispatcher. */
  const pinnedLast = queue.pinnedLast();
  /** Whether the machine is kept for pinned runs, so that any other run goes there only when no other machine could take it. */
  const isKept = (worker: string) => [...pinnedLast].some(([pinned, last]) => Date.now() - last < KEPT && isPinOf(pinned, worker));
  /** Whether a machine that could take the run may only not be back yet: any soon after a start, and the dispatcher's own worker for a lease after it has gone, since it starts again when it has died. One that dies at each start, or hangs, isn't waited for longer. A pinned run waits after each start, since the others can't take it meanwhile. */
  const mayComeBack = (run: Run) => {
    if (Date.now() < (run.pinned === "" ? patientUntil : began + lease)) return true;
    if (!mayGoTo(run, OWN)) return false;
    const own = workers.get(OWN);
    const goneSince = own === undefined ? began : own.isGone ? own.since : null;
    return goneSince !== null && Date.now() - goneSince < lease && !isOff(OWN) && !isHeld(OWN) && !couldNotStart(run, OWN);
  };
  /** The machines other than `worker` that are there and can take runs, also those that are busy now. One that has gone has a `why` too. */
  const othersThere = (worker: string) => [...workers].flatMap(([name, { why }]) => (!isOneWorker(name, worker) && whyOf(name, why) === null && !isOff(name) ? [name] : []));
  /** Those of them that could take the run. */
  const othersFor = (run: Run, worker: string) => othersThere(worker).filter((name) => mayGoTo(run, name) && !couldNotStart(run, name));
  /** Whether the worker is left free for pinned runs, as far as can be told with no run to go by: it is kept, and a machine that isn't could take runs. */
  const isLeftFree = (worker: string) => isKept(worker) && othersThere(worker).some((name) => !isKept(name));
  const couldGoElsewhere = (run: Run, worker: string) => othersFor(run, worker).length > 0;
  /** Whether the run is to leave the worker free for pinned runs, since a machine that isn't kept could take it. The one that it went back from doesn't count, or neither of the two would get the run. */
  const leavesFree = (run: Run, worker: string) => run.pinned === "" && isKept(worker) && othersFor(run, worker).some((name) => !isKept(name) && (run.backFrom === null || !isOneWorker(run.backFrom, name)));
  /** Whether the worker isn't to get the run now. */
  const isRuledOut = (run: Run, worker: string) => !mayGoTo(run, worker) || couldNotStart(run, worker) || (run.backFrom !== null && isOneWorker(run.backFrom, worker) && (mayComeBack(run) || couldGoElsewhere(run, worker))) || leavesFree(run, worker);

  /** Gives out runs for as long as one waits that a free worker can have, to those of the lowest tier first, and within a tier to the one that asked first. One whose hive test isn't connected keeps its place. A worker that is switched off or held gets none, and one that is kept for pinned runs gets any other only when no other machine could take it. */
  const giveOut = () => {
    if (missing.size > 0) return;
    for (const { worker, to, done } of inTierOrder(free, tierOf)) {
      if (isOff(worker) || isHeld(worker)) continue;
      const number = randomUUID();
      const not = [...runs].flatMap(([id, run]) => (run.to === null || isRuledOut(run, worker) ? [id] : []));
      const { id: process, tools } = workers.get(worker)!;
      const id = queue.next(worker, not, process, number, tools);
      if (id === null) continue;
      queue.renew(id, Date.now() + lease);
      const run = runs.get(id)!;
      const { checkout, areas, shard, without, kept } = run;
      run.place = null;
      let files: Buffer;
      try {
        files = kept.files();
      } catch (error) {
        end(id, "failed", { failed: `The checkout that was kept for the tests can't be read: ${(error as Error).message}` });
        continue;
      }
      lookPrices(); // So that the run counts at the price of now.
      takes.set(number, { run: id, worker, since: Date.now(), output: null, isBack: true, isOver: false, stop: () => to.destroy() });
      const shards = run.split === undefined ? undefined : splits.get(run.split);
      if (shards !== undefined) shards.began ??= Date.now();
      times.given(worker, Date.now());
      done();
      to.on("close", () => {
        if (!to.writableFinished && takes.has(number)) broke(worker);
      });
      to.writeHead(200, { "x-take": number, "x-lease": lease, "x-checkout": encodeURIComponent(checkout), [AREAS]: encodeURIComponent(areas.join(" ")), [SHARD]: shard, [WITHOUT]: encodeURIComponent(without.join(" ")) }).end(files);
      recordRun(run, `Started on ${shownName(worker)}${shard === "" ? "" : ` (shard ${shard.replace("/", " of ")})`}`);
      tell(id, { running: true, ...(worker === OWN ? {} : { on: worker }) });
    }
  };

  /** Why the worker gets no runs, for whoever waits for one, or null when it can, where `why` is what its Standing has. */
  const cantTake = (name: string, why: string | null) => {
    const on = `hive machine on ${asArgument(shownName(name))}`;
    if (isOff(name)) return `it is switched off. ${on} switches it on.`;
    return isHeld(name) ? `${HELD}. Once it is put right, run ${on}.` : why;
  };
  /** Why the machine that the pinned run waits for can't take it, a line for each of its workers that hasn't said so in the run's output, or null while it can or may only not be back yet. */
  const whyPinnedCant = (run: Run): string[] | null => {
    const known = [...new Set([...workers.keys(), ...run.notBy.keys()])].filter((name) => mayGoTo(run, name));
    const pin = mayGoTo(run, OWN) ? OWN : run.pinned;
    const names = known.length > 0 ? known : [held.find((name) => mayGoTo(run, name)) ?? pin]; // One that is switched off or held needn't be connected.
    const unable: string[] = [];
    let isAway = false;
    for (const name of names) {
      if (couldNotStart(run, name)) continue;
      const standing = workers.get(name);
      const isHere = standing !== undefined && !standing.isGone;
      const why = cantTake(name, isHere ? standing.why : null);
      if (why !== null) unable.push(`${shownName(name)}: ${why}`);
      else if (isHere) return null;
      else isAway = true;
    }
    if (isAway && mayComeBack(run)) return null;
    return isAway && unable.length === 0 ? [`${run.pinned}: no machine by that name is connected, and the repo's hive.yaml pins ${run.areas.join(" ")} to it.`] : unable;
  };

  /** Ends the runs that wait and that no worker can do, since whoever waits for one would wait for good. A worker that is switched off or held can't do any. A pinned run goes by its own machine alone. */
  const giveUp = () => {
    const waiting = [...runs].filter(([id, run]) => run.to !== null && isWaiting(id));
    const fail = (id: number, run: Run, unable: string[]) => {
      const tried = [...run.notBy].map(([name, why]) => `${shownName(name)}: ${why}`); // They have said so in the run's output already.
      end(id, "failed", { failed: ["The tests couldn't be run.", ...unable].join("\n"), why: [...tried, ...unable] });
    };
    for (const [id, run] of waiting) {
      const unable = run.pinned === "" ? null : whyPinnedCant(run);
      if (unable !== null) fail(id, run, unable);
    }
    const own = workers.get(OWN);
    if (own === undefined || own.isGone) return; // It is about to start.
    if (Date.now() < patientUntil) return;
    const there = [...workers].filter(([, { isGone }]) => !isGone).map(([name, { why }]): [string, string | null] => [name, cantTake(name, why)]);
    for (const [id, run] of waiting) {
      if (run.pinned !== "" || !there.every(([name, why]) => why !== null || couldNotStart(run, name))) continue;
      fail(id, run, there.flatMap(([name, why]) => (why === null || couldNotStart(run, name) ? [] : [`${shownName(name)}: ${why}`])));
    }
  };

  /** Tells each run that waits how many go out before it, when that has changed. */
  const tellPlaces = () => {
    if (closed) return;
    for (const [place, id] of queue.order().entries()) {
      const run = runs.get(id);
      if (run === undefined || run.place === place) continue;
      run.place = place;
      tell(id, { place }); // By way of the log, so that a hive test that comes back hears it too.
    }
  };

  /** Takes each worker out that has the name of this computer, which may have got it only now. One that has a run ends that first. One that waits for a run asks again at once, and hears why it gets none. */
  const dropNamesakes = () => {
    const own = ownName();
    const busy = new Set([...takes.values()].map(({ worker }) => worker));
    for (const name of [...workers.keys()]) {
      if (name === OWN || busy.has(name) || !isOwnName(name, own)) continue;
      workers.delete(name);
      times.left(name, Date.now());
      dismiss(name);
    }
  };

  const settle = () => {
    if (closed) return;
    dropNamesakes();
    giveOut();
    giveUp();
    tellPlaces();
    scaler.noteWaits();
  };

  /** Puts the run of that take back for another worker, since its own can't do it, or ends it when no other can. `explain` tells its hive test why, when that hasn't heard it yet. */
  const cantRun = (number: string, why: string, explain = () => {}) => {
    const { run: id, worker } = takes.get(number)!;
    const run = runs.get(id)!;
    const name = shownName(worker);
    run.notBy.set(worker, why);
    drop(number);
    queue.putBack(id);
    recordBack(run, `The tests couldn't be run on ${name}: ${why}`);
    explain();
    giveUp();
    if (runs.has(id)) tell(id, { back: `The tests couldn't be run on ${name}, so the run goes back in the queue.` });
    settle();
  };

  /** Takes back the run that the worker has, if any. */
  const takeBack = (worker: string, why: string) => {
    for (const [number, take] of takes) {
      if (take.worker !== worker) continue;
      drop(number);
      queue.putBack(take.run);
      recordBack(runs.get(take.run)!, why);
      tell(take.run, { back: `${why}, so the run goes back in the queue.` });
      take.stop();
    }
  };
  /** Closes the requests for work that the worker has open. */
  const dismiss = (worker: string) => {
    for (const one of free.filter((other) => other.worker === worker)) {
      one.done();
      refuse(one.to, 204);
    }
  };
  /** The worker has gone. `why` is for the dispatcher's terminal and its run, and `its` is the same for where the machine is named already. */
  const vanish = (worker: string, why: string, its: string) => {
    const standing = workers.get(worker);
    if (standing === undefined || standing.isGone || closed) return;
    times.left(worker, standing.heard);
    Object.assign(standing, { isGone: true, why: its, since: Date.now() });
    says(`${why}.`);
    record(shownName(worker), `Vanished: ${its}`);
    dismiss(worker);
    takeBack(worker, why);
    settle();
  };
  /** A connection to the worker closed partway. The worker beside this process asks again by itself, or has died, and then `lost` says why. */
  const broke = (worker: string) => {
    if (worker !== OWN) vanish(worker, `The connection to the worker on ${worker} broke`, "the connection to its worker broke");
  };
  /** `how` comes after its name. */
  const lost = (worker: string, how: string) => vanish(worker, `The worker on ${shownName(worker)} ${how}`, `its worker ${how}`);

  /** Only one that has the token is noted for Herdr. Without it, anyone on the network could push all else out of that list. */
  const refuseOnce = (name: string, why: string, hasToken: boolean) => {
    if (refusals.get(name) === why || (refusals.size >= MOST_REFUSED && !refusals.has(name))) return;
    refusals.set(name, why);
    says(`${shownName(name)}: can't run the tests: ${why}`);
    if (hasToken) recordUnable(name, why);
  };

  /** Notes how the worker stands that sent this. */
  const note = (name: string, id: string, why: string | null, tools: string) => {
    const before = workers.get(name);
    const now = Date.now();
    const isSame = before !== undefined && !before.isGone && before.why === why;
    const ranAt = before === undefined || before.isGone ? null : before.ranAt;
    workers.set(name, { id, heard: now, isHeard: true, isGone: false, why, since: isSame ? before.since : now, ranAt, tools });
    heardFrom.add(name);
    lookPrices();
    if (isSame) return;
    refusals.delete(name);
    const cant = whyOf(name, why);
    if (cant === null) return saysTakes(name);
    says(`${shownName(name)}: can't run the tests: ${cant}`);
    recordUnable(name, cant);
  };

  const stopTicking = everyTick(lease, (slept) => {
    const now = Date.now();
    if (slept) {
      for (const { run } of takes.values()) queue.renew(run, now + lease);
      for (const standing of workers.values()) standing.heard = now;
      for (const run of [...runs.values(), ...over.values()]) run.alone = now;
      scaler.slept();
      return;
    }
    for (const [id, run] of [...runs, ...over]) {
      if (run.to !== null || now - run.alone <= alone) continue;
      if (runs.has(id)) cancel(id);
      else discard(id);
    }
    const lapsed = new Set(queue.lapsed(now));
    const silent = [...takes.values()].filter(({ run }) => lapsed.has(run)).map(({ worker }) => worker);
    const busy = new Set([...takes.values(), ...free].map(({ worker }) => worker));
    for (const [name, { heard, isGone }] of workers) if (!isGone && !busy.has(name) && now - heard > lease) silent.push(name);
    for (const name of silent) lost(name, `hasn't been heard from for ${lease / 1000} seconds`);
    if (runs.size > 0) settle(); // It may have been too soon before.
  });
  /** Removes what is kept of a run that has ended. */
  const discard = (id: number) => {
    over.get(id)?.kept.remove();
    over.delete(id);
  };

  /** What an earlier dispatcher kept of the run, or null when it kept nothing. One whose log is damaged is dropped, or no dispatcher could start until someone removed it: what is kept of it goes, and `why` is for the notes on it. */
  const keptOrDropped = (id: number, checkout: string | null): { kept: Kept | null; why?: string } => {
    try {
      return { kept: keptOf(id) };
    } catch (error) {
      if (!(error instanceof DamagedLog)) throw error;
      forget(id);
      const since = `since ${error.message}.`;
      says(`${checkout === null ? "Run" : `${nameOf(checkout)}: run`} ${id} was dropped, ${since}`);
      return { kept: null, why: `Dropped, ${since}` };
    }
  };

  // What an earlier dispatcher left.
  const isOther = queue.protocol() !== PROTOCOL;
  for (const { id, agent, checkout, areas, shard, without, pinned, rents = false, handedIn, backFrom, by } of queue.left()) {
    const { kept, why = howEnded("cancelled") } = keptOrDropped(id, checkout);
    if (kept === null || checkout === null) {
      queue.end(id, "cancelled");
      if (checkout !== null) record(nameOf(checkout), why, true);
      continue;
    }
    const run = newRun(agent, checkout, areas, shard, without, pinned, rents, handedIn, kept, backFrom);
    runs.set(id, run);
    const last = kept.ended();
    if (last !== null) { // It was killed before it could note that in the queue.
      runs.delete(id);
      over.set(id, run);
      const how = "code" in last && last.code === 0 ? "passed" : "failed";
      queue.end(id, how);
      recordRun(run, howEnded(how, by?.worker, last));
    } else if (by === null) missing.add(id);
    else if (by.worker === OWN || isOther) {
      const why = by.worker === OWN ? RESTARTED : UPDATED;
      queue.putBack(id);
      missing.add(id);
      recordBack(run, why);
      tell(id, { back: why });
    } else {
      takes.set(by.take, { run: id, worker: by.worker, since: Date.now(), output: null, isBack: false, isOver: false, stop: () => {} });
      times.goesOn(by.worker, Date.now());
      workers.set(by.worker, { id: by.process, heard: Date.now(), isHeard: false, isGone: false, why: null, since: Date.now(), ranAt: null, tools: by.tools }); // So that no other one gets its name meanwhile.
      queue.renew(id, Date.now() + lease);
    }
  }
  queue.setProtocol(PROTOCOL);
  for (const id of allKept()) {
    if (runs.has(id) || over.has(id)) continue;
    const { kept } = keptOrDropped(id, null);
    if (kept === null || kept.ended() === null) forget(id);
    else over.set(id, newRun("", "", [], "", [], "", false, 0, kept)); // It has ended, so nothing goes by when it was handed in.
  }
  /** Until then, a worker that could do the runs may only not be back. */
  const patientUntil = runs.size > 0 ? Date.now() + lease : 0;
  const waitForBack = setTimeout(() => {
    missing.clear();
    settle();
  }, BACK);

  /** How the worker stands, but for its run and whether it can take one. */
  const placeOf = (name: string, standing: Standing): Pick<WorkerState, "tier" | "isConnected" | "isKept" | "rented"> => {
    const [isConnected, time] = [isThere(standing), times.of(name)];
    const isRented = isConnected && time !== undefined && time.price !== null;
    return { tier: tierOf(name), isConnected, ...(isLeftFree(name) ? { isKept: true } : {}), ...(isRented ? { rented: { price: time.price!, since: time.since, cost: costOf(time) } } : {}) };
  };
  const stateOf = (name: string, standing: Standing): WorkerState => {
    const { isGone, why, since } = standing;
    const place = placeOf(name, standing);
    const take = [...takes.values()].find(({ worker }) => worker === name);
    if (take !== undefined) {
      const run = runs.get(take.run);
      return { name, state: "busy", why: null, isOff: isOff(name), ...place, since: take.since, checkout: run?.checkout ?? null, tests: run?.kept.tests(), ...(run === undefined ? {} : { areas: run.areas, shard: run.shard, run: take.run }) };
    }
    if (isOff(name)) return { name, state: "off", why: null, isOff: true, ...place, since, checkout: null };
    const cant = whyOf(name, why);
    return { name, state: isGone || cant !== null ? "unreachable" : "idle", why: cant, isOff: false, ...place, since, checkout: null };
  };

  /** What the shards of one run have in common, and no other run has. */
  const wholeOf = (id: number, { shard, agent, checkout }: Run) => (shard === "" ? String(id) : JSON.stringify([agent, checkout]));
  /** How many machines and runs there are now. */
  const countsNow = (): Counts => {
    const machines = [...workers].filter(([, standing]) => isThere(standing)).map(([name, standing]) => ({ name, isRented: placeOf(name, standing).rented !== undefined }));
    const taken = new Set([...takes.values()].map(({ run }) => run));
    const wholes = (isTaken: boolean) => new Set([...runs].filter(([id]) => taken.has(id) === isTaken).map(([id, run]) => wholeOf(id, run)));
    const begun = wholes(true);
    return {
      own: machines.filter(({ name, isRented }) => !isRented && !isOff(name)).length,
      rented: machines.filter(({ isRented }) => isRented).length,
      running: takes.size,
      shards: [...takes.values()].filter(({ run }) => (runs.get(run)?.shard ?? "") !== "").length,
      waiting: [...wholes(false)].filter((whole) => !begun.has(whole)).length,
    };
  };
  const keepLoad = openLoads(says);

  /** What renting goes by, or null while a hive test may only not be back since the start. */
  const rentFacts = (): Facts | null => {
    if (closed || missing.size > 0) return null;
    const busy = new Set([...takes.values()].map(({ worker }) => worker));
    const taken = new Set([...takes.values()].map(({ run }) => run));
    const asking = [...new Set(free.map(({ worker }) => worker))];
    const getsNone = (worker: string) => isOff(worker) || isHeld(worker);
    const priceOf = pricesNow === null ? () => null : pricesIn(pricesNow);
    /** It has ended a run and is about to ask for the next, once it has looked at its tools. */
    const isBetween = (worker: string, standing: Standing) => isThere(standing) && !asking.includes(worker) && standing.ranAt !== null && Date.now() - standing.ranAt < ASKS;
    /** Those that have a run and can take another after it, and those between two runs, the dispatcher's own too. */
    const goingOn = [...workers].flatMap(([worker, standing]) => (standing.why === null && !getsNone(worker) && (busy.has(worker) || isBetween(worker, standing)) ? [worker] : []));
    const own = asking.filter((worker) => !getsNone(worker) && priceOf(worker) === null);
    const standsAs = (name: string, why: string | null): WorkerFact["stands"] => {
      if (busy.has(name)) return "busy";
      if (getsNone(name)) return "unable";
      if (why !== null) return "failing";
      return asking.includes(name) ? "free" : "starting";
    };
    return {
      runs: [...runs].filter(([id, run]) => run.pinned === "" || taken.has(id)).map(([id, run]) => ({ // One that waits for the machine that it is pinned to could go to no other that is rented.
        of: String(id),
        countsAs: run.rents ? String(id) : wholeOf(id, run),
        ...(run.rents ? { skipsWait: true as const } : {}),
        ...(run.shard === "" ? {} : { handedIn: run.handedIn }),
        isTaken: taken.has(id),
        isWanted: run.to !== null,
        hasFree: own.some((worker) => !isRuledOut(run, worker)),
        hasBusy: goingOn.some((worker) => !isRuledOut(run, worker)),
        isRuledOut: (worker) => isRuledOut(run, worker),
      })),
      workers: [...workers].flatMap(([name, standing]) => (name !== OWN && (busy.has(name) || isThere(standing)) ? [{ name, stands: standsAs(name, standing.why), since: standing.since }] : [])),
      getsNone: (name) => isOff(name) || held.some((one) => isOf(one, name)),
    };
  };
  /** Takes each worker out that has gone and whose rented machine isn't one of `there`, which AWS lists, since it was given back. Gives back the names of those machines, for the scaler to take away what is kept for them. */
  const dropGivenBack = (there: string[]) =>
    listNoMore([...workers].flatMap(([worker, { isGone }]) => {
      const name = rentedNameOf(worker);
      return isGone && name !== null && !there.includes(name) ? [worker] : [];
    }));
  /** Each reason for which a rent that failed was noted in the scaler's look that goes on now, as reasonOf has it. */
  const notedNow = new Set<string>();
  /** Each reason for which one failed in that look, noted or not, since its last line on what was rented. The next look goes by them. */
  const failedSince = new Set<string>();
  /** The reasons that the last look with a failure left in failedSince, or none once a rent has worked. */
  let failedBefore = new Set<string>();
  /** Keeps a line of the scaler, and notes for Herdr how many machines were rented, which one was given back or why one couldn't be rented, also when the line can't be kept. A rent that fails isn't noted when the same reason was noted before in the same look, or when one failed for it in the last look in which any did and none has worked since. */
  const keepScaled = (line: Rented | Refused | GaveBack, noted?: Noted) => {
    scalerLog.keep(line);
    if (line.did === "refused") {
      const reason = reasonOf(line.why);
      failedSince.add(reason);
      if (notedNow.has(reason) || failedBefore.has(reason)) return;
      notedNow.add(reason);
      record("Scaler", `Couldn't rent a machine: ${line.why.trim().replace(/\s*\n\s*/g, " ")}`);
      return;
    }
    if (line.did === "rented") {
      failedSince.clear();
      failedBefore.clear();
    }
    if (noted === undefined) return;
    const { did, machines } = line;
    const { count, reason } = noted;
    record("Scaler", did === "gave-back" ? `Gave back ${machines[0]}, ${count} still rented: ${reason}` : `Rented ${machines.length} ${machines.length === 1 ? "machine" : "machines"}, with ${count} already rented: ${reason}`);
  };
  /** Ends the failures of a look, so that the next one goes by why rents failed in it. One with no failure leaves that as it was. */
  const endFailures = () => {
    if (failedSince.size > 0) failedBefore = new Set(failedSince);
    notedNow.clear();
    failedSince.clear();
  };
  const hasConnected = (machine: string) => [...heardFrom].some((worker) => isOf(machine, worker));
  const hasLeftFree = (machine: string) => [...workers.keys()].some((worker) => isOf(machine, worker) && isLeftFree(worker));
  const scaler = openScaler(rentFacts, says, dropGivenBack, keepScaled, (leaving, rented) => {
    endFailures();
    const isConnected = (worker: string) => workers.has(worker) && isThere(workers.get(worker)!);
    if (rented !== null) for (const worker of [...heardFrom]) if (!isConnected(worker) && !rented.some((name) => isOf(name, worker))) heardFrom.delete(worker);
    on.looked?.(leaving);
  });
  let rentsNoMore = Promise.resolve();

  return {
    handIn: async (request, to, query) => {
      const [agent, checkout, shard = "", pinned = ""] = [query.get("queue"), query.get("checkout"), query.get("shard") ?? undefined, query.get("pinned") ?? undefined];
      const without = areasIn(query.get("without"));
      if (agent === null || checkout === null || (shard !== "" && !IS_SHARD.test(shard)) || !without.every((area) => AREA.test(area)) || (pinned !== "" && pinned !== OWN && !isName(pinned))) return refuse(to, 400);
      const [split, wanted, why] = [query.get("split"), query.get("wanted"), query.get("why")]; // A hive test of an older hive gives none of them.
      const shards = shard === "" ? 1 : Number(shard.split("/")[1]);
      if ((split !== null && !IS_SPLIT.test(split)) || (wanted !== null && (!IS_WANTED.test(wanted) || Number(wanted) < shards)) || (why !== null && !IS_WHY.test(why))) return refuse(to, 400);
      const files = Buffer.concat((await request.toArray()) as Buffer[]);
      if (to.destroyed || closed) return void to.destroy();
      const areas = areasIn(query.get("areas"));
      let queued: string | null = null;
      if (split !== null && pinned !== "") queued = `Queued ${areas.join(" ")} for ${shownName(pinned)}, where hive.yaml pins it`;
      else if (split !== null && wanted !== null && !queue.hasSplit(split)) { // Asked before the run is there itself.
        queued = queuedAs(shards, Number(wanted), why);
        if (shards > 1) splits.set(split, { count: shards, began: null, ended: new Map() });
      }
      const rents = query.get("rents") === "yes";
      const id = queue.add(agent, checkout, areas, shard, query.get("first") === "yes", pinned, without, split ?? "", rents); // A hive test of an older hive marks none.
      if (pinned !== "") pinnedLast.set(pinned, Date.now());
      let kept: Kept;
      try {
        kept = keep(id, files);
      } catch (error) {
        const failed = `The checkout couldn't be kept: ${(error as Error).message}`;
        queue.end(id, "failed");
        if (split !== null && pinned === "") splits.delete(split);
        record(nameOf(checkout), howEnded("failed", undefined, { failed }), true);
        return refuse(to, 507, failed);
      }
      const run = newRun(agent, checkout, areas, shard, without, pinned, rents, Date.now(), kept);
      if (split !== null && pinned === "" && shard !== "") run.split = split;
      runs.set(id, run);
      to.writeHead(200, { "x-run": id, [AREAS]: "yes", [SHARDS]: "yes", [PINNED]: "yes", [WITHOUT]: "yes" });
      startFollowing(id, run, to, 0);
      if (queued !== null) recordRun(run, queued); // Before settle, which may give the run to a worker and note that.
      settle();
      if (runs.has(id) && isWaiting(id)) tell(id, { waiting: true });
    },
    goOn: (to, id, query) => {
      if (closed) return void to.destroy(); // The next dispatcher has it.
      const run = runs.get(id) ?? over.get(id);
      if (run === undefined) return refuse(to, 404);
      const from = Number(query.get("from"));
      if (!Number.isInteger(from) || from < 0 || from > run.kept.size()) return refuse(to, 400);
      to.writeHead(200, { [AREAS]: "yes", [SHARDS]: "yes", [PINNED]: "yes", [WITHOUT]: "yes" }).flushHeaders(); // Nothing more may come of it for long.
      startFollowing(id, run, to, from);
      missing.delete(id);
      settle();
    },
    drop: (to, id) => {
      if (closed) return void to.destroy();
      if (runs.has(id)) cancel(id);
      else discard(id);
      refuse(to, 204);
      settle();
    },
    giveWork: (to, query, isFromHere) => {
      const [name, id, version] = ["worker", "id", "version"].map((part) => query.get(part));
      if (!name || !id || (name === OWN ? !isFromHere : !isName(name))) return refuse(to, 400);
      if (closed) return refuse(to, 204);
      const before = workers.get(name);
      if (name !== OWN && isOwnName(name)) {
        refuseOnce(name, NAME_TAKEN, true);
        refuse(to, 409, NAME_TAKEN);
        if (before?.id === id) takeBack(name, `The connection to the worker on ${name} broke`); // It asks anew, so it has no run any more.
        return settle();
      }
      if (before !== undefined && !before.isGone && before.id !== id) {
        const why = "another worker has this name. Give one of them another, after the address.";
        refuseOnce(name, why, true);
        return refuse(to, 409, why);
      }
      const unable = query.get("unable");
      const matches = version === String(PROTOCOL);
      const why = matches ? unable : unable === null ? NO_MATCH : `${NO_MATCH} It says: ${unable}`; // Such as why it couldn't update itself.
      dismiss(name); // It asks anew, so its connection for an earlier request has broken.
      takeBack(name, `The connection to the worker on ${shownName(name)} broke`);
      note(name, id, why, toolsIn(query.get("tools") ?? ""));
      if (!matches) refuse(to, 409, NO_MATCH, { [OTHER_HIVE]: "yes" });
      else if (why !== null || !query.has("ready")) refuse(to, 204);
      else {
        const done = () => {
          clearTimeout(timer);
          free = free.filter((other) => other.to !== to);
        };
        const timer = setTimeout(() => {
          done();
          workers.get(name)!.heard = Date.now(); // From now on, it has some time to ask again.
          refuse(to, 204);
        }, hold);
        to.on("close", () => {
          if (!free.some((other) => other.to === to)) return;
          done();
          broke(name);
        });
        free.push({ worker: name, to, done });
      }
      settle();
    },
    takeOutput: async (request, to, number, query) => {
      const take = takes.get(number);
      if (take === undefined || closed) return refuse(to, closed ? 503 : 410);
      const { run: id, worker } = take;
      const run = runs.get(id)!;
      Object.assign(take, { output: to, isBack: true, isOver: take.isOver || query.has("over"), stop: () => refuse(to, 410) });
      run.news.emit("change");
      queue.renew(id, Date.now() + lease);
      hear(worker);
      /** It is still the run of this worker, which sends its output in this request. */
      const isOwn = () => !closed && takes.get(number) === take && take.output === to;
      let next = Number(query.get("from"));
      let isRefused = false;
      try {
        for await (const { text, isTooLong } of textsFrom(request, LONGEST_LINE)) {
          if (isRefused) continue; // To return would close the connection, maybe before the worker has its answer.
          if (!isOwn()) return; // The worker has been told, or knows.
          const line = isTooLong ? null : workerLine(text);
          if (line === null) {
            isRefused = true;
            const { id: process } = workers.get(worker)!;
            if (badLines.get(worker) !== process) says(`${shownName(worker)}: ${BAD_LINE}.`);
            badLines.set(worker, process);
            cantRun(number, BAD_LINE, () => tell(id, { err: Buffer.from(`${shownName(worker)}: ${BAD_LINE}\n`).toString("base64") }));
            refuse(to, 400);
            continue;
          }
          if (next++ < run.kept.printed()) continue; // It came before the connection broke.
          if ("code" in line || "failed" in line) {
            const hasPassed = "code" in line && line.code === 0;
            const { tools } = workers.get(worker)!;
            const hasReported = run.kept.tests().ended > 0;
            if (hasPassed || hasReported) hasRunTests(worker);
            if (hasPassed || hasReported || hasShown(shown, worker, tools) || run.backFrom !== null || !couldGoElsewhere(run, worker)) end(id, hasPassed ? "passed" : "failed", line);
            else {
              const name = shownName(worker);
              const why = `The tests failed on ${name} before any test started, and ${name} hasn't shown yet that it can run tests`;
              run.backFrom = worker;
              drop(number);
              queue.putBack(id, worker);
              recordBack(run, why);
              tell(id, { back: `${why}, so the run goes back in the queue.` });
              const queues = (wentBack.get(workerKey(worker)) ?? new Set()).add(run.agent);
              wentBack.set(workerKey(worker), queues);
              if (queues.size >= MOST_BACK) holdBack(worker);
              settle();
            }
          } else if ("unstarted" in line) {
            says(`${shownName(worker)}: couldn't start a run: ${line.unstarted}`);
            cantRun(number, line.unstarted);
          } else {
            tell(id, line);
            if (run.kept.tests().ended > 0) hasRunTests(worker); // Now, since the run may be cancelled before its end.
            while (isOwn() && run.kept.size() - run.sent > MOST_WAITING) await once(run.news, "change"); // Whoever reads it is slower than the tests.
          }
        }
      } catch (error) {
        if (request.complete) throw error;
      }
      if (isOwn()) broke(worker);
      else if (!takes.has(number) && !to.writableEnded) refuse(to, 204);
    },
    heartbeat: (to, number, query) => {
      const take = takes.get(number);
      if (take === undefined || closed) return refuse(to, closed ? 503 : 410);
      queue.renew(take.run, Date.now() + lease);
      hear(take.worker);
      take.isBack = true;
      take.isOver ||= query.has("over");
      to.writeHead(204, { connection: "close", "x-got": runs.get(take.run)!.kept.printed() }).end();
    },
    leave: (to, query, isFromHere) => {
      const name = query.get("worker") ?? "";
      if (name === OWN && !isFromHere) return refuse(to, 400);
      if (workers.get(name)?.id === query.get("id") && !closed) {
        hear(name);
        lookPrices(); // It was up until now.
        workers.delete(name);
        times.left(name, Date.now());
        says(`${shownName(name)}: was stopped.`);
        record(shownName(name), "Its worker was stopped");
        dismiss(name);
        takeBack(name, `The worker on ${shownName(name)} was stopped`);
        settle();
      }
      refuse(to, 204);
    },
    tellState: (to) => {
      dropNamesakes();
      lookPrices(); // So that it has a price or a level that was just set.
      const waiting = queue.order().flatMap((id) => runs.get(id) ?? []);
      const pinnedTo = waiting.flatMap(({ pinned }) => (pinned === "" ? [] : [pinned]));
      const level = levelAt(levels, Date.now());
      const mayCome = scaler.mayCome(level, hasConnected);
      const state: State = { workers: [...workers].map(([name, standing]) => stateOf(name, standing)), waiting: waiting.map(({ checkout }) => checkout), ...(pinnedTo.length === 0 ? {} : { pinned: pinnedTo.length, pinnedTo }), rentedCost: times.cost(Date.now()), renting: scaler.state(hasConnected, hasLeftFree), cantRent: scaler.cantRent(), rentsEachShard: true, ...(mayCome === 0 ? {} : { mayCome }), level };
      to.writeHead(200, { "content-type": "application/json", connection: "close" }).end(JSON.stringify(state));
    },
    purge: (to, query) => {
      if (closed) return refuse(to, 503);
      if ([...query.keys()].some((key) => key !== "waiting")) return refuse(to, 400);
      const waiting = query.has("waiting"); // Then a run that a worker has goes on to its end.
      const counts = new Map<string, number>();
      for (const [id, run] of [...runs]) {
        if (waiting && !isWaiting(id)) continue;
        cancel(id, PURGED);
        counts.set(run.name!, (counts.get(run.name!) ?? 0) + 1);
      }
      settle();
      const purged: Purged = { cancelled: [...counts].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([name, runs]) => ({ name, runs })) };
      to.writeHead(200, { "content-type": "application/json", connection: "close" }).end(JSON.stringify(purged));
    },
    cancel: (to, query) => {
      if (closed) return refuse(to, 503);
      const [[key, number = ""] = [], ...more] = [...query];
      if (key !== "run" || !/^\d+$/.test(number) || more.length > 0) return refuse(to, 400);
      const id = Number(number);
      const run = runs.get(id);
      if (run === undefined) return refuse(to, 410); // Not 404, by which hive knows a dispatcher that has no such route.
      cancel(id, BY_HAND);
      settle();
      const cancelled: CancelledRun = { name: run.name! };
      to.writeHead(200, { "content-type": "application/json", connection: "close" }).end(JSON.stringify(cancelled));
    },
    refused: (name, hasToken) => {
      if (isName(name)) refuseOnce(name, hasToken ? "its token isn't this dispatcher's." : "it has no token.", false);
    },
    lost: (how) => lost(OWN, how),
    endLong: () => {
      if (closed) return;
      for (const id of queue.runningSince(Date.now() - LIMIT)) {
        const [, take] = takeOf(id) ?? [];
        if (take === undefined || !take.isBack || take.isOver) continue; // Its tests may have ended in time, while no dispatcher ran.
        tell(id, { err: Buffer.from(TIMED_OUT).toString("base64") });
        if (runs.has(id)) end(id, "timed out", { code: 1, overdue: true }); // And not why it failed, or hive test would take it for a run that has no result to log.
        take.stop();
      }
    },
    lookOff: () => {
      const now = ifRead(offText);
      if (closed || now === null || now === offNow) return;
      [offNow, off] = [now, namesIn(now)];
      settle();
    },
    lookHeld: () => {
      if (closed) return;
      const now = readHeld();
      if (now === null || now === heldNow) return;
      setHeld(now);
      settle();
    },
    lookTiers: () => {
      const now = ifRead(tiersText);
      if (closed || now === null || now === tiersNow) return;
      [tiersNow, tiers] = [now, tierLines(now)];
      settle();
    },
    lookPrices,
    lookLoad: () => {
      if (closed) return;
      keepLoad(Date.now(), countsNow);
      scalerLog.dropDaily(Date.now()); // Not in the scaler's look, which does nothing while the dispatcher can't tell which runs wait.
    },
    lookRented: scaler.look,
    rentsNoMore: () => rentsNoMore,
    close: () => {
      if (closed) return;
      lookPrices();
      times.keep(); // Up to this moment, from which the next dispatcher counts.
      closed = true;
      rentsNoMore = scaler.stop();
      stopTicking();
      clearTimeout(waitForBack);
      for (const { done } of [...free]) done();
      for (const { news } of [...runs.values(), ...over.values()]) news.emit("change");
    },
  };
}

/** The file that `text` reads, such as that of the machines that are switched off, or null when it can't be read, which leaves things as they were. */
function ifRead(text: () => string): string | null {
  try {
    return text();
  } catch {
    return null;
  }
}

/** Waits until more can be written to it, or it is gone. */
async function drained(to: ServerResponse): Promise<void> {
  if (to.destroyed) return;
  const done = new AbortController();
  const { signal } = done;
  await Promise.race([once(to, "drain", { signal }), once(to, "close", { signal })]).finally(() => done.abort());
}

/** Keeps a worker running beside this process, and calls `lost` with how when one has died. */
function keepWorker(lost: Desk["lost"]): { stop: () => Promise<void> } {
  let worker: ChildProcess;
  let again: NodeJS.Timeout | undefined;
  let stopping = false;
  const start = () => {
    // Detached, so that Ctrl-C doesn't reach it, nor the tests before it has told them. It ends when this process does.
    const env = { ...process.env, [FROM_LAUNCHD]: undefined }; // The tests get it, and those of hive itself start dispatchers.
    worker = spawn(process.execPath, [OWN_WORKER], { stdio: ["ignore", "inherit", "inherit", "ipc"], detached: true, env });
    worker.on("exit", (code, signal) => {
      if (stopping) return;
      lost(`has died: ${signal === null ? `it exited with ${code}` : `${signal} ended it`}`);
      again = setTimeout(start, START_AGAIN);
    });
  };
  start();
  return {
    stop: async () => {
      stopping = true;
      clearTimeout(again);
      if (worker.exitCode !== null || worker.signalCode !== null) return;
      const ended = once(worker, "exit");
      if (worker.connected) worker.disconnect();
      await ended;
    },
  };
}
