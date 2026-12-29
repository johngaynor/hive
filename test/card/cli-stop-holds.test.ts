// Starts hive: run, resume, stop, watch
import assert from "node:assert/strict";
import { execFile, spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { promisify } from "node:util";
import { cardsOf } from "../../src/card/overview.ts";
import { HiveError } from "../../src/error.ts";
import { END } from "../../src/factory/factory.ts";
import { readLog } from "../../src/card/log.ts";
import { fileOf, git } from "../../src/git/git.ts";
import { ChangedRun, handRun, holdOf, isLocked, lockRun, outputOf, readRun, recordOf, runnerOf, saveRun } from "../../src/card/run-file.ts";
import { lockWatch } from "../../src/watch/file.ts";
import { makeWorktree } from "../../src/git/worktree.ts";
import { sharedDefault, strict } from "../factory/imports-shared.ts";
import type { Run } from "../../src/card/run-types.ts";
import { answered, clockOf, clonedRepo, closeRecords, commands, copyOfFactory, fakeClaude, fakeGh, fromChat, ghPull, newRun, spoilRecords, takenOver, until } from "../fake-claude.ts";
import { CLI, FACTORY, STOP, asks, hive, workingClaude } from "../fake-cli.ts";
import { remember } from "../leftovers.ts";

/** Changes the run of the card in `folder` to have `more`, as something other than hive would, straight in its file. */
const change = (folder: string, more: Partial<Run> = { card: "Another card" }) => writeFileSync(fileOf(folder), JSON.stringify({ ...readRun(folder)!, ...more }));

/** Has hive save the run in `folder` as that of a benchmark's trial that ends before build, and gives back `folder`. */
function asTrial(folder: string): string {
  saveRun({ ...readRun(folder)!, trial: { stopBefore: ["build"], repo: "/repo" } });
  return folder;
}

/** The worktree of a benchmark's trial that ends before build, with none of its steps run. */
function newTrial(t: TestContext): string {
  const { folder } = makeWorktree(clonedRepo(t).checkout, "A card");
  saveRun(newRun("A card", folder));
  return asTrial(folder);
}

/** What gh says in a repo with no remote on GitHub, as a trial's is. */
const NO_HOST = "none of the git remotes configured for this repository point to a known GitHub host. To tell gh about a new GitHub host, please use `gh auth login`";

const AUTO_MERGE = { autoMergeRequest: { mergeMethod: "SQUASH" } };
const TURN_OFF = "https://gh.test/1 --disable-auto";
const REFUSED = "auto-merge couldn't be turned off: HTTP 502";
const mayMerge = (why: string) => `GitHub may still merge its pull request by itself, since ${why}\nOnce that is put right, run this again:\n  node ${CLI} stop\n`;

const GOES_ON = `The card has stopped. No hive watch runs it again until you go on with it, as it was or with what to do differently:\n  node ${CLI} resume\n  node ${CLI} answer "<what to change>"\n`;
const CHANGED_AS_IT_RAN = /^The card has stopped\. The run in .*hive-run\.json was changed by something other than hive, so this card can't go on\. .* once its worktree and branch are gone\.\n$/;
const GONE_AS_IT_RAN = /^The card has stopped\. The run that hive saved in .*hive-run\.json is gone, so this card can't go on\. .*\n$/;
const UNREADABLE_AS_IT_RAN = /^The card has stopped\. The run that hive saved in .*hive-run\.json can't be read, so this card can't go on\. .*\n$/;
const UNRECORDED_AS_IT_RAN = /^The card has stopped\. The run in .*hive-run\.json can't be read, so this card can't go on\. .*\n$/;

/** Each row is a way to stop a card that a chat started and whose pull request has auto-merge on, given its folder and the process that the panel has for it, what that prints, what is done to its run first, if anything, and whether auto-merge then can't be turned off. */
const CHAT_STOPS: [how: string, stop: (folder: string, pid: number) => { status: number | null; stdout: string; stderr: string }, says: string | RegExp, first?: (folder: string) => void, refuses?: true][] = [
  ["hive stop", (folder) => hive(folder, "stop"), GOES_ON],
  ["the panel's script for Stop, given the card's process", (_, pid) => spawnSync(process.execPath, [STOP, String(pid)], { encoding: "utf8" }), ""],
  ["once something else has changed its run, hive stop", (folder) => hive(folder, "stop"), CHANGED_AS_IT_RAN, change],
  ["once something else has put in its run that the human has the step, hive stop", (folder) => hive(folder, "stop"), CHANGED_AS_IT_RAN, (folder) => change(folder, { taken: [takenOver(0)] })],
  ["once something else has removed its run, hive stop", (folder) => hive(folder, "stop"), GONE_AS_IT_RAN, (folder) => rmSync(fileOf(folder))],
  ["once something else has put a folder in the place of its run, hive stop", (folder) => hive(folder, "stop"), UNREADABLE_AS_IT_RAN, (folder) => (rmSync(fileOf(folder)), mkdirSync(fileOf(folder)))],
  ["once its run can't be read and hive has no record of it, hive stop", (folder) => hive(folder, "stop"), UNRECORDED_AS_IT_RAN, (folder) => (recordOf(folder).drop(), writeFileSync(fileOf(folder), "{"))],
  ["once something else has changed its run, and with auto-merge that can't be turned off, hive stop", (folder) => hive(folder, "stop"), CHANGED_AS_IT_RAN, change, true],
];
for (const [how, stop, says, first, refuses = false] of CHAT_STOPS) {
  test(`${how} stops a card that a chat started, and its agent`, async (t) => {
    const { started, ended } = workingClaude(t);
    const gh = fakeGh(t);
    gh.set({ "card/a-card": ghPull({ ...AUTO_MERGE, ...(refuses ? { refuses: "HTTP 502" } : {}) }) });
    const { checkout } = clonedRepo(t);
    const folder = path.join(`${checkout}-worktrees`, "a-card");
    const { printed } = await fromChat(checkout, "run", FACTORY, "A card");
    remember(runnerOf(folder) ?? assert.fail(`no hive runs the card: ${printed}`));
    await until("the agent is at work", () => existsSync(started));

    remember();
    first?.(folder);
    const { status, stdout, stderr } = stop(folder, cardsOf([checkout]).cards[0]!.pid!);
    assert.deepEqual([status, stderr], refuses ? [1, mayMerge(REFUSED)] : [0, ""]);
    if (typeof says === "string") assert.equal(stdout, says);
    else assert.match(stdout, says);
    assert.deepEqual(gh.merges().map(({ asked }) => asked), first === undefined ? [] : [TURN_OFF]);
    await until("the hive and its agent have ended", () => !isLocked(folder));
    assert.ok(existsSync(ended), "the agent was interrupted");
    if (first === undefined) assert.deepEqual(readRun(folder)!.handoffs, []);
    else assert.throws(() => readRun(folder), says === UNRECORDED_AS_IT_RAN ? HiveError : ChangedRun);
    assert.match(readFileSync(outputOf(folder), "utf8"), /\nStopped before plan was done\./);
  });
}

/** Has the hive that runs the card in `folder` start, in a process group of its own, as in a terminal, and waits until its agent is at work, which has made `started` then. */
async function runningIn(folder: string, started: string): Promise<void> {
  spawn(process.execPath, [CLI, "resume"], { cwd: folder, stdio: "ignore", detached: true });
  await until("the agent is at work", () => existsSync(started));
  remember();
}

/** Each row is how a trial ends at its last step, the status that the step hands off with, and its hand-off, and what hive stop says. */
const ENDS_MEANWHILE: [how: "done" | "failed" | "asked", status: "done" | "failed" | "needs-human", handoff: string, says: string][] = [
  ["done", "done", "The plan.", "This trial has ended, so none of its steps runs again.\n"],
  ["failed", "failed", "It can't be planned.", "This trial has ended as failed, so none of its steps runs again.\n"],
  ["asked", "needs-human", "Text or a number?", "This trial has ended as asked, so none of its steps runs again.\n"],
];
for (const [how, status, handoff, says] of ENDS_MEANWHILE) {
  test(`hive stop says that a trial has ended when it ends as ${how} once hive stop has looked at it, and its hive has gone`, async (t) => {
    const { started, finish } = workingClaude(t, [answered("main", { status, handoff })]);
    const folder = newTrial(t);
    // hive stop looks for the hold once it has looked at the run, and waits there until the test makes the file gone.
    const here = commands(t, {
      git: `case "$STOPPING $*" in "yes "*hive-stopped*) touch "$(dirname "$0")/looked"; while [ -e "$0" ] && [ ! -e "$(dirname "$0")/gone" ]; do sleep 0.05; done ;; esac\nPATH="${process.env.PATH}" exec git "$@"`,
    });
    await runningIn(folder, started);
    const stopping = promisify(execFile)(process.execPath, [CLI, "stop"], { cwd: folder, env: { ...process.env, STOPPING: "yes" } });
    stopping.catch(() => {}); // What fails before it is awaited is what there is to say.
    await until("hive stop has looked at the run", () => existsSync(path.join(here, "looked")));
    assert.equal(readRun(folder)!.trial!.ended, undefined);
    finish();
    await until("the trial's hive has gone", () => !isLocked(folder));
    writeFileSync(path.join(here, "gone"), "");
    assert.deepEqual(await stopping, { stdout: says, stderr: "" });
    assert.equal(readRun(folder)!.trial!.ended, how);
    assert.equal(isLocked(folder), false);
  });
}

/** Gives a shell script that puts the run in `folder` with `more` in the place of the one there, as the hive that has the card saves it. hive has no record of that run then, so it takes whatever is there. */
function saves(folder: string, more: Partial<Run>): string {
  const file = fileOf(folder);
  writeFileSync(`${file}.next`, JSON.stringify({ ...readRun(folder)!, ...more }));
  recordOf(folder).drop();
  return `cp "${file}.next" "${file}"`;
}

/** Each row is what the hive that has a card has done with it, as a shell script given the card's folder and the file that says who runs it, once hive stop has found that hive and asks for its process group, what hive stop then says, given the folder and that hive's process, and whether the card is held then. The hive goes on with others, as a hive bench does, or with the session that the human has open. */
const LET_GO: [what: string, script: (folder: string, lock: string) => string, says: string | ((folder: string, pid: number) => string), isHeld?: true][] = [
  ["let go of the card", (_, lock) => `rm -f "${lock}"`, "This card isn't running, so there is nothing to stop.\n"],
  ["let go of a benchmark's trial and moved its worktree away", (folder) => `mv "${folder}" "${folder}.removed"`, "This trial's worktree has gone meanwhile, since the trial has ended or its whole benchmark was stopped, so there is nothing left to stop.\n"],
  ["ended a benchmark's trial, which it still has,", (folder) => saves(folder, { trial: { stopBefore: ["build"], repo: "/repo", ended: "done" } }), "This trial has ended, so there is nothing to stop.\n"],
  [
    "opened a step's session for the human",
    (folder) => saves(folder, { taken: [takenOver(0)] }),
    (folder, pid) => `You have build of this card since ${clockOf(readRun(folder)!.taken![0]!.from)}, so there is nothing to stop. Leave its session with /exit, or end it with:\n  kill ${pid}\n`,
    true,
  ],
];
for (const [what, script, says, isHeld = false] of LET_GO) {
  test(`hive stop interrupts nothing when the hive that it found has ${what} by then`, async (t) => {
    const folder = path.join(homedir(), "hive-bench/20261224T041500Z-try-it/one-as-is-1/repo-worktrees/a-card");
    t.after(() => rmSync(path.join(homedir(), "hive-bench"), { recursive: true, force: true }));
    git(clonedRepo(t).checkout, "worktree", "add", "--quiet", "-b", "card/a-card", folder);
    saveRun(newRun("A card", folder));
    const other = spawn("sleep", ["1000"], { stdio: "ignore", detached: true }); // In a process group of its own, as in a terminal.
    t.after(() => other.kill("SIGKILL"));
    const over = once(other, "exit");
    handRun(folder, other.pid!);
    commands(t, { ps: `case "$*" in *pgid*) ${script(folder, fileOf(folder, "hive-run.lock"))} ;; esac\nPATH="${process.env.PATH}" exec ps "$@"` });
    const { status, stdout, stderr } = hive(folder, "stop");
    assert.deepEqual([status, stdout, stderr], [1, "", typeof says === "string" ? says : says(folder, other.pid!)]);
    if (existsSync(folder)) assert.equal(holdOf(folder).isOn(), isHeld);
    other.kill("SIGTERM");
    assert.deepEqual(await over, [null, "SIGTERM"], "it had no interrupt before");
  });
}

test("hive stop of a trial whose run something else has changed as it ran says what is wrong with it, and nothing of a pull request, since a trial has none", async (t) => {
  const { started, ended } = workingClaude(t);
  fakeGh(t).set({ "card/a-card": NO_HOST });
  const folder = newTrial(t);
  await runningIn(folder, started);
  change(folder);
  const { status, stdout, stderr } = hive(folder, "stop");
  assert.deepEqual([status, stderr], [0, ""]);
  assert.match(stdout, CHANGED_AS_IT_RAN);
  assert.ok(existsSync(ended), "the agent was interrupted");
});

/** Each row is where hive stop is refused, with why. */
const UNSTOPPABLE: [where: string, folderOf: (checkout: string, t: TestContext) => string, says: RegExp][] = [
  ["a checkout with no run", (checkout) => checkout, /^This checkout has no run\. /],
  ["a checkout with no run, while the folder of hive's records can't be read", (checkout, t) => (spoilRecords(t), checkout), /^This checkout has no run\. /],
  [
    "a repo's main checkout that something put a run in, while the folder of hive's records can't be read",
    (checkout, t) => (writeFileSync(fileOf(checkout), JSON.stringify(newRun("A card", checkout))), spoilRecords(t), checkout),
    /^(?!.*GitHub may)hive can't tell whether the run in .*hive-run\.json is as it saved it, .*\n$/,
  ],
  [
    "the worktree of a card that isn't running",
    (checkout) => {
      const { folder } = makeWorktree(checkout, "A card");
      saveRun(newRun("A card", folder));
      return folder;
    },
    /^This card isn't running, so there is nothing to stop\.\n$/,
  ],
  [
    "the worktree of a card that isn't running, whose run can't be read and that hive has no record of",
    (checkout) => {
      const { folder } = makeWorktree(checkout, "A card");
      writeFileSync(fileOf(folder), "{");
      return folder;
    },
    /^The run in .*hive-run\.json can't be read, so this card can't go on\. /,
  ],
  [
    "the worktree of a card that asks you something",
    (checkout) => {
      const { folder } = makeWorktree(checkout, "A card");
      saveRun({ ...newRun("A card", folder), handoffs: [{ step: "pr", text: "Which one?", next: null, needsHuman: true, session: "main", answers: [] }] });
      return folder;
    },
    /^This card isn't running, so there is nothing to stop\.\n$/,
  ],
  [
    "the worktree of a benchmark's trial that has ended",
    (checkout) => {
      const { folder } = makeWorktree(checkout, "A card");
      saveRun({ ...newRun("A card", folder), handoffs: [{ step: "pr", text: "The link.", next: END, session: "main", answers: [] }], trial: { stopBefore: [], repo: "/repo", ended: "done" } });
      return folder;
    },
    /^This trial has ended, so there is nothing to stop\.\n$/,
  ],
];
for (const [where, folderOf, says] of UNSTOPPABLE) {
  test(`hive stop is refused in ${where}`, (t) => {
    const { status, stderr } = hive(folderOf(clonedRepo(t).checkout, t), "stop");
    assert.equal(status, 1);
    assert.match(stderr, says);
  });
}

/** Each row is what hive can't do with the folder of its records, how that comes about, and the error that hive run names then. */
const UNKEPT: [what: string, spoil: (t: TestContext) => void, why: string][] = [
  ["read", spoilRecords, "ENOTDIR"],
  ["written", closeRecords, "EACCES"],
];
for (const [what, spoil, why] of UNKEPT) {
  test(`hive run leaves no worktree and no branch behind when the folder of hive's records can't be ${what}`, (t) => {
    const { calls } = fakeClaude(t, [asks]);
    const { checkout } = clonedRepo(t);
    spoil(t);
    const { status, stderr } = hive(checkout, "run", FACTORY, "A card");
    assert.equal(status, 1);
    assert.match(stderr, new RegExp(`^hive can't keep a record of the run in .*hive-run\\.json, since it can't read or write .*/\\.hive/saved-runs/\\w+\\. ${why}: .*\\n$`));
    assert.deepEqual([existsSync(`${checkout}-worktrees/a-card`), git(checkout, "branch", "--list", "card/a-card"), calls().length], [false, "", 0]);
  });
}

/** A card that has been through all its steps, with what GitHub says of its pull request. Its repo is in no space, which only a start needs. */
function ended(t: TestContext, pull: object | string) {
  const claude = fakeClaude(t, [asks]);
  const gh = fakeGh(t);
  gh.set({ "card/a-card": pull });
  const { checkout } = clonedRepo(t, { space: false });
  const { folder } = makeWorktree(checkout, "A card");
  saveRun({ ...newRun("A card", folder), handoffs: [{ step: "pr", text: "The link.", next: END, session: "main", answers: [] }] });
  return { checkout, folder, calls: claude.calls, merges: () => gh.merges().map(({ asked }) => asked) };
}

const HELD = `The card is held. No hive watch sends it back to a step or has GitHub merge it until you go on with it:\n  node ${CLI} resume\n`;

/** Has the card in `folder` go through a factory that has come to extend an import since it started. */
function extendedSince(folder: string, t: TestContext): void {
  const { sha } = sharedDefault(t, () => {}, { ownHome: false });
  saveRun({ ...readRun(folder)!, factory: strict(copyOfFactory(t), sha) });
}

const UNLISTED = "git doesn't list the worktree in this folder, as when it was moved by hand, which git worktree repair puts right when you run it here";

/** Moves the worktree in `folder` without git, which goes on listing it where it was, and gives back where it is. */
function moveByHand(folder: string): string {
  const moved = `${folder}-moved`;
  renameSync(folder, moved);
  return moved;
}

/** Each row is how the pull request of a card at its end stands as hive stop holds the card, what GitHub is asked to do, why it may still merge it, if it may, and what is done to the card first, if anything, which gives back the card's folder when that is another one then. */
const HOLDS: [what: string, pull: object | string, asked: string[], why: string | null, first?: (folder: string, t: TestContext) => string | void][] = [
  ["waits for you to merge it", ghPull(), [], null],
  ["has auto-merge on", ghPull(AUTO_MERGE), [TURN_OFF], null],
  ["has auto-merge on, while its factory has come to extend an import", ghPull(AUTO_MERGE), [TURN_OFF], null, extendedSince],
  ["has auto-merge on that can't be turned off", ghPull({ ...AUTO_MERGE, refuses: "HTTP 502" }), [TURN_OFF], REFUSED],
  ["can't be asked about", "error connecting to api.github.com", [], "GitHub couldn't be asked about its pull request: error connecting to api.github.com"],
  ["can't be found, as its worktree is on no branch", ghPull(AUTO_MERGE), [], "its worktree is on no branch, and needs to go back to card/a-card", (folder) => void git(folder, "checkout", "--quiet", "--detach")],
  ["can't be found, as its worktree was moved by hand", ghPull(AUTO_MERGE), [], UNLISTED, moveByHand],
];
for (const [what, pull, asked, why, first] of HOLDS) {
  test(`hive stop holds a card whose pull request ${what}, until hive resume`, (t) => {
    const { folder: made, calls, merges } = ended(t, pull);
    const folder = first?.(made, t) ?? made;
    const before = readRun(folder);
    const { status, stdout, stderr } = hive(folder, "stop");
    assert.deepEqual(readRun(folder), before);
    assert.equal(stdout, HELD);
    assert.equal(stderr, why === null ? "" : mayMerge(why));
    assert.equal(status, why === null ? 0 : 1);
    assert.equal(holdOf(folder).isOn(), true);
    assert.deepEqual(merges(), asked);

    assert.match(hive(folder, "resume").stdout, /^\S*The run ended after pr\./);
    assert.equal(holdOf(folder).isOn(), false);
    assert.equal(calls().length, 0);
  });
}

/** Each row is how GitHub takes it as hive stop turns auto-merge off for a card that isn't running and whose run something else changed, what GitHub is asked to do, what hive stop adds then to what is wrong, and what is done to the card first, if anything, which gives back where it is then. */
const CHANGED: [what: string, pull: object | string, asked: string[], adds: string, first?: (folder: string) => string][] = [
  ["turns auto-merge off", ghPull(AUTO_MERGE), [TURN_OFF], ""],
  ["says when auto-merge can't be turned off", ghPull({ ...AUTO_MERGE, refuses: "HTTP 502" }), [TURN_OFF], " GitHub may still merge its pull request, since auto-merge couldn't be turned off: HTTP 502."],
  ["says when its pull request can't be found, as its worktree was moved by hand", ghPull(AUTO_MERGE), [], ` GitHub may still merge its pull request, since ${UNLISTED}.`, moveByHand],
  ["says nothing of a pull request when it is a benchmark's trial, which has none", NO_HOST, [], "", asTrial],
  ["says nothing of a pull request when it is a benchmark's trial whose worktree was moved by hand", NO_HOST, [], "", (folder) => moveByHand(asTrial(folder))],
];
for (const [what, pull, asked, adds, first] of CHANGED) {
  test(`hive stop is refused for a card that isn't running and whose run something else changed, and ${what}`, (t) => {
    const { folder: made, merges } = ended(t, pull);
    const folder = first?.(made) ?? made;
    change(folder);
    const { status, stderr } = hive(folder, "stop");
    assert.equal(status, 1);
    assert.ok(stderr.startsWith(`The run in ${fileOf(folder)} was changed by something other than hive, so this card can't go on.`), stderr);
    assert.ok(stderr.endsWith(`start it again once its worktree and branch are gone.${adds}\n`), stderr);
    assert.deepEqual([merges(), holdOf(folder).isOn()], [asked, false]);
  });
}

/** The issue of the team LAB with this number, that a card for a failed case was put in, with its title. */
const caseIssue = (number: number, title: string) => ({ id: `id-${number}`, name: `LAB-${number}`, title, link: `https://linear.app/acme/issue/LAB-${number}` });

test("hive stop holds a card that waits for the issues that its failed cases were put in, and turns its auto-merge off, until hive resume, which says what it waits for", (t) => {
  const { folder, calls, merges } = ended(t, ghPull(AUTO_MERGE));
  const [timer, clock] = [caseIssue(21, "Fix the timer test"), caseIssue(22, "Fix the clock test")];
  const card = (issue: typeof timer) => ({ title: issue.title, text: "It failed.", case: `test/${issue.id}.test.ts > it ends`, put: { issue, how: "made" as const, labelled: true, readsLabels: true, start: { started: "research" } } });
  const waits = { step: "pr", text: "The check failed on cases the change doesn't touch.", next: null, needsHuman: true, cards: [card(timer), card(clock)], blocking: {}, session: "main", answers: [] };
  saveRun({ ...readRun(folder)!, handoffs: [waits] });

  const { status, stdout, stderr } = hive(folder, "stop");
  assert.deepEqual([status, stdout, stderr], [0, HELD, ""]);
  assert.equal(holdOf(folder).isOn(), true);
  assert.deepEqual(merges(), [TURN_OFF]);

  const resumed = hive(folder, "resume").stdout;
  assert.ok(
    resumed.includes(`The run ended after pr. It waits for LAB-21 ${timer.title}, ${timer.link}, and LAB-22 ${clock.title}, ${clock.link}, and hive watch goes on with it once those are closed as done, and asks you if one is closed with nothing merged.\n`),
    resumed,
  );
  assert.equal(holdOf(folder).isOn(), false);
  assert.equal(calls().length, 0);
});

test("hive stop holds a card at its end that the watch has for a moment, once the watch lets go of it", async (t) => {
  const { checkout, folder, merges } = ended(t, ghPull(AUTO_MERGE));
  // These tests stand in for the watch, which has the card's run and no agent.
  t.after(lockWatch(checkout)!);
  const free = lockRun(folder)!;
  const stopping = promisify(execFile)(process.execPath, [CLI, "stop"], { cwd: folder });
  stopping.catch(() => {}); // What fails before it is awaited is what there is to say.
  await until("it has begun to stop the card", holdOf(folder).isOn);
  free();
  assert.deepEqual(await stopping, { stdout: HELD, stderr: "" });
  assert.deepEqual(merges(), [TURN_OFF]);
});

test("hive stop ends one card that the watch is running, and no watch runs it again until hive resume", async (t) => {
  const claude = fakeClaude(t, [asks]);
  const claudeFile = path.join(claude.folder, "claude");
  const answers = readFileSync(claudeFile, "utf8");
  // This claude goes on until it is interrupted, and takes a moment over it. It notes which card it is at.
  const noted = (what: string) => `echo >> "${claude.folder}/$(basename "$PWD").${what}"`;
  writeFileSync(claudeFile, `#!/bin/sh\ntrap 'sleep 0.5; ${noted("ended")}; exit 1' INT\n${noted("started")}\nwhile :; do sleep 0.1; done\n`);
  const times = (card: string, what: "started" | "ended") => {
    const file = path.join(claude.folder, `${card}.${what}`);
    return existsSync(file) ? readFileSync(file, "utf8").length : 0;
  };
  fakeGh(t).set({ "card/one": ghPull({ mergeable: "CONFLICTING" }), "card/two": ghPull({ mergeable: "CONFLICTING", url: "https://gh.test/2" }) });
  const { checkout } = clonedRepo(t);
  const [one] = ["One", "Two"].map((card) => {
    const { folder } = makeWorktree(checkout, card);
    saveRun({ ...newRun(card, folder), handoffs: [{ step: "pr", text: "The link.", next: END, session: "main", answers: [] }] });
    return folder;
  }) as [string, string];
  const watch = () => {
    // It has a process group of its own, as in a terminal, so that an interrupt of the whole group would end both cards.
    const watching = spawn(process.execPath, [CLI, "watch"], { cwd: checkout, stdio: ["ignore", "pipe", "ignore"], detached: true });
    let printed = "";
    watching.stdout.on("data", (text) => (printed += text));
    const stop = async () => {
      remember();
      const exited = once(watching, "exit", { signal: AbortSignal.timeout(10_000) });
      process.kill(-watching.pid!, "SIGINT");
      await exited;
    };
    return { watching, stop, printed: () => printed };
  };
  const held = `\nNeeds you:\n- one: stopped by you before pr was done, https://gh.test/1\n  cd "${one}"\n  node ${CLI} resume\n  node ${CLI} answer "<what to change>"\nIn hand:\n- two: pr is running, `;

  const first = watch();
  await until("both sessions run", () => times("one", "started") === 1 && times("two", "started") === 1);
  remember();
  const { status, stdout, stderr } = hive(one, "stop");
  assert.equal(status, 0, stderr);
  assert.match(stdout, /^The card has stopped\./);
  assert.deepEqual([times("one", "ended"), isLocked(one)], [1, false]);
  await until("the watch lists it as stopped", () => first.printed().includes(held));
  assert.deepEqual([times("two", "ended"), first.watching.exitCode], [0, null], "the other card and the watch go on");
  await first.stop();

  const second = watch();
  await until("the next watch lists it as stopped too", () => second.printed().includes(held));
  await until("the other card runs again", () => times("two", "started") === 2);
  await second.stop();
  assert.equal(times("one", "started"), 1, "no watch ran it again");
  const logged = readLog(path.join(checkout, ".git/hive-log.jsonl")).filter(({ card }) => card === "one");
  assert.deepEqual(logged.map(({ step, event }) => [step, event]), [["pr", "started"]], "it was stopped, and didn't crash");

  writeFileSync(claudeFile, answers);
  assert.match(hive(one, "resume").stdout, /^Running pr,[^]*\npr needs you\./);
  assert.equal(holdOf(one).isOn(), false);
});

/**
 * Each row is when the watch clears the card's worktree away as hive stop stops
 * the card, and how the test has that happen. A row either sets it up before the
 * stop starts, or gives back what to do once the stop has put the hold on.
 */
const CLEARED: [when: string, clear: (t: TestContext, checkout: string, folder: string) => (() => void) | null][] = [
  ["as it waits for the card to end", (_, checkout, folder) => () => git(checkout, "worktree", "remove", "--force", folder)],
  [
    // The git that looks for the agent right after the hold is put on removes the worktree first, once.
    "as it stops the agent",
    (t, checkout, folder) => {
      const hold = git(folder, "rev-parse", "--path-format=absolute", "--git-path", "hive-stopped");
      const real = `PATH="${process.env.PATH}"`;
      commands(t, {
        git: `case "$*" in *hive-agent.lock*) if [ -e "${hold}" ] && mkdir "$0-cleared" 2>/dev/null; then ${real} git -C "${checkout}" worktree remove --force "${folder}"; fi ;; esac\n${real} exec git "$@"`,
      });
      return null;
    },
  ],
];
for (const [when, clear] of CLEARED) {
  test(`hive stop says so when the watch clears the card away meanwhile, ${when}`, async (t) => {
    const { checkout } = clonedRepo(t);
    const { folder } = makeWorktree(checkout, "A card");
    saveRun(newRun("A card", folder));
    // These tests stand in for the watch, which has the card's run and no agent.
    t.after(lockWatch(checkout)!);
    t.after(lockRun(folder)!);
    const { isOn } = holdOf(folder);
    const cleared = clear(t, checkout, folder);
    const stopping = promisify(execFile)(process.execPath, [CLI, "stop"], { cwd: folder });
    stopping.catch(() => {}); // What fails before it is awaited is what there is to say.
    if (cleared !== null) {
      await until("it has begun to stop the card", isOn);
      cleared();
    }
    await assert.rejects(stopping, { code: 1, stderr: "This card's worktree has gone meanwhile, as when its pull request has merged, so there is nothing left to stop.\n" });
  });
}
