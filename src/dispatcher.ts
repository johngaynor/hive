// The dispatcher: takes the runs that hive test hands in, has their queues take
// turns, and gives each run to the worker once that is free. It listens on this
// computer only, and starts the one worker itself.
//
// A run is wanted for as long as its hive test keeps its request open. So
// nothing has to tell of one that was stopped or killed.

import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { once } from "node:events";
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { HiveError } from "./error.ts";
import { openQueue } from "./queue.ts";
import type { End, Queue } from "./queue.ts";
import { DISPATCHING, HOST, asText, dispatcherFile, linesFrom } from "./reach.ts";
import type { Line } from "./reach.ts";
import { lock, save } from "./store.ts";
import { TRACKERS } from "./trackers/index.ts";

const WORKER = path.join(import.meta.dirname, "worker.ts");

/** The port when HIVE_DISPATCHER_PORT names none, which is hive on the keys of a phone. */
const PORT = 4483;

/** How long a worker's request for a run is held open while none waits, in milliseconds. */
const HOLD = 25_000;

/** How long until another worker starts when one has died, in milliseconds. */
const START_AGAIN = 1000;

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
  /** A worker died, and another one is started. */
  lost?: (why: string) => void;
}

/** A run that waits or runs. */
interface Run {
  checkout: string;
  /** The checkout as it stood, as a gzipped tar, until a worker has it. */
  files: Buffer | null;
  /** The hive test that waits for it. */
  to: ServerResponse;
  /** The worker that has it. */
  worker: string | null;
  /** Tells that worker that no one wants the run any more. */
  stop: () => void;
}

/** The port that HIVE_DISPATCHER_PORT names, where 0 is any that is free. */
export function portIn(env: NodeJS.ProcessEnv): number {
  const { HIVE_DISPATCHER_PORT: said = String(PORT) } = env;
  const port = /^\d+$/.test(said) ? Number(said) : Infinity;
  if (port > 65535) throw new HiveError(`HIVE_DISPATCHER_PORT is to be a port, from 0 to 65535, and not ${said || "empty"}.`);
  return port;
}

/** Runs the dispatcher of this computer until `stop`, and then until its worker has stopped the tests. A request for a run is held for `hold` milliseconds. */
export async function dispatch(port: number, on: Told, stop: AbortSignal, hold = HOLD): Promise<void> {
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
      const desk = openDesk(queue, hold);
      const server = serve(token, desk);
      await listen(server, port);
      const own = (server.address() as AddressInfo).port;
      save(isAt, String(own));
      const workers = keepWorker(desk.lost, on);
      looking = setInterval(desk.endLong, LOOK);
      on.listening?.(own);
      if (!stop.aborted) await once(stop, "abort");
      rmSync(isAt, { force: true });
      server.close();
      desk.close();
      await workers.stop();
      server.closeAllConnections();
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
  return readFileSync(file, "utf8");
}

async function listen(server: Server, port: number): Promise<void> {
  server.listen(port, HOST);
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
  giveWork: (to: ServerResponse, query: URLSearchParams) => void;
  takeOutput: (request: IncomingMessage, to: ServerResponse, id: number, query: URLSearchParams) => Promise<void>;
  /** The worker has died, and so its run has failed, if it had one. */
  lost: (worker: string, why: string) => void;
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
    if (!isKnown(request)) return refuse(to, 401); // Before anything else of the request counts.
    const { pathname, searchParams } = new URL(request.url!, `http://${HOST}`);
    const route = `${request.method} ${pathname}`;
    const [, id] = /^POST \/runs\/(\d+)\/output$/.exec(route) ?? [];
    if (route === "POST /runs") await desk.handIn(request, to, searchParams);
    else if (route === "GET /work") desk.giveWork(to, searchParams);
    else if (id !== undefined) await desk.takeOutput(request, to, Number(id), searchParams);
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

function refuse(to: ServerResponse, status: number): void {
  to.writeHead(status, { connection: "close" }).end();
}

function openDesk(queue: Queue, hold: number): Desk {
  const runs = new Map<number, Run>();
  /** The requests for work that are held open, the oldest first. */
  let free: { worker: string; to: ServerResponse; done: () => void }[] = [];
  let closed = false;

  const end = (id: number, how: End, last?: Line) => {
    const { to } = runs.get(id)!;
    runs.delete(id);
    queue.end(id, how);
    if (last === undefined) to.destroy();
    else to.end(asText(last));
  };
  const cancel = (id: number) => {
    const run = runs.get(id)!;
    end(id, "cancelled");
    run.stop();
  };
  /** Gives out runs for as long as one waits and a worker is free. */
  const giveOut = () => {
    for (let first = free[0]; first !== undefined; first = free[0]) {
      const id = queue.next(first.worker);
      if (id === null) return;
      const run = runs.get(id)!;
      first.done();
      first.to.writeHead(200, { "x-run": id, "x-checkout": encodeURIComponent(run.checkout) }).end(run.files);
      Object.assign(run, { worker: first.worker, files: null });
      run.to.write(asText({ running: true }));
    }
  };

  return {
    handIn: async (request, to, query) => {
      const [agent, checkout] = [query.get("queue"), query.get("checkout")];
      if (agent === null || checkout === null) return refuse(to, 400);
      const files = Buffer.concat((await request.toArray()) as Buffer[]);
      if (to.destroyed || closed) return void to.destroy();
      const id = queue.add(agent);
      const run: Run = { checkout, files, to, worker: null, stop: () => {} };
      runs.set(id, run);
      to.on("close", () => {
        if (runs.has(id)) cancel(id);
      });
      to.writeHead(200);
      giveOut();
      if (run.worker === null) to.write(asText({ waiting: true }));
    },
    giveWork: (to, query) => {
      const worker = query.get("worker");
      if (worker === null) return refuse(to, 400);
      if (closed) return refuse(to, 204);
      const done = () => {
        clearTimeout(timer);
        free = free.filter((other) => other.to !== to);
      };
      const timer = setTimeout(() => {
        done();
        refuse(to, 204);
      }, hold);
      to.on("close", done);
      free.push({ worker, to, done });
      giveOut();
    },
    takeOutput: async (request, to, id, query) => {
      const run = runs.get(id);
      if (run === undefined || run.worker !== query.get("worker")) return refuse(to, 410);
      run.stop = () => refuse(to, 410);
      for await (const line of linesFrom(request)) {
        if (!runs.has(id)) return;
        if ("code" in line) end(id, line.code === 0 ? "passed" : "failed", line);
        else if ("failed" in line) end(id, "failed", line);
        else if (!run.to.write(asText(line))) await drained(run.to); // Whoever reads it is slower than the tests.
      }
      if (!to.writableEnded) refuse(to, 204);
    },
    lost: (worker, why) => {
      for (const one of free.filter((other) => other.worker === worker)) {
        one.done();
        one.to.destroy();
      }
      for (const [id, run] of runs) if (run.worker === worker) end(id, "failed", { failed: why });
    },
    endLong: () => {
      for (const id of queue.runningSince(Date.now() - LIMIT)) {
        const run = runs.get(id)!;
        run.to.write(asText({ err: Buffer.from(TIMED_OUT).toString("base64") }));
        end(id, "timed out", { code: 1 }); // And not why it failed, or hive test would take it for a run that has no result to log.
        run.stop();
      }
    },
    close: () => {
      closed = true;
      for (const id of [...runs.keys()]) cancel(id);
      for (const { done, to } of free) {
        done();
        refuse(to, 204);
      }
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

/** Keeps a worker running beside this process, and calls `lost` when one has died. */
function keepWorker(lost: Desk["lost"], on: Told): { stop: () => Promise<void> } {
  const env = { ...process.env };
  // The tests of a card get the worker's environment, and no agent is to have these.
  for (const key of TRACKERS.flatMap(({ keys }) => keys)) delete env[key];
  let worker: ChildProcess;
  let again: NodeJS.Timeout | undefined;
  let stopping = false;
  const start = () => {
    // Detached, so that Ctrl-C doesn't reach it, nor the tests before it has told them. It ends when this process does.
    worker = spawn(process.execPath, [WORKER], { env, stdio: ["ignore", "inherit", "inherit", "ipc"], detached: true });
    const own = String(worker.pid);
    worker.on("exit", (code, signal) => {
      if (stopping) return;
      const why = `The worker that ran the tests has died: ${signal === null ? `it exited with ${code}` : `${signal} ended it`}.`;
      lost(own, why);
      on.lost?.(why);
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
