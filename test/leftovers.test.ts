// Starts hive: test
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { commands, until } from "./fake-claude.ts";
import "./leftovers.ts";

const { NODE_TEST_CONTEXT: _, ...env } = process.env; // With it, node takes what is run here for a test file of the run that it is in.

/** Sends each of those processes `signal`, or nothing with 0, and gives back those that were there. */
function running(pids: number[], signal: "SIGKILL" | 0): number[] {
  return pids.filter((pid) => {
    try {
      return process.kill(pid, signal); // It throws when there is none.
    } catch {
      return false;
    }
  });
}

test("tests that fail partway leave nothing running, so their run ends and shows why they failed", async (t) => {
  const folder = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-")));
  t.after(() => rmSync(folder, { recursive: true }));
  const noted = path.join(folder, "pids");
  writeFileSync(noted, "");
  const run = spawn(process.execPath, ["--test", path.join(import.meta.dirname, "partway.ts")], { env: { ...env, PARTWAY: noted }, stdio: ["ignore", "pipe", "pipe"] });
  let said = "";
  for (const output of [run.stdout, run.stderr]) output.on("data", (chunk: Buffer) => (said += chunk));
  const [ended] = await once(run, "close", { signal: AbortSignal.timeout(30_000) }).catch(() => ["not in 30 seconds"]);

  const pids = readFileSync(noted, "utf8").split(/\s+/).filter((pid) => pid !== "").map(Number);
  const left = running(pids, "SIGKILL"); // One that is left has no parent here to know it by.
  assert.deepEqual({ ended, started: pids.length, left }, { ended: 1, started: 6, left: [] }, said);
  for (const why of ["failed partway while hive runs", "test timed out after 5000ms", "failed partway once hive was killed"]) assert.ok(said.includes(why), said);
});

/** What more there can be to a signal that a file gets, as the name of its test says it: something else in the file's process listens for it too, as runRoutine does in the tests that call it themselves, or it comes twice, as when Ctrl-C is pressed again. */
const HEARD = ", also when hive's own code listens for it there";
const TWICE = ", also when it comes again while ps looks for that";

/** Each row is the signal that the process group of the file gets, and what more there is to it. */
const STOPPED: [signal: NodeJS.Signals, more: string][] = [
  ["SIGTERM", ""],
  ["SIGINT", ""],
  ["SIGHUP", ""],
  ["SIGINT", HEARD],
  ["SIGINT", TWICE],
];

for (const [signal, more] of STOPPED) {
  test(`a test file that gets ${signal} partway through a test stops what the test started, ends by that signal and starts no other test${more}`, async (t) => {
    const folder = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-")));
    t.after(() => rmSync(folder, { recursive: true }));
    const noted = path.join(folder, "pids");
    const lines = () => (existsSync(noted) ? readFileSync(noted, "utf8").split("\n").slice(0, -1) : []);
    // Once the file cut is there, the next ps of leftovers.ts, which it knows by how that asks, is ended partway through what it prints, by a signal to the whole group.
    const cut = path.join(folder, "cut");
    commands(t, { ps: `case "$*" in *pid=,ppid=*) if rm "${cut}" 2> /dev/null; then echo "1 0 S Thu Jan  1 00:00:00 2026"; kill -${signal.slice("SIG".length)} 0; exit 1; fi ;; esac\nPATH="${env.PATH}" exec ps "$@"` });
    // As run.ts starts the process of a file, since the runner of node --test hears the signals itself. The file's own temporary folders go in this one, as the signal ends it before it can remove them.
    const options = ["--test-timeout=120000", `--import=${import.meta.resolve("./ends.ts")}`];
    const its = { ...env, PATH: process.env.PATH, TMPDIR: folder, STOPPED: noted, ...(more === HEARD ? { STOPPED_HEARS: "yes" } : {}) };
    const file = spawn(process.execPath, [...options, path.join(import.meta.dirname, "stopped.ts")], { env: its, stdio: ["ignore", "pipe", "pipe"], detached: true });
    let said = "";
    for (const output of [file.stdout, file.stderr]) output.on("data", (chunk: Buffer) => (said += chunk));
    await until("the test has started its processes", () => lines().length > 0 || file.exitCode !== null, 30);
    assert.equal(file.exitCode, null, said);

    const closed = once(file, "close", { signal: AbortSignal.timeout(30_000) }).catch(() => "not in 30 seconds");
    if (more === TWICE) writeFileSync(cut, "");
    process.kill(-file.pid!, signal);
    const ended = await closed;
    const [started, ...later] = lines();
    const pids = started!.split(" ").map(Number);
    await until("they have gone", () => running(pids, 0).length === 0).catch(() => {}); // A kill takes a moment. What is left is told of below.
    const left = running(pids, "SIGKILL");
    assert.deepEqual({ ended, started: pids.length, left, later }, { ended: [null, signal], started: 3, left: [], later: [] }, said);
    assert.ok(!existsSync(cut), "no ps was ended partway");
  });
}
