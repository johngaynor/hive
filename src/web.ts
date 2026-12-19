// hive web: serves one page that shows how hive stands on this computer, for a
// phone. It only shows things, so no request to it changes anything.
//
// It listens on this computer alone, and whatever puts it on a network, such as
// tailscale serve, decides who sees it. A site that a browser here has open could
// still have a name of its own lead to 127.0.0.1, so a request under any name but
// the few that are known gets nothing.
//
// The readings come from what the Herdr panel runs too, in herdr/mods/hive: cards.ts,
// tests.ts, reading.ts and macs.ts, as a process of its own for each. So one that
// fails or hangs spoils no other. No answer waits for macs.ts, since a worker can
// be slow. shows.ts makes of them what the page shows.
//
// It reads the machines about every 5 seconds from its start, also while no page
// is open, and keeps the last readings of each, as the panel does in cells.js, so
// that a page has a full chart of each as it opens. Only a reading that ends adds
// to them, and never a page that asks.

import { execFile } from "node:child_process";
import { once } from "node:events";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { homedir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type { Card, Dispatcher, Watch, cardsOf } from "../herdr/mods/hive/cards.ts";
import type { workerReadings } from "../herdr/mods/hive/macs.ts";
import type { Reading as Load } from "../herdr/mods/hive/reading.ts";
import type { Line, Row } from "../herdr/mods/hive/tests.ts";
import { AlreadyRuns } from "./dispatcher.ts";
import { HiveError } from "./error.ts";
import { HOST, ownNameOrOwn } from "./reach.ts";
import { showsOf } from "./shows.ts";
import { hiveFolder } from "./files.ts";
import { heldSince, lock } from "./lock.ts";

/** The port when HIVE_WEB_PORT names none, which is the one after the dispatcher's. */
export const WEB_PORT = 4484;

const SCRIPTS = path.join(import.meta.dirname, "../herdr/mods/hive");

/** How long a reading is kept for whoever asks next, in milliseconds. */
const KEEP = 3000;

/** How long the readings of the machines are kept, in milliseconds, which is as often as the panel reads the workers. A chart has a bar for each. */
const MACHINES_KEEP = 5000;

/** How often hive web sees whether the machines are due to be read, in milliseconds. A reading takes a second or more, and the next is due only `MACHINES_KEEP` after it ended. */
const TICK = 1000;

/** How many readings are kept of each machine, as in the panel's cells.js. */
export const KEPT = 80;

/** How long a reading can take, in milliseconds. The page waits longer than that, so that one that hangs leaves it the others. */
const LIMIT = 10_000;

/** How old the workers' readings can be and still be given, in milliseconds. They are that old when no page was open for a while. */
const WORKERS_MOST = 60_000;

/** How long the workers' readings can take, in milliseconds, which is more than macs.ts gives the dispatcher and then SSH. */
const WORKERS_LIMIT = 40_000;

/** The most that a reading can print, in bytes. It has all that each card's last step said. */
const MOST = 64 * 1024 * 1024;

/** The Hosts that a request can be for: this computer's own, and those that tailscale serve has, each with a port or none. */
const HOSTS = /^(?:127\.0\.0\.1|localhost|(?:[a-z\d-]+\.)+ts\.net)(?::\d+)?$/i;

/** What every answer with something in it says: that no browser is to keep it, and that the page may load and ask nothing but hive web. */
const HEADERS = {
  "cache-control": "no-store",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "content-security-policy": "default-src 'none'; script-src 'self'; connect-src 'self'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
};

/** Why a reading couldn't be taken. */
interface Problem {
  problem: string;
}

/** How busy this computer is, by the name that the user gave it. */
type Here = { name: string } & ({ reading: Load } | Problem);

/** A worker's machine, whose reading is null when it can't be reached or doesn't say how busy it is. */
type Worker = Awaited<ReturnType<typeof workerReadings>>[number];

/** The machines of the dispatcher's workers, and when they were read. With no dispatcher there are none. */
export type Workers = { at: number; machines: Worker[] } | Problem;

/** The readings kept of a machine, the oldest first. */
type History = { history: Load[] };

/** One thing that the page shows, which stands by itself. Each time is in milliseconds since 1970. */
export type Reading =
  /** Since when this computer's dispatcher runs, or null when none does. */
  | ({ kind: "dispatcher" } & ({ running: number | null } | Problem))
  /** How busy each machine is, with the readings kept of it. `workers` is null while they are still being read. */
  | { kind: "machines"; here: Here & History; workers: ({ at: number; machines: (Worker & History)[] } | Problem) | null }
  /** How many runs of the tests wait, and each machine that runs them. With no dispatcher, that is this computer alone. */
  | ({ kind: "tests" } & ((Omit<Line, "rows"> & { rows: Omit<Row, "id">[] }) | Problem))
  /** A repo by its main folder, since when its watch runs, or null when none does, how many of its cards run, and its cards, those that need the human first. */
  | ({ kind: "repo"; name: string; folder: string } & ({ watch: number | null; working: number; cards: Pick<Card, "id" | "title" | "status" | "text" | "since" | "link" | "issue">[] } | Problem));

/** What each script prints, as far as it is used here. */
interface Printed {
  "cards.ts": Omit<ReturnType<typeof cardsOf>, "watch"> & { watch: Watch | null; dispatcher: Dispatcher | Problem };
  "tests.ts": Line | Problem;
  "reading.ts": Load;
  "macs.ts": Worker[];
}

/** Serves the page of these repos, each given by its main folder, until `stop`. `listening` is told the port, which is another one when `port` is 0. */
export async function serveWeb(port: number, repos: string[], listening: (port: number) => void, stop: AbortSignal): Promise<void> {
  const dispatcher = keeping(() => readDispatcher(stop), KEEP);
  // What is kept of each machine grows as a reading ends, and not as a page asks.
  let ownHistory: Load[] = [];
  let workersHistory = new Map<string, Load[]>();
  const here = keeping(async () => {
    const own = await readHere(stop);
    ownHistory = withReading(ownHistory, "reading" in own ? own.reading : null);
    return own;
  }, MACHINES_KEEP);
  const workers = latest(async () => {
    const read = await readWorkers(stop);
    workersHistory = keptReadings(workersHistory, read);
    return read;
  }, MACHINES_KEEP, WORKERS_MOST);
  const machines = async (): Promise<Reading> => {
    const [own, dispatching] = await Promise.all([here(), dispatcher()]);
    const alone = "running" in dispatching && dispatching.running === null;
    const others = alone ? { at: Date.now(), machines: [] } : workers();
    return {
      kind: "machines",
      here: { ...own, history: [...ownHistory] },
      workers: others === null || "problem" in others ? others : { ...others, machines: others.machines.map((machine) => ({ ...machine, history: [...(workersHistory.get(machine.name) ?? [])] })) },
    };
  };
  const readings = [dispatcher, machines, keeping(() => readTests(stop), KEEP), ...repos.map((repo) => keeping(() => readRepo(repo, stop), KEEP))];
  const file = (name: string) => readFileSync(path.join(import.meta.dirname, name));
  const [page, script] = [file("page.html"), file("page.js")];
  /** What each path gives, as its type and how to get it. */
  const routes: Record<string, [type: string, body: () => Buffer | Promise<string>]> = {
    "/": ["text/html", () => page],
    "/page.js": ["text/javascript", () => script],
    "/page.json": ["application/json", async () => JSON.stringify(showsOf(await Promise.all(readings.map((read) => read())), Date.now()))],
  };
  const server = createServer(async (request, to) => {
    to.on("error", () => {}); // Whoever asked has gone.
    const refused = refusal(request);
    if (refused !== null) return refuse(to, ...refused);
    const [pathname] = request.url!.split("?") as [string];
    if (!Object.hasOwn(routes, pathname)) return refuse(to, 404);
    const [type, body] = routes[pathname]!;
    const text = await body();
    to.writeHead(200, { ...HEADERS, "content-type": `${type}; charset=utf-8` }).end(text);
  });
  server.listen(port, HOST);
  try {
    await once(server, "listening");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EADDRINUSE") throw error;
    if (webOf(port) !== null) throw new AlreadyRuns(`A hive web is running already on port ${port} of this computer. To run it here instead, stop that one first, or set HIVE_WEB_PORT to another port.`);
    throw new HiveError(`hive web can't listen on port ${port}, since something else does. Set HIVE_WEB_PORT to another port.`);
  }
  const own = (server.address() as AddressInfo).port;
  let free: (() => void) | null = null;
  let ticks: NodeJS.Timeout | undefined;
  try {
    hiveFolder();
    free = lock(lockOf(own), SERVING); // It only says whose the port is, since no two can listen on it.
    listening(own);
    // The machines are read whether or not a page is open. Each reading says itself when the next is due.
    const tick = () => {
      if (stop.aborted) return;
      here().catch(() => {});
      workers();
    };
    tick();
    ticks = setInterval(tick, TICK);
    if (!stop.aborted) await once(stop, "abort");
  } finally {
    clearInterval(ticks);
    free?.(); // While the port is still its own, or this could be the lock of the next one.
    server.close();
    server.closeAllConnections();
  }
}

/** The file that names the process of the hive web on that port. */
const lockOf = (port: number) => path.join(homedir(), ".hive", `web-${port}.lock`);

/** What is so while that lock is held. */
const SERVING = "a hive web is running on this port";

/** The process of the hive web that serves on that port of this computer, and since when, or null when none does. */
export function webOf(port: number): { pid: number; since: Date } | null {
  return heldSince(lockOf(port), SERVING);
}

/** The hive web that runs on this computer, by its port and its process, and since when, or null when none does. With more than one, it is the one on the port of HIVE_WEB_PORT, or else on the usual one, or else the one that started last. */
export function runningWeb(): { port: number; pid: number; since: Date } | null {
  const folder = path.dirname(lockOf(WEB_PORT));
  const ports = existsSync(folder) ? readdirSync(folder).flatMap((name) => /^web-(\d+)\.lock$/.exec(name)?.[1] ?? []).map(Number) : [];
  const running = ports.flatMap((port) => {
    const web = webOf(port);
    return web === null ? [] : [{ port, ...web }];
  }).sort((a, b) => b.since.getTime() - a.since.getTime());
  const on = (wanted: number) => running.find(({ port }) => port === wanted);
  const found = on(Number(process.env.HIVE_WEB_PORT)) ?? on(WEB_PORT) ?? running[0];
  return found ?? null;
}

/** The status that the request is refused with, and its headers, or null when it may have an answer. */
function refusal({ method, headers }: IncomingMessage): [status: number, headers?: Record<string, string>] | null {
  if (!HOSTS.test(headers.host ?? "")) return [403];
  return method === "GET" ? null : [405, { allow: "GET" }];
}

function refuse(to: ServerResponse, status: number, headers: Record<string, string> = {}): void {
  to.writeHead(status, { connection: "close", ...headers }).end();
}

/** Takes a reading only when the last one is older than `keep` milliseconds. Whoever asks while one is under way gets that one. */
export function keeping<T>(take: () => Promise<T>, keep: number): () => Promise<T> {
  let last: Promise<T> | undefined;
  let until = 0;
  return () => {
    if (last !== undefined && performance.now() < until) return last;
    until = Infinity;
    return (last = take().finally(() => (until = performance.now() + keep)));
  };
}

/**
 * Gives what `take` last gave, and has no one wait for it: it is null before
 * there is any, and once that is `most` milliseconds old. Whoever asks has the next
 * one taken when the last is older than `keep`. `take` is never to throw.
 */
export function latest<T>(take: () => Promise<T>, keep: number, most: number): () => T | null {
  let last: { taken: T; at: number } | null = null;
  let taking = false;
  return () => {
    const age = last === null ? Infinity : performance.now() - last.at;
    if (!taking && age >= keep) {
      taking = true;
      void take().then((taken) => {
        last = { taken, at: performance.now() };
        taking = false;
      });
    }
    return last === null || age >= most ? null : last.taken;
  };
}

/** The readings kept of a machine once it gave this one, the oldest first. A machine that gave none keeps what it had. */
export function withReading(history: Load[], reading: Load | null): Load[] {
  return reading === null ? history : [...history, reading].slice(-KEPT);
}

/**
 * What is kept of the readings of each worker's machine, by its name, once the
 * workers were read, as `keepReadings` in the panel's cells.js has it. A machine
 * that is no longer there is gone, with its readings. When the workers couldn't
 * be read at all, each keeps what it had, for the next time.
 */
export function keptReadings(before: Map<string, Load[]>, workers: Workers): Map<string, Load[]> {
  if ("problem" in workers) return before;
  return new Map(workers.machines.map(({ name, reading }) => [name, withReading(before.get(name) ?? [], reading)]));
}

/** How busy this computer is. */
async function readHere(stop: AbortSignal): Promise<Here> {
  const name = ownNameOrOwn();
  try {
    return { name, reading: await read("reading.ts", [], stop) };
  } catch (error) {
    return { name, problem: (error as Error).message };
  }
}

/** How busy the machine of each of the dispatcher's workers is. */
async function readWorkers(stop: AbortSignal): Promise<Workers> {
  try {
    const machines = await read("macs.ts", [], stop, WORKERS_LIMIT);
    return { at: Date.now(), machines };
  } catch (error) {
    return { problem: (error as Error).message };
  }
}

async function readDispatcher(stop: AbortSignal): Promise<Reading> {
  const kind = "dispatcher";
  try {
    const { dispatcher } = await read("cards.ts", [], stop);
    return "problem" in dispatcher ? { kind, problem: dispatcher.problem } : { kind, running: dispatcher.running?.since ?? null };
  } catch (error) {
    return { kind, problem: (error as Error).message };
  }
}

async function readTests(stop: AbortSignal): Promise<Reading> {
  const kind = "tests";
  try {
    const line = await read("tests.ts", [], stop);
    if ("problem" in line) return { kind, problem: line.problem };
    const { waiting, rows, dispatcher } = line;
    return { kind, waiting, rows: rows.map(({ name, state, text, more, since, tests }) => ({ name, state, text, more, since, tests })), dispatcher };
  } catch (error) {
    return { kind, problem: (error as Error).message };
  }
}

async function readRepo(folder: string, stop: AbortSignal): Promise<Reading> {
  const own = { kind: "repo", name: path.basename(folder), folder } as const;
  try {
    const { repo, watch, cards } = await read("cards.ts", [folder], stop);
    if (repo !== folder) return { ...own, problem: "it is no git checkout any more" };
    return {
      ...own,
      watch: watch?.running?.since ?? null,
      working: cards.filter(({ status }) => status === "Working").length,
      cards: cards.map(({ id, title, status, text, since, link, issue }) => ({ id, title, status, text, since, link, issue })),
    };
  } catch (error) {
    return { ...own, problem: (error as Error).message };
  }
}

/** What the script prints when it is given these folders, which has `limit` milliseconds. It throws with why when it fails. */
async function read<Script extends keyof Printed>(script: Script, folders: string[], signal: AbortSignal, limit = LIMIT): Promise<Printed[Script]> {
  try {
    const { stdout } = await promisify(execFile)(process.execPath, [path.join(SCRIPTS, script), ...folders], { maxBuffer: MOST, timeout: limit, killSignal: "SIGKILL", signal });
    return JSON.parse(stdout) as Printed[Script];
  } catch (error) {
    const { killed, stderr, message } = error as Error & { killed?: boolean; stderr?: string };
    if (killed) throw new Error(`it took longer than ${limit / 1000} seconds`);
    const said = /^\w*Error(?: \[\w+\])?: (.+)$/m.exec(stderr ?? "")?.[1]; // Node prints the line of code that threw before it.
    throw new Error(said ?? message.split("\n")[0]);
  }
}
