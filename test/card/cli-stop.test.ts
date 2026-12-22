// Starts hive: run, stop, resume, answer, carry-on
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { setTimeout } from "node:timers/promises";
import { promisify } from "node:util";
import { cardsOf } from "../../herdr/mods/hive/cards.ts";
import { readLog } from "../../src/card/log.ts";
import { agentIn, holdOf, isLocked, readRun, saveRun } from "../../src/card/run-file.ts";
import { stopRun } from "../../src/card/stop.ts";
import { HiveError } from "../../src/error.ts";
import { newWatch, pass } from "../../src/watch/watch.ts";
import { SERVICES_YAML, clonedRepo, copyOfFactory, fakeClaude, fakeDocker, swap, until } from "../fake-claude.ts";
import { CLI, FACTORY, asks, hive, workingClaude } from "../fake-cli.ts";
import { idle, watched } from "../fake-watch.ts";
import { remember } from "../leftovers.ts";

interface Interrupted {
  /** What the run waits for when hive stop interrupts it. */
  at: string;
  /** The words of that git command, or none when it is claude. */
  git?: string;
  /** Whether claude has been told what to do by then. */
  began: boolean;
  /** What the log has of the step. */
  log: string[];
  /** The command that goes on with the run. */
  goOn: string[];
}
const INTERRUPTED: Interrupted[] = [
  { at: "claude", began: true, log: ["started"], goOn: ["resume"] },
  { at: "claude", began: true, log: ["started"], goOn: ["answer", "Do it differently"] },
  { at: "the git that asks GitHub for hive.yaml", git: "ls-remote", began: false, log: ["started"], goOn: ["resume"] },
  { at: "the git that looks for an origin, which takes a failure for none", git: "remote get-url origin", began: false, log: ["started"], goOn: ["resume"] },
  { at: "the git that finds the log as the step starts", git: "--git-common-dir", began: false, log: [], goOn: ["resume"] },
  { at: "the git that finds where to save the hand-off", git: "--git-path hive-run.json", began: true, log: ["started", "needs-human"], goOn: ["resume"] },
];
for (const { at, git: words, began, log, goOn } of INTERRUPTED) {
  test(`hive stop ends a run that waits for ${at}, and hive ${goOn[0]} runs its step again`, async (t) => {
    const { PATH } = process.env;
    const claude = fakeClaude(t, [asks]);
    const [started, ended, told, says] = ["started", "ended", "told", "says"].map((name) => path.join(claude.folder, name)) as [string, string, string, string];
    writeFileSync(says, asks);
    // In the run with HOLD, it goes on until it is interrupted, and takes a moment over it.
    const hold = `trap 'sleep 0.5; touch "${ended}"; exit 1' INT; touch "${started}"; while :; do sleep 0.1; done`;
    writeFileSync(path.join(claude.folder, "claude"), `#!/bin/sh\ncat > "${told}"\n[ -n "$HOLD" ] || exit 1\n${words === undefined ? hold : `cat "${says}"`}\n`);
    const isIt = `[ -n "$HOLD" ] && [ ! -e "${ended}" ] && [ ${began ? "" : "! "}-e "${told}" ]`; // The same git command may run before claude too.
    const heldGit = words === undefined ? "" : `case "$* $(pwd)" in *"${words}"*-worktrees/*) if ${isIt}; then ${hold}; fi ;; esac`;
    writeFileSync(path.join(claude.folder, "git"), `#!/bin/sh\n${heldGit}\nPATH="${PATH}" exec git "$@"\n`, { mode: 0o755 });
    const { checkout } = clonedRepo(t);
    const folder = path.join(`${checkout}-worktrees`, "a-card");

    // It has a process group of its own, as in a terminal, or the interrupt would reach these tests.
    const running = spawn(process.execPath, [CLI, "run", FACTORY, "A card"], { cwd: checkout, env: { ...process.env, HOLD: "yes" }, stdio: ["ignore", "ignore", "pipe"], detached: true });
    let printed = "";
    running.stderr.on("data", (text) => (printed += text));
    await until(`it waits for ${at}`, () => existsSync(started));
    remember();
    const closed = once(running, "close", { signal: AbortSignal.timeout(10_000) });
    closed.catch(() => {}); // What fails before it is awaited is what there is to say.
    // It isn't waited for with hive(), which would keep this process from seeing that the run has ended, and ps lists the run until then.
    const { stdout } = await promisify(execFile)(process.execPath, [CLI, "stop"], { cwd: folder });
    const ways = `  node ${CLI} resume\n  node ${CLI} answer "<what to change>"\n`;
    assert.match(stdout, /^The card has stopped\./);
    assert.ok(stdout.endsWith(`:\n${ways}`), stdout);
    assert.ok(existsSync(ended), `it waited for ${at} to end`);
    assert.equal(isLocked(folder), false);

    const [code] = await closed;
    assert.equal(code, 130);
    assert.ok(printed.endsWith(`Stopped before plan was done. To run it again, as it was or with what to do differently:\n  cd "${folder}"\n${ways}`), printed);
    assert.deepEqual(readRun(folder)!.handoffs, []);
    assert.deepEqual(readLog(path.join(checkout, ".git/hive-log.jsonl")).map(({ step, event }) => [step, event]), log.map((event) => ["plan", event]));
    assert.equal(existsSync(told), began, "no claude starts after the interrupt");
    assert.equal(holdOf(folder).isOn(), true, "no watch is to run it either");
    const [card] = cardsOf([folder]).cards;
    assert.deepEqual([card!.status, card!.text, card!.resume !== null, card!.stop], ["Stuck", "stopped before plan was done", true, null]);

    rmSync(told, { force: true });
    assert.match(hive(folder, ...goOn).stdout, /^Running plan,/);
    assert.equal(holdOf(folder).isOn(), false);
    assert.ok(readFileSync(told, "utf8").includes(goOn[1] ?? "A card"));
  });
}

/** Each row is a way to stop a run from outside it while its step's agent works: hive stop in the card's worktree, or Ctrl-C on hive run, which reaches its whole process group as in a terminal. `holds` is whether that keeps a watch from the card. */
const STOPPED_BY: [how: string, holds: boolean, stop: (folder: string, pid: number) => Promise<void>][] = [
  [
    "hive stop",
    true,
    async (folder) => {
      const { stdout } = await promisify(execFile)(process.execPath, [CLI, "stop"], { cwd: folder });
      assert.match(stdout, /^The card has stopped\./);
    },
  ],
  [
    "Ctrl-C",
    false,
    async (_folder, pid) => {
      process.kill(-pid, "SIGINT");
    },
  ],
];

for (const [how, holds, stop] of STOPPED_BY) test(`${how} ${holds ? "holds the card" : "puts no hold on the card"}, brings down the services that the step it stops had up, with their volumes, and removes the file that says where they were`, async (t) => {
  const factory = copyOfFactory(t);
  swap(factory, "factory.yaml", "x-services: none\n", "x-services: data\n");
  const { checkout, commitToOrigin } = clonedRepo(t);
  commitToOrigin("hive.yaml", SERVICES_YAML);
  const docker = fakeDocker(t);
  const { started } = workingClaude(t);
  const folder = path.join(`${checkout}-worktrees`, "a-card");
  const env = path.join(folder, ".hive-services.env");

  // It has a process group of its own, as in a terminal, or the interrupt would reach these tests.
  const running = spawn(process.execPath, [CLI, "run", factory, "A card"], { cwd: checkout, stdio: "ignore", detached: true });
  await until("its agent is at work", () => existsSync(started));
  remember();
  const closed = once(running, "close", { signal: AbortSignal.timeout(10_000) });
  closed.catch(() => {}); // What fails before it is awaited is what there is to say.
  assert.ok(existsSync(env), "the services are up while the agent works");
  await stop(folder, running.pid!);
  const [code] = await closed;
  assert.equal(code, 130);
  assert.equal(docker.calls().at(-1), "compose -p hive-a-card down -v");
  assert.equal(existsSync(env), false);
  assert.equal(holdOf(folder).isOn(), holds);
});

test("a card that a watch had started and that Ctrl-C stopped is run again by a watch's next pass", async (t) => {
  const { checkout, folder } = watched(t, []);
  saveRun({ ...readRun(folder)!, byWatch: true });
  const { started, finish } = workingClaude(t);

  // It has a process group of its own, as in a terminal, or the interrupt would reach these tests.
  const running = spawn(process.execPath, [CLI, "resume"], { cwd: folder, stdio: "ignore", detached: true });
  await until("its agent is at work", () => existsSync(started));
  remember();
  const closed = once(running, "close", { signal: AbortSignal.timeout(10_000) });
  closed.catch(() => {}); // What fails before it is awaited is what there is to say.
  process.kill(-running.pid!, "SIGINT");
  const [code] = await closed;
  assert.equal(code, 130);
  await until("its agent has ended too", () => !isLocked(folder)); // The card counts as running until then.
  assert.equal(holdOf(folder).isOn(), false);
  assert.deepEqual(readRun(folder)!.handoffs, []);

  rmSync(started);
  finish();
  const watch = newWatch(checkout);
  const [status] = await pass(watch);
  await idle(watch);
  assert.match(status!.text, /^plan is running/);
  assert.ok(existsSync(started), "a session has started");
  assert.deepEqual(readRun(folder)!.handoffs.map(({ step, needsHuman }) => [step, needsHuman]), [["plan", true]]);
});

// Its own limit fails it if it ever takes the 20 seconds that it is about.
test("a stop of a card whose agent ignores the interrupt says after 20 seconds that it is still at work, and how to stop it", { timeout: 20_000 }, async (t) => {
  const claude = fakeClaude(t, [asks]);
  const started = path.join(claude.folder, "started");
  // It ends too once the test has, which takes the folder away.
  writeFileSync(path.join(claude.folder, "claude"), `#!/bin/sh\ntrap '' INT\ntouch "${started}"\nwhile [ -d "${claude.folder}" ]; do sleep 0.05; done\n`);
  const { checkout } = clonedRepo(t);
  const folder = path.join(`${checkout}-worktrees`, "a-card");

  // It has a process group of its own, as in a terminal, or the interrupt would reach these tests.
  const running = spawn(process.execPath, [CLI, "run", FACTORY, "A card"], { cwd: checkout, stdio: "ignore", detached: true });
  await until("its agent is at work", () => existsSync(started) && agentIn(folder) !== null);
  const agent = agentIn(folder)!;
  remember();
  const closed = once(running, "close", { signal: AbortSignal.timeout(10_000) });
  closed.catch(() => {}); // What fails before it is awaited is what there is to say.

  const began = Date.now();
  t.mock.timers.enable({ apis: ["Date"], now: began }); // The stop is in this process, and only its 20 seconds go by this clock.
  const said: string[] = [];
  void stopRun(folder).then(
    () => said.push("it has stopped"),
    (error: unknown) => said.push(error instanceof HiveError ? error.message : String(error)),
  );
  const [code] = await closed;
  assert.equal(code, 130, "the hive itself ends at once");
  t.mock.timers.setTime(began + 20_000);
  await setTimeout(300); // It looks every 100 ms.
  assert.equal(said.length, 0, `it still waits, but said: ${said[0]}`);
  t.mock.timers.setTime(began + 20_001);
  await until("the stop has ended", () => said.length > 0);
  assert.deepEqual(said, [`The hive that ran this card was stopped, but its agent is still at work. Wait until it ends, or stop it with:\n  kill ${agent}`]);

  process.kill(agent); // As it says to.
  await until("the agent has ended", () => !isLocked(folder));
});
