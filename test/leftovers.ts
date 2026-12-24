// Stops all that a test started and left running, however the test ended. One
// process left behind can hold the output of its test file open, and Node's test
// runner waits for that file forever. A test file that imports this has it done
// after each of its tests, before the test's own cleanup takes the folders away.
// It is also done when a signal stops the file's process partway through a test,
// as Ctrl-C does, since that signal doesn't reach a hive in a session of its own.
// A process that a command blocks, as with spawnSync, hears the signal only once
// it is back in its event loop, as when its test next waits for something. That
// command has to end first, and so does each other one that the test runs that
// way before then.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { afterEach } from "node:test";
import { setTimeout } from "node:timers/promises";

interface Process {
  pid: number;
  parent: number;
  /** When it started, since ids are used again. */
  started: string;
}

const { PATH } = process.env; // A test may put a ps of its own first.

/** What tests have started whose parent may since have gone, by its id, with when it started. */
const remembered = new Map<number, string>();

/** How often a ps is tried that fails. */
const TRIES = 5;

/** Every process there is, but for those that have ended and wait for their parent to ask how, and the ps that tells of them. */
function processes(): Process[] {
  const look = () => spawnSync("ps", ["-A", "-o", "pid=,ppid=,stat=,lstart="], { encoding: "utf8", env: { ...process.env, PATH, LC_ALL: "C", TZ: "UTC" } });
  let looked = look();
  for (let tries = 1; looked.status !== 0 && tries < TRIES; tries++) looked = look(); // A signal to this process's group, such as a second Ctrl-C, ends the ps too, maybe partway through what it prints.
  const { pid: ps, status, signal, error, stdout, stderr } = looked;
  assert.equal(status, 0, `ps failed ${TRIES} times, the last with ${error?.message ?? signal ?? status}: ${stderr}`);
  const found = [...stdout.matchAll(/^ *(\d+) +(\d+) +(\S+) +(.*\S) *$/gm)].flatMap(([, pid, parent, stat, started]) =>
    stat!.startsWith("Z") || Number(pid) === ps ? [] : [{ pid: Number(pid), parent: Number(parent), started: started! }],
  );
  assert.ok(found.length > 0, `ps told of no process: ${stderr}`);
  return found;
}

/** What this process has started, what is remembered, and all that those have started, each after its parent. */
function started(): Process[] {
  const all = processes();
  const found = new Set(all.filter(({ pid, parent, started }) => parent === process.pid || remembered.get(pid) === started));
  for (const { pid } of found) for (const child of all) if (child.parent === pid) found.add(child); // The loop goes on to those it adds.
  return [...found];
}

/**
 * Notes what runs now. Call it just before you stop or kill a hive, since what
 * that leaves behind is no longer known by its parent. `pids` are processes
 * that have lost theirs already, such as a hive that a chat started.
 */
export function remember(...pids: number[]): void {
  for (const { pid, started: at } of pids.length === 0 ? [] : processes()) if (pids.includes(pid)) remembered.set(pid, at);
  for (const { pid, started: at } of started()) remembered.set(pid, at);
}

function send(signal: NodeJS.Signals, { pid }: Process): void {
  try {
    process.kill(pid, signal);
  } catch {} // It has ended by itself. One that can't be stopped is told of at the end.
}

/** Kills all that tests have started and that still runs, and gives it back by its id. It waits for nothing, so one that it killed can be there for a moment more. */
function killStarted(): Map<number, Process> {
  // They are paused first, until a look finds no new one, so that none can start another while they are killed.
  const left = new Map<number, Process>();
  try {
    for (let more = started(); more.length > 0; more = started().filter(({ pid }) => !left.has(pid))) {
      for (const one of more) {
        send("SIGSTOP", one);
        left.set(one.pid, one);
      }
    }
  } finally {
    for (const one of [...left.values()].reverse()) send("SIGKILL", one); // Children first, since the system can wake a paused one whose parent goes.
  }
  return left;
}

/** The signals that stop a run of the tests: a kill, Ctrl-C, and a terminal that closes. */
const STOPS = ["SIGTERM", "SIGINT", "SIGHUP"] as const;

/** Has a signal that stops this process first stop what its tests have started. It waits for nothing, so that no test goes on meanwhile and starts more. */
function stop(signal: NodeJS.Signals): void {
  try {
    killStarted();
  } finally {
    // Also those of hive's own code, such as runRoutine's, when a test runs it in this process. They would only hear the signal again, and the next test would start.
    for (const one of STOPS) process.removeAllListeners(one);
    process.kill(process.pid, signal);
  }
}

for (const signal of STOPS) process.on(signal, stop);

afterEach(async (t) => {
  const left = killStarted();
  remembered.clear();
  if (left.size === 0) return;

  const still = () => processes().filter(({ pid, started }) => left.get(pid)?.started === started);
  const end = Date.now() + 10_000;
  let running = still();
  for (; running.length > 0 && Date.now() < end; running = still()) await setTimeout(20);
  if (running.length === 0) return;
  const said = `the test left processes that can't be stopped: ${running.map(({ pid }) => pid).join(", ")}`;
  (t as { diagnostic: (text: string) => void }).diagnostic(said); // Node doesn't show what a hook throws after a test that failed.
  assert.fail(said);
});
