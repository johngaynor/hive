// Starts hive: none
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { appendFileSync, chmodSync, cpSync, existsSync, lstatSync, lutimesSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { setTimeout } from "node:timers/promises";
import { cardsOf, routinesHere, routinesOf } from "../../herdr/mods/hive/cards.ts";
import type { Dispatcher, Notifier, RoutinesHere, UnreadRepo } from "../../herdr/mods/hive/cards.ts";
import { aboutSpace } from "../../herdr/mods/hive/chats.js";
import { answer, reasonOf } from "../../herdr/mods/hive/issues.ts";
import { spaceWatch } from "../../herdr/mods/hive/watching.js";
import { SessionError } from "../../src/agent/claude.ts";
import { clearLimitWait, limitWaitOf, noteLimitWait } from "../../src/agent/limit-wait.ts";
import { clock } from "../../src/agent/resets.ts";
import { expanded } from "../../src/factory/expand.ts";
import { END, readRoutine } from "../../src/factory/factory.ts";
import { appendLine, logStep, logTests } from "../../src/card/log.ts";
import { DISPATCHING, NOTIFYING, OWN, dispatcherFile, notifierFile } from "../../src/runner/reach.ts";
import type { WorkerState } from "../../src/runner/reach.ts";
import { routines } from "../../src/routine/routine.ts";
import { MOST_TIMES } from "../../src/card/position.ts";
import { keepRun } from "../../src/runner/runs.ts";
import type { Handoff } from "../../src/card/run-types.ts";
import { fileOf, git } from "../../src/git/git.ts";
import { lock } from "../../src/lock.ts";
import { agentNote, lockRun, lockStart, readRun, recordOf as savedRecordOf, saveRun } from "../../src/card/run-file.ts";
import { lockTests, noteTests, reportTests } from "../../src/runner/tests-report.ts";
import { lockRoutine, noteRoutine } from "../../src/routine/routine-note.ts";
import { lockWatch, saveSeen, watchOf } from "../../src/watch/file.ts";
import { newWatch, pass } from "../../src/watch/watch.ts";
import { makeThrowaway, makeWorktree, throwawayOf } from "../../src/git/worktree.ts";
import { sharedDefault, strict } from "../factory/imports-shared.ts";
import { PLAN_GATE, all, clonedRepo, commands, copyOfFactory, fakeGh, fakeLinear, ghLink, ghPull, inSpace, leaveSpace, linkSecondRepo, newRun, ownSpaceFolder, setEnv } from "../fake-claude.ts";
import { fakeDispatcher } from "../fake-dispatcher.ts";

const handoff = (step: string, next: string | null, more: Partial<Handoff> = {}): Handoff => ({ step, text: `What ${step} said.\nMore.`, next, session: "main", answers: [], ...more });

/** A card in a worktree of its own that has got as far as `handoffs`. */
function cardAt(checkout: string, name: string, handoffs: Handoff[]) {
  const { folder } = makeWorktree(checkout, name);
  const run = { ...newRun(name, folder), handoffs };
  saveRun(run);
  return { folder, run };
}

/** Has the watches of the repo in `checkout` have done what `texts` say, a line for each, the oldest first, and gives the lines. */
function watchDid(checkout: string, ...texts: string[]) {
  const did = texts.map((text, i) => ({ time: `2026-01-05T13:4${i}:00.000Z`, name: "repo", text }));
  writeFileSync(path.join(checkout, ".git/hive-watch.jsonl"), did.map((line) => `${JSON.stringify(line)}\n`).join(""));
  return did;
}

/** What cards.ts prints when it is given these folders. */
const printed = <Read = object>(...folders: string[]) => JSON.parse(execFileSync(process.execPath, [path.join(import.meta.dirname, "../../herdr/mods/hive/cards.ts"), ...folders], { encoding: "utf8" })) as Read & { dispatcher: Dispatcher; notifier: Notifier };

/** The command that starts the watch of every repo of a space. */
const WATCH = ["node", path.join(import.meta.dirname, "../../src/cli.ts"), "watch"];

const only = (folder: string) => cardsOf([folder]).cards.map(({ status, text }) => [status, text]);

const SLICE = { title: "First part", text: "Do it.", needs: [] };

/** The issue that the pr step's card for a failed case was put in. */
const FLAKY = { id: "id-21", name: "#21", title: "Fix the flaky test of the timer", link: ghLink(21) };
/** The pr step's hand-off when its change doesn't explain a failed check, whose card is in FLAKY, so that the card waits for that. */
const waiting = handoff("pr", null, { needsHuman: true, cards: [{ title: FLAKY.title, text: "It timed out.", case: "test/timer.test.ts > the timer ends", put: { issue: FLAKY, how: "made", labelled: true, readsLabels: false } }], blocking: {} });

/** What a card asks before review sends it back to build a 4th time. */
const ASKS_FIRST = "review has sent this card back to build 3 times with no word from you in between, and sends it back again. Approve to have build go on with it, or say what to do instead.";

/** Each row ends with which of `hive resume` and `hive answer` go on with the card, when it is stuck, and the step that spoke last. The one whose factory can't be read is stuck with none. */
const STANDS: [handoffs: Handoff[], status: string, text: string, goesOn: ("resume" | "answer")[], said: string | null][] = [
  [[], "Stuck", "stopped before plan was done", ["resume", "answer"], null],
  [[handoff("plan", null, { needsHuman: true })], "Asking", "plan asks: What plan said.", [], null],
  [[handoff("plan", null, { needsHuman: true, answers: ["yes"] })], "Stuck", "stopped before plan was done", ["resume", "answer"], "plan"],
  [[handoff("build", "review")], "Stuck", "stopped before review was done", ["resume", "answer"], "build"],
  [[handoff("build", null)], "Stuck", "build failed: What build said.", ["resume", "answer"], "build"],
  [Array.from({ length: MOST_TIMES }, () => handoff("build", "build")), "Stuck", `stopped, since build has run ${MOST_TIMES} times with no word from you in between`, ["resume", "answer"], "build"],
  [[handoff("gone", "plan")], "Stuck", "Default has no step gone any more, so this run can't go on. Start it again.", [], null],
  [[handoff("plan", END, { slices: [SLICE] })], "Stuck", "its breakdown into sub-issues isn't finished", ["resume", "answer"], "plan"],
  [[handoff("plan", END, { slices: [{ ...SLICE, linked: true }] })], "Stuck", "broken down, but its worktree is still there", ["resume"], "plan"],
  [[handoff("pr", END)], "On PR", "ended after pr. Only hive watch can say how its pull request stands.", [], null],
  [[waiting], "On PR", `waits for #21 ${FLAKY.title}, ${FLAKY.link}, before its failed check is seen to. Only hive watch can say whether it is closed, and see to the card once it is.`, [], null],
  [Array.from({ length: 4 }, () => [handoff("build", "review"), handoff("review", "build")]).flat(), "Approve?", `after review: ${ASKS_FIRST}`, [], null],
];
/** What a card with one of these statuses asks, and the answer that a button gives. */
const ASKED: Record<string, [text: string, quick: string]> = {
  Asking: ["What plan said.\nMore.", "yes"],
  "Approve?": [`What review said.\nMore.\n\n${ASKS_FIRST}`, "approve"],
};
for (const [handoffs, status, text, goesOn, saidBy] of STANDS) {
  test(`the panel says of a card that ${text}`, (t) => {
    const { checkout } = clonedRepo(t);
    cardAt(checkout, "A card", handoffs);
    assert.deepEqual(only(checkout), [[status, text]]);
    const { asks, resume, answer, said, link } = cardsOf([checkout]).cards[0]!;
    assert.deepEqual(asks && [asks.text, asks.quick], ASKED[status] ?? null);
    assert.deepEqual([resume && "resume", answer && "answer"].filter((way) => way !== null), goesOn);
    if (answer !== null) assert.equal(answer.key, resume!.key, "so that sending one keeps the other from being sent");
    assert.deepEqual(said, saidBy && { step: saidBy, text: `What ${saidBy} said.\nMore.`, session: "main" });
    assert.equal(link, null);
  });
}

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
const COMMANDS: [what: string, handoffs: Handoff[], of: "asks" | "resume" | "answer", more: string[]][] = [
  ["answers", [handoff("plan", null, { needsHuman: true })], "asks", ["yes"]],
  ["resumes", [handoff("build", "review")], "resume", []],
  ["says what to do differently to", [handoff("build", null)], "answer", ["Sort by date"]],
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

test("the panel has the command that stops a card only while the card runs, with the same key on its next step and once only its agent is left", async (t) => {
  const { checkout } = clonedRepo(t);
  const { folder, run } = cardAt(checkout, "A card", []);
  const stop = () => cardsOf([folder]).cards[0]!.stop;
  assert.equal(stop(), null);
  const free = lockRun(folder)!;
  const { key, command } = stop()!;
  assert.equal(key, folder);
  await logStep(run, "plan", async () => handoff("plan", "build"));
  assert.equal(stop()!.key, key);

  const agent = spawn("sleep", ["60"]);
  t.after(() => agent.kill());
  agentNote(folder)(agent.pid!);
  free(); // As a hive that was interrupted or killed, which is gone before its agent.
  assert.deepEqual([cardsOf([folder]).cards[0]!.pid, stop()], [null, { key, command }]);
  // It is run only from here on, since it would have interrupted these tests, which had the lock.
  const stopIt = () => spawnSync(command[0]!, command.slice(1), { cwd: folder, encoding: "utf8" });
  assert.ok(stopIt().stderr.endsWith(`or stop it with:\n  kill ${agent.pid}\n`));

  agent.kill();
  await once(agent, "exit");
  assert.equal(stop(), null);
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

/** Each row is what the note of a card's app on the tailnet holds, or null where there is none, and the app that the panel takes from it. Only an http:// URL counts, since the agent can write in git's folder. */
const APPS: [note: string | null, app: { name: string; url: string } | null][] = [
  ["web http://100.64.0.1:56009\napi http://100.64.0.1:56010\n", { name: "web", url: "http://100.64.0.1:56009" }],
  ["web http://[fd7a:115c:a1e0::1]:56009\n", { name: "web", url: "http://[fd7a:115c:a1e0::1]:56009" }],
  [null, null],
  ["web https://100.64.0.1:56009\n", null],
  ["web file:///etc/passwd\n", null],
  ["web javascript:alert(1)\n", null],
  ["the app is somewhere\n", null],
  ["web http://\n", null],
];

for (const [note, app] of APPS) {
  test(`the panel ${app === null ? "has no app" : "has the app"} of a card whose note of it ${note === null ? "isn't there" : `holds ${JSON.stringify(note)}`}`, (t) => {
    const { checkout } = clonedRepo(t);
    const { folder } = cardAt(checkout, "A card", [handoff("plan", "build")]);
    if (note !== null) writeFileSync(fileOf(folder, "hive-services-app.txt"), note);
    assert.deepEqual(cardsOf([folder]).cards[0]!.app, app);
  });
}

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
    writeFileSync(spec, readFileSync(spec, "utf8").replace(/^ +x-model: .*\n/gm, "").replace("to: build\n", "to: build\n      x-model: fable\n"));
    saveRun({ ...run, factory });
    assert.equal(cardsOf([checkout]).cards[0]!.model, model);
  });
}

/** Each row is a card's run, and whether it is saved with a copy of its factory in a folder of its own. */
const FACTORIES: [what: string, copied: boolean][] = [
  ["through the test factory", false],
  ["through a factory in another folder", true],
];
for (const [what, copied] of FACTORIES) {
  test(`the panel's card ${what} has its run's factory folder`, (t) => {
    const { checkout } = clonedRepo(t);
    const { run } = cardAt(checkout, "A card", [handoff("plan", "build")]);
    let factory = run.factory;
    if (copied) {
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
  await assert.rejects(logStep(run, "plan", () => Promise.reject(new SessionError("Cut off.\nMore.", { id: "s1", cost: 0 }))));
  assert.deepEqual(said(), { step: "plan", text: "Cut off.\nMore.", session: "s1" });
  await logStep(run, "plan", async () => handoff("plan", "build"));
  saveRun({ ...run, handoffs: [handoff("plan", "build")] });
  assert.deepEqual(only(checkout), [["Stuck", "stopped before build was done"]]);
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
  const { resume, answer, said } = cardsOf([checkout]).cards[0]!;
  assert.ok(resume !== null && answer !== null);
  assert.equal(said!.text, "What build said.\nMore.");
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
/** Each row is a card whose run something other than hive changed or removed: what is done to the run, whether a hive has the card, and what the panel says of it. */
const CHANGED_RUNS: [what: string, spoil: (file: string) => void, runs: boolean, says: RegExp][] = [
  ["whose run something else changed as it runs", (file) => writeFileSync(file, "{}"), true, CHANGED],
  ["whose run something else removed as it runs", (file) => rmSync(file), true, GONE],
  ["whose run something else changed", (file) => writeFileSync(file, "{}"), false, CHANGED],
  ["whose run something else removed", (file) => rmSync(file), false, GONE],
];
for (const [what, spoil, runs, says] of CHANGED_RUNS) {
  test(`the panel has ${runs ? "Stop" : "no Stop"} on a card ${what}, and says what is wrong`, (t) => {
    const { checkout } = clonedRepo(t);
    const { folder } = cardAt(checkout, "A card", []);
    spoil(fileOf(folder));
    if (runs) t.after(lockRun(folder)!);
    const [card] = cardsOf([checkout]).cards;
    assert.match(card!.text, says);
    assert.deepEqual([card!.status, card!.stop?.key ?? null, card!.clear], [runs ? "Working" : "Stuck", runs ? folder : null, null]);
  });
}

test("a card that is being started where an earlier one was removed by hand is in neither list", async (t) => {
  const { checkout } = clonedRepo(t);
  const { folder } = cardAt(checkout, "A card", []);
  rmSync(fileOf(folder)); // The record of the earlier one is still there, as while git makes the worktree.
  t.after(lockStart(checkout, path.basename(folder))!);
  assert.deepEqual([await pass(newWatch(checkout)), cardsOf([checkout]).cards], [[], []]);
});

test("the panel leaves out a card whose worktree is being removed", (t) => {
  const { checkout } = clonedRepo(t);
  const { folder } = cardAt(checkout, "A card", []);
  rmSync(path.join(folder, ".git")); // Git may remove this before the rest of the folder.
  assert.deepEqual(only(checkout), []);
});

test("the panel takes the first folder that is in a repo, and prints what it finds as JSON", (t) => {
  const { checkout } = clonedRepo(t);
  const { folder } = cardAt(checkout, "A card", []);
  const nowhere = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-")));
  t.after(() => rmSync(nowhere, { recursive: true }));
  const read = (...folders: string[]) => printed<ReturnType<typeof cardsOf> & { version: string }>(...folders);
  const hive = JSON.parse(readFileSync(path.join(import.meta.dirname, "../../package.json"), "utf8")) as { version: string };
  const all = read(path.join(nowhere, "gone"), nowhere, folder);
  const { repo, cards, watch, version, dispatcher, notifier } = all;
  assert.equal(Object.hasOwn(all, "web"), false, "nothing of hive web");
  assert.equal(repo, checkout);
  assert.equal(version, hive.version, "hive's own, whatever the repo");
  assert.deepEqual(cards.map((card) => card.folder), [folder]);
  assert.equal(watch!.running, null);
  assert.equal(dispatcher.running, null);
  assert.deepEqual(notifier, { running: null, start: ["node", path.join(import.meta.dirname, "../../src/cli.ts"), "notifier"], folder: dispatcher.folder });
  assert.deepEqual(read(nowhere), { repo: null, label: null, cards: [], watch: null, space: null, noRepo: null, repos: null, across: null, unread: [], watches: null, did: null, didUnread: null, routines: { running: [], ended: [], can: [], start: null, issues: null, unread: [] }, dispatcher, notifier, version: hive.version }, "the dispatcher and the notifier are the same with no repo");
});

test("from the folder of a space with one repo, the panel has all that it has from the repo's main folder, and the first folder in a checkout or a space decides", (t) => {
  const { checkout } = clonedRepo(t);
  cardAt(checkout, "A card", []);
  t.after(lockRoutine(routineAt(checkout, "flaky-tests-1")));
  const space = ownSpaceFolder(checkout);
  assert.deepEqual(cardsOf([space]), { ...cardsOf([checkout]), space });
  assert.equal(cardsOf([checkout]).space, null);
  const { repos, cards, did } = cardsOf([space]);
  assert.deepEqual([repos, cards.map(({ repo }) => repo), did], [null, [null], null], "it names no repo, as there is only one");
  const routines = printed<{ routines: RoutinesHere }>(space).routines;
  assert.equal(routines.running.length, 1);
  assert.deepEqual(routines, printed<{ routines: RoutinesHere }>(checkout).routines);

  const other = clonedRepo(t).checkout;
  cardAt(other, "Another card", []);
  assert.deepEqual([cardsOf([other, space]).repo, cardsOf([space, other]).repo], [other, checkout]);
  assert.deepEqual(cardsOf([other, space]), { ...cardsOf([other]), space });
});

test("from the folder of a space with two repos, the panel has the cards of both, each with its repo's name, by status and then age, and still no one repo", (t) => {
  const { checkout } = clonedRepo(t);
  const space = ownSpaceFolder(checkout);
  const [api, own] = linkSecondRepo(t, space, checkout) as [string, string];
  const name = path.basename(path.dirname(checkout));
  /** A card that began `minutes` ago. */
  const began = (repo: string, title: string, handoffs: Handoff[], minutes: number) => {
    const { folder } = cardAt(repo, title, handoffs);
    const time = new Date(Date.now() - minutes * 60_000);
    utimesSync(fileOf(folder), time, time);
  };
  const asks = [handoff("plan", null, { needsHuman: true })];
  began(own, "Stuck long", [], 40);
  began(own, "Asks since now", asks, 10);
  began(api, "Stuck since now", [], 20);
  began(api, "Asks long", asks, 30);
  const { cards, repos, noRepo, ...rest } = printed<ReturnType<typeof cardsOf>>(space);
  assert.deepEqual(cards.map(({ title, status, repo }) => [title, status, repo]), [
    ["Stuck since now", "Stuck", "api"],
    ["Stuck long", "Stuck", name],
    ["Asks since now", "Asking", name],
    ["Asks long", "Asking", "api"],
  ]);
  assert.deepEqual(repos, [{ name: "api", folder: api }, { name, folder: own }]);
  assert.deepEqual([rest.repo, rest.label, rest.watch, rest.space], [null, `Space/${path.basename(space)}`, null, space]);
  for (const part of [`The space ${space} has more than one repo`, `\n  api → ${api}\n`, `\n  ${name} → ${own}\n`]) assert.ok(noRepo?.includes(part), `${part} is in ${noRepo}`);
});

/** Each row is where the nearest terminal is, given a card's worktree, its repo's main folder and a folder in no repo. */
const NEAREST: [where: string, pick: (worktree: string, main: string, nowhere: string) => string][] = [
  ["a card's worktree", (worktree) => worktree],
  ["the main folder of one of the repos", (_, main) => main],
  ["a folder in no repo", (_, __, nowhere) => nowhere],
];
for (const [where, pick] of NEAREST) {
  test(`with a terminal in ${where}, the panel of a Herdr space in the folder of a space with two repos is still for the whole space`, (t) => {
    const { checkout } = clonedRepo(t);
    const space = ownSpaceFolder(checkout);
    const [api, own] = linkSecondRepo(t, space, checkout) as [string, string];
    const { folder } = cardAt(own, "A card", []);
    cardAt(api, "Another card", []);
    const nowhere = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-")));
    t.after(() => rmSync(nowhere, { recursive: true }));
    const read = cardsOf([pick(folder, own, nowhere), space]);
    const name = path.basename(path.dirname(checkout));
    assert.deepEqual(read.cards.map(({ title, repo }) => [title, repo]).sort(), [["A card", name], ["Another card", "api"]]);
    assert.deepEqual([read.repos?.map(({ name }) => name), read.across?.folder], [["api", name], space]);
    assert.deepEqual(read, cardsOf([space]));
  });
}

/** Each row is why the folder of a space with two repos doesn't decide, and the folders after that of the nearest terminal, which is in one of the repos, given the space's folder and a folder in no repo. */
const UNDECIDED: [why: string, after: (space: string, nowhere: string) => string[]][] = [
  ["it is a farther terminal's, and the Herdr space's own is another", (space, nowhere) => [space, nowhere]],
  ["it is a farther terminal's, and the Herdr space has none", (space) => [space, ""]],
  [
    "it is in a git checkout itself",
    (space) => {
      git(space, "init", "--quiet");
      return [space];
    },
  ],
];
for (const [why, after] of UNDECIDED) {
  test(`the panel is for the nearest terminal's repo, and not for its space with two repos, when that space's folder doesn't decide, since ${why}`, (t) => {
    const { checkout } = clonedRepo(t);
    const space = ownSpaceFolder(checkout);
    const [api, own] = linkSecondRepo(t, space, checkout) as [string, string];
    cardAt(own, "A card", []);
    cardAt(api, "Another card", []);
    const nowhere = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-")));
    t.after(() => rmSync(nowhere, { recursive: true }));
    const here = process.cwd();
    t.after(() => process.chdir(here));
    process.chdir(nowhere); // The tests run in hive's own checkout, which git would find for a folder that is "".
    const read = cardsOf([own, ...after(space, nowhere)]);
    assert.deepEqual([read.repo, read.cards.map(({ title, repo }) => [title, repo]), read.across], [own, [["A card", null]], null]);
    assert.deepEqual(read, { ...cardsOf([own]), space });
  });
}

test("with no terminal in a repo, the folder of a space with two repos that is in a git checkout itself has the panel of that checkout", (t) => {
  const { checkout } = clonedRepo(t);
  const space = ownSpaceFolder(checkout);
  const [api] = linkSecondRepo(t, space, checkout) as [string, string];
  cardAt(api, "A card", []);
  git(space, "init", "--quiet");
  const { repo, repos, cards, across } = cardsOf([space]);
  assert.deepEqual([repo, repos, cards, across], [space, null, [], null]);
});

test("with no folder at all, the panel is for no repo, and not for that of the folder that hive runs in", () => {
  assert.deepEqual(cardsOf([""]), cardsOf([]));
});

/** Puts in place of `checkout` a clone of an origin with no commit yet, as of a repo just made on GitHub. */
function cloneEmpty(checkout: string): void {
  const folder = path.dirname(checkout);
  rmSync(checkout, { recursive: true });
  git(folder, "init", "--quiet", "--bare", "empty.git");
  git(folder, "clone", "--quiet", path.join(folder, "empty.git"), checkout);
}

/** Each row is the hive.yaml of each of a space's two repos, on origin's default branch, or null for none, the teams whose issues the panel then lists, why it can't tell the team of api, or null when it can, and what else is so of the two repos, given their main folders. */
const TEAMS: [what: string, api: string | null, own: string | null, teams: string[], why?: RegExp | null, make?: (t: TestContext, api: string, own: string) => void][] = [
  ["a team each", "issues: LAB\n", "issues: WEB\n", ["LAB", "WEB"]],
  ["the same team", "issues: LAB\n", "issues: LAB\n", ["LAB"]],
  ["github and a team", "issues: github\n", "issues: WEB\n", ["WEB"]],
  ["no issues and no file", "commands: []\n", null, []],
  ["a team each, and are in another space too", "issues: LAB\n", "issues: WEB\n", ["LAB", "WEB"], null, (t, api, own) => [api, own].forEach((repo) => inSpace(t, repo, { name: "beta" }))],
  ["a team each, one with no origin any more", "issues: LAB\n", "issues: WEB\n", ["WEB"], null, (_, api) => git(api, "remote", "remove", "origin")],
  ["a team each, one with no default branch of origin here", "issues: LAB\n", "issues: WEB\n", ["WEB"], /^git doesn't know origin's default branch in \S+\/repo\. Run there: git fetch origin && git remote set-head origin --auto$/, (_, api) => git(api, "remote", "set-head", "origin", "--delete")],
  ["a team each, one cloned while its origin had no commit", "issues: LAB\n", "issues: WEB\n", ["WEB"], null, (_, api) => cloneEmpty(api)],
  ["a team each, one whose origin was never fetched, and may have no commit", "issues: LAB\n", "issues: WEB\n", ["WEB"], /^git knows no branch of origin in \S+\/repo\. Push a first commit if origin has none\. Then run there: git fetch origin && git remote set-head origin --auto$/, (_, api) => {
    const origin = git(api, "remote", "get-url", "origin");
    git(api, "remote", "remove", "origin");
    git(api, "remote", "add", "origin", origin);
  }],
  ["a team each, one whose newest commit from origin git can't read", "issues: LAB\n", "issues: WEB\n", ["WEB"], /^fatal: /, (_, api) => {
    const commit = git(api, "rev-parse", "refs/remotes/origin/HEAD");
    rmSync(path.join(api, ".git/objects", commit.slice(0, 2), commit.slice(2)));
  }],
  ["what isn't YAML and a team", "issues: [\n", "issues: WEB\n", ["WEB"], /it isn't YAML/],
  ["a key that hive doesn't know and a team", "issues: LAB\nteam: LAB\n", "issues: WEB\n", ["WEB"], /hive doesn't know the key team/],
  ["what is no team's key and no file", "issues: web\n", null, [], /issues has to be github, or a team's key/],
];
for (const [what, api, own, teams, why = null, make = () => {}] of TEAMS) {
  test(`from the folder of a space with two repos that name ${what}, the panel has those teams, as last fetched, with the space's folder and its repos`, (t) => {
    const first = clonedRepo(t);
    const second = clonedRepo(t, { space: false });
    const space = ownSpaceFolder(first.checkout);
    const name = path.basename(path.dirname(first.checkout));
    symlinkSync(second.checkout, path.join(space, "repos/api"));
    symlinkSync(second.checkout, path.join(space, "repos/api-too"));
    for (const [{ checkout, commitToOrigin }, file] of [[second, api], [first, own]] as const) {
      if (file !== null) commitToOrigin("hive.yaml", file);
      git(checkout, "fetch", "--quiet", "origin");
    }
    second.commitToOrigin("hive.yaml", "issues: NEW\n"); // It isn't fetched, so it doesn't count yet.
    make(t, second.checkout, first.checkout);
    const { label, across } = printed<ReturnType<typeof cardsOf>>(space);
    assert.equal(label, `Space/${path.basename(space)}`);
    const { unread, ...rest } = across!;
    assert.deepEqual(unread.map(({ name }) => name), why === null ? [] : ["api"]);
    if (why !== null) assert.match(unread[0]!.why, why);
    assert.deepEqual(rest, {
      folder: space,
      watch: WATCH,
      teams,
      repos: [{ name: "api", folder: second.checkout, links: ["api", "api-too"] }, { name, folder: first.checkout, links: [name] }],
    });
  });
}

/** The process of the repo's watch, as the panel has it, or null when none runs. */
function processOf(checkout: string): { pid: number; since: number } | null {
  const watch = watchOf(checkout);
  return watch && { pid: watch.pid, since: watch.since.getTime() };
}

/** Each row is which of a space's two repos have a watch, api and the space's first one, and what the panel then says of them, given the first one's name. */
const WATCHED: [what: string, api: boolean, own: boolean, words: (name: string) => string][] = [
  ["both of its repos", true, true, () => "watch on"],
  ["neither of its repos", false, false, () => "watch off"],
  ["only one of its repos", true, false, (name) => `no watch for ${name}`],
  ["only the other of its repos", false, true, () => "no watch for api"],
];
for (const [what, watchesApi, watchesOwn, words] of WATCHED) {
  test(`from the folder of a space with two repos, the panel says "${words("<name>")}" when a watch runs for ${what}`, (t) => {
    const { checkout } = clonedRepo(t);
    const space = ownSpaceFolder(checkout);
    const [api, own] = linkSecondRepo(t, space, checkout) as [string, string];
    if (watchesApi) t.after(lockWatch(api)!);
    if (watchesOwn) t.after(lockWatch(own)!);
    const name = path.basename(path.dirname(checkout));
    const { watches, watch, across } = printed<ReturnType<typeof cardsOf>>(space);
    assert.deepEqual(watches, [{ name: "api", running: watchesApi, process: processOf(api), why: null }, { name, running: watchesOwn, process: processOf(own), why: null }]);
    assert.deepEqual(watches!.map(({ process }) => process?.pid), [watchesApi, watchesOwn].map((runs) => (runs ? process.pid : undefined)));
    assert.deepEqual([spaceWatch(watches).words, watch], [words(name), null]);
    assert.deepEqual([across!.folder, across!.watch], [space, WATCH], "one command starts them all");
    assert.equal(cardsOf([own]).watches, null, "one of them alone has that one's watch");
  });
}

/** Each row is a space that the panel can't use from its folder, how it comes to that, the parts of what the panel then says, given the space's folder and its repo's main folder, and the repos that it names as unread, if any. They are those of the same rows in space.test.ts, one with a repo that git can't open, and two with a folder that hive may not read, whose rights the function given back restores, so that the space can be cleared away. */
const NO_ONE_REPO: [what: string, make: (t: TestContext, space: string, checkout: string) => void | (() => void), says: (space: string, checkout: string) => string[], unread?: string[]][] = [
  [
    "one repo that is linked twice",
    (_, space, checkout) => symlinkSync(checkout, path.join(space, "repos/api")),
    (space, checkout) => [`The space ${space} has more than one repo`, `\n  api → ${checkout}\n`, `\n  ${path.basename(path.dirname(checkout))} → ${checkout}\n`],
  ],
  [
    "one repo that is linked twice, beside one that git can't open",
    (t, space, checkout) => {
      const [api] = linkSecondRepo(t, space, checkout) as [string, string];
      rmSync(path.join(api, ".git/HEAD"));
      symlinkSync(checkout, path.join(space, "repos/again"));
    },
    (space, checkout) => [`The space ${space} has more than one repo`, `\n  again → ${checkout}\n`, `\n  ${path.basename(path.dirname(checkout))} → ${checkout}\n`],
    ["api"],
  ],
  [
    "a link that can't be followed, since it leads to itself",
    (_, space) => symlinkSync("api", path.join(space, "repos/api")),
    () => ["hive can't read your spaces", "ELOOP"],
  ],
  [
    "a link that can't be followed, since it leads into a folder that may not be searched",
    (_, space) => {
      const shut = path.join(space, "shut");
      mkdirSync(shut);
      symlinkSync(path.join(shut, "api"), path.join(space, "repos/api"));
      chmodSync(shut, 0o000);
      return () => chmodSync(shut, 0o755);
    },
    () => ["hive can't read your spaces", "EACCES"],
  ],
  [
    "a repos/ that can't be read",
    (_, space) => {
      const repos = path.join(space, "repos");
      chmodSync(repos, 0o000);
      return () => chmodSync(repos, 0o755);
    },
    () => ["hive can't read your spaces", "EACCES"],
  ],
  [
    "no links",
    (_, space) => rmSync(path.join(space, "repos"), { recursive: true }),
    (space) => [`The space ${space} has no repo`, `\n  hive space repo "${path.basename(space)}" "<repo's main folder>"`],
  ],
  [
    "an only link that leads nowhere",
    (_, space, checkout) => {
      const link = path.join(space, "repos", path.basename(path.dirname(checkout)));
      rmSync(link);
      symlinkSync(path.join(checkout, "gone"), link);
    },
    (space, checkout) => [`The space ${space} has no repo`, `\n  ${path.join(space, "repos", path.basename(path.dirname(checkout)))}\n`, `\n  hive space repo "${path.basename(space)}" "<repo's main folder>"`],
  ],
];
for (const [what, make, says, unread = []] of NO_ONE_REPO) {
  test(`from the folder of a space with ${what}, the panel has no repo, and says why`, (t) => {
    const { checkout } = clonedRepo(t);
    cardAt(checkout, "A card", []);
    const space = ownSpaceFolder(checkout);
    const other = clonedRepo(t, { space: false }).checkout;
    cardAt(other, "Another card", []);
    const restore = make(t, space, checkout);
    try {
      const { noRepo, ...rest } = printed<ReturnType<typeof cardsOf>>(space);
      assert.deepEqual([rest.repo, rest.repos, rest.unread.map(({ name }) => name), rest.label, rest.cards, rest.watch, rest.watches, rest.did, rest.didUnread, rest.space], [null, null, unread, null, [], null, null, null, null, space]);
      for (const part of says(space, checkout)) assert.ok(noRepo?.includes(part), `${part} is in ${noRepo}`);
      assert.deepEqual(cardsOf([other, space]), { ...cardsOf([other]), space }, "with a terminal in a repo, that repo decides");
    } finally {
      restore?.();
    }
  });
}

/** Has git fail with `says` in the main folder `checkout`, for the arguments that start with `args`. */
function failGit(t: TestContext, checkout: string, args: string, says: string): void {
  const { PATH } = process.env;
  commands(t, { git: `case "$(pwd -P) $*" in "${checkout} --no-replace-objects ${args}"*) echo '${says}' >&2; exit 128 ;; esac\nPATH="${PATH}" exec git "$@"` });
}

/** Each row is why the cards of the repo api can't be read, how it comes to that, given its main folder, why the panel says that is, whether git opens the repo, whether its watch can still be read, which then runs, and whether what its watches did can't be read either. When git doesn't open it, the space has one repo that opens. */
const UNREAD: [what: string, make: (t: TestContext, api: string) => void, why: RegExp, opens: boolean, watched?: boolean, lost?: true][] = [
  ["whose watch's lock can't be read", (_, api) => mkdirSync(path.join(api, ".git/hive-watch.lock")), /^EISDIR: /, true], // No file, so it can't be read.
  [
    "whose watch ps can't look for",
    (t, api) => {
      t.after(lockWatch(api)!); // hive asks ps only about the process that a lock names.
      commands(t, { ps: "echo 'It is broken.' >&2; exit 1" });
    },
    /ps failed: It is broken\.$/,
    true,
  ],
  [
    "whose worktrees git can't list",
    (t, api) => {
      t.after(lockWatch(api)!);
      failGit(t, api, "worktree", "fatal: It is broken.");
    },
    /^fatal: It is broken\.$/,
    true,
    true,
  ],
  [
    "whose folder for hive's files git can't name",
    (t, api) => failGit(t, api, "rev-parse --path-format=absolute --git-common-dir", "fatal: It is broken."),
    /^fatal: It is broken\.$/,
    true,
    false,
    true,
  ],
  ["whose .git is damaged", (_, api) => rmSync(path.join(api, ".git/HEAD")), /^fatal: not a git repository/, false],
  ["that git refuses to open, as for its owner", (t, api) => failGit(t, api, "", "fatal: detected dubious ownership"), /^fatal: detected dubious ownership$/, false],
];
for (const [what, make, why, opens, watched, lost] of UNREAD) {
  test(`from the folder of a space with two repos, one ${what} leaves the cards of the other and what its watch did, and the panel names it and says why`, (t) => {
    const { checkout } = clonedRepo(t);
    const space = ownSpaceFolder(checkout);
    const [api, own] = linkSecondRepo(t, space, checkout) as [string, string];
    cardAt(own, "A card", []);
    cardAt(api, "Another card", []);
    const [apiDid, ownDid] = [watchDid(api, "The watch started"), watchDid(own, "The watch started")];
    make(t, api);
    const { repo, repos, label, watch, watches, did, didUnread, cards, unread } = printed<ReturnType<typeof cardsOf>>(space);
    assert.deepEqual(cards.map(({ title }) => title), ["A card"]);
    assert.deepEqual(unread.map(({ name }) => name), ["api"]);
    assert.match(unread[0]!.why, why);
    if (opens) {
      const name = path.basename(path.dirname(checkout));
      assert.deepEqual([repo, repos?.map(({ name }) => name), label, watch], [null, ["api", name], `Space/${path.basename(space)}`, null]);
      assert.deepEqual(did, [...(lost ? [] : apiDid.map((line) => ({ ...line, repo: "api" }))), ...ownDid.map((line) => ({ ...line, repo: name }))]);
      assert.deepEqual(didUnread, lost ? unread : []);
      return assert.deepEqual(watches, [watched ? { name: "api", running: true, process: processOf(api), why: null } : { name: "api", running: null, process: null, why: unread[0]!.why }, { name, running: false, process: null, why: null }]);
    }
    const alone = cardsOf([own]);
    assert.deepEqual([repo, repos, label, watch, watches], [own, null, alone.label, alone.watch, null], "the rest is as with that one repo");
    assert.deepEqual([did, didUnread, watch!.did], [null, null, ownDid]);
    const third = clonedRepo(t, { space: false }).checkout;
    cardAt(third, "A third card", []);
    assert.deepEqual(cardsOf([third, space]), { ...cardsOf([third]), space }, "the nearest terminal's repo decides, as with one repo, with no word on the one that git can't open");
  });
}

test("from the folder of a space with three repos, of which git can't open one and the cards of another can't be read, the panel has the cards of the third, and names both and says why", (t) => {
  const { checkout } = clonedRepo(t);
  const space = ownSpaceFolder(checkout);
  const [api, own] = linkSecondRepo(t, space, checkout) as [string, string];
  const name = path.basename(path.dirname(checkout));
  const admin = clonedRepo(t, { space: false }).checkout;
  symlinkSync(admin, path.join(space, "repos/admin"));
  cardAt(own, "A card", []);
  const [, apiDid, ownDid] = [admin, api, own].map((repo) => watchDid(repo, "The watch started")) as [object[], object[], object[]];
  rmSync(path.join(admin, ".git/HEAD"));
  const read = () => {
    const { repo, repos, cards, unread, across } = printed<ReturnType<typeof cardsOf>>(space);
    const named = (repos: UnreadRepo[]) => repos.map(({ name, why }) => [name, why.split(":")[0]]);
    return { repo, repos, cards: cards.map(({ title, repo }) => [title, repo]), unread: named(unread), teamless: named(across!.unread) };
  };
  // Only of the one that git can't open can its team not be told either.
  const two = { repo: null, repos: [{ name: "api", folder: api }, { name, folder: own }], cards: [["A card", name]], teamless: [["admin", "fatal"]] };
  const inOwn = () => assert.deepEqual(cardsOf([own, space]), cardsOf([space]), "with a terminal in one of the repos, it is still for the whole space");
  assert.deepEqual(read(), { ...two, unread: [["admin", "fatal"]] }, "only one that git can't open");
  inOwn();
  mkdirSync(path.join(api, ".git/hive-watch.lock")); // No file, so it can't be read.
  assert.deepEqual(read(), { ...two, unread: [["admin", "fatal"], ["api", "EISDIR"]] });
  inOwn();
  const { watches, did, didUnread } = printed<ReturnType<typeof cardsOf>>(space);
  assert.deepEqual(didUnread!.map(({ name, why }) => [name, why.split(":")[0]]), [["admin", "fatal"]]);
  assert.deepEqual(did, [...apiDid.map((line) => ({ ...line, repo: "api" })), ...ownDid.map((line) => ({ ...line, repo: name }))], "without the one that git can't open");
  assert.deepEqual(watches!.map(({ name, running, why }) => [name, running, why?.split(":")[0]]), [["admin", null, "fatal"], ["api", null, "EISDIR"], [name, false, undefined]], "by name, also the one that git can't open");
});

test("from the folder of a space whose repos can't be opened, the panel says why for each", (t) => {
  const { checkout } = clonedRepo(t);
  const space = ownSpaceFolder(checkout);
  const [api, own] = linkSecondRepo(t, space, checkout) as [string, string];
  for (const repo of [api, own]) rmSync(path.join(repo, ".git/HEAD"));
  symlinkSync(path.join(space, "gone"), path.join(space, "repos/zz-gone")); // A link that leads nowhere is no repo that can't be opened.
  const { repo, repos, cards, unread, watches, did, didUnread, noRepo } = printed<ReturnType<typeof cardsOf>>(space);
  assert.deepEqual([repo, repos, cards, watches, did, didUnread], [null, null, [], null, null, null]);
  assert.deepEqual(unread.map(({ name }) => name), ["api", path.basename(path.dirname(checkout))]);
  assert.ok(noRepo?.startsWith(`The space ${space} has no repo`), noRepo ?? "");
});

test("a chat in the folder of a space with two repos is told of the space and of each repo, from what the panel's reader prints", (t) => {
  const { checkout } = clonedRepo(t);
  const space = ownSpaceFolder(checkout);
  const [api] = linkSecondRepo(t, space, checkout);
  const name = path.basename(space); // Also that of the link to its first repo.
  assert.equal(
    aboutSpace(printed<ReturnType<typeof cardsOf>>(space)),
    `This chat is in the folder of the hive space ${name}, ${space}. It has several repos, each here with its name and its main folder, where its code is:\n\n- api: ${api}\n- ${name}: ${checkout}`,
  );
});

test("the panel has the label of the repo's space, from a card's worktree too, and none when the repo is in no space or in several", (t) => {
  const { checkout } = clonedRepo(t);
  const { folder } = cardAt(checkout, "A card", []);
  const label = () => [cardsOf([checkout]).label, cardsOf([folder]).label];
  assert.deepEqual(label(), Array(2).fill(`Space/${path.basename(path.dirname(checkout))}`));
  leaveSpace(checkout);
  assert.deepEqual(label(), [null, null]);
  inSpace(t, checkout);
  assert.deepEqual(label(), ["Space/acme", "Space/acme"]);
  inSpace(t, checkout, { name: "beta" });
  assert.deepEqual(label(), [null, null]);
});

/** Each row is a service of which this computer has one, the file of its lock, what that lock says, and what its command says when another runs. */
const ONE_EACH: [service: "dispatcher" | "notifier", file: () => string, says: string, refused: RegExp][] = [
  ["dispatcher", () => dispatcherFile("lock"), DISPATCHING, /^A dispatcher is running already on this computer/],
  ["notifier", () => notifierFile("lock"), NOTIFYING, /^A notifier is running already on this computer/],
];
for (const [service, fileOf, says, refused] of ONE_EACH) {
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
  ["without lines that have something else in them", `null\n"text"\n{"time":"soon","name":"repo","text":"a"}\n{"time":"2026-01-05T13:40:00.000Z","name":"repo"}\n${MERGED}`, true, [DID[1]!]],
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

/** Each row is how the file of what the watches of the repo api did stands, what is done to it, whether its lines are then there, and why they can't be read, if so. */
const API_DID: [what: string, make: (file: string) => void, listed: boolean, why?: RegExp][] = [
  ["there", () => {}, true],
  ["not there", (file) => rmSync(file), false],
  [
    "one that can't be read",
    (file) => {
      rmSync(file);
      mkdirSync(file); // No file, so it can't be read.
    },
    false,
    /^EISDIR: /,
  ],
];
for (const [what, make, listed, why] of API_DID) {
  test(`from the folder of a space with two repos, the panel has what the watches of both did, each repo's the newest first and with its name, and in one of them only that one's, with no name, when the file of the other is ${what}`, (t) => {
    const { checkout } = clonedRepo(t);
    const space = ownSpaceFolder(checkout);
    const [api, own] = linkSecondRepo(t, space, checkout) as [string, string];
    const apiDid = watchDid(api, "The watch started", "Has the latest main").toReversed();
    const ownDid = watchDid(own, "The watch started", "The watch stopped").toReversed();
    make(path.join(api, ".git/hive-watch.jsonl"));
    const name = path.basename(path.dirname(checkout));
    const { did, didUnread, watch } = printed<ReturnType<typeof cardsOf>>(space);
    assert.deepEqual([did, watch], [[...(listed ? apiDid.map((line) => ({ ...line, repo: "api" })) : []), ...ownDid.map((line) => ({ ...line, repo: name }))], null]);
    assert.deepEqual(didUnread!.map(({ name }) => name), why === undefined ? [] : ["api"]);
    if (why !== undefined) assert.match(didUnread![0]!.why, why);
    const alone = cardsOf([own]);
    assert.deepEqual([alone.did, alone.didUnread, alone.watch!.did], [null, null, ownDid]);
  });
}

/** A line of the record of routines as one ends, and one on what became of its card. */
const ends = (id: string, more: object = {}) => `${JSON.stringify({ time: "2026-01-05T13:40:00.000Z", id, name: "flaky-tests", passed: 7, failed: 3, problem: null, ...more })}\n`;
const becomes = (id: string, card: unknown) => `${JSON.stringify({ time: "2026-01-05T13:41:00.000Z", id, card })}\n`;
const IN_ISSUE = { what: "made", issue: { name: "LAB-12", title: "Fix it", link: "https://linear.app/acme/issue/LAB-12" } };
const HUNDRED = Array.from({ length: 101 }, (_, i) => `r${i}`);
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

/** The checkout of a routine in the repo, as runRoutine makes it, with no hive that does it yet. */
function routineAt(checkout: string, name: string): string {
  const folder = throwawayOf(checkout, name);
  makeThrowaway(checkout, folder, "HEAD");
  noteRoutine(folder, { name: "flaky-tests", kept: path.dirname(folder) });
  return folder;
}

/** Has a process of its own hold the lock that `name` gives for it in `folder`. */
function holding(t: TestContext, folder: string, name: (pid: number) => string) {
  const holder = spawn("sleep", ["60"]);
  t.after(() => holder.kill());
  agentNote(folder)(holder.pid!); // The only lock that can be made for another process.
  renameSync(fileOf(folder, "hive-agent.lock"), fileOf(folder, name(holder.pid!)));
  return holder;
}

/** The routines that the panel can start in a repo, as hive do lists them, and the command that starts one. */
const CAN = routines().map(readRoutine).map(({ name, description, step }) => ({ name, description, card: step.card !== "" }));
const DO = ["node", path.join(import.meta.dirname, "../../src/cli.ts"), "do"];

test("in a repo, the panel lists each routine that hive do lists, in its order, with what it does, whether it gives a card, and the command that starts one", async (t) => {
  const { checkout } = clonedRepo(t);
  const { can, start } = await routinesOf(checkout);
  assert.deepEqual(can.map(({ name, card }) => [name, card]), [["doc-promises", true], ["flaky-tests", true], ["guard", true], ["lessons", true], ["promises", true], ["security", true], ["test-analysis", true]]);
  assert.deepEqual(can, CAN);
  assert.match(can[0]!.description, /^Maps every promise /);
  assert.deepEqual(start, DO);
  assert.deepEqual(await routinesOf(null), { running: [], ended: [], can: [], start: null, issues: null });
});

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

const worker = (name: string, checkout: string | null): WorkerState => ({ name, state: checkout === null ? "idle" : "busy", why: null, since: 5, checkout });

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
  assert.deepEqual(printed<{ routines: RoutinesHere }>(one).routines, { running, ended: [], can: CAN, start: DO, issues: null, unread: [] }, "it is printed so, from any checkout of the repo");

  other.kill("SIGKILL");
  await once(other, "exit");
  assert.deepEqual((await routinesOf(checkout)).running.map(({ pid }) => pid), [process.pid]);
});

/** Each row is the workers of the dispatcher, given the routine's checkout, or null when it can't say, how many runs of that there are, whether one of them runs here without the dispatcher, and how many wait. */
const WAITING: [what: string, workers: ((checkout: string) => WorkerState[]) | null, runs: number, here: boolean, waiting: number | null][] = [
  ["several machines have one, with two workers on this computer", (checkout) => [OWN, hostname(), "mini"].map((name) => worker(name, checkout)), 5, false, 2],
  ["a machine has a run of another checkout", () => [worker(OWN, null), worker("mini", "/code/other")], 2, false, 2],
  ["one began here before the dispatcher did", () => [worker(OWN, null)], 3, true, 2],
  ["a machine still has one whose hive test was killed", (checkout) => [worker("mini", checkout)], 0, false, 0],
  ["the dispatcher can't say which go on", null, 3, false, null],
];
for (const [what, workers, runs, here, waiting] of WAITING) {
  test(`the panel says that ${waiting ?? "an unknown number"} of a routine's ${runs} runs wait when ${what}`, async (t) => {
    const { checkout } = clonedRepo(t);
    const folder = routineAt(checkout, "flaky-tests-1");
    await fakeDispatcher(t, (to) => void (workers === null ? to.writeHead(401).end() : to.writeHead(200).end(JSON.stringify({ workers: workers(folder), waiting: [] }))));
    t.after(lockRoutine(folder));
    if (here) t.after(lockTests(folder)!);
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

/** Writes the record of the routines of the repo whose main folder is `checkout`. */
const record = (checkout: string, lines: string) => writeFileSync(path.join(checkout, ".git/hive-routines.jsonl"), lines);

test("from the folder of a space with two repos, the panel has the routines that run and ended on both, each with its repo's name, those that ended the newest first across the two, and each routine that hive do lists to start on each", (t) => {
  const { checkout } = clonedRepo(t);
  const space = ownSpaceFolder(checkout);
  const [api, own] = linkSecondRepo(t, space, checkout) as [string, string];
  const name = path.basename(path.dirname(checkout));
  t.after(lockRoutine(routineAt(api, "flaky-tests-1")));
  const at = (hour: number) => ({ time: `2026-01-05T${hour}:00:00.000Z` });
  record(api, ends("same", at(10)) + ends("b", at(12)));
  // One whose hive was killed has no time for its end, and goes by when it began.
  record(own, `${JSON.stringify({ ...at(11), id: "cut", name: "flaky-tests", by: `${process.pid} Thu Jan  1 00:00:00 2026` })}\n${ends("same", at(13))}`);
  const { running, ended, ...rest } = printed<{ routines: RoutinesHere }>(space).routines;
  assert.deepEqual(running.map(({ since: _, ...rest }) => rest), [{ name: "flaky-tests", pid: process.pid, ended: 0, waiting: 0, repo: "api" }]);
  assert.deepEqual(ended.map((routine) => [routine.id, routine.repo, routine.how ?? routine.file]), [
    ["same", name, path.join(own, ".git/hive-reports/same/report.md")],
    ["b", "api", path.join(api, ".git/hive-reports/b/report.md")],
    ["cut", name, "killed"],
    ["same", "api", path.join(api, ".git/hive-reports/same/report.md")],
  ]);
  assert.deepEqual(rest, { can: ["api", name].flatMap((repo) => CAN.map((routine) => ({ ...routine, repo, issues: null }))), start: DO, issues: null, unread: [] });
});

test("from the folder of a space with several repos, the panel has where a routine's card goes by each repo's own hive.yaml on origin's default branch, as last fetched", (t) => {
  const own = clonedRepo(t);
  const space = ownSpaceFolder(own.checkout);
  const [github, unusable, none] = [clonedRepo(t, { space: false }), clonedRepo(t, { space: false }), clonedRepo(t, { space: false })];
  symlinkSync(github.checkout, path.join(space, "repos/api"));
  symlinkSync(unusable.checkout, path.join(space, "repos/docs"));
  symlinkSync(none.checkout, path.join(space, "repos/web"));
  own.commitToOrigin("hive.yaml", "issues: LAB\n");
  github.commitToOrigin("hive.yaml", "issues: github\n");
  unusable.commitToOrigin("hive.yaml", "issues: lab\n");
  for (const { checkout } of [own, github, unusable, none]) git(checkout, "fetch", "--quiet", "origin");
  const { can, issues } = printed<{ routines: RoutinesHere }>(space).routines;
  const places = Object.fromEntries(can.map(({ repo, issues }) => [repo, issues]));
  assert.deepEqual(places, { api: "github", docs: null, [path.basename(path.dirname(own.checkout))]: "LAB", web: null });
  assert.equal(can.length, 4 * CAN.length);
  assert.equal(issues, null, "there is no one place for all");
});

test("the panel asks the dispatcher once which runs go on, for the routines of all of a space's repos", async (t) => {
  const { checkout } = clonedRepo(t);
  const space = ownSpaceFolder(checkout);
  const folders = linkSecondRepo(t, space, checkout).map((repo) => routineAt(repo, "flaky-tests-1")) as [string, string];
  const read = cardsOf([space]); // The dispatcher below has a home folder of its own, which has no spaces.
  let asked = 0;
  await fakeDispatcher(t, (to) => {
    asked++;
    to.writeHead(200).end(JSON.stringify({ workers: [worker("mini", folders[0])], waiting: [] }));
  });
  for (const folder of folders) {
    t.after(lockRoutine(folder));
    for (let i = 0; i < 2; i++) holding(t, folder, (pid) => `hive-tests-${pid}.lock`);
  }
  const { running } = await routinesHere(read);
  assert.deepEqual(running.map(({ repo, waiting }) => [repo, waiting]), [["api", 1], [path.basename(path.dirname(checkout)), 2]]);
  assert.equal(asked, 1);
});

test("the panel has the newest 100 routines that ended on each of a space's repos, and not of all of them together", async (t) => {
  const repos = ["api", "web"].map((name) => ({ name, folder: clonedRepo(t).checkout }));
  for (const { folder } of repos) record(folder, HUNDRED.map((id) => ends(id)).join(""));
  const { ended } = await routinesHere({ repo: null, repos, unread: [] });
  for (const { name } of repos) assert.equal(ended.filter(({ repo }) => repo === name).length, 100, name);
});

/** Puts a folder where `file` is, or would be, so that it can't be read. */
function folderAt(file: string): void {
  rmSync(file, { force: true });
  mkdirSync(file);
}

/** Has a routine run in the repo, in a process of this one's id, and gives back its checkout. */
function runsIn(t: TestContext, checkout: string, name = "flaky-tests-1"): string {
  const folder = routineAt(checkout, name);
  t.after(lockRoutine(folder));
  return folder;
}

/** Has ps fail for this process alone. */
function failPs(t: TestContext): void {
  const { PATH } = process.env;
  commands(t, { ps: `case "$*" in *"-p ${process.pid}") echo 'It is broken.' >&2; exit 1 ;; esac\nPATH="${PATH}" exec ps "$@"` });
}

/** Links a third repo, admin, which git can't open, into the space. */
function linkClosed(t: TestContext, space: string): void {
  const admin = clonedRepo(t, { space: false }).checkout;
  symlinkSync(admin, path.join(space, "repos/admin"));
  rmSync(path.join(admin, ".git/HEAD"));
}

const recordOf = (checkout: string) => path.join(checkout, ".git/hive-routines.jsonl");
const BOTH = (own: string): [string, string][] => [["of-own", own], ["of-api", "api"]];
const ONLY_OWN = (own: string): [string, string][] => [["of-own", own]];
const PS_FAILS = /^Couldn't tell whether .*, since ps failed: It is broken\.$/;

/** Has no one open the checkout, until the function it gives back is called, as the test's folder couldn't be cleared away otherwise. */
function closed(folder: string): () => void {
  chmodSync(folder, 0o000);
  return () => chmodSync(folder, 0o755);
}

/** Puts something in a repo that can't be read, given its main folder, and gives back what is to be undone, if anything. */
type Breaks = (t: TestContext, checkout: string, space: string) => void | (() => void);

/** Each row is what is so of a repo of which a routine can't be read, how its why starts, and whether the routine that ended there can still be read. Its other routines can. */
const BROKEN: [what: string, make: Breaks, why: RegExp, record: boolean][] = [
  ["whose record of routines can't be read", (_, api) => folderAt(recordOf(api)), /^EISDIR: /, false],
  ["with a routine whose checkout can't be opened", (t, api) => closed(runsIn(t, api)), /^EACCES: /, true],
  ["with a routine whose note can't be read", (t, api) => folderAt(fileOf(runsIn(t, api), "hive-routine.txt")), /^EISDIR: /, true],
  [
    "with two routines whose notes are damaged",
    (t, api) => ["flaky-tests-1", "flaky-tests-2"].forEach((name) => writeFileSync(fileOf(runsIn(t, api, name), "hive-routine.txt"), "{")),
    /JSON/,
    true,
  ],
  [
    "with a routine whose note is damaged, and then a record that can't be read",
    (t, api) => {
      writeFileSync(fileOf(runsIn(t, api), "hive-routine.txt"), "{");
      folderAt(recordOf(api));
    },
    /JSON/,
    false,
  ],
  ["with a routine whose lock can't be read", (_, api) => folderAt(fileOf(routineAt(api, "flaky-tests-1"), "hive-routine.lock")), /^EISDIR: /, true],
  [
    "with a routine that ps can't look for",
    (t, api) => {
      runsIn(t, api);
      failPs(t);
    },
    PS_FAILS,
    true,
  ],
  [
    "with a routine that has no line for its end, and whose hive ps can't look for",
    (t, api) => {
      appendFileSync(recordOf(api), `${JSON.stringify({ time: "2026-01-05T09:00:00.000Z", id: "cut", name: "flaky-tests", by: `${process.pid} Thu Jan  1 00:00:00 2026` })}\n`);
      failPs(t);
    },
    PS_FAILS,
    true,
  ],
  ["with a routine that runs, whose runs of the tests can't be read", (t, api) => folderAt(fileOf(runsIn(t, api), "hive-routine-runs.json")), /^EISDIR: /, true],
  ["with a routine that runs, whose list of its runs of the tests is damaged", (t, api) => writeFileSync(fileOf(runsIn(t, api), "hive-routine-runs.json"), "{"), /JSON/, true],
  ["with a routine that runs, whose lock of the tests can't be read", (t, api) => folderAt(fileOf(runsIn(t, api), "hive-tests.lock")), /^EISDIR: /, true],
  ["with a routine that runs, whose lock of one run of the tests can't be read", (t, api) => folderAt(fileOf(runsIn(t, api), "hive-tests-1.lock")), /^EISDIR: /, true],
];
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

/** Each row is what is so of a space with the repo api beside its own, given api's main folder, the repos some of whose routines the panel then can't read, each with how its why starts, the repo that it gives for each routine that ended, given the name of the space's own, and whether api's worktrees can't be listed. Each repo has a routine that runs and can be read, which is there otherwise. */
const UNREAD_ROUTINES: [what: string, make: Breaks, unread: [name: string, why: RegExp][], has: (own: string) => [id: string, repo?: string][], shut?: true][] = [
  ...BROKEN.map(([what, make, why, hasEnded]): (typeof UNREAD_ROUTINES)[number] => [what, make, [["api", why]], hasEnded ? BOTH : ONLY_OWN]),
  ["whose worktrees git can't list", (t, api) => failGit(t, api, "worktree", "fatal: It is broken."), [["api", /^fatal: It is broken\.$/]], ONLY_OWN, true],
  ["whose cards can't be read, though its routines can", (_, api) => folderAt(path.join(api, ".git/hive-watch.lock")), [], BOTH],
  ["with a card whose checkout can't be opened, which is no routine's", (_, api) => closed(makeWorktree(api, "A card").folder), [], BOTH],
  ["that can be read, beside a third that git can't open", (t, _, space) => linkClosed(t, space), [["admin", /^fatal: not a git repository/]], BOTH],
  [
    "whose record of routines can't be read, beside a third that git can't open",
    (t, api, space) => {
      linkClosed(t, space);
      folderAt(recordOf(api));
    },
    [["admin", /^fatal: not a git repository/], ["api", /^EISDIR: /]],
    ONLY_OWN,
  ],
  ["that git can't open, which leaves one", (_, api) => rmSync(path.join(api, ".git/HEAD")), [["api", /^fatal: not a git repository/]], () => [["of-own"]], true],
];
for (const [what, make, unread, has, shut] of UNREAD_ROUTINES) {
  test(`from the folder of a space with a repo ${what}, the panel has the routines that it can read, and names each repo whose it can't, with why`, (t) => {
    const { checkout } = clonedRepo(t);
    const space = ownSpaceFolder(checkout);
    const [api, own] = linkSecondRepo(t, space, checkout) as [string, string];
    record(api, ends("of-api", { time: "2026-01-05T10:00:00.000Z" }));
    record(own, ends("of-own"));
    const [ofApi, ofOwn] = [api, own].map((repo) => holding(t, routineAt(repo, "flaky-tests-9"), () => "hive-routine.lock").pid);
    const undo = make(t, api, space);
    try {
      const { routines } = printed<{ routines: RoutinesHere }>(space);
      const name = path.basename(path.dirname(checkout));
      const ended = has(name);
      const toStart = ended[0]![1] === undefined ? [undefined] : ["api", name]; // Each that git opens, by name only when there are several.
      assert.deepEqual(routines.can.map((routine) => [routine.repo, routine.name]), toStart.flatMap((repo) => CAN.map((routine) => [repo, routine.name])), "all can be started on each repo that git opens");
      assert.deepEqual(routines.ended.map(({ id, repo }) => (repo === undefined ? [id] : [id, repo])), ended);
      assert.deepEqual(routines.running.map((routine) => [routine.pid, routine.repo]), [...(shut ? [] : [[ofApi, "api"]]), [ofOwn, ended[0]![1]]]);
      assert.deepEqual(routines.unread.map(({ name }) => name), unread.map(([name]) => name));
      for (const [i, [, why]] of unread.entries()) assert.match(routines.unread[i]!.why, why);
    } finally {
      undo?.();
    }
  });
}

test("in the folder of a space with several repos, the panel names the repo of a routine whose checkout can't be opened any more as the dispatcher is asked which runs go on", async (t) => {
  const { checkout } = clonedRepo(t);
  const folder = runsIn(t, checkout);
  let undo = () => {};
  await fakeDispatcher(t, (to) => {
    undo = closed(folder);
    to.writeHead(200).end(JSON.stringify({ workers: [], waiting: [] }));
  });
  try {
    const { running, unread } = await routinesHere({ repo: null, repos: [{ name: "api", folder: checkout }], unread: [] });
    assert.deepEqual([running, unread.map(({ name }) => name)], [[], ["api"]]);
    assert.match(unread[0]!.why, /EACCES/);
  } finally {
    undo();
  }
});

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
