// Stops all that a test started and left running, however the test ended. One
// process left behind can hold the output of its test file open, and Node's test
// runner waits for that file forever. A test file that imports this has it done
// after each of its tests, before the test's own cleanup takes the folders away.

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

/** Every process there is, but for those that have ended and wait for their parent to ask how, and the ps that tells of them. */
function processes(): Process[] {
  const { pid: ps, stdout, stderr } = spawnSync("ps", ["-A", "-o", "pid=,ppid=,stat=,lstart="], { encoding: "utf8", env: { ...process.env, PATH, LC_ALL: "C", TZ: "UTC" } });
  const found = [...(stdout ?? "").matchAll(/^ *(\d+) +(\d+) +(\S+) +(.*\S) *$/gm)].flatMap(([, pid, parent, stat, started]) =>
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

afterEach(async (t) => {
  // They are paused first, until a look finds no new one, so that none can start another while they are killed.
  const left = new Map<number, Process>();
  for (let more = started(); more.length > 0; more = started().filter(({ pid }) => !left.has(pid))) {
    for (const one of more) {
      send("SIGSTOP", one);
      left.set(one.pid, one);
    }
  }
  remembered.clear();
  if (left.size === 0) return;
  for (const one of [...left.values()].reverse()) send("SIGKILL", one); // Children first, since the system can wake a paused one whose parent goes.

  const still = () => processes().filter(({ pid, started }) => left.get(pid)?.started === started);
  const end = Date.now() + 10_000;
  let running = still();
  for (; running.length > 0 && Date.now() < end; running = still()) await setTimeout(20);
  if (running.length === 0) return;
  const said = `the test left processes that can't be stopped: ${running.map(({ pid }) => pid).join(", ")}`;
  (t as { diagnostic: (text: string) => void }).diagnostic(said); // Node doesn't show what a hook throws after a test that failed.
  assert.fail(said);
});
