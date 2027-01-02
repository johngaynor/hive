// What the panel says of one repo: its cards, its watch and its routines.
// herdr-space.test.ts has what it says from the folder of a space.
// Starts hive: none
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { appendFileSync, cpSync, existsSync, lstatSync, lutimesSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { homedir, hostname, tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { setTimeout } from "node:timers/promises";
import { answer, reasonOf } from "../../herdr/mods/hive/issues.ts";
import { cardsOf, routinesHere, routinesOf, routinesToStart } from "../../src/card/overview.ts";
import type { Card, RoutinesHere, UnreadRepo } from "../../src/card/overview.ts";
import { SessionError } from "../../src/agent/claude.ts";
import { clearLimitWait, limitWaitOf, noteLimitWait } from "../../src/agent/limit-wait.ts";
import { clock } from "../../src/agent/resets.ts";
import { expanded } from "../../src/factory/expand.ts";
import { END } from "../../src/factory/factory.ts";
import { fetchImport, readImports } from "../../src/factory/imports.ts";
import { appendLine, logStep, logTests } from "../../src/card/log.ts";
import type { Entry } from "../../src/card/log.ts";
import { DISPATCHING, NOTIFYING, OWN, dispatcherFile, notifierFile } from "../../src/runner/reach.ts";
import type { WorkerState } from "../../src/runner/reach.ts";
import { SERVING, remoteFile } from "../../src/remote/files.ts";
import { MOST_TIMES } from "../../src/card/position.ts";
import { keepRun } from "../../src/runner/runs.ts";
import type { Handoff, Taken } from "../../src/card/run-types.ts";
import { fileOf, git } from "../../src/git/git.ts";
import { makeWorktree } from "../../src/git/worktree.ts";
import { lock, thisProcess } from "../../src/lock.ts";
import { agentNote, lockRun, lockStart, readRun, recordOf as savedRecordOf, saveRun } from "../../src/card/run-file.ts";
import { lockTests, noteTests, noteWait, reportTests, testsReport } from "../../src/runner/tests-report.ts";
import { lockRoutine } from "../../src/routine/routine-note.ts";
import { lockWatch, saveSeen } from "../../src/watch/file.ts";
import { underWayThrough } from "../../src/space/edit.ts";
import { newWatch, pass } from "../../src/watch/watch.ts";
import { sharedDefault, sharedRoutine, strict, withImports } from "../factory/imports-shared.ts";
import { BY_LABEL, nested } from "../factory/nested-shared.ts";
import { fetchShipped, shippedRoutine, unfetchShipped } from "../factory/shipped-shared.ts";
import { PLAN_GATE, TAKE_OVERS, all, clockOf, clonedRepo, commands, copyOfFactory, fakeGh, fakeLinear, ghLink, ghPull, gotAnHourAgo, inSpace, leaveSpace, setEnv, spoilRecords, swap, takenOver, whyRefused } from "../fake-claude.ts";
import { fakeDispatcher } from "../fake-dispatcher.ts";
import { BROKEN, CAN, CAN_HERE, DO, HUNDRED, cardAt, closed, ends, handoff, holding, printed, record, routineAt, worker } from "./herdr-shared.ts";

const only = (folder: string) => cardsOf([folder]).cards.map(({ status, text }) => [status, text]);

const SLICE = { title: "First part", text: "Do it.", needs: [] };

/** The issue that the pr step's card for a failed case was put in. */
const FLAKY = { id: "id-21", name: "#21", title: "Fix the flaky test of the timer", link: ghLink(21) };
/** The pr step's hand-off when its change doesn't explain a failed check, whose card is in FLAKY, so that the card waits for that. */
const waiting = handoff("pr", null, { needsHuman: true, cards: [{ title: FLAKY.title, text: "It timed out.", case: "test/timer.test.ts > the timer ends", put: { issue: FLAKY, how: "made", labelled: true, readsLabels: false } }], blocking: {} });

/** What a card asks before review sends it back to build a 4th time. */
const ASKS_FIRST = "review has sent this card back to build 3 times with no word from you in between, and sends it back again. Approve to have build go on with it, or say what to do instead.";

/** What the panel has of a card whose step `hive take` can open, and of one whose step would start a new session. */
const TAKES = { command: ["node", path.join(import.meta.dirname, "../../src/cli.ts"), "take"], why: null };
const startsNew = (step: string) => ({ command: null, why: `${step} would start a new session, so there is none to open` });
const NO_TAKE = { command: null, why: null };
/** What the panel has of taking over the step of `card`: the command that does it, and why there is none. */
const takeOf = ({ take, noTake }: Card) => ({ command: take?.command ?? null, why: noTake });

/** Each row ends with which of `hive resume` and `hive answer` go on with the card, when it is stuck, the step that spoke last, the step that a resume runs, or null when it runs none, and what the panel has of taking its step over, which is nothing when that is left out. The one whose factory can't be read is stuck with none. */
const STANDS: [handoffs: Handoff[], status: string, text: string, goesOn: ("resume" | "answer")[], said: string | null, runs?: string | null, takes?: ReturnType<typeof takeOf>][] = [
  [[], "Stuck", "stopped before plan was done", ["resume", "answer"], null, "plan", startsNew("plan")],
  [[handoff("plan", null, { needsHuman: true })], "Asking", "plan asks: What plan said.", [], null],
  [[handoff("plan", null, { needsHuman: true, answers: ["yes"] })], "Stuck", "stopped before plan was done", ["resume", "answer"], "plan", "plan", TAKES],
  [[handoff("build", "review")], "Stuck", "stopped before review was done", ["resume", "answer"], "build", "review", startsNew("review")],
  [[handoff("build", null)], "Stuck", "build failed: What build said.", ["resume", "answer"], "build", "build", TAKES],
  [Array.from({ length: MOST_TIMES }, () => handoff("build", "build")), "Stuck", `stopped, since build has run ${MOST_TIMES} times with no word from you in between`, ["resume", "answer"], "build", "build", TAKES],
  [[handoff("gone", "plan")], "Stuck", "Default has no step gone any more, so this run can't go on. Start it again.", [], null],
  [[handoff("plan", END, { slices: [SLICE] })], "Stuck", "its breakdown into sub-issues isn't finished", ["resume", "answer"], "plan", null],
  [[handoff("plan", END, { slices: [{ ...SLICE, linked: true }] })], "Stuck", "broken down, but its worktree is still there", ["resume"], "plan", null],
  [[handoff("pr", END)], "On PR", "ended after pr. Only hive watch can say how its pull request stands.", [], null],
  [[waiting], "On PR", `waits for #21 ${FLAKY.title}, ${FLAKY.link}, before its failed check is seen to. Only hive watch can say whether it is closed, and see to the card once it is.`, [], null],
  [Array.from({ length: 4 }, () => [handoff("build", "review"), handoff("review", "build")]).flat(), "Approve?", `after review: ${ASKS_FIRST}`, [], null],
];
/** What a card with one of these statuses asks, and the answer that a button gives. */
const ASKED: Record<string, [text: string, quick: string]> = {
  Asking: ["What plan said.\nMore.", "yes"],
  "Approve?": [`What review said.\nMore.\n\n${ASKS_FIRST}`, "approve"],
};
for (const [handoffs, status, text, goesOn, saidBy, runs, takes = NO_TAKE] of STANDS) {
  test(`the panel says of a card that ${text}`, (t) => {
    const { checkout } = clonedRepo(t);
    cardAt(checkout, "A card", handoffs);
    assert.deepEqual(only(checkout), [[status, text]]);
    const card = cardsOf([checkout]).cards[0]!;
    const { asks, resume, answer, said, link } = card;
    assert.deepEqual(takeOf(card), takes);
    if (card.take !== null) assert.equal(card.take.key, resume!.key, "it goes with the same stop as a resume");
    assert.deepEqual(asks && [asks.text, asks.quick], ASKED[status] ?? null);
    assert.deepEqual([resume && "resume", answer && "answer"].filter((way) => way !== null), goesOn);
    assert.equal(resume?.step, runs);
    if (answer !== null) assert.equal(answer.key, resume!.key, "so that sending one keeps the other from being sent");
    assert.deepEqual(said, saidBy && { step: saidBy, text: `What ${saidBy} said.\nMore.`, session: "main" });
    assert.equal(link, null);
  });
}

test("the panel has nothing of taking over the step of a benchmark's trial, which hive take refuses for another reason than its session", (t) => {
  const { checkout } = clonedRepo(t);
  const { run } = cardAt(checkout, "A card", [handoff("build", null)]);
  const taken = () => takeOf(cardsOf([checkout]).cards[0]!);
  assert.deepEqual(taken(), TAKES);
  saveRun({ ...run, trial: { stopBefore: [], repo: "/repo" } });
  assert.deepEqual(taken(), NO_TAKE);
});

test("the panel tells what a card asks from what it asked before", (t) => {
  const { checkout } = clonedRepo(t);
  const { folder, run } = cardAt(checkout, "A card", [handoff("plan", null, { needsHuman: true })]);
  const key = () => cardsOf([folder]).cards[0]!.asks!.key;
  const first = key();
  assert.equal(key(), first);
  saveRun({ ...run, handoffs: [handoff("plan", null, { needsHuman: true, answers: ["yes"] }), handoff("plan", null, { needsHuman: true })] });
  assert.notEqual(key(), first, "the step asks again in the same words");
});

/** Each row is a card, the command that goes on with it, what is added at the end of the command, and the card as it is once it runs. */
const COMMANDS: [what: string, handoffs: Handoff[], of: "asks" | "resume" | "answer" | "take", more: string[]][] = [
  ["answers", [handoff("plan", null, { needsHuman: true })], "asks", ["yes"]],
  ["resumes", [handoff("build", "review")], "resume", []],
  ["says what to do differently to", [handoff("build", null)], "answer", ["Sort by date"]],
  ["takes over the step of", [handoff("build", null)], "take", []],
];
for (const [what, handoffs, of, more] of COMMANDS) {
  test(`the panel has the command that ${what} a card, and none while the card runs`, (t) => {
    const { checkout } = clonedRepo(t);
    const { folder } = cardAt(checkout, "A card", handoffs);
    const [file, ...args] = cardsOf([folder]).cards[0]![of]!.command;
    t.after(lockRun(folder)!);
    assert.equal(cardsOf([folder]).cards[0]![of], null);

    // It is the one for the card, since this one is turned away and not told how hive is used.
    const { status, stderr } = spawnSync(file!, [...args, ...more], { cwd: folder, encoding: "utf8" });
    assert.equal(status, 1);
    assert.match(stderr, /^This card is running already/);
  });
}

test("the panel has the commands that stop and follow a card only while the card runs, that to stop it with the same key on its next step and once only its agent is left", async (t) => {
  const { checkout } = clonedRepo(t);
  const { folder, run } = cardAt(checkout, "A card", []);
  const stop = () => cardsOf([folder]).cards[0]!.stop;
  const follow = () => cardsOf([folder]).cards[0]!.follow;
  assert.deepEqual([stop(), follow()], [null, null]);
  const free = lockRun(folder)!;
  const { key, command } = stop()!;
  assert.equal(key, folder);
  const following = ["node", path.join(import.meta.dirname, "../../src/cli.ts"), "follow"];
  assert.deepEqual(follow(), following);
  await logStep(run, "plan", async () => handoff("plan", "build"));
  assert.equal(stop()!.key, key);

  const agent = spawn("sleep", ["60"]);
  t.after(() => agent.kill());
  agentNote(folder)(agent.pid!);
  free(); // As a hive that was interrupted or killed, which is gone before its agent.
  assert.deepEqual([cardsOf([folder]).cards[0]!.pid, stop(), follow()], [null, { key, command }, following]);
  // It is run only from here on, since it would have interrupted these tests, which had the lock.
  const stopIt = () => spawnSync(command[0]!, command.slice(1), { cwd: folder, encoding: "utf8" });
  assert.ok(stopIt().stderr.endsWith(`or stop it with:\n  kill ${agent.pid}\n`));

  agent.kill();
  await once(agent, "exit");
  assert.deepEqual([stop(), follow()], [null, null]);
  const { status, stderr } = stopIt();
  assert.deepEqual([status, stderr], [1, "This card isn't running, so there is nothing to stop.\n"]);
});

test("the panel tells a stop from the stop before, also when the step crashes again with the same hand-offs", async (t) => {
  const { checkout } = clonedRepo(t);
  const { folder, run } = cardAt(checkout, "A card", []);
  const key = () => cardsOf([folder]).cards[0]!.resume!.key;
  await assert.rejects(logStep(run, "plan", () => Promise.reject(new Error("Out of usage."))));
  const first = key();
  assert.equal(key(), first);
  await setTimeout(5);
  await assert.rejects(logStep(run, "plan", () => Promise.reject(new Error("Out of usage."))));
  assert.notEqual(key(), first, "the same step crashed again");
});

const opened = handoff("pr", END);
/** The hand-offs of a card that the watch has sent back for `problem` with the pull request's newest commit, and that has ended again. */
const sentBack = (problem: string) => [{ ...opened, note: { problem, commit: "c1", text: "" } }, opened];

/** Each row is a card whose steps have ended, what GitHub says of its pull request, and how the card stands once a watch has looked. */
/** Each row ends with the pull request's link that the card has, which is none when there is no pull request or GitHub couldn't be asked, and no card has a resume. */
const PULLS: [handoffs: Handoff[], pull: object | string | null, status: string, text: string, link: string | null][] = [
  [[opened], ghPull({ checks: [{ name: "tests", state: "QUEUED" }] }), "On PR", "waits for the checks on https://gh.test/1", "https://gh.test/1"],
  [[opened], ghPull(), "See PR", "ready to merge, https://gh.test/1", "https://gh.test/1"],
  [sentBack("has a failed check"), ghPull({ checks: [{ name: "tests", state: "FAILURE" }] }), "See PR", "its pull request still has a failed check, https://gh.test/1. pr said: What pr said.", "https://gh.test/1"],
  [sentBack("conflicts with main"), ghPull({ mergeable: "CONFLICTING" }), "See PR", "its pull request still conflicts with main, https://gh.test/1. pr said: What pr said.", "https://gh.test/1"],
  [[opened], ghPull({ state: "CLOSED" }), "See PR", "its pull request was closed without merging, https://gh.test/1", "https://gh.test/1"],
  [[opened], "error connecting to api.github.com", "See PR", "GitHub couldn't be asked about its pull request: error connecting to api.github.com", null],
  [[handoff("review", END)], null, "No PR", "ended after review, with no pull request", null],
  [[waiting], ghPull({ checks: [{ name: "tests", state: "FAILURE" }] }), "On PR", `waits for #21 ${FLAKY.title}, ${FLAKY.link}, before its failed check on https://gh.test/1 is seen to`, "https://gh.test/1"],
];
for (const [handoffs, pull, status, text, link] of PULLS) {
  test(`the panel says what the watch saw of a card: ${text}`, async (t) => {
    const gh = fakeGh(t);
    gh.tell([{ number: 21, title: FLAKY.title }]); // The issue that a card may wait for, which is open.
    const { checkout } = clonedRepo(t);
    cardAt(checkout, "A card", handoffs);
    if (pull !== null) gh.set({ "card/a-card": pull });
    t.after(lockWatch(checkout)!);
    await pass(newWatch(checkout));
    assert.deepEqual(only(checkout), [[status, text]]);
    const [card] = cardsOf([checkout]).cards;
    assert.deepEqual([card!.link, card!.resume], [link, null]);
  });
}

test("the panel doesn't repeat what an earlier watch saw of a pull request", async (t) => {
  const gh = fakeGh(t);
  const { checkout } = clonedRepo(t);
  cardAt(checkout, "A card", [opened]);
  gh.set({ "card/a-card": ghPull() });
  const free = lockWatch(checkout)!;
  await pass(newWatch(checkout));
  assert.deepEqual(only(checkout), [["See PR", "ready to merge, https://gh.test/1"]]);
  const link = () => cardsOf([checkout]).cards[0]!.link;
  assert.equal(link(), "https://gh.test/1");
  free();
  assert.deepEqual(only(checkout), [["On PR", "ended after pr. Only hive watch can say how its pull request stands."]]);
  assert.equal(link(), null, "no watch runs");
  t.after(lockWatch(checkout)!);
  assert.deepEqual(only(checkout), [["On PR", "ended after pr. hive watch hasn't looked at its pull request yet."]]);
  assert.equal(link(), null, "the watch that runs hasn't looked");
});

test("the panel has no link for a card that a watch saw before links were saved", async (t) => {
  const gh = fakeGh(t);
  const { checkout } = clonedRepo(t);
  cardAt(checkout, "A card", [opened]);
  gh.set({ "card/a-card": ghPull() });
  t.after(lockWatch(checkout)!);
  await pass(newWatch(checkout));
  const file = path.join(checkout, ".git/worktrees/a-card/hive-pull.json");
  const { url: _url, ...before } = JSON.parse(readFileSync(file, "utf8"));
  writeFileSync(file, JSON.stringify(before));
  const [card] = cardsOf([checkout]).cards;
  assert.deepEqual([card!.status, card!.text, card!.link], ["See PR", "ready to merge, https://gh.test/1", null]);
});

test("the panel doesn't repeat what the watch saw of a pull request before the card ran again", async (t) => {
  const gh = fakeGh(t);
  const { checkout } = clonedRepo(t);
  const { run } = cardAt(checkout, "A card", [opened]);
  gh.set({ "card/a-card": ghPull() });
  t.after(lockWatch(checkout)!);
  await pass(newWatch(checkout));
  saveRun({ ...run, handoffs: sentBack("conflicts with main") });
  assert.deepEqual(only(checkout), [["On PR", "ended after pr. hive watch hasn't looked at its pull request yet."]]);
});

test("a card is finished once its pull request has merged, for as long as its worktree is kept", async (t) => {
  const gh = fakeGh(t);
  const { checkout } = clonedRepo(t);
  const { folder } = cardAt(checkout, "A card", [opened]);
  gh.set({ "card/a-card": ghPull({ state: "MERGED", headRefOid: git(folder, "rev-parse", "HEAD") }) });
  writeFileSync(path.join(folder, "notes.txt"), "Mine");
  const free = lockWatch(checkout)!;
  await pass(newWatch(checkout));
  const kept = [["Finished", "merged, but its worktree is still there, since it has changes that aren't committed"]];
  assert.deepEqual(only(checkout), kept);
  const unlock = lockRun(folder)!;
  assert.deepEqual(only(checkout), kept, "also while a hive has it");
  unlock();
  free();
  assert.deepEqual(only(checkout), [["Finished", "merged, but its worktree is still there"]], "a merge is for good, but the reason may be gone");
});

test("a merged card is finished while the watch clears it away", async (t) => {
  const gh = fakeGh(t);
  const { origin, checkout } = clonedRepo(t);
  const { folder } = cardAt(checkout, "A card", [opened]);
  git(folder, "push", "--quiet", "origin", "card/a-card");
  gh.set({ "card/a-card": ghPull({ state: "MERGED", headRefOid: git(folder, "rev-parse", "HEAD") }) });
  // Origin looks at the panel as the watch removes the branch there, which comes before the worktree goes.
  const seen = path.join(origin, "seen.json");
  const panel = path.join(import.meta.dirname, "../../herdr/mods/hive/cards.ts");
  mkdirSync(path.join(origin, "hooks"), { recursive: true });
  writeFileSync(path.join(origin, "hooks/pre-receive"), `#!/bin/sh\n"${process.execPath}" "${panel}" "${checkout}" > "${seen}"\n`, { mode: 0o755 });
  t.after(lockWatch(checkout)!);
  assert.deepEqual(await pass(newWatch(checkout)), []);
  const { cards } = JSON.parse(readFileSync(seen, "utf8")) as ReturnType<typeof cardsOf>;
  assert.deepEqual(cards.map(({ status, text }) => [status, text]), [["Finished", "merged, and its worktree and branch are being removed"]]);
  assert.deepEqual(only(checkout), []);
});

test("the panel says which step of a card is running, since when, and whether it is at the tests",async (t: TestContext) => {
  const { checkout } = clonedRepo(t);
  const { folder, run } = cardAt(checkout, "A card", [handoff("plan", "build")]);
  const free = lockRun(folder)!;
  const before = Date.now();
  await logStep(run, "build", async () => {
    const [card] = cardsOf([folder]).cards;
    assert.deepEqual([card!.name, card!.status, card!.text], ["a-card", "Working", "build"]);
    assert.ok(card!.since >= before && card!.since <= Date.now());
    const done = lockTests(folder)!;
    noteTests(folder, "running the tests on mini");
    assert.deepEqual(only(folder), [["Working", "build, running the tests on mini"]]);
    reportTests(folder, { passed: 142, failed: 1 });
    assert.deepEqual(only(folder), [["Working", "build, running the tests on mini: 143 so far, 1 failed"]]);
    const sent = [{ ...opened, note: { problem: "conflicts with main", commit: "c1", text: "" } }];
    saveRun({ ...run, handoffs: sent });
    assert.deepEqual(only(folder), [["Working", "pr, running the tests on mini, as its pull request conflicts with main: 143 so far, 1 failed"]]);
    done();
    assert.deepEqual(only(folder), [["Working", "pr, as its pull request conflicts with main"]]);
    return handoff("build", "review");
  });
  free();
});

/** In three days, so that its reset reads with its weekday. */
const RESETS_AT = Math.floor(Date.now() / 1000) + 3 * 24 * 3600;
/** Each row is the rate_limit_type of the wait, or undefined for none, what the limit is called then, and whether the note was left by a hive that has ended. */
const LIMIT_WAITS: [type: string | undefined, name: string, ended: boolean][] = [
  ["five_hour", "5-hour", false],
  ["seven_day", "weekly", false],
  ["seven_day_opus", "usage", false],
  [undefined, "usage", false],
  ["seven_day", "weekly", true],
];
for (const [type, name, ended] of LIMIT_WAITS) {
  test(`while a step waits for ${ended ? "a limit, as a hive that has ended noted," : `the ${type ?? "unnamed"} limit`} the panel and the watch say ${ended ? "nothing of it" : `that it waits for the ${name} limit, and until when`}`, async (t) => {
    fakeGh(t);
    const { checkout } = clonedRepo(t);
    const { folder } = cardAt(checkout, "A card", [handoff("plan", "build")]);
    t.after(lockRun(folder)!);
    const wait = limitWaitOf({ resets_at: RESETS_AT, ...(type === undefined ? {} : { rate_limit_type: type }) })!;
    noteLimitWait(folder, wait);
    if (ended) writeFileSync(fileOf(folder, "hive-limit-wait.txt"), `99999999 Mon Jan  1 00:00:00 2024\nweekly\n${wait.resets.getTime()}`);
    const until = clock(wait.resets, new Date());
    const watch = newWatch(checkout);
    assert.deepEqual(only(folder), [["Working", ended ? "build" : `build, waits for the ${name} limit, until ${until}`]]);
    const [line] = (await pass(watch)).map(({ text }) => text);
    if (ended) assert.match(line!, /^build is running, since \d\d:\d\d$/);
    else assert.equal(line, `build is waiting for the ${name} limit, until ${until}, since ${statSync(fileOf(folder, "hive-limit-wait.txt")).mtime.toTimeString().slice(0, 5)}`);
    clearLimitWait(folder);
    assert.deepEqual(only(folder), [["Working", "build"]]);
    assert.match((await pass(watch))[0]!.text, /^build is running, since \d\d:\d\d$/);
  });
}

const LIMIT = limitWaitOf({ resets_at: RESETS_AT, rate_limit_type: "seven_day" })!;
/** The first line of the log on a judge that grades the step, or the whole card. */
const judgeOf = (step: string, scope: "stage" | "task" = "stage") => ({ step: `${step}/score`, event: "started", scope }) as const;
const AT_END = "pr has ended, and no step is at work";
/** Each row is what a card's hive is at, its hand-offs, the lines on a judge that the log ends in, who the panel and the watch say is at work, or else the whole line that both have, and whether it waits for a usage limit or those lines are of a hive that ended before this one had the card. */
const JUDGES: [what: string, handoffs: Handoff[], lines: Partial<Entry>[], text: string, more?: "waits" | "older"][] = [
  ["a judge of a step, before the next one", [handoff("plan", "build")], [judgeOf("plan")], "the judge of plan"],
  ["a judge of a step, before the card is broken down", [handoff("plan", END, { slices: [SLICE] })], [judgeOf("plan")], "the judge of plan"],
  ["a judge of the last step", [opened], [judgeOf("pr")], "the judge of pr"],
  ["a judge of the whole card", [opened], [judgeOf("pr", "task")], "the judge of the card"],
  ["a judge of the whole card, which waits for a usage limit", [opened], [judgeOf("pr", "task")], "the judge of the card", "waits"],
  ["the end, with no judge", [opened], [], AT_END],
  ["the end, after a judge", [opened], [judgeOf("pr", "task"), { ...judgeOf("pr", "task"), event: "scored" }], AT_END],
  ["the end, where the judge of an earlier hive was cut off", [opened], [judgeOf("pr", "task")], AT_END, "older"],
];
for (const [what, handoffs, lines, text, more] of JUDGES) {
  test(`the panel and the watch say what a card's hive is at when that is ${what}`, async (t) => {
    fakeGh(t);
    const { checkout } = clonedRepo(t);
    const { folder, run } = cardAt(checkout, "A card", handoffs);
    t.after(lockRun(folder)!);
    const at = Date.now() - (more === "older" ? 60_000 : 0);
    for (const line of lines) appendLine(path.join(checkout, ".git/hive-log.jsonl"), { time: new Date(at).toISOString(), card: "a-card", run: run.started, ...line });
    if (more === "waits") noteLimitWait(folder, LIMIT);
    const until = `the weekly limit, until ${clock(LIMIT.resets, new Date())}`;
    assert.deepEqual(only(folder), [["Working", more === "waits" ? `${text}, waits for ${until}` : text]]);
    const line = (await pass(newWatch(checkout)))[0]!.text;
    if (text === AT_END) assert.equal(line, AT_END);
    else assert.equal(line.replace(/\d\d:\d\d$/, "<time>"), `${text} is ${more === "waits" ? `waiting for ${until}` : "running"}, since <time>`);
  });
}

for (const [what, taken, isTheirs] of TAKE_OVERS) {
  test(`the panel shows a running card whose step the human has taken over as ${isTheirs ? "theirs, since they took it" : "any other that runs, since its last step"}, when the take-over ${what}`, (t) => {
    const { checkout } = clonedRepo(t);
    const { folder, run } = cardAt(checkout, "A card", [handoff("plan", "build")]);
    saveRun({ ...run, taken });
    gotAnHourAgo(t, folder);
    const { from } = taken.at(-1)!;
    const planned = new Date(Date.now() - 2 * 3600_000).toISOString();
    for (const line of [{ time: planned, step: "plan", event: "done" }, { time: from, step: "build/taken", event: "started" }]) appendLine(path.join(checkout, ".git/hive-log.jsonl"), { card: "a-card", run: run.started, ...line });
    const [card] = cardsOf([folder]).cards;
    assert.deepEqual([card!.status, card!.text, card!.tests, card!.since], ["Working", isTheirs ? `you have build, since ${clockOf(from)}` : "build", null, Date.parse(isTheirs ? from : planned)]);
    assert.deepEqual([card!.yours, card!.stop === null, card!.follow === null], [isTheirs, isTheirs, isTheirs], "there is a way to their session in place of the commands that stop and follow a step");
    assert.deepEqual([card!.pid, card!.had], [process.pid, null], "the process is that of the hive that has the run, and no step counts as one that they had while the card runs");
  });
}

/** The hand-offs of a card whose review failed, and which the watch has sent on to pr since, and a take-over of that review from before it did. */
const SENT_ON = [handoff("pr", "review"), handoff("review", null, { session: "critic", note: { problem: "conflicts with main", commit: "c1", text: "" } })];
const OF_REVIEW: Taken = { ...takenOver(50, 40), step: "review", session: "critic", after: 2 };
/** Each row is the hand-offs of a stuck card, the human's take-overs of its steps, in turn, which of these the panel says that they had, by its place, or null for none, and the line of the log that the card's last run ended in, if a step ran since. */
const HAD: [what: string, handoffs: Handoff[], taken: Taken[], which: number | null, ran?: Partial<Entry>][] = [
  ["no take-over", [handoff("build", null)], [], null],
  ["a take-over that ended", [handoff("build", null)], [takenOver(30, 20)], 0],
  ["a take-over whose end hive didn't see", [handoff("build", null)], [takenOver(30)], 0],
  ["two take-overs, of which the last counts", [handoff("build", null)], [takenOver(50, 40), takenOver(30, 20)], 1],
  ["a take-over after which the step ran again and crashed", [handoff("build", null)], [takenOver(30, 20)], 0, { step: "build", event: "crashed", why: "Out of usage." }],
  ["a take-over from before the step's last hand-off", [handoff("build", null), handoff("build", "review")], [takenOver(30, 20)], null],
  ["a take-over of another step than the one that it is stuck at", SENT_ON, [OF_REVIEW], null, { step: "pr", event: "crashed", why: "Out of usage." }],
  ["a take-over of another step than the one that it is stuck at, and then one of that step", SENT_ON, [OF_REVIEW, { ...takenOver(30, 20), step: "pr", after: 2 }], 1],
];
for (const [what, handoffs, taken, which, ran] of HAD) {
  test(`the panel says ${which === null ? "nothing of a step that the human had" : "which step the human had, and from when to when,"} on a stuck card with ${what}`, (t) => {
    const { checkout } = clonedRepo(t);
    const { folder, run } = cardAt(checkout, "A card", handoffs);
    saveRun({ ...run, taken });
    if (ran !== undefined) appendLine(path.join(checkout, ".git/hive-log.jsonl"), { time: new Date().toISOString(), card: "a-card", run: run.started, ...ran });
    const [card] = cardsOf([folder]).cards;
    const its = which === null ? null : taken[which]!;
    assert.deepEqual([card!.status, card!.yours, card!.had], ["Stuck", false, its && { step: its.step, from: Date.parse(its.from), to: its.to === undefined ? null : Date.parse(its.to) }]);
  });
}

/** The note of `count` subagents that were started, of which those with these descriptions are open, by this process or by another. */
const subagents = (count: number | string, open: string[], by = thisProcess()) => [by, count, ...open.map((description, i) => JSON.stringify({ description, started: Date.now() + i }))].join("\n");
const [DEFECTS, SECURITY, TESTS] = ["Read for defects", "Read for security", "Read for tests"];
/** The hand-offs of a card that goes on with review, and of one that goes on with pr, which the watch sent back. */
const [TO_REVIEW, TO_PR] = [[handoff("build", "review")], [{ ...opened, note: { problem: "conflicts with main", commit: "c1", text: "" } }]];
/** Each row is a state of the note of a card's open subagents, what the note holds, or null where a folder is in its place, or undefined where there is nothing, the card's hand-offs, the line that the panel then has, how many it has open, and what else the card's hive is at, if anything. */
const OPEN_SUBAGENTS: [what: string, note: string | null | undefined, handoffs: Handoff[], text: string, open: number, at?: (folder: string) => void][] = [
  ["no note", undefined, TO_REVIEW, "review", 0],
  ["a note of a process that has ended", subagents(1, [DEFECTS], "99999999 Mon Jan  1 00:00:00 2024"), TO_REVIEW, "review", 0],
  ["a note of a process whose id is too high, which ps refuses,", subagents(1, [DEFECTS], "99999999999 x"), TO_REVIEW, "review", 0],
  ["text that isn't a note", "Read for defects", TO_REVIEW, "review", 0],
  ["a line that isn't a subagent", `${subagents(2, [DEFECTS])}\nnull`, TO_REVIEW, "review", 0],
  ["a subagent with no description", `${subagents(2, [DEFECTS])}\n${JSON.stringify({ started: Date.now() })}`, TO_REVIEW, "review", 0],
  ["a subagent whose start isn't a number", `${subagents(2, [DEFECTS])}\n${JSON.stringify({ description: TESTS, started: "now" })}`, TO_REVIEW, "review", 0],
  ["a count that isn't a number", subagents("many", [DEFECTS]), TO_REVIEW, "review", 0],
  ["more open than were started", subagents(1, [DEFECTS, TESTS]), TO_REVIEW, "review", 0],
  ["none open", subagents(1, []), TO_REVIEW, "review", 0],
  ["a folder in the note's place", null, TO_REVIEW, "review", 0],
  ["one open", subagents(1, [DEFECTS]), TO_REVIEW, "review, 1 subagent: Read for defects", 1],
  ["several open", subagents(3, [DEFECTS, SECURITY, TESTS]), TO_REVIEW, "review, 3 subagents: Read for defects, Read for security, Read for tests", 3],
  ["several open, one with a long description that has a control character", subagents(2, [`\u001b${"a".repeat(50)}\nMore`, TESTS]), TO_REVIEW, `review, 2 subagents: ␛${"a".repeat(38)}…, Read for tests`, 2],
  ["some ended", subagents(3, [SECURITY]), TO_REVIEW, "review, 1 of 3 subagents left: Read for security", 1],
  ["one open on a card that was sent back", subagents(1, [DEFECTS]), TO_PR, "pr, 1 subagent: Read for defects, as its pull request conflicts with main", 1],
  ["two open while the tests run", subagents(2, [DEFECTS, TESTS]), TO_PR, "pr, running the tests on mini, as its pull request conflicts with main: 143 so far, 1 failed · 2 subagents", 2, (folder) => {
    lockTests(folder);
    noteTests(folder, "running the tests on mini");
    reportTests(folder, { passed: 142, failed: 1 });
  }],
  ["two open during a wait for a usage limit", subagents(2, [DEFECTS, TESTS]), TO_REVIEW, `review, waits for the weekly limit, until ${clock(new Date(Math.round(RESETS_AT / 60) * 60_000), new Date())} · 2 subagents`, 2, (folder) => noteLimitWait(folder, limitWaitOf({ resets_at: RESETS_AT, rate_limit_type: "seven_day" })!)],
];
for (const [what, note, handoffs, text, open, at] of OPEN_SUBAGENTS) {
  test(`a working card has how many subagents are open, and its line says which, by its note: ${what}`, (t) => {
    const { checkout } = clonedRepo(t);
    const { folder } = cardAt(checkout, "A card", handoffs);
    t.after(lockRun(folder)!);
    const file = fileOf(folder, "hive-subagents.txt");
    if (note === null) mkdirSync(file);
    else if (note !== undefined) writeFileSync(file, note);
    at?.(folder);
    assert.deepEqual(cardsOf([folder]).cards.map((card) => [card.status, card.text, card.subagents]), [["Working", text, open]]);
  });
}

const ON_MINI = "running the tests on mini";
/** Has the report of the tests in `folder` be one that last changed at 14:12. */
const since1412 = (folder: string) => utimesSync(testsReport(folder), new Date(), new Date(2026, 0, 5, 14, 12));
/** Each row is what hive notes that it does with a card's tests, or null when it isn't at them, the card's text, and what it has for its bar. Then, where it isn't nothing, what the tests report, how many the last run of all of them that passed had, the card's hand-offs, and what else is so of it. */
const TESTS_NOTED: [what: string, note: string | null, text: string, tests: Card["tests"], more?: { report?: Parameters<typeof reportTests>[1]; before?: number; handoffs?: Handoff[]; at?: (folder: string) => void }][] = [
  ["some of a reported total have ended", ON_MINI, `review, ${ON_MINI}: 143 of 185, 1 failed`, { ended: 143, failed: 1, all: 185, about: false, line: `review, ${ON_MINI}` }, { report: { passed: 142, failed: 1, total: 185 }, before: 200 }],
  ["some of an estimated total have ended", ON_MINI, `review, ${ON_MINI}: 143 of about 185`, { ended: 143, failed: 0, all: 185, about: true, line: `review, ${ON_MINI}` }, { report: { passed: 143, failed: 0 }, before: 185 }],
  ["some have ended and no total is known", ON_MINI, `review, ${ON_MINI}: 87 so far`, { ended: 87, failed: 0, all: null, about: true, line: `review, ${ON_MINI}` }, { report: { passed: 87, failed: 0 } }],
  ["more have ended than the total that they report", ON_MINI, `review, ${ON_MINI}: 87 so far`, { ended: 87, failed: 0, all: null, about: false, line: `review, ${ON_MINI}` }, { report: { passed: 87, failed: 0, total: 80 } }],
  ["none of a reported total has ended for over a minute", ON_MINI, `review, ${ON_MINI}`, { ended: 0, failed: 0, all: 185, about: false, line: `review, ${ON_MINI}` }, { report: { passed: 0, failed: 0, total: 185 }, at: since1412 }],
  ["none has ended and no total is known", ON_MINI, `review, ${ON_MINI}`, { ended: 0, failed: 0, all: null, about: true, line: `review, ${ON_MINI}` }],
  ["they wait for a dispatcher that has stopped", "waiting for the dispatcher", "review, waiting for the dispatcher", { ended: 0, failed: 0, all: 185, about: true, line: "review, waiting for the dispatcher" }, { before: 185 }],
  [
    "none has ended since 14:12, on a card that was sent back and has two subagents open",
    ON_MINI,
    `pr, ${ON_MINI}, as its pull request conflicts with main: 143 of 185, 1 failed, none since 14:12 · 2 subagents`,
    { ended: 143, failed: 1, all: 185, about: false, line: `pr, ${ON_MINI}, as its pull request conflicts with main, none since 14:12 · 2 subagents` },
    {
      report: { passed: 142, failed: 1, total: 185 },
      handoffs: TO_PR,
      at: (folder) => {
        writeFileSync(fileOf(folder, "hive-subagents.txt"), subagents(2, [DEFECTS, TESTS]));
        since1412(folder);
      },
    },
  ],
  ["they wait for a machine", "waiting to run the tests", "review, waiting to run the tests", null, { before: 185 }],
  ["they wait in line", "waiting to run the tests, 2nd in line", "review, waiting to run the tests, 2nd in line", null, { before: 185 }],
  ["all of their shards wait again, once some have ended", "waiting to run the tests in 2 shards", "review, waiting to run the tests in 2 shards: 143 of 185", null, { report: { passed: 143, failed: 0, total: 185 } }],
  ["none run", null, "review", null, { report: { passed: 143, failed: 0, total: 185 } }],
];
for (const [what, note, text, tests, { report, before, handoffs = TO_REVIEW, at } = {}] of TESTS_NOTED) {
  test(`a working card has ${tests === null ? "nothing for a bar" : "how far its tests are, and its line without the count,"} while ${what}`, async (t) => {
    const { checkout } = clonedRepo(t);
    const { folder, run } = cardAt(checkout, "A card", handoffs);
    t.after(lockRun(folder)!);
    if (before !== undefined) {
      await logTests(folder, run, "build", async () => {
        reportTests(folder, { passed: before, failed: 0 });
        return { code: 0, stopped: false, seconds: 1 };
      });
    }
    if (note !== null) {
      t.after(lockTests(folder)!);
      noteTests(folder, note);
    }
    if (report !== undefined) reportTests(folder, report);
    at?.(folder);
    assert.deepEqual(cardsOf([folder]).cards.map((card) => [card.status, card.text, card.tests]), [["Working", text, tests]]);
  });
}

test("the panel says the same of a card that a hive runs with the notes of an older hive, on its app and on a wait for services, as without them", (t) => {
  const { checkout } = clonedRepo(t);
  const { folder } = cardAt(checkout, "A card", [handoff("plan", "build")]);
  t.after(lockRun(folder)!);
  const { cards } = cardsOf([folder]);
  assert.deepEqual(cards.map((card) => [card.status, card.text, "app" in card]), [["Working", "build", false]]);
  writeFileSync(fileOf(folder, "hive-services-app.txt"), "web http://100.64.0.1:56009\n");
  writeFileSync(fileOf(folder, "hive-services-wait.txt"), `${thisProcess()}\nwaiting for services, 2nd in line`);
  assert.deepEqual(cardsOf([folder]).cards, cards);
});

test("a routine's lines in the log change nothing of a card in the panel or the watch", async (t) => {
  fakeGh(t);
  const { checkout } = clonedRepo(t);
  const { folder, run } = cardAt(checkout, "A card", [handoff("plan", "build")]);
  t.after(lockRun(folder)!);
  t.after(lockTests(folder)!);
  await logStep(run, "plan", async () => handoff("plan", "build", { sessionCost: 0.5 }));
  /** Logs a run that passed, with as many tests as `passed`. */
  const passes = (where: string, ...by: [typeof run | null, string]) => (passed: number) => logTests(where, ...by, async () => {
    reportTests(where, { passed, failed: 0 });
    return { code: 0, stopped: false, seconds: 1 };
  });
  await passes(folder, run, "build")(185);
  noteTests(folder, "running the tests");
  reportTests(folder, { passed: 143, failed: 0 });
  const watch = newWatch(checkout);
  const look = async () => ({ cards: cardsOf([checkout]).cards, watch: (await pass(watch)).map(({ text }) => text) });

  const before = await look();
  assert.deepEqual(before.cards.map(({ text, cost }) => [text, cost]), [["build, running the tests: 143 of about 185", 0.5]]);
  assert.match(before.watch.join("\n"), /^build is running the tests, since \d\d:\d\d: 143 of about 185$/);
  await setTimeout(5); // So that the routine's lines have a later time than the card's.
  await passes(checkout, null, "flaky-tests")(200);
  assert.deepEqual(await look(), before);
});

/** Each row ends with the link of the issue that the card came from, which is none for one that the human wrote. */
const HEADS: [card: string, id: string | null, title: string, issue: string | null][] = [
  ["LAB-123 Export orders as CSV\n\nLink: https://linear.app/a/issue/LAB-123", "LAB-123", "Export orders as CSV", "https://linear.app/a/issue/LAB-123"],
  ["#12 Fix the login link\n\nLink: https://github.com/a/b/issues/12", "#12", "Fix the login link", "https://github.com/a/b/issues/12"],
  ["# Add a --json flag\n\nTo every list command.", null, "Add a --json flag", null],
  ["\nUTF-8 is read wrong\nMore.", null, "UTF-8 is read wrong", null],
];
for (const [card, id, title, issue] of HEADS) {
  test(`the panel gives the name, the title and the issue of the card "${title}"`, (t) => {
    const { checkout } = clonedRepo(t);
    cardAt(checkout, card, []);
    const [read] = cardsOf([checkout]).cards;
    assert.deepEqual([read!.id, read!.title, read!.issue], [id, title, issue]);
  });
}

test("the panel has when the run of a card began, and null for a run from before hive kept that and for a start that was cut off", (t) => {
  const { checkout } = clonedRepo(t);
  cardAt(checkout, "Began", [handoff("plan", "build")]);
  const { started: _, ...older } = cardAt(checkout, "Older", []).run;
  saveRun(older);
  makeWorktree(checkout, "Cut off");
  assert.deepEqual(Object.fromEntries(cardsOf([checkout]).cards.map(({ name, started }) => [name, started])), { began: Date.parse("2026-01-01T00:00:00.000Z"), older: null, "cut-off": null });
});

/** Each row is how far a card has got, how many of its steps are behind it, and the step that it starts at, when its run says so. */
const PLACES: [what: string, handoffs: Handoff[], at: number, start?: string][] = [
  ["that hasn't begun", [], 0],
  ["that hasn't begun, and has no label", [], 0, "plan"],
  ["whose plan is done", [handoff("plan", "build")], 1],
  ["that went back from its review", [handoff("build", "review"), handoff("review", "build")], 1],
  ["whose build asks something", [handoff("build", null, { needsHuman: true })], 1],
  ["that was broken down", [handoff("plan", END, { slices: [SLICE] })], 0],
  ["that has ended", [handoff("pr", END)], 5],
  ["that is to be researched", [], 0, "research"],
  ["whose research is done", [handoff("research", "plan")], 1, "research"],
  ["that ended with its research", [handoff("research", END)], 6, "research"],
];
for (const [what, handoffs, at, start] of PLACES) {
  test(`the panel has a card ${what} past ${at} of its steps`, (t) => {
    const { checkout } = clonedRepo(t);
    const { run } = cardAt(checkout, "A card", handoffs);
    if (start !== undefined) saveRun({ ...run, start });
    const [card] = cardsOf([checkout]).cards;
    assert.deepEqual([card!.steps, card!.at], [[...(start === "research" ? ["research"] : []), "plan", "build", "review", "qa", "pr"], at]);
  });
}

test("the panel has the steps inside a step of a card's factory by their own names, and the card at the one that it stands on", (t) => {
  const { checkout } = clonedRepo(t);
  const { run } = cardAt(checkout, "A card", [handoff("triage", "build"), handoff("build", "check")]);
  saveRun({ ...run, factory: nested(copyOfFactory(t)) });
  const [card] = cardsOf([checkout]).cards;
  assert.deepEqual([card!.steps, card!.at, card!.text], [["triage", "build", "check", "release"], 2, "stopped before check was done"]);
});

/** A blueprint whose start leads to fast by the label Flow/fast, and to plan for any other card. check, which comes only after fast, can go back to it. */
const FAST_START = `blueprint:
  worker: lead
  start: { to: [{ stage: fast, when: Fast., x-label: Flow/fast }, { stage: plan, when: Any other. }] }
  stages:
    plan: { worker: lead, prompt: Plan it., to: end }
    fast: { worker: lead, prompt: Do it fast., to: check }
    check: { worker: lead, prompt: Check it., to: [{ stage: end, when: It holds. }, { stage: fast, when: It fails. }] }
`;
/** Each row is what the blueprint of a card's factory has, the labels that its run kept, the steps that the panel has for it at its first one, and the blueprint. */
const AT_FIRST: [what: string, labels: string[] | undefined, steps: string[], blueprint: string][] = [
  ["fast inside a step, by a label", ["Flow/fast"], ["triage", "fast", "plan", "release"], BY_LABEL],
  ["fast inside a step, by a label", undefined, ["triage", "plan", "release"], BY_LABEL],
  ["fast inside a step, by a label and from itself", undefined, ["triage", "plan", "release"], BY_LABEL.replace("Do it fast., to: end", "Do it fast., to: [{ stage: end, when: It holds. }, { stage: fast, when: It fails. }]")],
  ["fast inside a step, by a label and from plan", undefined, ["triage", "fast", "plan", "release"], BY_LABEL.replace("Plan it., to: end", "Plan it., to: [{ stage: end, when: It is big. }, { stage: fast, when: It is small. }]")],
  ["fast at the start, by a label and from a step after it", undefined, ["plan", "check"], FAST_START],
];
for (const [what, labels, steps, blueprint] of AT_FIRST) {
  test(`with ${what}, the panel has a card with ${labels?.join() ?? "no labels"} ${steps.includes("fast") ? "with" : "without"} fast`, (t) => {
    const { checkout } = clonedRepo(t);
    const { run } = cardAt(checkout, "A card", []);
    saveRun({ ...run, factory: nested(copyOfFactory(t), blueprint), ...(labels === undefined ? {} : { labels }) });
    const [card] = cardsOf([checkout]).cards;
    assert.deepEqual([card!.steps, card!.at], [steps, 0]);
  });
}

const MODELS: [what: string, handoffs: Handoff[], model: string][] = [
  ["on a step with a model has that model", [], "fable"],
  ["on a step with none has no model", [handoff("plan", "build")], ""],
  ["that asks something has the model of the step that asks", [handoff("plan", null, { needsHuman: true })], "fable"],
  ["that was broken down has no model", [handoff("plan", END, { slices: [SLICE] })], ""],
  ["that has ended has no model", [handoff("pr", END)], ""],
];
for (const [what, handoffs, model] of MODELS) {
  test(`the panel's card ${what}`, (t) => {
    const { checkout } = clonedRepo(t);
    const { run } = cardAt(checkout, "A card", handoffs);
    const factory = mkdtempSync(path.join(tmpdir(), "hive-"));
    t.after(() => rmSync(factory, { recursive: true }));
    cpSync(run.factory, factory, { recursive: true });
    const spec = path.join(factory, "factory.yaml");
    // Only plan names a model, whatever the test factory's steps name.
    writeFileSync(spec, readFileSync(spec, "utf8").replace(/^ +model: .*\n/gm, "").replace("to: build\n", "to: build\n      x-model: fable\n"));
    saveRun({ ...run, factory });
    assert.equal(cardsOf([checkout]).cards[0]!.model, model);
  });
}

/** Each row is a card's run, and whether it is saved as it is, with a copy of its factory in a folder of its own, or as one whose factory was expanded from another folder. */
const FACTORIES: [what: string, saved: "as it is" | "copied" | "expanded"][] = [
  ["through the test factory has its run's factory folder", "as it is"],
  ["through a factory in another folder has its run's factory folder", "copied"],
  ["whose factory was expanded has the folder that it was expanded from", "expanded"],
];
for (const [what, saved] of FACTORIES) {
  test(`the panel's card ${what}`, (t) => {
    const { checkout } = clonedRepo(t);
    const { run } = cardAt(checkout, "A card", [handoff("plan", "build")]);
    let factory = run.factory;
    if (saved === "expanded") {
      factory = "/spaces/acme/factories/small";
      saveRun({ ...run, from: factory });
    }
    if (saved === "copied") {
      factory = mkdtempSync(path.join(tmpdir(), "hive-"));
      t.after(() => rmSync(factory, { recursive: true }));
      cpSync(run.factory, factory, { recursive: true });
      saveRun({ ...run, factory });
    }
    const [card] = cardsOf([checkout]).cards;
    assert.deepEqual([card!.factory, card!.steps[card!.at]], [factory, "build"]);
  });
}

test("the panel's card is stuck while what its factory has come to import isn't fetched, which the panel leaves to the watch, and is on its step once it is", (t) => {
  const { sha, kept } = sharedDefault(t, () => {}, { ownHome: false });
  const { checkout } = clonedRepo(t);
  const { run } = cardAt(checkout, "A card", [handoff("plan", "build")]);
  const factory = strict(copyOfFactory(t), sha);
  saveRun({ ...run, factory });
  const shown = () => {
    const { status, text, factory, steps, at } = cardsOf([checkout]).cards[0]!;
    return { status, text, factory, step: steps[at] };
  };
  assert.deepEqual(shown(), { status: "Stuck", text: `${factory} can't be used: imports/base.yaml: ${sha} of acme/parts isn't fetched yet`, factory, step: undefined });
  assert.deepEqual(kept(), [], "git fetched nothing");

  expanded(factory);
  const { text, ...stands } = shown();
  assert.deepEqual([stands.factory, stands.step], [factory, "build"]);
  assert.doesNotMatch(text, /can't be used/);
  assert.equal(readRun(run.folder)!.factory, factory, "the panel saves nothing");
});

test("the panel has a card that waits for your approval on the step you are to approve", (t) => {
  const { checkout } = clonedRepo(t);
  const { folder, run } = cardAt(checkout, "A card", [handoff("plan", "build")]);
  const factory = mkdtempSync(path.join(tmpdir(), "hive-"));
  t.after(() => rmSync(factory, { recursive: true }));
  cpSync(run.factory, factory, { recursive: true });
  const spec = path.join(factory, "factory.yaml");
  const text = readFileSync(spec, "utf8");
  writeFileSync(spec, text.replace(PLAN_GATE, "approval: { prompt: Approve the plan., outputs: Approved. }"));
  saveRun({ ...run, factory });
  const [card] = cardsOf([folder]).cards;
  assert.deepEqual([card!.status, card!.text, card!.at], ["Approve?", "after plan: Approve the plan.", 0]);
  assert.deepEqual([card!.asks!.text, card!.asks!.quick], ["What plan said.\nMore.\n\nApprove the plan.", "approve"]);
});

/** Each row is a card that waits for the human, with the step's hand-off, and whether the plan step has a gate. */
const WAITS: [status: string, last: Handoff, gated: boolean][] = [
  ["Asking", handoff("plan", null, { needsHuman: true }), false],
  ["Approve?", handoff("plan", "build"), true],
];
for (const [status, last, gated] of WAITS) {
  test(`the panel gives the brief of a card that is ${status}, or null when its hand-off has none`, (t) => {
    const { checkout } = clonedRepo(t);
    for (const brief of ["Export orders as CSV.\nShould it have a header line?", undefined]) {
      const { folder, run } = cardAt(checkout, `A card ${brief === undefined ? "without" : "with"} a brief`, [{ ...last, ...(brief !== undefined && { brief }) }]);
      if (gated) {
        const factory = mkdtempSync(path.join(tmpdir(), "hive-"));
        t.after(() => rmSync(factory, { recursive: true }));
        cpSync(run.factory, factory, { recursive: true });
        const spec = path.join(factory, "factory.yaml");
        writeFileSync(spec, readFileSync(spec, "utf8").replace(PLAN_GATE, "approval: { prompt: Approve the plan., outputs: Approved. }"));
        saveRun({ ...run, factory });
      }
      const [card] = cardsOf([folder]).cards;
      assert.equal(card!.status, status);
      assert.equal(card!.asks!.brief, brief ?? null);
      assert.ok(card!.asks!.text.startsWith("What plan said.\nMore."), "what it asks is all there still");
    }
  });
}

test("the panel adds up what a card's steps have cost, and says which hive runs it", async (t) => {
  const { checkout } = clonedRepo(t);
  const { folder, run } = cardAt(checkout, "A card", []);
  const look = () => {
    const [card] = cardsOf([folder]).cards;
    return [card!.cost, card!.pid];
  };
  assert.deepEqual(look(), [null, null]);
  const free = lockRun(folder)!;
  await logStep({ ...run, started: "2025-01-01T00:00:00.000Z" }, "plan", async () => handoff("plan", "build", { session: "earlier", sessionCost: 8 }));
  assert.deepEqual(look(), [null, process.pid], "an earlier run of a card of that name doesn't count");
  await logStep(run, "research", async () => handoff("research", "plan", { session: "research", sessionCost: 2 }));
  await logStep(run, "plan", async () => handoff("plan", "build", { sessionCost: 0.5 }));
  await logStep(run, "build", async () => handoff("build", "review", { sessionCost: 1.75 }));
  assert.deepEqual(look(), [3.75, process.pid], "each session counts once");
  free();
  assert.deepEqual(look(), [3.75, null]);
});

test("the panel says when a card's sub-issues are being made", (t) => {
  const { checkout } = clonedRepo(t);
  const { folder } = cardAt(checkout, "A card", [handoff("plan", END, { slices: [SLICE] })]);
  t.after(lockRun(folder)!);
  assert.deepEqual(only(folder), [["Working", "its sub-issues are being made"]]);
});

test("the panel says why a step's session gave no answer, until the step has run again", async (t) => {
  const { checkout } = clonedRepo(t);
  const { run } = cardAt(checkout, "A card", []);
  await assert.rejects(logStep(run, "plan", () => Promise.reject(new Error("Out of usage.\nMore."))));
  assert.deepEqual(only(checkout), [["Stuck", "plan stopped: Out of usage."]]);
  const said = () => cardsOf([checkout]).cards[0]!.said;
  assert.deepEqual(said(), { step: "plan", text: "Out of usage.\nMore.", session: null });
  assert.deepEqual(takeOf(cardsOf([checkout]).cards[0]!), startsNew("plan"), "it crashed before it had a session");
  await assert.rejects(logStep(run, "plan", () => Promise.reject(new SessionError("Cut off.\nMore.", { id: "s1", cost: 0 }))));
  // Neither line that comes after says how the card's own step ended.
  await logTests(run.folder, run, "plan", async () => ({ code: 0, stopped: false, seconds: 1 }));
  await logStep({ ...run, started: "2025-01-01T00:00:00.000Z" }, "plan", async () => handoff("plan", "build"));
  assert.deepEqual(said(), { step: "plan", text: "Cut off.\nMore.", session: "s1" });
  assert.deepEqual(takeOf(cardsOf([checkout]).cards[0]!), TAKES, "a session that only the log has can be taken over");
  await logStep(run, "plan", async () => handoff("plan", "build"));
  saveRun({ ...run, handoffs: [handoff("plan", "build")] });
  assert.deepEqual(only(checkout), [["Stuck", "stopped before build was done"]]);
  assert.deepEqual(takeOf(cardsOf([checkout]).cards[0]!), TAKES);
});

test("the panel says that hive's log can't be read, and not that a step has no session to open, while that is why it can't be taken over", (t) => {
  const { checkout } = clonedRepo(t);
  cardAt(checkout, "A card", []);
  mkdirSync(path.join(checkout, ".git/hive-log.jsonl"));
  assert.deepEqual(only(checkout), [["Stuck", "stopped before plan was done"]]);
  assert.deepEqual(takeOf(cardsOf([checkout]).cards[0]!), { command: null, why: "hive's log can't be read, so hive can't tell which session to open" });
});

/** Each row is the limit that a step's session stopped at, with the first line of why, and what the panel says. */
const LIMITS: [limit: SessionError["limit"], line: string, text: string][] = [
  [{ kind: "usage", resets: new Date("2026-12-21T06:00:00Z"), name: "weekly" }, "the session stopped at the weekly limit, which resets Mon 6am", "plan stopped at the weekly limit, which resets Mon 6am"],
  [{ kind: "credits" }, "the session stopped, since the account or API key has no credit left to pay for it: Out of credit.", "plan stopped, since the account or API key has no credit left to pay for it: Out of credit."],
];

for (const [limit, line, text] of LIMITS) {
  test(`the panel says that a step stopped at ${limit!.kind === "usage" ? "a usage limit" : "no credit"}, with Resume`, async (t) => {
    const { checkout } = clonedRepo(t);
    const { run } = cardAt(checkout, "A card", []);
    const why = `${line}\nthe session ended with no answer: Out.`;
    await assert.rejects(logStep(run, "plan", () => Promise.reject(new SessionError(why, { id: "s1", cost: 0 }, limit))));
    assert.deepEqual(only(checkout), [["Stuck", text]]);
    const { resume, said } = cardsOf([checkout]).cards[0]!;
    assert.ok(resume !== null);
    assert.deepEqual(said, { step: "plan", text: why, session: "s1" });
  });
}

test("the panel says that hive was killed during a step, also when the step had failed before and has run the tests", (t) => {
  const { checkout } = clonedRepo(t);
  const { run } = cardAt(checkout, "A card", [handoff("build", null)]);
  const log = (step: string, event: string) => appendLine(path.join(checkout, ".git/hive-log.jsonl"), { time: new Date().toISOString(), card: "a-card", run: run.started, step, event });
  log("build", "killed");
  log("build/tests", "failed"); // The tests are a process of their own, which can end after hive.
  assert.deepEqual(only(checkout), [["Stuck", "hive was killed during build"]]);
  const card = cardsOf([checkout]).cards[0]!;
  assert.ok(card.resume !== null && card.answer !== null);
  assert.equal(card.said!.text, "What build said.\nMore.");
  assert.deepEqual(takeOf(card), TAKES);
});

const NOTE = "its worktree is on no branch, and needs to go back to card/a-card";
/** Each row is where a card has got to whose worktree is on no branch, what else is so of it, and how it stands. */
const OFF_BRANCH: [handoffs: Handoff[], also: (folder: string, t: TestContext) => void, status: string, text: string][] = [
  [[handoff("plan", null, { needsHuman: true })], () => {}, "Asking", `plan asks: What plan said. (${NOTE})`],
  [[handoff("build", null)], () => {}, "Stuck", `build failed: What build said. (${NOTE})`],
  [[handoff("plan", "build")], (folder, t) => t.after(lockRun(folder)!), "Working", "build"],
  [[opened], () => {}, "Stuck", NOTE],
  [[opened], (folder) => saveSeen(folder, { pull: "merged", text: "", needsYou: true, handoffs: 1 }), "Finished", `merged, but its worktree is still there (${NOTE})`],
];
for (const [handoffs, also, status, text] of OFF_BRANCH) {
  test(`the panel lists a card on no branch as ${status}: ${text}`, (t) => {
    const { checkout } = clonedRepo(t);
    const { folder } = cardAt(checkout, "A card", handoffs);
    git(folder, "checkout", "--quiet", "--detach");
    also(folder, t);
    assert.deepEqual(only(checkout), [[status, text]]);
    assert.equal(cardsOf([checkout]).cards[0]!.asks?.text, status === "Asking" ? "What plan said.\nMore." : undefined);
  });
}

/** Each row is a worktree that someone made by hand: what it is, where, and on which branch, or none. */
const NOT_HIVES: [what: string, folder: string, branch: string | null][] = [
  ["beside the cards, on a branch that isn't a card's", "repo-worktrees/mine", "mine"],
  ["beside the cards, on another card's branch", "repo-worktrees/mine", "card/other"],
  ["elsewhere, on a card's branch", "elsewhere/mine", "card/mine"],
  ["beside the cards, on no branch, with no card's branch of its name", "repo-worktrees/mine", null],
];
for (const [what, place, branch] of NOT_HIVES) {
  test(`a worktree ${what}, is in neither list when hive didn't make it`, async (t) => {
    const { checkout } = clonedRepo(t);
    git(checkout, "worktree", "add", "--quiet", ...(branch === null ? ["--detach"] : ["-b", branch]), path.join(path.dirname(checkout), place));
    assert.deepEqual([await pass(newWatch(checkout)), cardsOf([checkout]).cards], [[], []]);
  });
}

test("the panel lists the cards that need you first", async (t) => {
  const gh = fakeGh(t);
  const { checkout } = clonedRepo(t);
  cardAt(checkout, "Is ready", [opened]);
  cardAt(checkout, "Ended", [opened]);
  gh.set({ "card/is-ready": ghPull(), "card/ended": ghPull({ url: "https://gh.test/2", checks: [{ name: "tests", state: "QUEUED" }] }) });
  cardAt(checkout, "Asks", [handoff("plan", null, { needsHuman: true })]);
  cardAt(checkout, "Is stuck", [handoff("plan", null)]);
  const { folder } = cardAt(checkout, "Runs", []);
  t.after(lockRun(folder)!);
  t.after(lockWatch(checkout)!);
  await pass(newWatch(checkout));
  assert.deepEqual(cardsOf([checkout]).cards.map(({ name }) => name), ["is-stuck", "asks", "is-ready", "runs", "ended"]);
});

test("the panel reads the same each time of a card whose run can't be read, since it redraws when something has changed", async (t) => {
  const { checkout } = clonedRepo(t);
  const { folder } = cardAt(checkout, "A card", []);
  writeFileSync(path.join(checkout, ".git/worktrees/a-card/hive-run.json"), "{");
  savedRecordOf(folder).drop(); // With it, hive would only say that the run was changed.
  const [card] = cardsOf([folder]).cards;
  assert.deepEqual([card!.title, card!.status], ["a-card", "Stuck"]);
  await setTimeout(5);
  assert.deepEqual(cardsOf([folder]).cards, [card]);
});

const CHANGED = /^The run in .*hive-run\.json was changed by something other than hive/;
const GONE = /^The run that hive saved in .*hive-run\.json is gone/;
const UNREADABLE = /^The run that hive saved in .*hive-run\.json can't be read/;
/** Each row is a card whose run something other than hive changed or removed: what is done to the run, whether a hive has the card, and what the panel says of it. */
const CHANGED_RUNS: [what: string, spoil: (file: string, t: TestContext) => void, runs: boolean, says: RegExp][] = [
  ["whose run something else changed as it runs", (file) => writeFileSync(file, "{}"), true, CHANGED],
  ["whose run something else removed as it runs", (file) => rmSync(file), true, GONE],
  ["whose run something else changed", (file) => writeFileSync(file, "{}"), false, CHANGED],
  ["whose run something else removed", (file) => rmSync(file), false, GONE],
  ["whose run something else put a folder in the place of as it runs", (file) => (rmSync(file), mkdirSync(file)), true, UNREADABLE],
  // An agent's commands can write the lock of a start too.
  ["whose run something else changed as it runs, with the lock of a start held", (file, t) => (writeFileSync(file, "{}"), holdStart(file, t)), true, CHANGED],
  ["whose run something else removed as it runs, with the lock of a start held", (file, t) => (rmSync(file), holdStart(file, t)), true, GONE],
];
/** Holds the lock of a start of the card whose run is in `file`, until the test ends. */
function holdStart(file: string, t: TestContext): void {
  t.after(lockStart(path.resolve(file, "../../../.."), path.basename(path.dirname(file)))!);
}
for (const [what, spoil, runs, says] of CHANGED_RUNS) {
  test(`the panel has ${runs ? "Stop and Follow" : "neither Stop nor Follow"} on a card ${what}, and says what is wrong`, (t) => {
    const { checkout } = clonedRepo(t);
    const { folder } = cardAt(checkout, "A card", []);
    writeFileSync(fileOf(folder, "hive-subagents.txt"), subagents(1, [DEFECTS]));
    spoil(fileOf(folder), t);
    if (runs) t.after(lockRun(folder)!);
    const [card] = cardsOf([checkout]).cards;
    assert.match(card!.text, says);
    assert.equal(card!.subagents, 1, "it has its open subagent all the same");
    assert.deepEqual([card!.status, card!.stop?.key ?? null, card!.follow?.at(-1) ?? null, card!.clear], [runs ? "Working" : "Stuck", runs ? folder : null, runs ? "follow" : null, null]);
  });
}

/** Each row is a worktree made where that of a card was removed by hand, which leaves the record of the card's run: what it is, its branch, whether a card is being started there, and what else is done, if anything. */
const REMADE: [what: string, branch: string, starts: boolean, also?: (t: TestContext) => void][] = [
  ["your own worktree", "my-branch", false],
  ["your own worktree, while the folder of hive's records can't be read,", "my-branch", false, spoilRecords],
  ["a card that is being started", "card/a-card", true],
];
for (const [what, branch, starts, also] of REMADE) {
  test(`${what}, where a card's was removed by hand, is in neither list, and its pull request keeps its auto-merge`, async (t) => {
    const gh = fakeGh(t);
    const { checkout } = clonedRepo(t);
    const { folder } = cardAt(checkout, "A card", []);
    git(checkout, "worktree", "remove", "--force", folder);
    git(checkout, "branch", "-D", "card/a-card");
    git(checkout, "worktree", "add", "--quiet", "-b", branch, folder);
    assert.ok(savedRecordOf(folder).isThere(), "git gave it the same folder of its own, so the record is by its name");
    gh.set({ [branch]: ghPull({ autoMergeRequest: { mergeMethod: "SQUASH" } }) });
    if (starts) t.after(lockStart(checkout, path.basename(folder))!);
    also?.(t);
    assert.deepEqual([await pass(newWatch(checkout)), cardsOf([checkout]).cards], [[], []]);
    assert.deepEqual(gh.merges(), []);
    assert.deepEqual(underWayThrough(checkout, checkout), [], "nor does it keep a change of the space from going on");
  });
}

test("the panel leaves out a card whose worktree is being removed", (t) => {
  const { checkout } = clonedRepo(t);
  const { folder } = cardAt(checkout, "A card", []);
  rmSync(path.join(folder, ".git")); // Git may remove this before the rest of the folder.
  assert.deepEqual(only(checkout), []);
});

/** Each row is what became of a card's worktree that is the only folder, how, with what undoes it, if anything, and whether it may still be there, though the panel has no repo then. */
const ALONE: [what: string, spoil: (folder: string) => void | (() => void), mayBeThere: boolean][] = [
  ["can't be opened", closed, true],
  ["git can't read", (folder) => rmSync(fileOf(folder, "HEAD")), true],
  ["is gone", (folder) => rmSync(folder, { recursive: true }), false],
];
for (const [what, spoil, mayBeThere] of ALONE) {
  test(`with only a card's worktree that ${what}, the panel has no repo, and says that the worktree ${mayBeThere ? "may still be" : "isn't"} there`, (t) => {
    const { folder } = cardAt(clonedRepo(t).checkout, "A card", []);
    const undo = spoil(folder);
    try {
      const { repo, noRepo, noGitIn, cards, closed } = printed<ReturnType<typeof cardsOf>>(folder);
      assert.deepEqual({ repo, noRepo, noGitIn, cards, closed }, { repo: null, noRepo: null, noGitIn: null, cards: [], closed: mayBeThere ? [folder] : [] });
    } finally {
      undo?.();
    }
  });
}

test("the panel takes the first folder that is in a repo, and prints what it finds as JSON", (t) => {
  const { checkout } = clonedRepo(t);
  const { folder } = cardAt(checkout, "A card", []);
  const nowhere = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-")));
  t.after(() => rmSync(nowhere, { recursive: true }));
  const read = (...folders: string[]) => printed<ReturnType<typeof cardsOf> & { version: string }>(...folders);
  const hive = JSON.parse(readFileSync(path.join(import.meta.dirname, "../../package.json"), "utf8")) as { version: string };
  const all = read(path.join(nowhere, "gone"), nowhere, folder);
  const { repo, cards, watch, version, dispatcher, notifier, remote } = all;
  assert.equal(Object.hasOwn(all, "web"), false, "nothing of hive web");
  assert.equal(repo, checkout);
  assert.equal(version, hive.version, "hive's own, whatever the repo");
  assert.deepEqual(cards.map((card) => card.folder), [folder]);
  assert.equal(watch!.running, null);
  assert.equal(dispatcher.running, null);
  assert.deepEqual(notifier, { running: null, start: ["node", path.join(import.meta.dirname, "../../src/cli.ts"), "notifier"], folder: dispatcher.folder });
  assert.deepEqual(remote, { running: null });
  assert.deepEqual(read(nowhere), { repo: null, label: null, labels: [], allLabels: false, namesIn: {}, cards: [], closed: [], watch: null, space: null, spaceUnsure: false, reposIn: {}, noRepo: null, noGitIn: null, repos: null, across: null, unread: [], watches: null, did: null, didUnread: null, routines: { running: [], ended: [], can: [], start: null, issues: null, unread: [] }, dispatcher, notifier, remote, version: hive.version, dev: null, about: null }, "the dispatcher, the notifier and hive remote are the same with no repo");
});

test("the panel has the dev instances of the hive.yaml in the repo's main folder as it is on the disk, also from a card's worktree, and none of origin's", (t) => {
  const { checkout, commitToOrigin } = clonedRepo(t);
  const { folder } = cardAt(checkout, "A card", []);
  const dev = (from: string) => printed<{ dev: object }>(from).dev;
  commitToOrigin("hive.yaml", "dev: [{name: origins}]");
  git(checkout, "fetch", "--quiet", "origin");
  writeFileSync(path.join(folder, "hive.yaml"), "dev: [{name: cards}]");
  assert.deepEqual(dev(checkout), [{ repo: null, folder: checkout, instances: [], problem: null }], "there is no such file there yet");
  writeFileSync(path.join(checkout, "hive.yaml"), "dev: [{name: web}, {url: http://localhost:5173}]");
  const read = [{ repo: null, folder: checkout, instances: [{ name: "web", url: null }, { name: null, url: "http://localhost:5173" }], problem: null }];
  assert.deepEqual([dev(checkout), dev(folder)], [read, read]);
});

/** Each row is what became of the .git of a card's worktree that a terminal is in, how, how the panel has that card, or null when it has it no more, and whether the .git is gone, as it is while hive clears a worktree away. */
const REPLACED: [what: string, replace: (dotGit: string) => void, text: RegExp | null, gone: boolean][] = [
  ["was replaced", (dotGit) => writeFileSync(dotGit, "gitdir: /elsewhere\n"), /^hive runs no git in the worktree .*\/a-card, since its \.git leads to "\/elsewhere", /, false],
  ["names no folder", (dotGit) => writeFileSync(dotGit, ""), /^hive runs no git in the worktree .*\/a-card, since its \.git leads to no git folder, /, false],
  ["is a link that leads nowhere", (dotGit) => (rmSync(dotGit), symlinkSync("/nowhere/at/all", dotGit)), null, false],
  ["is gone", (dotGit) => rmSync(dotGit), null, true],
];

for (const [what, replace, text, gone] of REPLACED) {
  test(`with a terminal in a card's worktree whose .git ${what}, the panel goes on to the next folder, and with no other says why it has no cards`, (t) => {
    const { checkout } = clonedRepo(t);
    const { folder } = cardAt(checkout, "A card", []);
    cardAt(checkout, "Another card", []);
    replace(path.join(folder, ".git"));
    const read = printed<ReturnType<typeof cardsOf>>(folder, checkout);
    assert.deepEqual([read.repo, read.noRepo, read.noGitIn, read.cards.map(({ name }) => name).sort()], [checkout, null, null, text === null ? ["another-card"] : ["a-card", "another-card"]]);
    if (text !== null) assert.match(read.cards.find(({ name }) => name === "a-card")!.text, text);
    const below = path.join(folder, "below");
    mkdirSync(below);
    for (const folders of [[folder], [folder, ""], [below]]) {
      const alone = printed<ReturnType<typeof cardsOf>>(...folders);
      assert.deepEqual([alone.repo, alone.cards, alone.noGitIn], [null, [], { folder, gone }]);
      assert.match(alone.noRepo!, /^hive runs no git in the worktree .*\/a-card, since its \.git leads to /);
    }
  });
}

test("with a terminal in a main folder whose git folder has a commondir, the panel goes on to the next folder, and with no other says why it has no cards, as from a worktree of the repo", (t) => {
  const { checkout } = clonedRepo(t);
  const { folder } = cardAt(checkout, "A card", []);
  const next = clonedRepo(t).checkout;
  const below = path.join(checkout, "below");
  mkdirSync(below);
  const read = (...folders: string[]) => {
    const { repo, noRepo, noGitIn, cards } = printed<ReturnType<typeof cardsOf>>(...folders);
    return { repo, noRepo, noGitIn, cards };
  };
  writeFileSync(path.join(checkout, ".git/commondir"), "");
  assert.deepEqual(read(checkout, next), { repo: next, noRepo: null, noGitIn: null, cards: [] });
  for (const folders of [[checkout], [checkout, ""], [below]]) {
    assert.deepEqual(read(...folders), { repo: null, noRepo: whyRefused(checkout), noGitIn: { folder: checkout, gone: false, main: true }, cards: [] });
  }
  assert.throws(() => cardsOf([folder]), { message: whyRefused(checkout) }, "git runs in the worktree, but the repo's cards are read from its main folder");
});

test("with no folder at all, the panel is for no repo, and not for that of the folder that hive runs in", () => {
  assert.deepEqual(cardsOf([""]), cardsOf([]));
});

test("the panel has the label of the repo's space, from a card's worktree too, and none when the repo is in no space or in several, and those of all of them", (t) => {
  const { checkout } = clonedRepo(t);
  const { folder } = cardAt(checkout, "A card", []);
  const labels = () => [checkout, folder].map((at) => cardsOf([at])).map(({ label, labels }) => [label, labels]);
  const own = `Space/${path.basename(path.dirname(checkout))}`;
  assert.deepEqual(labels(), Array(2).fill([own, [own]]));
  leaveSpace(checkout);
  assert.deepEqual(labels(), Array(2).fill([null, []]));
  inSpace(t, checkout);
  assert.deepEqual(labels(), Array(2).fill(["Space/acme", ["Space/acme"]]));
  inSpace(t, checkout, { name: "beta" });
  assert.deepEqual(labels(), Array(2).fill([null, ["Space/acme", "Space/beta"]]));
});

/** Each row is a service of which this computer has one, the file of its lock, what that lock says, and what its command says when another runs. */
const ONE_EACH: [service: "dispatcher" | "notifier", file: () => string, says: string, refused: RegExp][] = [
  ["dispatcher", () => dispatcherFile("lock"), DISPATCHING, /^A dispatcher is running already on this computer/],
  ["notifier", () => notifierFile("lock"), NOTIFYING, /^A notifier is running already on this computer/],
];
/** The same services, and hive remote, which the panel doesn't start. */
const LOCKS: [service: "dispatcher" | "notifier" | "remote", file: () => string][] = [...ONE_EACH.map(([service, file]): [typeof service, typeof file] => [service, file]), ["remote", () => remoteFile("lock")]];
for (const [service, fileOf] of LOCKS) {
  test(`the panel has the repo's cards also when it can't be told whether there is a ${service}, and then why`, (t) => {
    const { checkout } = clonedRepo(t);
    cardAt(checkout, "A card", []);
    const file = fileOf();
    mkdirSync(file, { recursive: true }); // No file, so it can't be read.
    t.after(() => rmSync(path.dirname(file), { recursive: true }));
    const read = printed<ReturnType<typeof cardsOf>>(checkout);
    assert.deepEqual(read.cards.map(({ title }) => title), ["A card"]);
    assert.deepEqual(read[service], { problem: "EISDIR: illegal operation on a directory, read" });
  });
}

for (const [service, fileOf, says, refused] of ONE_EACH) {
  test(`the panel says whether this computer has a ${service}, and how to start one`, (t) => {
    const file = fileOf();
    mkdirSync(path.dirname(file), { recursive: true });
    t.after(() => rmSync(path.dirname(file), { recursive: true }));
    const running = () => printed()[service].running;
    writeFileSync(file, "999999 Sun Dec 13 10:00:00 2026");
    assert.equal(running(), null, "one that was killed left its lock");

    const free = lock(file, says)!;
    const now = running();
    assert.equal(now?.pid, process.pid);
    assert.ok(Math.abs(Date.now() - now.since) < 10_000);

    // The command is the one for this service, since this one is turned away.
    const { start, folder } = printed()[service];
    const { status, stderr } = spawnSync(start[0]!, start.slice(1), { cwd: folder, encoding: "utf8", timeout: 30_000 });
    assert.equal(status, 1);
    assert.match(stderr, refused);
    free();
    assert.equal(running(), null);
  });
}

test("the panel says whether a hive remote runs on this computer, and since when, by the lock that each takes, whatever started it", (t) => {
  const file = remoteFile("lock");
  mkdirSync(path.dirname(file), { recursive: true });
  t.after(() => rmSync(path.dirname(file), { recursive: true }));
  const running = () => printed().remote.running;
  writeFileSync(file, "999999 Sun Dec 13 10:00:00 2026");
  assert.equal(running(), null, "one that was killed left its lock");
  const free = lock(file, SERVING)!;
  const now = running();
  assert.equal(now?.pid, process.pid);
  assert.ok(Math.abs(Date.now() - now.since) < 10_000);
  free();
  assert.equal(running(), null);
});

test("the panel says whether the repo has a watch, and how to start one", (t) => {
  fakeGh(t);
  const { checkout } = clonedRepo(t);
  const { folder } = cardAt(checkout, "A card", []);
  const { running, start } = cardsOf([folder]).watch!;
  assert.equal(running, null);
  const free = lockWatch(checkout)!;
  const now = cardsOf([folder]).watch!.running!;
  assert.equal(now.pid, process.pid);
  assert.ok(Math.abs(Date.now() - now.since) < 10_000);

  // The command is the one for a watch, since this one is turned away.
  const { status, stderr } = spawnSync(start[0]!, start.slice(1), { cwd: checkout, encoding: "utf8" });
  assert.equal(status, 1);
  assert.match(stderr, /^A hive watch is running already for /);
  free();
});

const LOOK = ".git/hive-watch.json";
/** Each row is what becomes of a watch that has looked at a repo whose main can't be brought up to date, and whether the panel then says when it looked, and what needs you. */
const WATCHES: [what: string, then: (checkout: string, stop: () => void) => void, looked: boolean, needs: boolean][] = [
  ["that runs and has looked", () => {}, true, true],
  [
    "of an older hive, whose look also has the cards that it waits for",
    (checkout) => {
      const file = path.join(checkout, LOOK);
      writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, "utf8")), waitsFor: ["LAB-796"] }));
    },
    true,
    true,
  ],
  [
    "that has yet to look, after one that has",
    (checkout, stop) => {
      stop();
      lockWatch(checkout);
    },
    false,
    false,
  ],
  ["that is gone", (_checkout, stop) => stop(), true, false],
  ["whose look isn't there", (checkout) => rmSync(path.join(checkout, LOOK), { force: true }), false, false],
  ["whose look was cut off", (checkout) => writeFileSync(path.join(checkout, LOOK), '{"at":"2999-01-01T00:00:00.000Z","nee'), false, false],
  ["whose look has something else in it", (checkout) => writeFileSync(path.join(checkout, LOOK), '{"at":"2999-01-01T00:00:00.000Z","needs":[null]}'), false, false],
];
for (const [what, then, looked, needs] of WATCHES) {
  test(`the panel says when it looked, and what needs you that isn't a card, of a watch ${what}`, async (t) => {
    const { checkout, commitToOrigin } = clonedRepo(t);
    git(checkout, "switch", "--quiet", "--create", "mine");
    commitToOrigin("a.txt");
    const stop = lockWatch(checkout)!;
    const before = Date.now();
    await pass(newWatch(checkout));
    const after = Date.now();
    then(checkout, stop);
    const watch = cardsOf([checkout]).watch!;
    if (looked) assert.ok(watch.looked! >= before && watch.looked! <= after, String(watch.looked));
    else assert.equal(watch.looked, null);
    assert.deepEqual(watch.needs, needs ? [{ kind: "repo", name: "repo", text: "main isn't up to date, since the checkout is on mine" }] : []);
  });
}

const DID = [
  { time: "2026-01-05T13:40:00.000Z", name: "repo", text: "The watch started" },
  { time: "2026-01-05T13:41:00.000Z", name: "LAB-12", text: "Merged, #1. Its worktree and branch are gone.", pull: "#1" },
];
const [STARTED, MERGED] = DID.map((line) => `${JSON.stringify(line)}\n`) as [string, string];
/** Each row is what the file of what the watches did, or the dispatcher, has in it, if there is one, whether one runs, and what the panel has then. */
const DONE: [what: string, file: string | null, runs: boolean, did: object[]][] = [
  ["while one runs", STARTED + MERGED, true, DID.toReversed()],
  ["while none runs", STARTED + MERGED, false, DID.toReversed()],
  ["when nothing is noted", null, true, []],
  ["without a line that was cut off", `${STARTED}${MERGED.slice(0, 30)}`, true, [DID[0]!]],
  ["without lines that have something else in them", `null\n"text"\n{"time":"soon","name":"repo","text":"a"}\n{"time":"2026-01-05T13:40:00.000Z","name":"repo"}\n{"time":"2026-01-05T13:40:00.000Z","name":"repo","text":"a","tests":"yes"}\n${MERGED}`, true, [DID[1]!]],
  ["with the mark of a line on a test run", `${STARTED}${JSON.stringify({ ...DID[0], text: "Passed on mini", tests: true })}\n`, true, [{ ...DID[0], text: "Passed on mini", tests: true }, DID[0]!]],
  ["with signs for the control characters", `${JSON.stringify({ ...DID[1], name: "LAB\u001b[31m-12", text: "Merged,\r #1\u0007.", pull: "#1\u0007" })}\n`, true, [{ ...DID[1], name: "LAB␛[31m-12", text: "Merged,␍ #1␇.", pull: "#1␇" }]],
];
for (const [what, file, runs, did] of DONE) {
  test(`the panel has what the watches did, the newest first, ${what}`, (t) => {
    const { checkout } = clonedRepo(t);
    if (file !== null) writeFileSync(path.join(checkout, ".git/hive-watch.jsonl"), file);
    if (runs) t.after(lockWatch(checkout)!);
    assert.deepEqual(cardsOf([checkout]).watch!.did, did);
  });

  test(`the panel has what the dispatcher did, the newest first, ${what}`, (t) => {
    const folder = path.dirname(dispatcherFile("lock"));
    mkdirSync(folder, { recursive: true });
    t.after(() => rmSync(folder, { recursive: true }));
    if (file !== null) writeFileSync(path.join(folder, "did.jsonl"), file);
    if (runs) t.after(lock(dispatcherFile("lock"), DISPATCHING)!);
    assert.deepEqual(printed().dispatcher.did, did);
  });
}

/** Each row is a service, and what makes the file of what it did a folder, which can't be read, and gives what the panel then has of the service. */
const DID_UNREAD: [service: string, read: (t: TestContext) => { running: object | null; did: object[]; didProblem: string | null }][] = [
  ["watch", (t) => {
    const { checkout } = clonedRepo(t);
    t.after(lockWatch(checkout)!);
    assert.equal(cardsOf([checkout]).watch!.didProblem, null, "a file that isn't there is one with no lines");
    mkdirSync(path.join(checkout, ".git/hive-watch.jsonl"));
    return cardsOf([checkout]).watch!;
  }],
  ["dispatcher", (t) => {
    const folder = path.dirname(dispatcherFile("lock"));
    mkdirSync(folder, { recursive: true });
    t.after(() => rmSync(folder, { recursive: true }));
    t.after(lock(dispatcherFile("lock"), DISPATCHING)!);
    assert.equal(printed().dispatcher.didProblem, null, "a file that isn't there is one with no lines");
    mkdirSync(path.join(folder, "did.jsonl"));
    return printed().dispatcher;
  }],
];
for (const [service, read] of DID_UNREAD) {
  test(`when what the ${service} did can't be read, the panel has why, and still that the ${service} runs`, (t) => {
    const { running, did, didProblem } = read(t);
    assert.notEqual(running, null);
    assert.deepEqual(did, []);
    assert.match(didProblem!, /^EISDIR: /);
  });
}

test("why the repo, the dispatcher, the notifier or hive remote can't be read has signs for its control characters", (t) => {
  const { checkout } = clonedRepo(t);
  for (const file of [dispatcherFile("lock"), notifierFile("lock"), remoteFile("lock")]) {
    mkdirSync(path.dirname(file), { recursive: true });
    t.after(() => rmSync(path.dirname(file), { recursive: true }));
  }
  t.after(lockWatch(checkout)!);
  t.after(lock(dispatcherFile("lock"), DISPATCHING)!);
  t.after(lock(notifierFile("lock"), NOTIFYING)!);
  t.after(lock(remoteFile("lock"), SERVING)!);
  commands(t, { ps: "printf 'It is \\033[31mbroken.' >&2; exit 1" });
  const { dispatcher, notifier, remote } = printed<{ dispatcher: { problem: string }; notifier: { problem: string }; remote: { problem: string } }>();
  const says = /^(Error: )?Couldn't tell whether .*, since ps failed: It is ␛\[31mbroken\.$/;
  for (const { problem } of [dispatcher, notifier, remote]) assert.match(problem, says);
  // The panel takes the first line with an Error in it for why the repo can't be read.
  const { status, stderr } = spawnSync(process.execPath, [path.join(import.meta.dirname, "../../herdr/mods/hive/cards.ts"), checkout], { encoding: "utf8" });
  assert.equal(status, 1);
  assert.match(stderr.split("\n").find((line) => line.includes("Error"))!, says);
});

/** A line of the record of routines on what became of the card of one. */
const becomes = (id: string, card: unknown) => `${JSON.stringify({ time: "2026-01-05T13:41:00.000Z", id, card })}\n`;
const IN_ISSUE = { what: "made", issue: { name: "LAB-12", title: "Fix it", link: "https://linear.app/acme/issue/LAB-12" } };
/** Each row is what the record has in it, if there is one, and the routines that the panel has then, each with what became of its card. */
const ENDED: [what: string, file: string | null, has: [id: string, card: object | null][]][] = [
  ["when none has ended", null, []],
  ["when two ended at once", ends("a") + ends("b") + becomes("a", IN_ISSUE) + becomes("b", { what: "printed" }), [["b", { what: "printed" }], ["a", IN_ISSUE]]],
  ["with what was noted last of a card", ends("a") + becomes("a", IN_ISSUE) + becomes("a", { ...IN_ISSUE, why: "It is down." }), [["a", { ...IN_ISSUE, why: "It is down." }]]],
  ["without a line that was cut off", ends("a") + ends("b").slice(0, 30), [["a", null]]],
  ["without lines that have something else in them", `null\n"text"\n${ends("b", { time: "soon" })}${becomes("b", IN_ISSUE)}${ends("a")}${becomes("a", { what: "made" })}${becomes("a", "made")}`, [["a", null]]],
  ["only the newest 100", HUNDRED.map((id) => ends(id)).join(""), HUNDRED.slice(1).reverse().map((id) => [id, null])],
];
for (const [what, file, has] of ENDED) {
  test(`the panel has the routines that ended, the newest first, ${what}`, async (t) => {
    const { checkout } = clonedRepo(t);
    if (file !== null) writeFileSync(path.join(checkout, ".git/hive-routines.jsonl"), file);
    const routine = { time: "2026-01-05T13:40:00.000Z", name: "flaky-tests", passed: 7, failed: 3, problem: null };
    assert.deepEqual((await routinesOf(checkout)).ended, has.map(([id, card]) => ({ ...routine, id, card, file: path.join(checkout, ".git/hive-reports", id, "report.md") })));
  });
}

/** Each row is how the process stands that a routine's line has as it starts, given a lock of this one, what a ps of the test's own does, if it has one, given the record, and how the panel has the routine, or null when it doesn't. */
const BEGAN: [what: string, by: (own: string) => string, ps: ((record: string) => string) | null, how: "stopped" | "killed" | null][] = [
  ["still goes on, though its checkout is gone", (own) => own, null, null],
  ["has ended", () => `${spawnSync("true").pid} Thu Jan  1 00:00:00 2026`, null, "killed"],
  ["went with a restart, and whose id another has by now", () => `${process.pid} Thu Jan  1 00:00:00 2026`, null, "killed"],
  ["ends with a line just as the panel looks", (own) => own, (record) => `echo '${JSON.stringify({ time: "2026-01-05T12:30:00.000Z", id: "cut", name: "flaky-tests", how: "stopped", runs: 4 })}' >> "${record}"; exit 1`, "stopped"],
  ["ps can't tell of", (own) => own, () => "echo no >&2; exit 2", null],
];
for (const [what, by, ps, how] of BEGAN) {
  test(`the panel has ${how === null ? "no" : `as ${how} a`} routine with no line for its end, whose hive ${what}, beside the one that ended after it`, async (t) => {
    const { checkout } = clonedRepo(t);
    const [record, held] = [path.join(checkout, ".git/hive-routines.jsonl"), path.join(checkout, ".git/held")];
    t.after(lock(held, "this test runs")!);
    const began = "2026-01-05T12:00:00.000Z";
    writeFileSync(record, `${ends("a")}${JSON.stringify({ time: began, id: "cut", name: "flaky-tests", by: by(readFileSync(held, "utf8")) })}\n`);
    if (ps !== null) commands(t, { ps: ps(record) });
    const [first, ...others] = (await routinesOf(checkout)).ended;
    assert.equal(first?.id, "a");
    const [time, runs] = how === "killed" ? [null, null] : ["2026-01-05T12:30:00.000Z", 4];
    assert.deepEqual(others, how === null ? [] : [{ id: "cut", name: "flaky-tests", how, began, time, runs, why: null }]);
  });
}

for (const [what, line] of [["is still being written",'{"time":"2026-'], ["was cut off, with the next one after it", '{"time":"2026-{"step":"plan"}\n']] as const) {
  test(`a line of the log that ${what} does not get in the panel's way`, async (t) => {
    const { checkout } = clonedRepo(t);
    const { run } = cardAt(checkout, "A card", []);
    const log = path.join(checkout, ".git/hive-log.jsonl");
    writeFileSync(log, line.endsWith("\n") ? line : "");
    await assert.rejects(logStep(run, "plan", () => Promise.reject(new Error("Out of usage."))));
    if (!line.endsWith("\n")) appendFileSync(log, line);
    assert.deepEqual(only(checkout), [["Stuck", "plan stopped: Out of usage."]], "the other lines still count");
  });
}

test("in a repo, the panel lists each routine that hive do lists, in its order, with what it does, whether it gives a card, and the command that starts one", async (t) => {
  const { checkout } = clonedRepo(t);
  const { can, start } = await routinesOf(checkout);
  assert.deepEqual(can.map(({ name, card }) => [name, card]), [["dead-code", true], ["doc-promises", true], ["flaky-tests", true], ["guard", true], ["lessons", true], ["promises", true], ["security", true], ["test-analysis", true]]);
  assert.deepEqual(can, CAN_HERE);
  assert.match(can[0]!.description, /^Finds the code, tests, files and dependencies /);
  assert.deepEqual(start, DO);
  assert.deepEqual(await routinesOf(null), { running: [], ended: [], can: [], start: null, issues: null });
});

test("while the commit of routines/source.yaml isn't fetched, the panel says so in place of the routines there, and fetches nothing, and once it is, it lists them", async (t) => {
  const { checkout } = clonedRepo(t);
  const fetchAgain = unfetchShipped(t);
  const shown = () => routinesHere({ repo: checkout, repos: null, unread: [] }); // As overviewOf calls it for the panel.
  const { can, unfetched } = await shown();
  assert.deepEqual([can, unfetched], [[], true], "a fetch that is tried fails here, and is then another problem than that there was none");
  fetchAgain();
  const after = await shown();
  assert.deepEqual([after.can, "unfetched" in after], [CAN_HERE, false]);
});

test("the panel fetches nothing for a routine that extends an import, lists it as not fetched until that is, and then as any other, under its own name", (t) => {
  const { folder, sha, repo, kept } = sharedRoutine(t);
  assert.deepEqual([routinesToStart([folder]), kept()], [[{ name: "my-dead-code", description: "", fetched: false }], []]);
  fetchImport(readImports(folder).imports[0]!);
  rmSync(repo, { recursive: true });
  assert.deepEqual([routinesToStart([folder]), kept()], [[{ name: "my-dead-code", description: "", card: true }], [sha]]);
});

const NOT_THERE = "1".repeat(40);
/** Puts `lines` at the top of the factory.yaml of the routine in `folder`. */
const topped = (lines: string) => (folder: string) => swap(folder, "factory.yaml", "repositories: []", `repositories: []\n${lines}`);

/** Each row is a routine whose only problem that hive finds with no fetch is an import that isn't fetched, what makes it so in the import's repo and in the routine's own folder, given the import's commit, and its description. */
const UNFETCHED: [what: string, change: { shared?: (routine: string) => void; own?: (folder: string, sha: string) => void }, description: string][] = [
  ["with no description", {}, ""],
  ["with a description", { own: topped('description: " Finds what is unused "') }, "Finds what is unused"],
  ["whose import is by a bundle", { own: (folder, sha) => withImports(folder, { "base.yaml": `source: acme/parts@${sha}\npath: routines/dead-code\nbundles: [all]\n` }) }, ""],
  [
    "whose import is fetched, and has one that isn't",
    { shared: (routine) => withImports(routine, { "more.yaml": `source: acme/parts@${NOT_THERE}\n` }), own: (folder) => fetchImport(readImports(folder).imports[0]!) },
    "",
  ],
  ["with an x-pulls that hive refuses only once the import is fetched", { own: topped("x-pulls: 0") }, ""],
];
for (const [what, { shared, own }, description] of UNFETCHED) {
  test(`the panel lists a routine whose import isn't fetched at its place among the others, by its own folder and factory.yaml, ${what}`, (t) => {
    const { folder, sha, kept } = sharedRoutine(t, shared);
    fetchShipped(homedir()); // The home is now one of the test's own.
    own?.(folder, sha);
    const before = kept();
    const of = (name: string) => CAN.find((routine) => routine.name === name);
    assert.deepEqual(routinesToStart([shippedRoutine("dead-code"), folder, shippedRoutine("security")]), [of("dead-code"), { name: "my-dead-code", description, fetched: false }, of("security")]);
    assert.deepEqual(kept(), before, "nothing was fetched");
  });
}

/** Each row is what is wrong with a routine whose import isn't fetched either, and what makes it so in its folder. */
const LEFT_OUT: [what: string, make: (folder: string) => void][] = [
  ["a factory.yaml that isn't YAML", (folder) => writeFileSync(path.join(folder, "factory.yaml"), "name: 'My")],
  ["an import file that names no commit", (folder) => withImports(folder, { "base.yaml": "source: acme/parts\n" })],
  ["a key that the spec doesn't have", topped("more: true")],
  ["a second import file that can't be used", (folder) => withImports(folder, { "more.yaml": "source: acme/parts\n" })],
];
for (const [what, make] of LEFT_OUT) {
  test(`the panel leaves out a routine whose import isn't fetched, with ${what}`, (t) => {
    const { folder } = sharedRoutine(t);
    make(folder);
    assert.deepEqual(routinesToStart([folder]), []);
  });
}

/** Each row is the hive.yaml on origin's default branch, or null for none, and where the panel says that a routine's card goes. */
const ISSUES: [what: string, file: string | null, issues: string | null][] = [
  ["a team's key", "issues: LAB\n", "LAB"],
  ["github", "issues: github\n", "github"],
  ["no issues", "commands: []\n", null],
  ["an unusable one", "issues: lab\n", null],
  ["none", null, null],
];
for (const [what, file, issues] of ISSUES) {
  test(`the panel reads where a routine's card goes from the hive.yaml on origin's default branch, as last fetched, with ${what}`, async (t) => {
    const { checkout, commitToOrigin } = clonedRepo(t);
    commitToOrigin(...(file === null ? [] : ["hive.yaml", file]));
    git(checkout, "fetch", "--quiet", "origin");
    assert.equal((await routinesOf(checkout)).issues, issues);
  });
}

test("the panel has each of two routines that run at once, until its hive is killed, though its checkout is still there", async (t) => {
  const { checkout } = clonedRepo(t);
  cardAt(checkout, "A card", []);
  const [one, two] = [routineAt(checkout, "flaky-tests-1"), routineAt(checkout, "flaky-tests-2")];
  const began = Date.now();
  t.after(lockRoutine(one));
  const other = holding(t, two, () => "hive-routine.lock");
  await keepRun(two, path.dirname(two), async () => ({ code: 0, stopped: false, seconds: 1 }));
  const { running } = await routinesOf(checkout);
  assert.deepEqual(running.map(({ since: _, ...rest }) => rest), [
    { name: "flaky-tests", pid: process.pid, ended: 0, waiting: 0 },
    { name: "flaky-tests", pid: other.pid, ended: 1, waiting: 0 },
  ]);
  for (const { since } of running) assert.ok(Math.abs(since - began) < 10_000, String(since));
  assert.deepEqual(printed<{ routines: RoutinesHere }>(one).routines, { running, ended: [], can: CAN_HERE, start: DO, issues: null, unread: [] }, "it is printed so, from any checkout of the repo");

  other.kill("SIGKILL");
  await once(other, "exit");
  assert.deepEqual((await routinesOf(checkout)).running.map(({ pid }) => pid), [process.pid]);
});

/** Each row is the workers of the dispatcher, given the routine's checkout, or null when it can't say, how many runs of that there are, whether one of them runs here without the dispatcher, or waits for its turn to, or runs where one was killed as it waited, and how many wait. */
const WAITING: [what: string, workers: ((checkout: string) => WorkerState[]) | null, runs: number, here: boolean | "waits" | "after one killed", waiting: number | null][] = [
  ["several machines have one, with two workers on this computer", (checkout) => [OWN, hostname(), "mini"].map((name) => worker(name, checkout)), 5, false, 2],
  ["a machine has a run of another checkout", () => [worker(OWN, null), worker("mini", "/code/other")], 2, false, 2],
  ["one began here before the dispatcher did", () => [worker(OWN, null)], 3, true, 2],
  ["one waits here for the run of another checkout to end, and this computer's worker has had one of them since", () => [worker(OWN, null)], 3, "waits", 3],
  ["one waits here for the run of another checkout to end, and this computer's worker has one of them", (checkout) => [worker(OWN, checkout)], 3, "waits", 2],
  ["one began here after another was killed as it waited for its turn", () => [worker(OWN, null)], 3, "after one killed", 2],
  ["a machine still has one whose hive test was killed", (checkout) => [worker("mini", checkout)], 0, false, 0],
  ["the dispatcher can't say which go on", null, 3, false, null],
];
for (const [what, workers, runs, here, waiting] of WAITING) {
  test(`the panel says that ${waiting ?? "an unknown number"} of a routine's ${runs} runs wait when ${what}`, async (t) => {
    const { checkout } = clonedRepo(t);
    const folder = routineAt(checkout, "flaky-tests-1");
    await fakeDispatcher(t, (to) => void (workers === null ? to.writeHead(401).end() : to.writeHead(200).end(JSON.stringify({ workers: workers(folder), waiting: [] }))));
    t.after(lockRoutine(folder));
    if (here !== false) {
      t.after(lockTests(folder)!);
      if (here !== true) noteWait(folder, true);
      if (here === "after one killed") writeFileSync(fileOf(folder, "hive-tests-wait.txt"), "1"); // Another process than the one that has the lock.
      noteTests(folder, "running the tests"); // Also where one waits, as a run that this computer's worker has notes it over what that one noted.
    }
    for (let i = 0; i < runs; i++) holding(t, folder, (pid) => `hive-tests-${pid}.lock`);
    assert.deepEqual((await routinesOf(checkout)).running.map(({ name, waiting }) => [name, waiting]), [["flaky-tests", waiting]]);
  });
}

/** Each row is when the checkout of a routine goes, and what has it go then. */
const GOES: [when: string, make: (t: TestContext, checkout: string) => void | Promise<void>][] = [
  ["the panel looks whether a routine runs in it", (t, checkout) => {
    const { PATH } = process.env;
    commands(t, { git: `case "$(pwd -P) $*" in "${checkout} "*hive-routine.txt) rm -f "${checkout}/.git"; echo 'fatal: not a git repository' >&2; exit 128 ;; esac\nPATH="${PATH}" exec git "$@"` });
  }],
  ["the dispatcher is asked which runs go on", (t, checkout) => fakeDispatcher(t, (to) => {
    rmSync(path.join(checkout, ".git"));
    to.writeHead(200).end(JSON.stringify({ workers: [], waiting: [] }));
  })],
];
/** Each row is where the routines are read, and how, given the repo's main folder. */
const READ_IN: [where: string, read: (checkout: string) => Promise<{ running: { pid: number }[]; unread?: UnreadRepo[] }>][] = [
  ["a repo", routinesOf],
  ["the folder of a space with several repos", (checkout) => routinesHere({ repo: null, repos: [{ name: "api", folder: checkout }], unread: [] })],
];
for (const [when, make] of GOES) {
  for (const [where, read] of READ_IN) {
    test(`in ${where}, the panel leaves out a routine whose checkout goes as ${when}, with no word of it, and still has the other`, async (t) => {
      const { checkout } = clonedRepo(t);
      const [goes, stays] = [routineAt(checkout, "flaky-tests-1"), routineAt(checkout, "flaky-tests-2")];
      t.after(lockRoutine(goes));
      const other = holding(t, stays, () => "hive-routine.lock");
      await make(t, goes);
      const { running, unread = [] } = await read(checkout);
      assert.deepEqual([running.map(({ pid }) => pid), unread], [[other.pid], []]);
      assert.ok(!existsSync(path.join(goes, ".git")), "it went");
    });
  }
}

for (const [what, make, , hasEnded] of BROKEN) {
  test(`in a repo ${what}, the panel has the routines that it can read, with no word of the others`, (t) => {
    const { checkout } = clonedRepo(t);
    record(checkout, ends("a"));
    const { pid } = holding(t, routineAt(checkout, "flaky-tests-9"), () => "hive-routine.lock");
    const undo = make(t, checkout, "");
    try {
      const { running, ended, unread } = printed<{ routines: RoutinesHere }>(checkout).routines;
      assert.deepEqual([running.map((routine) => routine.pid), ended.map(({ id }) => id), unread], [[pid], hasEnded ? ["a"] : [], []]);
    } finally {
      undo?.();
    }
  });
}

test("the panel's script for the issues gives the issues, or the team, as the panel draws them", async (t) => {
  const issue = { id: "id-1", identifier: "LAB-1", title: "Export", url: "https://linear.app/acme/issue/LAB-1", createdAt: "2026-01-01T10:00:00.000Z", state: { name: "Todo", type: "unstarted", position: 1 }, parent: null };
  fakeLinear(t, (query: string) => ({ data: query.includes("teams(") ? { teams: { nodes: [{ key: "LAB", name: "Lab" }] } } : { issues: all([{ ...issue, labels: all([{ name: "api", parent: { name: "Space" } }]), children: all([{ trashed: null, state: { type: "started" } }]), inverseRelations: all([{ type: "blocks", issue: { id: "id-2" } }]) }]) } }));
  assert.deepEqual(await answer(["LAB"]), { issues: [{ ...issue, labels: ["Space/api"], blockers: [{ id: "id-2" }], subIssues: [{ type: "started", trashed: false }] }] });
  assert.deepEqual(await answer(["--team", "LAB"]), { team: { key: "LAB", name: "Lab" } });
  await assert.rejects(answer([]), /is given a team's key/);
  await assert.rejects(answer(["LAB", "--team"]), /is given a team's key/);
});

test("the panel's script for the issues joins those of several teams, the newest first and each once, and names the team that couldn't be read", async (t) => {
  const issue = (id: string, hour: string) => ({ id, identifier: id, title: `About ${id}`, url: `https://linear.app/acme/issue/${id}`, createdAt: `2026-01-01T${hour}:00:00.000Z`, state: { name: "Todo", type: "unstarted", position: 1 }, parent: null, labels: all([]), children: all([]), inverseRelations: all([]) });
  // WEB-1 went from one team to the other between the two reads.
  const lists: Record<string, object[]> = { LAB: [issue("LAB-1", "10"), issue("LAB-2", "13"), issue("WEB-1", "11")], WEB: [issue("WEB-1", "11"), issue("WEB-2", "12")] };
  fakeLinear(t, (_query: string, { team }: { team: string }) => (lists[team] === undefined ? { errors: [{ message: "It is broken." }] } : { data: { issues: all(lists[team]) } }));
  const { issues } = (await answer(["LAB", "WEB"])) as { issues: { id: string }[] };
  assert.deepEqual(issues.map(({ id }) => id), ["LAB-2", "WEB-2", "WEB-1", "LAB-1"]);
  await assert.rejects(answer(["LAB", "OPS"]), /^Error: OPS: .*It is broken\./s);
  await assert.rejects(answer(["OPS"]), (error: Error) => !error.message.startsWith("OPS: "), "with one team, the panel names it already");
});

test("the panel's script for the issues ends with one line that says why, whatever lines Linear's words have", (t) => {
  assert.equal(reasonOf(new Error("Linear couldn't list the open issues of the team LAB: Not allowed\nCheck the team's key.")), "Linear couldn't list the open issues of the team LAB: Not allowed Check the team's key.");
  setEnv(t, "LINEAR_API_KEY", undefined); // The keychain stand-in of the tests has no key either.
  const { status, stdout, stderr } = spawnSync(process.execPath, [path.join(import.meta.dirname, "../../herdr/mods/hive/issues.ts"), "LAB"], { encoding: "utf8" });
  assert.equal(status, 1);
  assert.equal(stdout, "");
  assert.match(stderr, /^Error: LINEAR_API_KEY isn't set, and hive found no key.*Create a key .*\n$/);
  assert.equal(stderr.trim().split("\n").length, 1, "the panel reads the one line");
});

test("a panel that is newer than its link has Herdr load it again, once", (t) => {
  const home = mkdtempSync(path.join(tmpdir(), "hive-herdr-"));
  t.after(() => rmSync(home, { recursive: true }));
  const panel = path.join(import.meta.dirname, "../../herdr/mods/hive");
  const link = path.join(home, "hive");
  symlinkSync(panel, link);
  const look = () => {
    execFileSync("node", [path.join(link, "cards.ts"), home]);
    return lstatSync(link).mtimeMs;
  };

  const linked = lstatSync(link).mtimeMs;
  assert.equal(look(), linked);

  lutimesSync(link, 1, 1);
  const loaded = look();
  assert.ok(loaded >= statSync(path.join(panel, "main.js")).mtimeMs);
  assert.equal(look(), loaded);
});
