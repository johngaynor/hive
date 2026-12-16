// A worker, on the dispatcher's own computer or on another one: asks the
// dispatcher for a run of the tests, runs that with take-tests.sh, sends back what
// it prints and how it ended, and asks again.
//
// It has a run for as long as the dispatcher hears from it. So it sends a
// heartbeat while it has one, and stops the tests once none has got through for
// the length of the lease, since another worker may have the run by then.

import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import type { ClientRequest, IncomingMessage } from "node:http";
import { setTimeout as wait } from "node:timers/promises";
import { promisify } from "node:util";
import { everyTick } from "./lease.ts";
import { NOT_RUN, OWN, PROTOCOL, asText, ask } from "./reach.ts";
import type { Dispatcher, Line } from "./reach.ts";
import { CHECK_LIMIT, noting, takeTestsScript, whyNot } from "./tests.ts";
import { TRACKERS } from "./trackers/index.ts";

/** How long the output of a run can be silent once the run has ended, in milliseconds, before the worker goes on without its end. */
const SILENT = 2000;

/** How long until a worker that can't do runs, or can't reach the dispatcher, tries again, in milliseconds. */
const AGAIN = 5000;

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
      const dispatcher = reach();
      const request = ask(dispatcher, "GET", "/work", { ...self, ready: "yes" }, held.signal);
      request.end();
      const answer = await answerTo(request);
      clearTimeout(limit);
      const { "x-take": take, "x-lease": lease, "x-checkout": checkout } = answer.headers as Record<string, string | undefined>;
      if (take === undefined) return (await refusal(answer)) === null;
      letGo = keepLease(dispatcher, take, Number(lease), drop); // From now on, since a large checkout can take longer than the lease to get here.
      const files = Buffer.concat((await answer.toArray()) as Buffer[]);
      if (stop.aborted) return true; // The run has gone back.
      const run = () => runTests({ dispatcher, name, take, files, held, stop });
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
      const { name: kind, message, code } = error as NodeJS.ErrnoException;
      const gaveUp = kind === "AbortError" || kind === "TimeoutError" || code === "ABORT_ERR";
      why.push(`The dispatcher can't be reached: ${gaveUp ? "it doesn't answer" : message || code}`);
    }
    isFine = false;
    if (stop.aborted) break;
    tell(`${why.join("\n")}\nTrying again until it works.`);
    await wait(AGAIN, undefined, { signal: stop }).catch(() => {});
  }
  await left;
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
  try {
    await promisify(execFile)("bash", ["-c", takeTestsScript(), "hive", name, "check"], { timeout: CHECK_LIMIT, env: environment(), signal: stop });
    return null;
  } catch (error) {
    return whyNot(error, name);
  }
}

/** What the tests get of this process's environment. They are an agent's, and no agent is to have the keys of the trackers. */
function environment(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  for (const key of TRACKERS.flatMap(({ keys }) => keys)) delete env[key];
  return env;
}

/** Sends heartbeats for the run until the function it gives back is called. Calls `lost` when the dispatcher says that this worker no longer has it, or none got through for as long as the lease. */
function keepLease(dispatcher: Dispatcher, take: string, lease: number, lost: () => void): () => void {
  let renewed = Date.now();
  let asked = renewed;
  return everyTick(lease, (slept) => {
    const now = Date.now();
    if (slept) renewed = now; // The next heartbeat tells whether the run is still this worker's.
    if (now - renewed > lease) return lost();
    if (!slept && now - asked < lease / 3) return;
    asked = now;
    const request = ask(dispatcher, "POST", `/takes/${take}/heartbeat`, {}, AbortSignal.timeout(lease / 3));
    request.on("response", (answer) => {
      answer.resume();
      if (answer.statusCode === 204) renewed = Math.max(renewed, now);
      else if (answer.statusCode === 410) lost();
    });
    request.end();
  });
}

interface Work {
  dispatcher: Dispatcher;
  name: string;
  take: string;
  files: Buffer;
  /** Aborted once the worker no longer has the run. */
  held: AbortController;
  stop: AbortSignal;
}

/** Runs them to their end, or until the worker no longer has the run or is stopped. The dispatcher answers early only when no one wants the run of this worker any more. Gives back why the run couldn't start, or else null. */
async function runTests({ dispatcher, name, take, files, held, stop }: Work): Promise<string | null> {
  const { signal } = held;
  const output = ask(dispatcher, "POST", `/takes/${take}/output`, {}, signal);
  const answered = new Promise<void>((resolve) => {
    const done = () => {
      held.abort();
      resolve();
    };
    output.on("response", (answer) => {
      answer.on("error", () => {}).resume();
      done();
    });
    output.on("error", done);
    output.on("close", done);
  });
  output.flushHeaders(); // Or the dispatcher would only hear of it, and could only answer, once the tests print something.

  // Detached, so that Ctrl-C doesn't reach it. It would end then, as if the tests had failed.
  const script = spawn("bash", ["-c", takeTestsScript(), "hive", name], { stdio: ["pipe", "pipe", "pipe"], detached: true, env: environment() });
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
    if (signal.aborted || output.write(asText(line))) return;
    full = true; // Whoever reads it is slower than the tests.
    for (const stream of printed) stream.pause();
  };
  script.stdout.on("data", (chunk: Buffer) => pass({ out: chunk.toString("base64") }));
  script.stderr.on("data", (chunk: Buffer) => {
    complaint = (complaint + chunk).slice(-KEPT);
    pass({ err: chunk.toString("base64") });
  });
  output.on("drain", goOn);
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
  if (signal.aborted || stop.aborted) return null; // How the tests ended says nothing.
  const why = code === NOT_RUN ? whyNot({ stderr: complaint }, name) : null;
  output.end(asText(why !== null ? { unstarted: why } : code === null ? { failed: `What ran the tests was ended by ${endedBy}.` } : { code }));
  await answered;
  return why;
}
