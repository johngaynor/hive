// The dispatcher: takes the runs that hive test hands in, has their queues take
// turns, and gives each run to the next worker that is free. It starts one worker
// beside it, and any other computer that has its token can run more.
//
// A run is wanted for as long as its hive test keeps its request open. So
// nothing has to tell of one that was stopped or killed. A worker only borrows a
// run. When it isn't heard from for as long as the lease, or its connection
// breaks, the run goes back in its queue.
//
// It tells each hive test that waits its place in line, and whoever asks on this
// computer how the workers stand. One that has gone is told of until it is back.

import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { once } from "node:events";
import { chmodSync, existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { HiveError } from "./error.ts";
import { everyTick } from "./lease.ts";
import { openQueue } from "./queue.ts";
import type { End, Queue } from "./queue.ts";
import { DISPATCHING, HOST, OWN, PORT, PROTOCOL, asText, dispatcherFile, isName, linesFrom, tokenHere } from "./reach.ts";
import type { Line, State, WorkerState } from "./reach.ts";
import { lock, save } from "./store.ts";

const OWN_WORKER = path.join(import.meta.dirname, "own-worker.ts");

/** How long a worker's request for a run is held open while none waits, in milliseconds. A worker gives up on it after 40 seconds. */
const HOLD = 25_000;

/** How long a worker that isn't heard from has its run, in milliseconds. It sends a heartbeat every third of that. */
const LEASE = 30_000;

/** How long until another worker starts when one has died, in milliseconds. */
const START_AGAIN = 1000;

/** The most names that are remembered of those that were refused, since anyone on the network can send any. */
const MOST_REFUSED = 100;

/** Why a worker gets no runs whose PROTOCOL is another. */
const NO_MATCH = "its hive doesn't match the dispatcher's. Update hive on both computers, then start both again.";

/** How long a worker can have a run before it is ended, in milliseconds. The README, and what agents are told, name it too. */
const LIMIT = 60 * 60_000;

/** What the hive test of a run that has reached it says. */
const TIMED_OUT = "The run went on for 1 hour. So hive ended it as failed, with all that it started.\n";

/** How often the dispatcher looks for such a run, in milliseconds. */
const LOOK = 1000;

/** What is told of a dispatcher while it runs. */
export interface Told {
  /** It can take runs. */
  listening?: (port: number) => void;
  /** How a worker stands now, or what became of it. A worker may have written some of it. */
  says?: (text: string) => void;
}

/** A run that waits or runs. */
interface Run {
  checkout: string;
  /** The checkout as it stood, as a gzipped tar. It stays until the run ends, since the run may start again. */
  files: Buffer;
  /** The hive test that waits for it. */
  to: ServerResponse;
  /** The workers that couldn't start it, which don't get it again. */
  notBy: Set<string>;
  /** How many runs go out before it, as its hive test was last told, or null while it runs. */
  place: number | null;
}

/** A run that a worker has. Each time that one is given out, it is another one of these, so that what comes late from an earlier time isn't taken for this one's. */
interface Take {
  run: number;
  worker: string;
  /** When the worker got it, in milliseconds since 1970. */
  since: number;
  /** Tells the worker that it no longer has the run. */
  stop: () => void;
}

/** A worker, under its name. One that has gone stays until it asks again or the dispatcher ends. */
interface Standing {
  /** Tells its process from another one with the same name. */
  id: string;
  /** When it was last heard from, in milliseconds since 1970. */
  heard: number;
  isGone: boolean;
  /** Why it can't do any runs, or how it has gone, or null when it can. */
  why: string | null;
  /** Since when it stands so with no run, in milliseconds since 1970. */
  since: number;
}

/** The port that HIVE_DISPATCHER_PORT names, where 0 is any that is free. */
export function portIn(env: NodeJS.ProcessEnv): number {
  const { HIVE_DISPATCHER_PORT: said = String(PORT) } = env;
  const port = /^\d+$/.test(said) ? Number(said) : Infinity;
  if (port > 65535) throw new HiveError(`HIVE_DISPATCHER_PORT is to be a port, from 0 to 65535, and not ${said || "empty"}.`);
  return port;
}

/** Runs the dispatcher of this computer until `stop`, and then until its own worker has stopped the tests. A request for a run is held for `hold` milliseconds, and a worker that isn't heard from has its run for `lease`. */
export async function dispatch(port: number, on: Told, stop: AbortSignal, { hold = HOLD, lease = LEASE } = {}): Promise<void> {
  mkdirSync(path.dirname(dispatcherFile("lock")), { recursive: true, mode: 0o700 });
  const free = lock(dispatcherFile("lock"), DISPATCHING);
  if (free === null) throw new HiveError("A dispatcher is running already on this computer, and one sees to every card. To run it here instead, stop that one first.");
  const isAt = dispatcherFile("port");
  let looking: NodeJS.Timeout | undefined;
  try {
    rmSync(isAt, { force: true }); // Of one that was killed. This one can't take a run yet.
    const token = ownToken();
    const queue = openQueue(dispatcherFile("runs.db"));
    try {
      const desk = openDesk(queue, on, hold, lease);
      const server = serve(token, desk);
      try {
        await listen(server, port);
        const own = (server.address() as AddressInfo).port;
        save(isAt, String(own));
        const worker = keepWorker(desk.lost);
        looking = setInterval(desk.endLong, LOOK);
        on.listening?.(own);
        if (!stop.aborted) await once(stop, "abort");
        rmSync(isAt, { force: true });
        server.close();
        desk.close();
        await worker.stop();
        server.closeAllConnections();
      } finally {
        desk.close();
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

/** The token that each request has to have. It is made on the first start, and only the user can read it. */
function ownToken(): string {
  const file = dispatcherFile("token");
  if (!existsSync(file)) {
    const made = `${file}.new`;
    rmSync(made, { force: true }); // Or one that is left would keep the mode it has.
    writeFileSync(made, randomBytes(32).toString("hex"), { mode: 0o600 });
    renameSync(made, file); // Whole or not at all.
  }
  chmodSync(file, 0o600);
  const token = tokenHere();
  if (token === "") throw new HiveError(`There is no token in ${file}. Remove that file, and the dispatcher makes a new one.`); // Or a request with none would do.
  return token;
}

/** Listens on every network that this computer is on, for the workers of others. */
async function listen(server: Server, port: number): Promise<void> {
  server.listen(port);
  try {
    await once(server, "listening");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EADDRINUSE") throw error;
    throw new HiveError(`The dispatcher can't listen on port ${port}, since something else does. Set HIVE_DISPATCHER_PORT to another port.`);
  }
}

/** What each route does. */
interface Desk {
  handIn: (request: IncomingMessage, to: ServerResponse, query: URLSearchParams) => Promise<void>;
  /** Hears how a worker stands, and gives it a run once there is one when it is ready. */
  giveWork: (to: ServerResponse, query: URLSearchParams) => void;
  takeOutput: (request: IncomingMessage, to: ServerResponse, take: string) => Promise<void>;
  heartbeat: (to: ServerResponse, take: string) => void;
  /** A worker was stopped by whoever runs it. */
  leave: (to: ServerResponse, query: URLSearchParams) => void;
  /** Says how the workers stand, and which runs wait. */
  tellState: (to: ServerResponse) => void;
  /** Something that calls itself by the name of a worker has no token, or a wrong one. */
  refused: (name: string, hasToken: boolean) => void;
  /** The worker that this dispatcher started has died, which `how` says after its name. */
  lost: (how: string) => void;
  /** Ends each run that a worker has had for too long, as timed out. */
  endLong: () => void;
  /** Cancels every run, and takes no more. */
  close: () => void;
}

function serve(token: string, desk: Desk): Server {
  const expected = Buffer.from(`Bearer ${token}`);
  const isKnown = ({ headers }: IncomingMessage) => {
    const given = Buffer.from(headers.authorization ?? "");
    return given.length === expected.length && timingSafeEqual(given, expected);
  };
  const handle = async (request: IncomingMessage, to: ServerResponse) => {
    const { pathname, searchParams } = URL.parse(request.url!, `http://${HOST}`) ?? { pathname: "", searchParams: new URLSearchParams() }; // Anyone on the network can send one that can't be read.
    const route = `${request.method} ${pathname}`;
    if (!isKnown(request)) { // Nothing else of such a request counts.
      if (route === "GET /work") desk.refused(searchParams.get("worker") ?? "", request.headers.authorization !== undefined);
      return refuse(to, 401);
    }
    const [, take, what] = /^POST \/takes\/([\da-f-]+)\/(output|heartbeat)$/.exec(route) ?? [];
    if (route === "POST /runs") await desk.handIn(request, to, searchParams);
    else if (route === "GET /work") desk.giveWork(to, searchParams);
    else if (route === "POST /leave") desk.leave(to, searchParams);
    else if (route === "GET /state") desk.tellState(to);
    else if (what === "output") await desk.takeOutput(request, to, take!);
    else if (what === "heartbeat") desk.heartbeat(to, take!);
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

/** Answers with no more than `status`, and with `why` when there is something to say. */
function refuse(to: ServerResponse, status: number, why?: string): void {
  to.writeHead(status, { connection: "close" }).end(why);
}

function openDesk(queue: Queue, on: Told, hold: number, lease: number): Desk {
  const runs = new Map<number, Run>();
  const takes = new Map<string, Take>();
  const workers = new Map<string, Standing>();
  /** The requests for work that are held open, the oldest first. */
  let free: { worker: string; to: ServerResponse; done: () => void }[] = [];
  /** Why each name was refused last, so that it is said once and not each time that it tries again. */
  const refusals = new Map<string, string>();
  let closed = false;

  const says = (text: string) => on.says?.(text);
  const takeOf = (run: number) => [...takes].find(([, take]) => take.run === run);
  const isWaiting = (run: number) => takeOf(run) === undefined;
  /** The worker no longer has the run. */
  const drop = (number: string) => {
    const standing = workers.get(takes.get(number)!.worker);
    if (standing !== undefined) standing.since = Date.now();
    takes.delete(number);
  };

  const end = (id: number, how: End, last?: Line) => {
    const { to } = runs.get(id)!;
    runs.delete(id);
    const [number] = takeOf(id) ?? [];
    if (number !== undefined) drop(number);
    queue.end(id, how);
    if (last === undefined) to.destroy();
    else to.end(asText(last));
  };
  const cancel = (id: number) => {
    const [, take] = takeOf(id) ?? [];
    end(id, "cancelled");
    take?.stop();
  };

  /** Gives out runs for as long as one waits that a free worker can have. */
  const giveOut = () => {
    for (const { worker, to, done } of [...free]) {
      const id = queue.next(worker, [...runs].flatMap(([id, { notBy }]) => (notBy.has(worker) ? [id] : [])));
      if (id === null) continue;
      queue.renew(id, Date.now() + lease);
      const run = runs.get(id)!;
      const { checkout, files, to: waits } = run;
      run.place = null;
      const number = randomUUID();
      takes.set(number, { run: id, worker, since: Date.now(), stop: () => to.destroy() });
      done();
      to.on("close", () => {
        if (!to.writableFinished && takes.has(number)) broke(worker);
      });
      to.writeHead(200, { "x-take": number, "x-lease": lease, "x-checkout": encodeURIComponent(checkout) }).end(files);
      waits.write(asText({ running: true, ...(worker === OWN ? {} : { on: worker }) }));
    }
  };

  /** Ends the runs that wait and that no worker can do, since whoever waits for one would wait for good. */
  const giveUp = () => {
    const own = workers.get(OWN);
    if (own === undefined || own.isGone) return; // It is about to start.
    const there = [...workers].filter(([, { isGone }]) => !isGone);
    for (const [id, { notBy }] of [...runs]) {
      if (!isWaiting(id) || !there.every(([name, { why }]) => why !== null || notBy.has(name))) continue;
      const unable = there.flatMap(([name, { why }]) => (why === null || notBy.has(name) ? [] : [`\n${name}: ${why}`])); // The others have said why already.
      end(id, "failed", { failed: `The tests couldn't be run.${unable.join("")}` });
    }
  };

  /** Tells each run that waits how many go out before it, when that has changed. */
  const tellPlaces = () => {
    if (closed) return;
    for (const [place, id] of queue.order().entries()) {
      const run = runs.get(id)!;
      if (run.place === place) continue;
      run.place = place;
      run.to.write(asText({ place }));
    }
  };

  const settle = () => {
    if (closed) return;
    giveOut();
    giveUp();
    tellPlaces();
  };

  /** Takes back the run that the worker has, if any. */
  const takeBack = (worker: string, why: string) => {
    for (const [number, take] of takes) {
      if (take.worker !== worker) continue;
      drop(number);
      queue.putBack(take.run);
      runs.get(take.run)!.to.write(asText({ back: `${why}, so the run goes back in the queue.` }));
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
    Object.assign(standing, { isGone: true, why: its, since: Date.now() });
    says(`${why}.`);
    dismiss(worker);
    takeBack(worker, why);
    settle();
  };
  /** A connection to the worker closed partway. The worker beside this process asks again by itself, or has died, and then `lost` says why. */
  const broke = (worker: string) => {
    if (worker !== OWN) vanish(worker, `The connection to the worker on ${worker} broke`, "the connection to its worker broke");
  };
  /** `how` comes after its name. */
  const lost = (worker: string, how: string) => vanish(worker, `The worker on ${worker} ${how}`, `its worker ${how}`);

  const refuseOnce = (name: string, why: string) => {
    if (refusals.get(name) === why || (refusals.size >= MOST_REFUSED && !refusals.has(name))) return;
    refusals.set(name, why);
    says(`${name}: can't run the tests: ${why}`);
  };

  /** Notes how the worker stands that sent this. */
  const note = (name: string, id: string, why: string | null) => {
    const before = workers.get(name);
    const now = Date.now();
    const isSame = before !== undefined && !before.isGone && before.why === why;
    workers.set(name, { id, heard: now, isGone: false, why, since: isSame ? before.since : now });
    if (isSame) return;
    refusals.delete(name);
    says(why === null ? `${name}: takes runs.` : `${name}: can't run the tests: ${why}`);
  };

  const stopTicking = everyTick(lease, (slept) => {
    const now = Date.now();
    if (slept) {
      for (const { run } of takes.values()) queue.renew(run, now + lease);
      for (const standing of workers.values()) standing.heard = now;
      return;
    }
    const lapsed = new Set(queue.lapsed(now));
    const silent = [...takes.values()].filter(({ run }) => lapsed.has(run)).map(({ worker }) => worker);
    const busy = new Set([...takes.values(), ...free].map(({ worker }) => worker));
    for (const [name, { heard, isGone }] of workers) if (!isGone && !busy.has(name) && now - heard > lease) silent.push(name);
    for (const name of silent) lost(name, `hasn't been heard from for ${lease / 1000} seconds`);
  });

  const stateOf = (name: string, { isGone, why, since }: Standing): WorkerState => {
    const take = [...takes.values()].find(({ worker }) => worker === name);
    if (take !== undefined) return { name, state: "busy", why: null, since: take.since, checkout: runs.get(take.run)!.checkout };
    return { name, state: isGone || why !== null ? "unreachable" : "idle", why, since, checkout: null };
  };

  return {
    handIn: async (request, to, query) => {
      const [agent, checkout] = [query.get("queue"), query.get("checkout")];
      if (agent === null || checkout === null) return refuse(to, 400);
      const files = Buffer.concat((await request.toArray()) as Buffer[]);
      if (to.destroyed || closed) return void to.destroy();
      const id = queue.add(agent);
      runs.set(id, { checkout, files, to, notBy: new Set(), place: null });
      to.on("close", () => {
        if (!runs.has(id)) return;
        cancel(id);
        tellPlaces();
      });
      to.writeHead(200);
      settle();
      if (runs.has(id) && isWaiting(id)) to.write(asText({ waiting: true }));
    },
    giveWork: (to, query) => {
      const [name, id, version] = ["worker", "id", "version"].map((part) => query.get(part));
      if (!name || !id || (name !== OWN && !isName(name))) return refuse(to, 400);
      if (closed) return refuse(to, 204);
      const before = workers.get(name);
      if (before !== undefined && !before.isGone && before.id !== id) {
        const why = "another worker has this name. Give one of them another, after the address.";
        refuseOnce(name, why);
        return refuse(to, 409, why);
      }
      const why = version === String(PROTOCOL) ? query.get("unable") : NO_MATCH;
      dismiss(name); // It asks anew, so its connection for an earlier request has broken.
      takeBack(name, `The connection to the worker on ${name} broke`);
      note(name, id, why);
      if (version !== String(PROTOCOL)) refuse(to, 409, NO_MATCH);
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
    takeOutput: async (request, to, number) => {
      const take = takes.get(number);
      if (take === undefined) return refuse(to, 410);
      const { run: id, worker } = take;
      const run = runs.get(id)!;
      take.stop = () => refuse(to, 410);
      try {
        for await (const line of linesFrom(request)) {
          if (!takes.has(number)) return; // The worker has been told.
          if ("code" in line) end(id, line.code === 0 ? "passed" : "failed", line);
          else if ("failed" in line) end(id, "failed", line);
          else if ("unstarted" in line) {
            run.notBy.add(worker);
            drop(number);
            says(`${worker}: couldn't start a run: ${line.unstarted}`);
            queue.putBack(id);
            giveUp();
            if (runs.has(id)) run.to.write(asText({ back: `The tests couldn't be run on ${worker}, so the run goes back in the queue.` }));
            settle();
          } else if (!run.to.write(asText(line))) await drained(run.to); // Whoever reads it is slower than the tests.
        }
      } catch (error) {
        if (request.complete) throw error;
      }
      if (takes.has(number)) broke(worker);
      else if (!to.writableEnded) refuse(to, 204);
    },
    heartbeat: (to, number) => {
      const take = takes.get(number);
      if (take === undefined) return refuse(to, 410);
      queue.renew(take.run, Date.now() + lease);
      workers.get(take.worker)!.heard = Date.now();
      refuse(to, 204);
    },
    leave: (to, query) => {
      const name = query.get("worker") ?? "";
      if (workers.get(name)?.id === query.get("id") && !closed) {
        workers.delete(name);
        says(`${name}: was stopped.`);
        dismiss(name);
        takeBack(name, `The worker on ${name} was stopped`);
        settle();
      }
      refuse(to, 204);
    },
    tellState: (to) => {
      const state: State = { workers: [...workers].map(([name, standing]) => stateOf(name, standing)), waiting: queue.order().map((id) => runs.get(id)!.checkout) };
      to.writeHead(200, { "content-type": "application/json", connection: "close" }).end(JSON.stringify(state));
    },
    refused: (name, hasToken) => {
      if (isName(name)) refuseOnce(name, hasToken ? "its token isn't this dispatcher's." : "it has no token.");
    },
    lost: (how) => lost(OWN, how),
    endLong: () => {
      for (const id of queue.runningSince(Date.now() - LIMIT)) {
        const run = runs.get(id);
        if (run === undefined) continue;
        const [, take] = takeOf(id) ?? [];
        run.to.write(asText({ err: Buffer.from(TIMED_OUT).toString("base64") }));
        end(id, "timed out", { code: 1 }); // And not why it failed, or hive test would take it for a run that has no result to log.
        take?.stop();
      }
    },
    close: () => {
      if (closed) return;
      closed = true;
      stopTicking();
      for (const id of [...runs.keys()]) cancel(id);
      for (const { worker } of [...free]) dismiss(worker);
    },
  };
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
    worker = spawn(process.execPath, [OWN_WORKER], { stdio: ["ignore", "inherit", "inherit", "ipc"], detached: true });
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
