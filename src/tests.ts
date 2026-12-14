// Runs a repo's tests, here or on another machine. Every run that an agent
// makes comes through here, and nothing else in hive knows how the tests run,
// or chooses where.

import { execFileSync, spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { once } from "node:events";
import { lstatSync, readFileSync } from "node:fs";
import path from "node:path";
import { HiveError } from "./error.ts";
import { readFactory } from "./factory.ts";
import { logTests } from "./log.ts";
import type { Tested } from "./log.ts";
import { position } from "./run.ts";
import { isLocked, lockTests, readRun } from "./store.ts";
import { saidBy } from "./worktree.ts";

const STOPS = ["SIGINT", "SIGTERM", "SIGHUP"] as const;

/** It never asks for a password, since no one may be there. It gives up on a machine it can't reach, and on a lost connection after 5 minutes, but never on a slow run. */
const SSH = ["-T", ...["BatchMode=yes", "ConnectTimeout=10", "ServerAliveInterval=30", "ServerAliveCountMax=10"].map((option) => `-o${option}`)];

/** How ssh ends when it can't connect or loses the connection, and how take-tests.sh does when it can't run the tests. */
const NOT_RUN = 255;

/**
 * Runs all the tests of `checkout`, with their output as it comes, and gives
 * back the exit code. They run on the machine that HIVE_TESTS_ON names, if it
 * does, and otherwise here. There is no time limit, since a busy machine can
 * make any run a long one. While a step of a card is running there, the run is
 * logged as that step's.
 */
export async function runTests(checkout: string): Promise<number> {
  const free = lockTests(checkout);
  if (free === null) throw new HiveError("The tests are running in this checkout already. Wait until they end.");
  try {
    const run = readRun(checkout);
    const machine = process.env.HIVE_TESTS_ON;
    const test = async () => (machine ? await testThere(checkout, machine) : null) ?? (await testHere(checkout));
    const inStep = run !== null && isLocked(checkout);
    const { code } = inStep ? await logTests(run, position(readFactory(run.factory), run).next, test) : await test();
    return code;
  } finally {
    free();
  }
}

/** Every repo runs its tests with just test, so hive needn't know how. */
async function testHere(folder: string): Promise<Tested> {
  const tests = spawn("just", ["test"], { cwd: folder, stdio: "inherit" });
  try {
    return await end(tests, (signal) => tests.kill(signal));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    throw new HiveError("just isn't installed, or isn't on your PATH");
  }
}

/** Runs them on `machine`, over SSH. When they can't run there, or the connection is lost before they end, it says so and gives back null. */
async function testThere(folder: string, machine: string): Promise<Tested | null> {
  console.error(`Running the tests on ${machine}.`);
  try {
    const files = pack(folder);
    const script = readFileSync(path.join(import.meta.dirname, "take-tests.sh"), "utf8");
    const command = `exec bash -c '${script.replaceAll("'", "'\\''")}' hive ${files.length}`;
    // Detached, so that Ctrl-C doesn't reach ssh, which would end before the tests there have stopped.
    const ssh = spawn("ssh", [...SSH, "--", machine, command], { stdio: ["pipe", "inherit", "inherit"], detached: true });
    ssh.stdin.on("error", () => {}); // ssh may end without reading it all. How it ended says why.
    ssh.stdin.write(files);
    // The tests there stop when this ends, which it also does if hive is killed. A second stop doesn't wait for them.
    const tested = await end(ssh, () => (ssh.stdin.destroyed ? ssh.kill() : ssh.stdin.destroy()));
    if (tested.stopped || (ssh.exitCode !== null && ssh.exitCode !== NOT_RUN)) return { ...tested, on: machine };
  } catch (error) {
    console.error(saidBy(error));
  }
  console.error(`The tests didn't run to their end on ${machine}, so they run here, from the start.`);
  return null;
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
    const [code] = (await once(tests, "exit")) as [number | null];
    return { code: stopped ? code || 1 : (code ?? 1), stopped };
  } finally {
    for (const signal of STOPS) process.off(signal, onStop);
  }
}
