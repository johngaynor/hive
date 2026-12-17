// A worker, on the dispatcher's own computer or on another one: asks the
// dispatcher for a run of the tests, runs that with worker.sh, sends back what it
// prints and how it ended, and asks again.
//
// It has a run for as long as the dispatcher hears from it, and so sends a
// heartbeat while it has one. When the dispatcher can't be reached, that may only
// be starting again. So the tests go on, the worker keeps what they print, and it
// stops them once the dispatcher says that the run is no longer its own.

import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import type { ClientRequest, IncomingMessage } from "node:http";
import { setTimeout as wait } from "node:timers/promises";
import { promisify } from "node:util";
import { saidBy } from "./error.ts";
import { everyTick } from "./lease.ts";
import { AREAS, LIMIT, MOST_WAITING, NOT_RUN, OWN, PROTOCOL, areasIn, asText, ask, shownName } from "./reach.ts";
import type { Dispatcher, Line } from "./reach.ts";
import { noting, scriptText } from "./tests.ts";
import { TRACKERS } from "./trackers/index.ts";

/** How long worker.sh has to say whether this machine can take a run, in milliseconds. It is never a limit on a run. */
const CHECK_LIMIT = 30_000;

/** How long the output of a run can be silent once the run has ended, in milliseconds, before the worker goes on without its end. */
const SILENT = 2000;

/** How long until a worker that can't do runs, or can't reach the dispatcher, tries again, in milliseconds. */
const AGAIN = 5000;

/** How long until a worker that has a run tries again to reach the dispatcher, in milliseconds. It is to be well within the lease. */
const RETRY = 1000;

/** How long the dispatcher has to answer, in milliseconds: a request that it answers at once, and one for a run, which it holds for 25 seconds. */
const ANSWERS = 10_000;
const HOLDS = 40_000;

/** How long a worker that is stopped tries to tell the dispatcher, in milliseconds. */
const LEAVES = 2000;

/** How much of what the script says is kept, in characters, to say why a run couldn't start. */
const KEPT = 2000;

export interface Worker {
  /** What the dispatcher and hive test call its machine. */
  name: string;
  /** How to reach the dispatcher now. It can throw. */
  reach: () => Dispatcher;
  /** Told how the worker stands, each time that changes. */
  say: (text: string) => void;
  stop: AbortSignal;
}

/**
 * Keeps this Mac from falling asleep by idling until this process has ended,
 * also when it is killed. It is for hive worker only, and so not in work, which
 * the dispatcher's own computer has too. That one is kept awake by worker.sh,
 * for as long as a run goes on.
 */
export function keepAwake(): void {
  spawn("caffeinate", ["-i", "-w", String(process.pid)], { stdio: "ignore" }).on("error", () => {}); // Only a Mac has it.
}

/** Does one run after another until `stop`, and then until the tests have stopped. Its run goes back in the queue then. */
export async function work({ name, reach, say, stop }: Worker): Promise<void> {
  if (stop.aborted) return;
  const self = { worker: name, id: randomUUID(), version: String(PROTOCOL) };
  /** Lets go of the run that it has or asks for. */
  let drop = () => {};
  // The dispatcher is told first, so that it knows why the connection closes.
  const left = once(stop, "abort").then(async () => {
    try {
      const request = ask(reach(), "POST", "/leave", self, AbortSignal.timeout(LEAVES));
      request.end();
      (await answerTo(request)).resume();
    } catch {
      // It can't be reached, and sees that this worker is gone.
    }
    drop();
  });

  let said = "";
  const tell = (text: string) => {
    if (text !== said) say(text);
    said = text;
  };
  /** Tells the dispatcher how this worker stands, and gives back why that refuses it, or null. */
  const greet = async (unable: string | null) => {
    const request = ask(reach(), "GET", "/work", { ...self, ...(unable === null ? {} : { unable }) }, AbortSignal.any([stop, AbortSignal.timeout(ANSWERS)]));
    request.end();
    return refusal(await answerTo(request));
  };
  /** Asks for a run and does it. Gives back whether all went well, so that it can ask again at once. */
  const takeRun = async () => {
    const held = new AbortController();
    drop = () => held.abort();
    const limit = setTimeout(drop, HOLDS);
    let letGo = () => {};
    try {
      const request = ask(reach(), "GET", "/work", { ...self, ready: "yes" }, held.signal);
      request.end();
      const answer = await answerTo(request);
      clearTimeout(limit);
      const { "x-take": take, "x-lease": lease, "x-checkout": checkout, [AREAS]: areas = "" } = answer.headers as Record<string, string | undefined>;
      if (take === undefined) return (await refusal(answer)) === null;
      const toTell = openToTell(reach, take, held);
      const onReach = (why: string | null) => tell(why === null ? "The dispatcher is there again." : `The dispatcher can't be reached: ${why}\nThe tests go on, and what they print is kept until it is there again.`);
      letGo = keepLease({ reach, take, lease: Number(lease), toTell, lost: drop, onReach }); // From now on, since a large checkout can take longer than the lease to get here.
      const files = Buffer.concat((await answer.toArray()) as Buffer[]);
      if (stop.aborted) return true; // The run has gone back.
      const run = () => runTests({ name, files, areas: areasIn(decodeURIComponent(areas)), toTell, held, stop });
      const why = await (name === OWN ? noting(decodeURIComponent(checkout!), run) : run());
      if (why !== null) say(`A run couldn't start here: ${why}`);
      return why === null;
    } finally {
      clearTimeout(limit);
      letGo();
    }
  };

  // Once it is stopped, the dispatcher hears nothing more from it, or would take it for a worker that is there.
  for (let isFine = false; !stop.aborted; ) {
    const why: string[] = [];
    try {
      if (!isFine) {
        const unable = await whyUnable(name, stop);
        if (stop.aborted) break;
        if (unable !== null) why.push(`This machine can't run the tests: ${unable}`);
        const refused = await greet(unable);
        if (stop.aborted) break;
        if (refused !== null) why.push(refused);
      }
      if (why.length === 0) {
        if (!isFine) tell(`Taking runs of the tests, as ${name}. Stop it with Ctrl-C, which stops its tests too, and gives its run back.`);
        isFine = await takeRun();
        continue;
      }
    } catch (error) {
      why.push(`The dispatcher can't be reached: ${whyUnreached(error)}`);
    }
    isFine = false;
    if (stop.aborted) break;
    tell(`${why.join("\n")}\nTrying again until it works.`);
    await wait(AGAIN, undefined, { signal: stop }).catch(() => {});
  }
  await left;
}

function whyUnreached(error: unknown): string {
  const { name: kind, message, code } = error as NodeJS.ErrnoException;
  const gaveUp = kind === "AbortError" || kind === "TimeoutError" || code === "ABORT_ERR";
  return gaveUp ? "it doesn't answer" : message || String(code);
}

async function answerTo(request: ClientRequest): Promise<IncomingMessage> {
  const [answer] = (await once(request, "response")) as [IncomingMessage];
  return answer;
}

/** Why the dispatcher refuses this worker, or null when it doesn't. */
async function refusal(answer: IncomingMessage): Promise<string | null> {
  const said = Buffer.concat((await answer.toArray()) as Buffer[]).toString();
  if (answer.statusCode === 204) return null;
  if (answer.statusCode === 401) return "The dispatcher refuses this machine, whose token in ~/.hive/dispatcher/token is missing or wrong. Copy that file from the dispatcher's computer.";
  if (answer.statusCode === 409) return `The dispatcher refuses this machine: ${said}`;
  return `What answers there isn't a dispatcher that this hive knows. It answered with ${answer.statusCode}.`;
}

/** Why this machine can't run any tests, or null when it can. What it gives says nothing once `stop` has ended it. */
async function whyUnable(name: string, stop: AbortSignal): Promise<string | null> {
  const shown = shownName(name); // Read once, since whyNot looks for the one that the script has.
  try {
    await promisify(execFile)("bash", ["-c", runScript(), "hive", shown, "check"], { timeout: CHECK_LIMIT, env: environment(), signal: stop });
    return null;
  } catch (error) {
    return whyNot(error, shown);
  }
}

/** Why this machine, which the script was told is called `name`, can't take any run, from how worker.sh failed. */
function whyNot(error: unknown, name: string): string {
  if ((error as { killed?: boolean }).killed) return `it gave no answer in ${CHECK_LIMIT / 1000} seconds`;
  // What the script says starts with the machine's name. When it couldn't run at all, why comes last.
  const said = saidBy(error).split("\n");
  return said.find((line) => line.startsWith(`${name}: `))?.slice(`${name}: `.length) ?? said.at(-1)!;
}

/** The text of worker.sh, with the functions it uses. */
function runScript(): string {
  return scriptText("overdue.sh") + scriptText("worker.sh");
}

/** What the tests get of this process's environment. They are an agent's, and no agent is to have the keys of the trackers. */
function environment(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  for (const key of TRACKERS.flatMap(({ keys }) => keys)) delete env[key];
  return env;
}

interface Lease {
  reach: Worker["reach"];
  take: string;
  /** How long the dispatcher waits for a heartbeat, in milliseconds. */
  lease: number;
  toTell: ToTell;
  /** Called when the dispatcher says that this worker no longer has the run. */
  lost: () => void;
  /** Called with why the dispatcher can't be reached, and with null once it can be again. */
  onReach: (why: string | null) => void;
}

/** Sends heartbeats for the run until the function it gives back is called. */
function keepLease({ reach, take, lease, toTell, lost, onReach }: Lease): () => void {
  let asked = Date.now();
  let isAsking = false;
  let isReached = true;
  let isDone = false;
  const note = (why: string | null) => {
    if (isDone || isReached === (why === null)) return;
    isReached = why === null;
    onReach(why);
  };
  const stopTicking = everyTick(lease, (slept) => {
    const now = Date.now();
    if (isAsking || (!slept && now - asked < Math.min(lease / 3, isReached ? Infinity : RETRY))) return;
    asked = now;
    try {
      const request = ask(reach(), "POST", `/takes/${take}/heartbeat`, toTell.isOver() ? { over: "yes" } : {}, AbortSignal.timeout(lease / 3));
      isAsking = true;
      request.on("close", () => (isAsking = false));
      request.on("error", (error) => note(whyUnreached(error)));
      request.on("response", (answer) => {
        answer.on("error", () => {}).resume();
        if (answer.statusCode === 410) return lost();
        if (answer.statusCode !== 204) return note(`it answers with ${answer.statusCode}`);
        note(null);
        toTell.has(Number(answer.headers["x-got"]));
      });
      request.end();
    } catch (error) {
      note(whyUnreached(error));
    }
  });
  return () => {
    isDone = true;
    stopTicking();
  };
}

/** What a worker has to tell of its run, each line of which is kept until the dispatcher is known to have it. */
interface ToTell {
  /** Begins to send it. It goes on until the worker no longer has the run, and tries again when the connection breaks. */
  open: () => void;
  add: (line: Line) => void;
  /** Adds the last line, and waits until the dispatcher has it all, or the worker no longer has the run. */
  finish: (line: Line) => Promise<void>;
  /** The last line is there. */
  isOver: () => boolean;
  /** The dispatcher has so many of the lines. */
  has: (count: number) => void;
  /** So much is kept that the tests are to wait. */
  isFull: () => boolean;
  /** Calls it each time that it may no longer be full. */
  onRoom: (call: () => void) => void;
}

function openToTell(reach: Worker["reach"], take: string, held: AbortController): ToTell {
  const { signal } = held;
  const lines: string[] = [];
  /** The number of the first one in `lines`, and of the next one to send. */
  let first = 0;
  let next = 0;
  let size = 0;
  let isOver = false;
  let output: ClientRequest | null = null;
  let isBlocked = false;
  let room = () => {};

  const send = () => {
    if (output === null) return;
    for (; !isBlocked && next < first + lines.length; next++) isBlocked = !output.write(lines[next - first]!);
    if (isOver && next === first + lines.length && !output.writableEnded) output.end();
  };
  const connect = () => {
    if (signal.aborted) return;
    const again = () => void wait(RETRY).then(connect);
    let request: ClientRequest;
    try {
      request = ask(reach(), "POST", `/takes/${take}/output`, { from: String(first), ...(isOver ? { over: "yes" } : {}) }, signal);
    } catch {
      return again(); // Such as when the dispatcher of this computer isn't there.
    }
    const isBroken = () => {
      if (output !== request) return;
      output = null;
      request.destroy();
      again();
    };
    request.on("response", (answer) => {
      answer.on("error", () => {}).resume();
      if (answer.statusCode === 204 || answer.statusCode === 410) held.abort(); // It has it all, or no one wants the run of this worker any more.
      else isBroken();
    });
    request.on("error", isBroken);
    request.on("close", isBroken);
    request.on("drain", () => {
      if (output !== request) return;
      isBlocked = false;
      send();
    });
    [output, next, isBlocked] = [request, first, false];
    request.flushHeaders(); // Or the dispatcher would only hear of it, and could only answer, once the tests print something.
    send();
  };
  const add = (line: Line) => {
    if (signal.aborted) return;
    const text = asText(line);
    lines.push(text);
    size += text.length;
    send();
  };
  return {
    open: connect,
    add,
    finish: async (line) => {
      if (signal.aborted) return;
      isOver = true;
      add(line);
      if (!signal.aborted) await once(signal, "abort");
    },
    isOver: () => isOver,
    has: (count) => {
      const gone = lines.splice(0, Math.max(0, Math.min(count, next) - first)); // Those that this connection is still to send again are counted there.
      first += gone.length;
      for (const { length } of gone) size -= length;
      if (gone.length > 0 && size <= MOST_WAITING) room();
    },
    isFull: () => size > MOST_WAITING,
    onRoom: (call) => (room = call),
  };
}

interface Work {
  name: string;
  files: Buffer;
  /** The areas of the tests to run, or none for all of them. */
  areas: string[];
  toTell: ToTell;
  /** Aborted once the worker no longer has the run. */
  held: AbortController;
  stop: AbortSignal;
}

/** Runs them to their end, or until the worker no longer has the run or is stopped. Gives back why the run couldn't start, or else null. */
async function runTests({ name, files, areas, toTell, held, stop }: Work): Promise<string | null> {
  const { signal } = held;
  toTell.open();

  const shown = shownName(name); // Read once, as in whyUnable.
  // Detached, so that Ctrl-C doesn't reach it. It would end then, as if the tests had failed.
  const script = spawn("bash", ["-c", runScript(), "hive", shown, "run", ...areas], { stdio: ["pipe", "pipe", "pipe"], detached: true, env: environment() });
  const cancel = () => script.stdin.destroy(); // The script stops the tests then, as it does when this process is killed.
  script.stdin.on("error", () => {}); // It may end without reading it all. How it ended says why.
  script.stdin.write(`${files.length}\n`);
  script.stdin.write(files);

  const printed = [script.stdout, script.stderr];
  let heard = Date.now();
  let full = false;
  let complaint = "";
  const goOn = () => {
    full = false;
    heard = Date.now();
    for (const stream of printed) stream.resume();
  };
  const pass = (line: Line) => {
    heard = Date.now();
    toTell.add(line);
    if (signal.aborted || !toTell.isFull()) return;
    full = true; // The dispatcher is slower than the tests, or hasn't been there for long.
    for (const stream of printed) stream.pause();
  };
  script.stdout.on("data", (chunk: Buffer) => pass({ out: chunk.toString("base64") }));
  script.stderr.on("data", (chunk: Buffer) => {
    complaint = (complaint + chunk).slice(-KEPT);
    pass({ err: chunk.toString("base64") });
  });
  toTell.onRoom(goOn);
  let isLate = false;
  const limit = setTimeout(() => {
    isLate = true;
    cancel();
  }, LIMIT); // The dispatcher ends it then, but may not be there.
  const onLost = () => {
    cancel();
    goOn();
  };
  signal.addEventListener("abort", onLost);
  stop.addEventListener("abort", cancel);
  if (signal.aborted) onLost();
  if (stop.aborted) cancel();

  const closed = once(script, "close").then(() => true);
  const [code, endedBy] = (await once(script, "exit")) as [number | null, NodeJS.Signals | null];
  // A process that the tests left can hold the output open for good, and the other runs aren't to wait for that.
  while (!(await Promise.race([closed, wait(SILENT / 4, false)]))) if (!full && Date.now() - heard > SILENT) break;
  for (const stream of printed) stream.destroy();
  stop.removeEventListener("abort", cancel);
  clearTimeout(limit);
  if (signal.aborted || stop.aborted) return null; // How the tests ended says nothing.
  if (isLate) { // Nor does it here. The dispatcher has the run as timed out as soon as it is there.
    await once(signal, "abort");
    return null;
  }
  const why = code === NOT_RUN ? whyNot({ stderr: complaint }, shown) : null;
  await toTell.finish(why !== null ? { unstarted: why } : code === null ? { failed: `What ran the tests was ended by ${endedBy}.` } : { code });
  return why;
}
