// Runs a repo's tests, here or on another machine. Every run that an agent
// makes comes through here, and nothing else in hive knows how the tests run,
// or chooses where.

import { execFile, execFileSync, spawn } from "node:child_process";
import type { ChildProcess, ChildProcessByStdio } from "node:child_process";
import { once } from "node:events";
import { lstatSync, readFileSync } from "node:fs";
import path from "node:path";
import type { Readable, Writable } from "node:stream";
import { setTimeout } from "node:timers/promises";
import { promisify } from "node:util";
import { HiveError } from "./error.ts";
import { readFactory } from "./factory.ts";
import { logTests } from "./log.ts";
import type { Tested } from "./log.ts";
import { position } from "./run.ts";
import { isLocked, lockTests, noteTests, readRun, reportTests, testsReport } from "./store.ts";
import { saidBy } from "./worktree.ts";

const STOPS = ["SIGINT", "SIGTERM", "SIGHUP"] as const;

/** It never asks for a password, since no one may be there. It gives up on a machine it can't reach, and on a lost connection after 5 minutes, but never on a slow run. */
const SSH = ["-T", ...["BatchMode=yes", "ConnectTimeout=10", "ServerAliveInterval=30", "ServerAliveCountMax=10"].map((option) => `-o${option}`)];

/** How ssh ends when it can't connect or loses the connection, and how take-tests.sh does when it can't run the tests. */
const NOT_RUN = 255;

/** How long the other machines get to answer once one is free, in milliseconds, so that the least busy can be chosen. */
const GRACE = 500;

/** How long a machine has to say whether it can take a run, in milliseconds. It is never a limit on a run. */
const CHECK_LIMIT = 30_000;

/** A count of the tests that have passed and failed, which take-tests.sh puts in their output, and one that has come only in part. */
const COUNT = /\x1e(\d+) (\d+)\x1e/g;
const COUNT_IN_PART = /\x1e[\d ]*$/;

/**
 * Runs all the tests of `checkout`, with their output as it comes, and gives
 * back the exit code. They run on one of the machines that HIVE_TESTS_ON names,
 * with a space between them, and without any they run here. There is no time
 * limit, since a busy machine can make any run a long one. While a step of a
 * card is running there, the run is logged as that step's.
 */
export async function runTests(checkout: string): Promise<number> {
  const free = lockTests(checkout);
  if (free === null) throw new HiveError("The tests are running in this checkout already. Wait until they end.");
  try {
    const run = readRun(checkout);
    const machines = otherMachines();
    const test = async () => (machines.length > 0 ? await testAway(checkout, machines) : null) ?? (await testHere(checkout));
    const inStep = run !== null && isLocked(checkout);
    const { code } = inStep ? await logTests(run, position(readFactory(run.factory), run).next, test) : await test();
    return code;
  } finally {
    free();
  }
}

/** The machines that HIVE_TESTS_ON names. */
function otherMachines(): string[] {
  return (process.env.HIVE_TESTS_ON ?? "").split(/\s+/).filter((machine) => machine !== "");
}

/** One of the other machines, and whether it has a run going, or else why it can't take any. */
export type Machine = { machine: string; busy: boolean; why: null } | { machine: string; why: string };

/** Asks each of the other machines how it stands. */
export async function askMachines(): Promise<Machine[]> {
  const asked = otherMachines().map(async (machine): Promise<Machine> => {
    try {
      const { stdout } = await promisify(execFile)("ssh", ["-oConnectTimeout=5", ...takeTests(machine, "check")], { timeout: CHECK_LIMIT });
      return { machine, busy: !/^hive has 0 runs$/m.test(stdout), why: null };
    } catch (error) {
      if ((error as { killed?: boolean }).killed) return { machine, why: `it gave no answer in ${CHECK_LIMIT / 1000} seconds` };
      // What the script says starts with the machine's name. When ssh itself failed, why comes last.
      const said = saidBy(error).split("\n");
      const why = said.find((line) => line.startsWith(`${machine}: `))?.slice(`${machine}: `.length) ?? said.at(-1)!;
      return { machine, why };
    }
  });
  return Promise.all(asked);
}

/** Every repo runs its tests with just test, so hive needn't know how. They can report how far they are in the file that HIVE_TESTS_REPORT names. */
async function testHere(folder: string): Promise<Tested> {
  noteTests(folder, "running the tests");
  const tests = spawn("just", ["test"], { cwd: folder, stdio: "inherit", env: { ...process.env, HIVE_TESTS_REPORT: testsReport(folder) } });
  try {
    return await end(tests, (signal) => tests.kill(signal));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    throw new HiveError("just isn't installed, or isn't on your PATH");
  }
}

/** Runs them on whichever of `machines` is free first. When one can't run them to their end, the others are asked again. Gives back null when none could, having said so. */
async function testAway(folder: string, machines: string[]): Promise<Tested | null> {
  try {
    let files: Buffer | undefined;
    for (let left = machines; left.length > 0; ) {
      noteTests(folder, `waiting to run the tests on ${left.join(" or ")}`);
      files ??= pack(folder);
      const asked = left.map(ask);
      const free = await firstFree(asked);
      for (const { ssh } of asked) {
        if (ssh === free?.ssh) continue;
        ssh.kill(); // This gives up the run's place in the queue there.
        ssh.stdout.destroy(); // It may hold an answer that no one reads, which would keep hive from ending.
      }
      if (free === null) break;

      const { machine, ssh } = free;
      noteTests(folder, `running the tests on ${machine}`);
      console.error(`Running the tests on ${machine}.`);
      show(ssh.stdout, folder);
      ssh.stdin.write(`${files.length}\n`);
      ssh.stdin.write(files);
      // The tests there stop when this ends, which it also does if hive is killed. A second stop doesn't wait for them.
      const tested = await end(ssh, () => (ssh.stdin.destroyed ? ssh.kill() : ssh.stdin.destroy()));
      if (tested.stopped || (ssh.exitCode !== null && ssh.exitCode !== NOT_RUN)) return { ...tested, on: machine };
      console.error(`The tests didn't run to their end on ${machine}.`);
      left = left.filter((other) => other !== machine);
    }
  } catch (error) {
    console.error(saidBy(error));
  }
  console.error("No other machine could run the tests, so they run here, from the start.");
  return null;
}

/** A machine that was asked to run the tests. */
interface Asked {
  machine: string;
  ssh: ChildProcessByStdio<Writable, Readable, null>;
  /** How busy it is for each processor it has, once it is its turn there. It fails when the machine can't run them. */
  free: Promise<number>;
}

/** Asks `machine`, over SSH, to run the tests as soon as it is free. */
function ask(machine: string): Asked {
  // Detached, so that Ctrl-C doesn't reach ssh, which would end before the tests there have stopped.
  const ssh = spawn("ssh", takeTests(machine), { stdio: ["pipe", "pipe", "inherit"], detached: true });
  ssh.stdin.on("error", () => {}); // ssh may end without reading it all. How it ended says why.
  const free = new Promise<number>((resolve, reject) => {
    let said = "";
    const listen = (chunk: Buffer) => {
      said += chunk;
      const [, load, processors] = /^hive ready (\S*) (\S*)\n/m.exec(said) ?? [];
      if (load === undefined) return;
      ssh.stdout.off("data", listen).pause(); // The rest is the tests' own.
      resolve(Number(load) / Number(processors));
    };
    ssh.stdout.on("data", listen);
    ssh.once("close", reject);
    ssh.once("error", ({ message }) => {
      console.error(`${machine}: ${message}`);
      reject();
    });
  });
  return { machine, ssh, free };
}

/** Shows what the tests of `folder` print on another machine, as it comes, and takes out the counts, which go in their report here. */
function show(output: Readable, folder: string): void {
  let part = "";
  output.on("data", (chunk: Buffer) => {
    const text = (part + chunk.toString("latin1")).replaceAll(COUNT, (_, passed, failed) => { // latin1 keeps each byte as it is.
      try {
        reportTests(folder, { passed: Number(passed), failed: Number(failed) });
      } catch {
        // Such as a disk that is full. The tests count for more than how far they are.
      }
      return "";
    });
    part = COUNT_IN_PART.exec(text)?.[0] ?? "";
    if (process.stdout.write(text.slice(0, text.length - part.length), "latin1")) return;
    output.pause(); // Whoever reads this is slower than the tests.
    process.stdout.once("drain", () => output.resume());
  });
  output.on("end", () => process.stdout.write(part, "latin1")); // It was the tests' own after all.
  output.resume();
}

/** Waits until one of them is free, and gives back the least busy of those that are by then. Gives null when none can run the tests. */
async function firstFree(asked: Asked[]): Promise<Asked | null> {
  const free: { asked: Asked; load: number }[] = [];
  const answers = asked.map(async (one) => free.push({ asked: one, load: await one.free }));
  const all = Promise.allSettled(answers);
  await Promise.any(answers).catch(() => {});
  await Promise.race([all, setTimeout(GRACE, undefined, { ref: false })]);
  return free.sort((a, b) => a.load - b.load)[0]?.asked ?? null;
}

/** What to give ssh to run take-tests.sh on `machine`. */
function takeTests(machine: string, ...more: string[]): string[] {
  const script = readFileSync(path.join(import.meta.dirname, "take-tests.sh"), "utf8");
  return [...SSH, "--", machine, `exec bash -c ${[script, "hive", machine, ...more].map(quoted).join(" ")}`];
}

/** Quotes it for any shell that the other machine may have. */
function quoted(text: string): string {
  return `'${text.replaceAll("'", "'\\''")}'`;
}

/** The checkout as it stands, with what isn't committed and without what git ignores, as a gzipped tar. */
function pack(folder: string): Buffer {
  const options = { cwd: folder, maxBuffer: Infinity };
  const listed = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { ...options, encoding: "utf8" });
  // Git lists a deleted file until that is committed, and one in conflict several times.
  const files = [...new Set(listed.split("\0"))].filter((file) => file !== "" && lstatSync(path.join(folder, file), { throwIfNoEntry: false }));
  // Without these two, a Mac adds files and headers of its own, which Linux doesn't know.
  const env = { ...process.env, COPYFILE_DISABLE: "1" };
  return execFileSync("tar", ["--no-xattrs", "-czf", "-", "--null", "-T", "-"], { ...options, env, input: files.join("\0"), stdio: "pipe" });
}

/** Waits until the tests end. Whoever stops hive test stops the tests, which would otherwise go on with no one waiting for them. */
async function end(tests: ChildProcess, stop: (signal: NodeJS.Signals) => void): Promise<Tested> {
  let stopped = false;
  const onStop = (signal: NodeJS.Signals) => {
    stopped = true;
    stop(signal);
  };
  for (const signal of STOPS) process.on(signal, onStop);
  try {
    const [code] = (await once(tests, "close")) as [number | null]; // Unlike exit, it comes once all their output has.
    return { code: stopped ? code || 1 : (code ?? 1), stopped };
  } finally {
    for (const signal of STOPS) process.off(signal, onStop);
  }
}
