// Runs a repo's tests, here, on another machine or through the dispatcher. Every
// run that an agent makes comes through here, and nothing else in hive knows how
// the tests run, or chooses where, but for the dispatcher and its workers, which
// run the ones that are handed in from here.

import { execFile, execFileSync, spawn, spawnSync } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { once } from "node:events";
import { closeSync, ftruncateSync, lstatSync, openSync, readFileSync, rmSync, writeSync } from "node:fs";
import type { IncomingMessage } from "node:http";
import path from "node:path";
import { PassThrough } from "node:stream";
import type { Readable } from "node:stream";
import { finished } from "node:stream/promises";
import { setTimeout } from "node:timers/promises";
import { promisify } from "node:util";
import { headOf } from "./card.ts";
import { countUse } from "./compute.ts";
import type { Use } from "./compute.ts";
import { HiveError, saidBy } from "./error.ts";
import { readFactory } from "./factory.ts";
import { failedPart, forAgent } from "./failed.ts";
import { isTaken, joinLine, takeMachine } from "./line.ts";
import { endedIn, logTests } from "./log.ts";
import type { Tested } from "./log.ts";
import { plain } from "./plain.ts";
import { AREAS, NOT_RUN, OWN, ask as askDispatcher, dispatcherHere, linesFrom } from "./reach.ts";
import type { Dispatcher, Line } from "./reach.ts";
import { position } from "./run.ts";
import { RUNS_FOLDER, howEnded, keepRun, outputOf, whenFree } from "./runs.ts";
import { countTests, fileOf, isLocked, lockTests, noteTester, noteTests, readReport, readRun, reportTests, routineIn, testsReport } from "./store.ts";
import type { RoutineNote } from "./store.ts";

const STOPS = ["SIGINT", "SIGTERM", "SIGHUP"] as const;

/** It never asks for a password, since no one may be there. It gives up on a machine it can't reach, and on a lost connection after 5 minutes, but never on a slow run. */
const SSH = ["-T", ...["BatchMode=yes", "ConnectTimeout=10", "ServerAliveInterval=30", "ServerAliveCountMax=10"].map((option) => `-o${option}`)];

/** How often a run that waits looks whether it can go on, in milliseconds. */
const LOOK = 1000;

/** How long the other machines get to answer once one is free, in milliseconds, so that the least busy can be chosen. */
const GRACE = 500;

/** How long until a machine that can't take a run is asked again, in milliseconds. */
const ASK_AGAIN = 10_000;

/** How long a machine has to say whether it can take a run, in milliseconds. It is never a limit on a run. */
export const CHECK_LIMIT = 30_000;

/** What is said of a run that the dispatcher has no worker free for. */
const WAITING = "Waiting for this run's turn.";

/** The file in git's own folder that has what the tests print while an agent's run goes on. */
const OUTPUT = "hive-tests-output.txt";

/**
 * What take-tests.sh puts in the output of the tests: a count of those that have
 * passed and failed, and of all there are, or at the end the processor time they
 * took, as a shell says it, and the lines of their report on those that failed.
 * The other is one that has come only in part. Neither takes more than it has to,
 * since the tests can print the same character.
 */
const MARK = /\x1e(?:(\d+) (\d+) (\d+)|(\d+m[\d.,]+s \d+m[\d.,]+s)|failed\n((?:failed[^\n\x1e]*\n(?:  [^\n\x1e]*\n)*)+))\x1e/g;
const MARK_IN_PART = /\x1e(?:[\dms., ]*|[failed]{1,6}|failed\n(?:(?:f|  )[^\n\x1e]*\n)*(?:[f ][^\n\x1e]*)?)$/;

/**
 * Runs just test with the areas it is given, then says on 3 how much processor time that took, which only
 * the process that waited for it can ask. It stays when Ctrl-C reaches it and
 * the tests, until they have ended, and starts none after that. With no just,
 * it says nothing.
 */
const MEASURED = `stopped=
trap stopped=yes INT TERM HUP
command -v just > /dev/null || exit 127
[ -n "$stopped" ] || just test "$@" 3>&-
code=$?
times >&3
exit $code`;

/**
 * Runs all the tests of `checkout`, with their output as it comes, or once they
 * have ended when an agent runs them, and gives back the exit code. After a run
 * that failed, the tests that did come last. While a dispatcher runs on this
 * computer, they go through that. Otherwise they run here, but when
 * HIVE_TESTS_ON names other machines, with a space between them, each machine
 * takes one run at a time, and this one goes first. However long a run takes, it
 * goes on while its tests report, since a busy machine can make any run a long
 * one. It is ended, as failed, when no test has reported for 10 minutes, or when
 * it hasn't ended a minute after its last test did. The dispatcher also ends one,
 * as failed, once its worker has had it for 1 hour. With no dispatcher, one that
 * reports nothing goes on until someone stops it. While a step of a card is
 * running there, the run is logged as that step's. Every run counts in hive
 * compute, with the card when it was a step's, but for one that someone stopped
 * or that the dispatcher ended. The checkout of a routine is for testForRoutine.
 * With `areas`, it runs only those, wherever that is, or throws why it can't, before it runs anything.
 */
export async function runTests(checkout: string, areas: string[] = []): Promise<number> {
  const routine = routineIn(checkout);
  if (areas.length > 0) {
    const why = whyNoAreas(checkout, areas, routine);
    if (why !== null) throw new HiveError(why);
  }
  if (routine !== null) return testForRoutine(checkout, routine);
  const free = lockTests(checkout);
  if (free === null) throw new HiveError("The tests are running in this checkout already. Wait until they end.");
  try {
    const run = readRun(checkout);
    const inStep = run !== null && isLocked(checkout);
    const card = inStep ? headOf(run.card) : undefined;
    const some = areas.length > 0 ? areas : undefined;
    const machines = otherMachines();
    const dispatcher = dispatcherHere();
    const sayNone = () => console.error(`No dispatcher is running${machines.length > 0 ? "" : ", so the tests run here"}.`);
    if (dispatcher === null) sayNone();
    const test = async () => {
      const through = dispatcher === null ? null : await testThrough(dispatcher, checkout, `${inStep ? "card" : "checkout"} ${checkout}`, { areas });
      if (dispatcher !== null && through === null) sayNone(); // It has just ended.
      const tested = through ?? (await (machines.length > 0 ? testInTurn(checkout, machines, areas) : testNoted(checkout, { areas })));
      return counted(checkout, tested, { card, areas: some });
    };
    const { code } = await (inStep ? logTests(checkout, run, position(readFactory(run.factory), run).next, test, some) : test());
    return code;
  } finally {
    free();
  }
}

/** What the name of an area can be. It reaches a shell through the repo's justfile, so it has nothing in it that means something there, and can't be taken for an option. */
const AREA = /^[\w./][\w./-]*$/;

/** Why the tests of `checkout` can't be run by area, or null when they can. just is asked last, so that it runs only when nothing else is in the way. */
function whyNoAreas(checkout: string, areas: string[], routine: RoutineNote | null): string | null {
  const odd = areas.find((area) => !AREA.test(area));
  if (odd !== undefined) return `${JSON.stringify(odd)} can't be the name of a test area. It can have only letters, digits, _, -, . and /, with no - at its start.`;
  if (routine !== null) return "The tests of a routine can't be run by area. Run hive test with no areas.";
  if (!takesAreas(checkout)) return "This repo's just test takes no areas. Run hive test with none, which runs all the tests.";
  return null;
}

/** Whether the test recipe in the justfile of `checkout` takes any number of arguments. */
function takesAreas(checkout: string): boolean {
  let dump: string;
  try {
    dump = execFileSync("just", ["--dump", "--dump-format", "json"], { cwd: checkout, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: Infinity });
  } catch (error) {
    throw new HiveError((error as NodeJS.ErrnoException).code === "ENOENT" ? NO_JUST : `just can't say whether this repo's just test takes areas: ${saidBy(error)}`);
  }
  const { recipes } = JSON.parse(dump) as { recipes: Record<string, { parameters: { kind: string }[] }> };
  return recipes.test?.parameters.some(({ kind }) => kind === "star" || kind === "plus") ?? false;
}

const NO_JUST = "just isn't installed, or isn't on your PATH";

/**
 * Runs the tests in a routine's checkout, as runTests does elsewhere. Its agent
 * can start several runs at once. While a dispatcher runs, they all go to it, in
 * a queue of the routine's own, and otherwise they go one after another, always
 * here. Each is logged as the routine's and has its output kept, with one line
 * printed that says how it ended and where that is.
 */
async function testForRoutine(checkout: string, { name, kept }: RoutineNote): Promise<number> {
  const done = noteTester(checkout);
  try {
    // Asked only now, so that no run begins that the routine doesn't know of as it stops them.
    if (routineIn(checkout)?.over) throw new HiveError("The routine has ended, so its checkout gets no more runs of the tests.");
    const dispatcher = dispatcherHere();
    const free = dispatcher === null ? await whenFree(() => lockTests(checkout), LOOK) : null;
    try {
      const { tested, run } = await keepRun(checkout, kept, (out) =>
        logTests(checkout, null, name, async () => {
          const through = dispatcher === null ? null : await testThrough(dispatcher, checkout, `routine ${name}`, { out });
          if (through !== null) return counted(checkout, through);
          // With no dispatcher, or when it ended before it had the run.
          const own = free ?? (await whenFree(() => lockTests(checkout), LOOK));
          try {
            return counted(checkout, await testNoted(checkout, { out }));
          } finally {
            if (free === null) own?.();
          }
        }),
      );
      if (run !== null) console.log(`Run ${run.n} ${howEnded(run)}. All that it printed is in ${RUNS_FOLDER}/${outputOf(run.n)}.`);
      return tested.code;
    } finally {
      free?.();
    }
  } finally {
    done();
  }
}

/** Counts a run in hive compute, unless it was stopped, and gives it back. `of` says what it was of. */
function counted(checkout: string, tested: Tested, of: Pick<Use, "card" | "areas"> = {}): Tested {
  const { code, stopped, on, waited, seconds, cpu } = tested;
  if (!stopped && cpu !== undefined) countUse(checkout, { on, waited, seconds, cpu, passed: code === 0, tests: endedIn(checkout, tested), ...of });
  return tested;
}

/** The machines that HIVE_TESTS_ON names. */
function otherMachines(): string[] {
  return (process.env.HIVE_TESTS_ON ?? "").split(/\s+/).filter((machine) => machine !== "");
}

/** One of the other machines, whether it has a run going, and its load for each processor it has, or else why it can't take any run. */
export type Machine = { machine: string; busy: boolean; load: number; why: null } | { machine: string; why: string };

/** Asks each of the other machines how it stands. */
export async function askMachines(): Promise<Machine[]> {
  return Promise.all(otherMachines().map((machine) => ask(machine)));
}

async function ask(machine: string, signal?: AbortSignal): Promise<Machine> {
  try {
    const { stdout } = await promisify(execFile)("ssh", ["-oConnectTimeout=5", ...takeTests(machine, "check")], { timeout: CHECK_LIMIT, signal });
    const [, runs, load, processors] = /^hive has (\d+) runs, with a load of (\S+) (\S+)$/m.exec(stdout) ?? [];
    return { machine, busy: runs !== "0", load: Number(load) / Number(processors), why: null };
  } catch (error) {
    return { machine, why: whyNot(error, machine) };
  }
}

/** Why the machine can't take any run, from how take-tests.sh failed there when it was asked. */
export function whyNot(error: unknown, machine: string): string {
  if ((error as { killed?: boolean }).killed) return `it gave no answer in ${CHECK_LIMIT / 1000} seconds`;
  // What the script says starts with the machine's name. When ssh itself failed, why comes last.
  const said = saidBy(error).split("\n");
  return said.find((line) => line.startsWith(`${machine}: `))?.slice(`${machine}: `.length) ?? said.at(-1)!;
}

/**
 * Hands them in to the dispatcher, in the queue called `queue`, as the checkout
 * stands now, and shows what its worker tells of them. When that worker is lost,
 * the tests start again on the next one. When the dispatcher stops, this waits
 * until one runs again, and goes on with the same run from how far it got. The
 * dispatcher cancels the run when this is stopped, or a while after it was killed.
 * Gives back null when the dispatcher ended before it had said that it has the run.
 * With `out`, all of that goes to this open file,
 * and other runs of the same checkout may go on meanwhile. So this one then notes
 * what it does and how far it is only while it is the one on this computer, for
 * the Herdr panel. A dispatcher of an older hive would run all the tests in place
 * of `areas`, so this cancels the run then, and throws why.
 */
async function testThrough(dispatcher: Dispatcher, folder: string, queue: string, own: Own): Promise<Tested | null> {
  return printing(folder, own.out, (output) => handIn(dispatcher, folder, queue, own, output));
}

/** Does what testThrough says, with what the tests print going to `output`. */
async function handIn(dispatcher: Dispatcher, folder: string, queue: string, { out, areas = [] }: Own, output: Output): Promise<Ran | null> {
  const since = Date.now();
  if (out === undefined) noteTests(folder, TO_RUN);
  let files: Buffer;
  try {
    files = pack(folder);
  } catch (error) {
    throw new HiveError(`The checkout couldn't be packed for its tests: ${saidBy(error)}`);
  }

  const stop = new AbortController();
  const { signal } = stop;
  const onStop = () => stop.abort();
  for (const name of STOPS) process.on(name, onStop);
  let cpu: number | undefined;
  let tests = 0;
  let report = "";
  let on: string | undefined;
  let counts: Counts = { passed: 0, failed: 0, total: 0 };
  const count = (now: Counts) => {
    counts = now;
    tests = counts.passed + counts.failed;
    if (out === undefined || on === undefined) reportTests(folder, counts);
  };
  /** Shows what is written to what it gives back. Each start of the tests has its own, since a mark of the one before may have come only in part. */
  const shown = () => {
    const written = new PassThrough();
    show(written, { took: (times) => (cpu = cpuIn(times)), count, failed: (lines) => (report = lines) }, output);
    return written;
  };
  let printed = shown();
  let began = since;
  let code = null as number | null; // Or TypeScript takes it for null for good, as it doesn't see that follow sets it.
  const tested = (code: number) => ({ code, stopped: signal.aborted, on, waited: Math.floor((began - since) / 1000), seconds: Math.round((Date.now() - began) / 1000), cpu, tests, report, failed: counts.failed }); // Not counted in the checkout's own report, which other runs of a routine share.
  /** Says it on stderr, or in the run's file. */
  const say = (text: string) => {
    if (out === undefined) console.error(plain(text));
    else writeSync(out, `${plain(text)}\n`);
  };
  /** What hive notes of this run, for the Herdr panel, as it was last. */
  let doing = TO_RUN;
  const follow = async (line: Line) => {
    if ("waiting" in line) {
      if (out === undefined) console.error(WAITING);
      else writeSync(out, `${WAITING}\n`);
    } else if ("place" in line) {
      doing = inLine(line.place);
      if (out === undefined) noteTests(folder, doing); // A routine's runs share a checkout, so none of them notes where it stands.
    } else if ("running" in line) {
      began = Date.now();
      on = line.on;
      doing = `running the tests on ${on ?? OWN}`;
      if (out === undefined) noteTests(folder, doing, areas);
      else if (on === undefined) noteIfPossible(folder, doing);
      say(`Running the tests ${on === undefined ? "here" : `on ${on}`}.`);
    } else if ("back" in line) {
      printed.end();
      await finished(printed, { signal });
      output.startAnew();
      printed = shown();
      [cpu, tests, report] = [undefined, 0, ""]; // Of the run that was lost.
      doing = TO_RUN;
      if (out === undefined) noteTests(folder, doing);
      say(line.back);
    } else if ("out" in line) {
      if (!printed.write(Buffer.from(line.out, "base64"))) await once(printed, "drain", { signal });
    } else if ("err" in line) {
      const said = Buffer.from(line.err, "base64");
      if (output.file !== undefined) writeSync(output.file, said);
      else if (!process.stderr.write(said)) await once(process.stderr, "drain", { signal });
    } else if ("failed" in line) throw new HiveError(out !== undefined && line.why ? line.why.join("\n") : line.failed); // The file of a run that has no result isn't kept, so no one sees there what its workers said.
    else if ("code" in line) code = line.code;
  };
  /** The run's id, once the dispatcher has said it, and how much of what there is to tell of it this has heard, in bytes. */
  let run: string | undefined;
  let heard = 0;
  const hear = async (answer: IncomingMessage) => {
    for await (const { line, size } of linesFrom(answer)) {
      await follow(line);
      heard += size;
    }
  };
  /** Cancels the run when the dispatcher that gave this answer would run all the tests in place of the areas. */
  const checkAreas = async (answer: IncomingMessage) => {
    if (areas.length === 0 || answer.headers[AREAS] !== undefined) return;
    answer.on("error", () => {}).destroy();
    if (run !== undefined) await cancelRun(run);
    throw new HiveError("The dispatcher runs an older hive, which can't run the tests by area. Start the dispatcher again, then run the tests again.");
  };

  try {
    let answer: IncomingMessage;
    try {
      const request = askDispatcher(dispatcher, "POST", "/runs", { queue, checkout: folder, ...(areas.length > 0 ? { areas: areas.join(" ") } : {}) }, signal);
      request.end(files);
      [answer] = (await once(request, "response")) as [IncomingMessage];
    } catch {
      return signal.aborted ? tested(1) : null;
    }
    if (answer.statusCode !== 200) throw new HiveError(`The dispatcher didn't take the tests. ${await whyRefused(answer)}`);
    run = answer.headers["x-run"] as string | undefined;
    await checkAreas(answer);
    await hear(answer).catch(orBroken(signal));
    if (code === null && run === undefined) throw new HiveError("The dispatcher has ended, and so the tests were stopped. Run them again."); // It is of an older hive, which keeps no runs.

    while (code === null) {
      if (out === undefined) noteTests(folder, "waiting for the dispatcher");
      say("The dispatcher has stopped. Waiting for the dispatcher, since this run goes on once it is started again. Ctrl-C cancels the run.");
      const again = await comesBack(`/runs/${run}`, () => ({ from: String(heard) }), signal);
      if (again.statusCode === 404) throw new HiveError("The dispatcher runs again, but doesn't have this run any more. Run the tests again.");
      if (again.statusCode !== 200) throw new HiveError(`The dispatcher runs again, but can't go on with this run. ${await whyRefused(again)}`);
      await checkAreas(again);
      if (out === undefined) {
        noteTests(folder, doing, areas);
        reportTests(folder, counts); // The tests may not say it again for long, and noting what it does has emptied the count.
      }
      say("The dispatcher runs again.");
      await hear(again).catch(orBroken(signal));
    }
  } catch (error) {
    if (!signal.aborted) throw error;
    if (run !== undefined) await cancelRun(run);
    return tested(1);
  } finally {
    for (const name of STOPS) process.off(name, onStop);
    printed.end();
    if (!signal.aborted || output.file !== undefined) await finished(printed); // A file holds nothing up, as whoever reads the output may, and is closed after this.
  }
  if (code === NOT_RUN) throw new HiveError("The tests couldn't be run."); // Why is printed already.
  return tested(code);
}

/** What hive notes while a run waits for its turn. */
const TO_RUN = "waiting to run the tests";

/** How long hive test, when it is stopped, tries to tell the dispatcher, in milliseconds. That cancels the run by itself after a while. */
const CANCELS = 2000;

/** Takes an error for a connection that broke, unless it is hive's own or `signal` made it. */
function orBroken(signal: AbortSignal): (error: unknown) => void {
  return (error) => {
    if (signal.aborted || error instanceof HiveError) throw error;
  };
}

async function whyRefused(answer: IncomingMessage): Promise<string> {
  const said = plain(Buffer.concat((await answer.toArray()) as Buffer[]).toString());
  return said === "" ? `It answered with ${answer.statusCode}.` : said;
}

/** Asks for `route` every second until there is a dispatcher on this computer that answers. It may have another port and token than the one before. */
async function comesBack(route: string, query: () => Record<string, string>, signal: AbortSignal): Promise<IncomingMessage> {
  for (;;) {
    await setTimeout(LOOK, undefined, { signal });
    try {
      const dispatcher = dispatcherHere();
      if (dispatcher === null) continue;
      const request = askDispatcher(dispatcher, "GET", route, query(), signal);
      request.end();
      return ((await once(request, "response")) as [IncomingMessage])[0];
    } catch {
      signal.throwIfAborted(); // Else it has ended again, or can't be asked just now.
    }
  }
}

/** Tells the dispatcher that no one wants the run any more. */
async function cancelRun(run: string): Promise<void> {
  try {
    const dispatcher = dispatcherHere();
    if (dispatcher === null) return; // The next one cancels it, as no one comes back for it.
    const request = askDispatcher(dispatcher, "DELETE", `/runs/${run}`, {}, AbortSignal.timeout(CANCELS));
    request.end();
    ((await once(request, "response")) as [IncomingMessage])[0].resume();
  } catch {
    // As above.
  }
}

/** Notes it as noteTests does, when that can be. Another run of the same checkout may be noting what it does just then, and the tests count for more than the note. */
function noteIfPossible(folder: string, doing: string): void {
  try {
    noteTests(folder, doing);
  } catch {
    // As above, or such as a disk that is full.
  }
}

/** What a run can have of its own: an open file for what it prints, and the areas that it runs, when that isn't all of them. */
interface Own {
  out?: number | undefined;
  areas?: string[];
}

/** Runs them here, with no other machine named, and so at once and with no line to wait in. */
async function testNoted(folder: string, own: Own): Promise<Tested> {
  return { ...(await noting(folder, () => testHere(folder, own))), waited: 0 };
}

/**
 * Does `work`, which runs the tests of `folder` on this computer, and has that
 * noted as in use for the Herdr panel meanwhile. While another run has it noted,
 * this one goes on, and looks every second whether it can note it instead. The
 * tests count for more than the note, so they run without one when it can't be
 * saved.
 */
export async function noting<T>(folder: string, work: () => Promise<T>): Promise<T> {
  const began = new Date();
  let free: (() => void) | null = null;
  const note = () => {
    try {
      free ??= takeMachine(null, folder, began);
    } catch {
      // Such as a disk that is full.
    }
  };
  note();
  const again = setInterval(note, LOOK);
  try {
    return await work();
  } finally {
    clearInterval(again);
    try {
      (free as (() => void) | null)?.(); // TypeScript doesn't see that note sets it.
    } catch {
      // As above. No one takes the note of a process that has ended for one that counts.
    }
  }
}

/** Where what the tests print goes. */
interface Output {
  /** The open file for it. With none, it goes out as it comes. */
  file: number | undefined;
  /** For when the tests start again. Drops what they have printed, when that is kept until the run ends. */
  startAnew: () => void;
}

/** How a run ended, with the report of its tests, or the part of it on those that failed, and how many did. */
interface Ran extends Tested {
  report: string;
  failed: number;
}

/**
 * Does `run`, wherever that has the tests run, and sees to it that all they print
 * goes to the open file `out`, when there is one. After a run that failed, the
 * tests that did come last. With HIVE_FOR_AGENT, an agent reads what this prints,
 * and Claude Code shows it only some of a long run that failed. So the output is
 * then kept until the run ends, however it does, and the middle of it left out
 * when it is too long. None of it is shown when `run` gives back null, since the
 * tests then didn't run to their end and start again elsewhere.
 */
async function printing<R extends Ran | null>(folder: string, out: number | undefined, run: (output: Output) => Promise<R>): Promise<R> {
  const partOf = (ran: Ran | null) => (ran === null || ran.code === 0 ? "" : failedPart(ran.report, ran.failed));
  if (out !== undefined || process.env.HIVE_FOR_AGENT !== "yes") {
    const ran = await run({ file: out, startAnew: () => {} });
    if (out === undefined) process.stdout.write(partOf(ran));
    else writeSync(out, partOf(ran));
    return ran;
  }
  const name = fileOf(folder, OUTPUT);
  rmSync(name, { force: true }); // A hive that was killed may have left it.
  const file = openSync(name, "a"); // One file for all of it, as in keepRun. Each write goes to its end, also after it was emptied.
  try {
    const ran = await run({ file, startAnew: () => ftruncateSync(file) }).catch((error: unknown) => {
      process.stdout.write(forAgent(readFileSync(name), "")); // It may say why.
      throw error;
    });
    if (ran !== null) process.stdout.write(ran.code === 0 ? readFileSync(name) : forAgent(readFileSync(name), partOf(ran)));
    return ran;
  } finally {
    closeSync(file);
    rmSync(name, { force: true });
  }
}

/** Runs them here. `out` is as in printing, and `areas` as in Own. */
async function testHere(folder: string, { out, areas = [] }: Own): Promise<Tested> {
  return printing(folder, out, async ({ file }) => {
    const tested = await testInto(folder, file ?? "inherit", areas);
    return { ...tested, report: readReport(folder), failed: countTests(folder).failed };
  });
}

/** Every repo runs its tests with just test, so hive needn't know how. They can report how far they are, and which failed, in the file that HIVE_TESTS_REPORT names. They aren't told whether an agent runs them, or hive's own would run as if each were an agent's. */
async function testInto(folder: string, out: number | "inherit", areas: string[]): Promise<Tested> {
  noteTests(folder, "running the tests", areas);
  const report = testsReport(folder);
  const watch = await watchRun(report, out);
  const tests = spawn("/bin/sh", ["-c", MEASURED, "hive", ...areas], { cwd: folder, stdio: ["inherit", out, out, "pipe"], env: { ...process.env, HIVE_FOR_AGENT: undefined, HIVE_TESTS_REPORT: report } });
  watch.begin(tests);
  let times = "";
  tests.stdio[3]!.on("data", (chunk: Buffer) => (times += chunk));
  const tested = await end(tests, (signal) => stopUnder(tests, signal));
  const overdue = await watch.end();
  if (tested.code === 127 && times === "") throw new HiveError(NO_JUST);
  return { ...tested, code: overdue ? tested.code || 1 : tested.code, cpu: cpuIn(times) };
}

/**
 * Has overdue.sh watch over a run here that is about to begin and reports in
 * `report`, from a process group of its own, so that Ctrl-C doesn't reach it.
 * `begin` tells it the run's shell. `end` is for when the run has ended, and
 * says whether overdue.sh ended it, once that has stopped all that was left.
 * What it says goes to `out`, beside what the tests print.
 */
async function watchRun(report: string, out: number | "inherit"): Promise<{ begin: (shell: ChildProcess) => void; end: () => Promise<boolean> }> {
  const watcher = spawn("/bin/sh", ["-c", `${scriptText("overdue.sh")}\nwatch_run "$1"`, "hive", report], { stdio: ["pipe", "pipe", out], detached: true });
  const exited = once(watcher, "exit") as Promise<[number | null]>;
  const [stdin, stdout] = [watcher.stdin!, watcher.stdout!]; // Both are pipes.
  stdin.on("error", () => {}); // It may have failed. The tests run all the same.
  stdout.resume();
  await once(stdout, "close"); // It has seen what was there before the run.
  return {
    begin: (shell) => stdin.end(`${shell.pid}\n`),
    end: async () => {
      try {
        process.kill(-watcher.pid!, "SIGTERM");
      } catch {
        // It has ended already.
      }
      return (await exited)[0] === 1;
    },
  };
}

/** Sends the signal to what `shell` is running, which may be only about to start. */
function stopUnder(shell: ChildProcess, signal: NodeJS.Signals): void {
  if (shell.exitCode !== null || shell.signalCode !== null) return;
  const { status } = spawnSync("pkill", [`-${signal.slice("SIG".length)}`, "-P", String(shell.pid)]);
  if (status !== 0) void setTimeout(20).then(() => stopUnder(shell, signal));
}

/** The processor time of what a shell has run, in seconds, from what its times says last, such as 0m1.20s 0m0.35s. */
function cpuIn(times: string): number | undefined {
  const spent = [...times.matchAll(/(\d+)m([\d.,]+)s/g)].slice(-2).map(([, minutes, seconds]) => Number(minutes) * 60 + Number(seconds!.replace(",", ".")));
  return spent.length === 2 ? Number((spent[0]! + spent[1]!).toFixed(2)) : undefined;
}

/** Runs them on the first machine to be free, this one or one of `machines`, once no run is ahead. When another one can't run them to their end, they wait at the front for the rest. */
async function testInTurn(folder: string, machines: string[], areas: string[]): Promise<Tested> {
  const since = Date.now();
  for (let left = machines; ; ) {
    const { machine, free } = await waitForMachine(folder, since, left);
    const waited = Math.floor((Date.now() - since) / 1000); // With the time on a machine that didn't run them to their end.
    try {
      console.error(`Running the tests ${machine === null ? "here" : `on ${machine}`}.`);
      const tested = await (machine === null ? testHere(folder, { areas }) : testOn(machine, folder, areas));
      if (tested !== null) return { ...tested, waited };
      console.error(`The tests didn't run to their end on ${machine}.`);
    } finally {
      free();
    }
    left = left.filter((other) => other !== machine);
  }
}

/** Waits in line until no run is ahead and a machine has none: this one, which null stands for, or else the least busy of `machines`. It is kept to this run until `free` is called. */
async function waitForMachine(folder: string, since: number, machines: string[]): Promise<{ machine: string | null; free: () => void }> {
  const place = joinLine(since);
  const taken = new AbortController();
  /** What each said last, and when. One that is still being asked has said nothing. */
  const answers = new Map<string, { said?: Machine; at: number }>();
  const told = new Set<string>();
  let wake = () => {};
  const nap = () => Promise.race([setTimeout(LOOK), new Promise<void>((resolve) => (wake = resolve))]);
  const isAsking = () => [...answers.values()].some(({ said }) => said === undefined);
  const freeOnes = () => [...answers.values()].flatMap(({ said }) => (said?.why === null && !said.busy ? [said] : [])).sort((a, b) => a.load - b.load);

  try {
    for (let before = -1; ; await nap()) {
      const ahead = place.ahead();
      if (ahead !== before) noteTests(folder, inLine(ahead));
      before = ahead;
      if (ahead > 0) continue;

      if (freeOnes().length > 0 && isAsking()) await setTimeout(GRACE);
      for (const machine of [null, ...freeOnes().map(({ machine }) => machine)]) {
        const free = takeMachine(machine, folder);
        if (free !== null) return { machine, free };
      }

      for (const machine of machines) {
        const answer = answers.get(machine);
        if (isTaken(machine)) answers.delete(machine); // A run of this computer's. No need to ask until it has ended.
        else if (answer === undefined || (answer.said !== undefined && Date.now() - answer.at > ASK_AGAIN)) {
          answers.set(machine, { at: Date.now() });
          void ask(machine, taken.signal).then((said) => {
            answers.set(machine, { said, at: Date.now() });
            wake();
            if (said.why === null || taken.signal.aborted || told.has(machine)) return;
            told.add(machine);
            console.error(`${machine}: can't run the tests: ${plain(said.why)}`);
          });
        }
      }
    }
  } finally {
    taken.abort();
    place.leave();
  }
}

/** What a run does that has `ahead` others before it. */
function inLine(ahead: number): string {
  return `waiting to run the tests, ${ahead === 0 ? "next" : nth(ahead + 1)} in line`;
}

/** Such as 2nd. */
function nth(n: number): string {
  const ending = { one: "st", two: "nd", few: "rd" }[new Intl.PluralRules("en", { type: "ordinal" }).select(n) as string] ?? "th";
  return `${n}${ending}`;
}

/** Runs them on another machine. Gives back null when it can't run them to their end. */
async function testOn(machine: string, folder: string, areas: string[]): Promise<Tested | null> {
  noteTests(folder, `running the tests on ${machine}`, areas);
  let files: Buffer;
  try {
    files = pack(folder);
  } catch (error) {
    console.error(plain(saidBy(error)));
    return null;
  }
  return printing(folder, undefined, async (output) => {
    // Detached, so that Ctrl-C doesn't reach ssh, which would end before the tests there have stopped.
    const ssh = spawn("ssh", takeTests(machine, "run", ...areas), { stdio: ["pipe", "pipe", output.file ?? "inherit"], detached: true });
    const [stdin, stdout] = [ssh.stdin!, ssh.stdout!]; // Both are pipes.
    stdin.on("error", () => {}); // ssh may end without reading it all. How it ended says why.
    let cpu: number | undefined;
    let report = "";
    let failed = 0;
    const count = (counts: Counts) => {
      failed = counts.failed;
      reportTests(folder, counts);
    };
    show(stdout, { took: (times) => (cpu = cpuIn(times)), count, failed: (lines) => (report = lines) }, output);
    stdin.write(`${files.length}\n`);
    stdin.write(files);
    // The tests there stop when this ends, which it also does if hive is killed. A second stop doesn't wait for them.
    const tested = await end(ssh, () => (stdin.destroyed ? ssh.kill() : stdin.destroy()));
    return tested.stopped || (ssh.exitCode !== null && ssh.exitCode !== NOT_RUN) ? { ...tested, on: machine, cpu, report, failed } : null;
  });
}

/** How many tests have ended, and how many there are in all, or 0 when they don't say. */
interface Counts {
  passed: number;
  failed: number;
  total: number;
}

/** Who is told what each of the marks says. */
interface Marks {
  took: (times: string) => void;
  count: (counts: Counts) => void;
  /** The lines of the report on the tests that failed. */
  failed: (lines: string) => void;
}

/** Shows what tests print elsewhere, as it comes, or puts it in the file of `to`, and takes out the marks. */
function show(output: Readable, marks: Marks, to: Output): void {
  const print = (text: string) => {
    if (to.file === undefined) return process.stdout.write(text, "latin1");
    writeSync(to.file, text, null, "latin1");
    return true;
  };
  let part = "";
  output.on("data", (chunk: Buffer) => {
    const text = (part + chunk.toString("latin1")).replaceAll(MARK, (_, passed, failed, total, times, lines) => { // latin1 keeps each byte as it is.
      try {
        if (lines !== undefined) marks.failed(Buffer.from(lines, "latin1").toString());
        else if (times !== undefined) marks.took(times);
        else marks.count({ passed: Number(passed), failed: Number(failed), total: Number(total) });
      } catch {
        // Such as a disk that is full. The tests count for more than how far they are.
      }
      return "";
    });
    part = MARK_IN_PART.exec(text)?.[0] ?? "";
    if (print(text.slice(0, text.length - part.length))) return;
    output.pause(); // Whoever reads this is slower than the tests.
    process.stdout.once("drain", () => output.resume());
  });
  output.on("end", () => print(part)); // It was the tests' own after all.
  output.resume();
}

/** What to give ssh to run take-tests.sh on `machine`, which says what `what` has it do. */
function takeTests(machine: string, what: "run" | "check", ...areas: string[]): string[] {
  return onMachine(machine, takeTestsScript(), machine, what, ...areas);
}

/** The text of take-tests.sh, with the functions it uses. */
export function takeTestsScript(): string {
  return scriptText("overdue.sh") + scriptText("take-tests.sh");
}

/** The text of one of the shell scripts that are beside this file. */
function scriptText(name: string): string {
  return readFileSync(path.join(import.meta.dirname, name), "utf8");
}

/** What to give ssh to run `script` with bash on `machine`, with `args` as its $1 and on. The script goes whole, so nothing of hive has to be there. */
export function onMachine(machine: string, script: string, ...args: string[]): string[] {
  return [...SSH, "--", machine, `exec bash -c ${[script, "hive", ...args].map(quoted).join(" ")}`];
}

/** Quotes it for any shell that the other machine may have. */
function quoted(text: string): string {
  return `'${text.replaceAll("'", "'\\''")}'`;
}

/** The checkout as it stands, with what isn't committed and without what git ignores, as a gzipped tar. */
function pack(folder: string): Buffer {
  const options = { cwd: folder, maxBuffer: Infinity };
  const listed = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { ...options, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }); // Or git's own errors would go to the terminal as they are.
  // Git lists a deleted file until that is committed, and one in conflict several times.
  const files = [...new Set(listed.split("\0"))].filter((file) => file !== "" && lstatSync(path.join(folder, file), { throwIfNoEntry: false }));
  // Without these two, a Mac adds files and headers of its own, which Linux doesn't know.
  const env = { ...process.env, COPYFILE_DISABLE: "1" };
  return execFileSync("tar", ["--no-xattrs", "-czf", "-", "--null", "-T", "-"], { ...options, env, input: files.join("\0"), stdio: "pipe" });
}

/** Waits until the tests end. Whoever stops hive test stops the tests, which would otherwise go on with no one waiting for them. */
async function end(tests: ChildProcess, stop: (signal: NodeJS.Signals) => void): Promise<Tested> {
  const began = Date.now();
  let stopped = false;
  const onStop = (signal: NodeJS.Signals) => {
    stopped = true;
    stop(signal);
  };
  for (const signal of STOPS) process.on(signal, onStop);
  try {
    const [code] = (await once(tests, "close")) as [number | null]; // Unlike exit, it comes once all their output has.
    return { code: stopped ? code || 1 : (code ?? 1), stopped, seconds: Math.round((Date.now() - began) / 1000) };
  } finally {
    for (const signal of STOPS) process.off(signal, onStop);
  }
}
