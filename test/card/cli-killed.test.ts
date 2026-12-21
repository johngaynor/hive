// Starts hive: run, resume, stop, watch
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { cardsOf } from "../../herdr/mods/hive/cards.ts";
import { END } from "../../src/factory/factory.ts";
import { readLog } from "../../src/card/log.ts";
import { git } from "../../src/git/git.ts";
import { agentIn, agentLeftIn, isLocked, lockRun, readRun, saveRun } from "../../src/card/run-file.ts";
import { newWatch, pass } from "../../src/watch/watch.ts";
import { makeWorktree } from "../../src/git/worktree.ts";
import { clonedRepo, fakeClaude, fakeGh, ghPull, newRun, until } from "../fake-claude.ts";
import { CLI, FACTORY, asks, hive, workingClaude } from "../fake-cli.ts";
import { remember } from "../leftovers.ts";

test("when hive is killed, its agent goes on alone, and no second one starts beside it", async (t) => {
  const claude = fakeClaude(t, [asks]);
  const agent = path.join(claude.folder, "agent");
  writeFileSync(path.join(claude.folder, "claude"), `#!/bin/sh\necho $$ >> "${agent}"\nexec sleep 20\n`);
  const { checkout } = clonedRepo(t);
  const folder = path.join(`${checkout}-worktrees`, "a-card");
  const running = spawn(process.execPath, [CLI, "run", FACTORY, "A card"], { cwd: checkout, stdio: "ignore" });
  const noted = () => existsSync(agent) && existsSync(git(folder, "rev-parse", "--path-format=absolute", "--git-path", "hive-agent.lock"));
  await until("the agent is noted", noted);
  remember();
  running.kill("SIGKILL");
  await once(running, "exit");

  const pid = readFileSync(agent, "utf8").trim();
  for (const command of ["resume", "stop"]) {
    const { status, stderr } = hive(folder, command);
    assert.equal(status, 1);
    assert.ok(stderr.endsWith(`Wait until it ends, or stop it with:\n  kill ${pid}\n`), stderr);
  }
  assert.equal(readFileSync(agent, "utf8").trim(), pid, "no other agent started");

  process.kill(Number(pid));
  await until("the agent has ended", () => agentLeftIn(folder) === null);
  assert.notEqual(lockRun(folder), null);
});

/** The lines that the log has on the steps of the card called `name`. */
const logOf = (checkout: string, name: string) => readLog(path.join(checkout, ".git/hive-log.jsonl")).filter(({ card }) => card === name);

/** Each row is a signal that ends hive, and whether its agent gets it too, or only from hive. */
const KILLED: [how: string, signal: "SIGTERM" | "SIGHUP", both: boolean][] = [
  ["by kill", "SIGTERM", false],
  ["by a SIGHUP of its own", "SIGHUP", false],
  ["with its agent, as when its terminal is closed", "SIGHUP", true],
];
for (const [how, signal, both] of KILLED) {
  test(`a hive that is killed ${how} says so, its agent ends, and hive resume runs the step again`, async (t) => {
    const { started, finish } = workingClaude(t);
    fakeGh(t);
    const { checkout } = clonedRepo(t);
    const folder = path.join(`${checkout}-worktrees`, "a-card");
    const running = spawn(process.execPath, [CLI, "run", FACTORY, "A card"], { cwd: checkout, stdio: "ignore", detached: true });
    await until("the agent is at work", () => existsSync(started));
    remember();
    const exited = once(running, "exit", { signal: AbortSignal.timeout(10_000) });
    process.kill(both ? -running.pid! : running.pid!, signal);
    assert.deepEqual(await exited, [null, signal]);
    await until("the agent has ended", () => !isLocked(folder));

    const logged = logOf(checkout, "a-card");
    assert.deepEqual(logged.map(({ step, event }) => [step, event]), [["plan", "started"], ["plan", "killed"]]);
    assert.equal(typeof logged[1]!.seconds, "number");
    const stands = async () => {
      const [card] = cardsOf([checkout]).cards;
      const [status] = await pass(newWatch(checkout));
      return [card!.status, card!.text, card!.resume !== null, status!.text, status!.needsYou, status!.resume];
    };
    assert.deepEqual(await stands(), ["Stuck", "hive was killed during plan", true, "hive was killed during plan", true, true]);

    finish();
    assert.match(hive(folder, "resume").stdout, /^Running plan,[^]*\nplan needs you\./);
    assert.deepEqual(await stands(), ["Asking", "plan asks: Text or a number?", false, "plan asks you: Text or a number?", true, true]);
  });
}

test("the steps that a watch was running go on when it is killed, and the next one goes on from there", async (t) => {
  const { finish } = workingClaude(t);
  fakeGh(t).set({ "card/one": ghPull({ mergeable: "CONFLICTING" }), "card/two": ghPull({ mergeable: "CONFLICTING", url: "https://gh.test/2" }) });
  const { checkout } = clonedRepo(t);
  const folders = ["One", "Two"].map((card) => {
    const { folder } = makeWorktree(checkout, card);
    saveRun({ ...newRun(card, folder), handoffs: [{ step: "pr", text: "The link.", next: END, session: "main", answers: [] }] });
    return folder;
  });
  const watching = spawn(process.execPath, [CLI, "watch"], { cwd: checkout, stdio: "ignore", detached: true });
  await until("both agents are at work", () => folders.every((folder) => agentIn(folder) !== null));
  remember();
  const exited = once(watching, "exit", { signal: AbortSignal.timeout(10_000) });
  watching.kill("SIGTERM");
  assert.deepEqual(await exited, [null, "SIGTERM"]);
  assert.deepEqual(cardsOf([checkout]).cards.map(({ status }) => status), ["Working", "Working"]);

  const next = newWatch(checkout);
  for (const { text } of await pass(next)) assert.match(text, /^pr is running/);
  finish();
  await Promise.all(next.working.values());
  for (const folder of folders) assert.equal(readRun(folder)!.handoffs.at(-1)!.text, "Text or a number?");
  for (const name of ["one", "two"]) assert.deepEqual(logOf(checkout, name).map(({ step, event }) => [step, event]), [["pr", "started"], ["pr", "needs-human"]]);
});
