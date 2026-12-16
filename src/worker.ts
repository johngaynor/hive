// A worker, which the dispatcher starts as a process of its own: asks it for a
// run of the tests, runs that with take-tests.sh, sends back what it prints and
// how it ended, and asks again. It ends once the dispatcher has, after it has
// stopped the tests.

import { spawn } from "node:child_process";
import { once } from "node:events";
import type { IncomingMessage } from "node:http";
import { setTimeout } from "node:timers/promises";
import { inspect } from "node:util";
import { plain } from "./plain.ts";
import { asText, ask, dispatcherHere } from "./reach.ts";
import type { Dispatcher, Line } from "./reach.ts";
import { noting, takeTestsScript } from "./tests.ts";

/** What the script calls this machine in what it says, as Herdr does. */
const NAME = "this Mac";

/** How long the output of a run can be silent once the run has ended, in milliseconds, before the worker goes on without its end. */
const SILENT = 2000;

/** How long until it is clear whether the dispatcher has ended, when it can't be reached, in milliseconds. */
const SETTLES = 1000;

/** The worker's name, which the dispatcher knows it by. */
const worker = String(process.pid);

/** A run that the dispatcher gave. */
interface Work {
  id: string;
  checkout: string;
  files: Buffer;
}

process.on("uncaughtException", (error) => {
  console.error(plain(inspect(error)));
  process.exit(1);
});

const stop = new AbortController();
process.on("disconnect", () => stop.abort()); // The dispatcher has ended, or stops.
if (!process.connected) stop.abort();

while (!stop.signal.aborted) {
  try {
    const dispatcher = dispatcherHere();
    if (dispatcher === null) throw new Error("The dispatcher isn't running");
    const work = await takeWork(dispatcher);
    if (work !== null) await runWork(dispatcher, work);
  } catch (error) {
    // When the dispatcher has ended, its connections may break before this hears of it.
    await setTimeout(SETTLES, undefined, { signal: stop.signal }).catch(() => {});
    if (!stop.signal.aborted) throw error;
  }
}
process.exit();

/** Asks for a run, and gives null when there is none yet. */
async function takeWork(dispatcher: Dispatcher): Promise<Work | null> {
  const request = ask(dispatcher, "GET", "/work", { worker }, stop.signal);
  request.end();
  const [answer] = (await once(request, "response")) as [IncomingMessage];
  const files = Buffer.concat((await answer.toArray()) as Buffer[]);
  if (answer.statusCode === 204) return null;
  if (answer.statusCode !== 200) throw new Error(`The dispatcher answered a request for a run with ${answer.statusCode}`);
  return { id: answer.headers["x-run"] as string, checkout: decodeURIComponent(answer.headers["x-checkout"] as string), files };
}

/** Runs it to its end, or until the dispatcher answers, which it does early only when no one wants the run any more. */
async function runWork(dispatcher: Dispatcher, { id, checkout, files }: Work): Promise<void> {
  const output = ask(dispatcher, "POST", `/runs/${id}/output`, { worker });
  let gone = false;
  const answered = new Promise<void>((resolve) => {
    const done = () => {
      gone = true;
      resolve();
    };
    output.on("response", (answer) => {
      answer.resume();
      done();
    });
    output.on("error", done);
    output.on("close", done);
  });
  output.flushHeaders(); // Or the dispatcher would only hear of it, and could only answer, once the tests print something.

  const script = spawn("bash", ["-c", takeTestsScript(), "hive", NAME], { stdio: ["pipe", "pipe", "pipe"] });
  const cancel = () => script.stdin.destroy(); // The script stops the tests then, as it does when this process is killed.
  script.stdin.on("error", () => {}); // It may end without reading it all. How it ended says why.
  script.stdin.write(`${files.length}\n`);
  script.stdin.write(files);

  const printed = [script.stdout, script.stderr];
  let heard = Date.now();
  let full = false;
  const goOn = () => {
    full = false;
    heard = Date.now();
    for (const stream of printed) stream.resume();
  };
  const pass = (line: Line) => {
    heard = Date.now();
    if (gone || output.write(asText(line))) return;
    full = true; // Whoever reads it is slower than the tests.
    for (const stream of printed) stream.pause();
  };
  script.stdout.on("data", (chunk: Buffer) => pass({ out: chunk.toString("base64") }));
  script.stderr.on("data", (chunk: Buffer) => pass({ err: chunk.toString("base64") }));
  output.on("drain", goOn);
  void answered.then(() => {
    cancel();
    goOn();
  });
  stop.signal.addEventListener("abort", cancel);
  if (stop.signal.aborted) cancel();

  const closed = once(script, "close").then(() => true);
  const [code, signal] = await noting(checkout, async () => {
    const ended = (await once(script, "exit")) as [number | null, NodeJS.Signals | null];
    // A process that the tests left can hold the output open for good, and the other runs aren't to wait for that.
    while (!(await Promise.race([closed, setTimeout(SILENT / 4, false)]))) if (!full && Date.now() - heard > SILENT) break;
    for (const stream of printed) stream.destroy();
    return ended;
  });
  stop.signal.removeEventListener("abort", cancel);
  if (gone) return void output.destroy();
  output.end(asText(code === null ? { failed: `What ran the tests was ended by ${signal}.` } : { code }));
  await answered;
}
