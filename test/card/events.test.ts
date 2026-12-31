// Starts hive: none
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { SessionError } from "../../src/agent/claude.ts";
import { clock } from "../../src/agent/resets.ts";
import { noteEvent } from "../../src/card/events.ts";
import type { Event } from "../../src/card/events.ts";
import { END, readFactory } from "../../src/factory/factory.ts";
import type { Factory } from "../../src/factory/factory.ts";
import { readLines } from "../../src/card/log.ts";
import { runRoutine } from "../../src/routine/routine.ts";
import { runCard } from "../../src/card/run.ts";
import { MOST_TIMES } from "../../src/card/position.ts";
import { startCard } from "../../src/card/start.ts";
import { git } from "../../src/git/git.ts";
import { readRun, saveRun } from "../../src/card/run-file.ts";
import { pass } from "../../src/watch/watch.ts";
import { shippedRoutine } from "../factory/shipped-shared.ts";
import { FACTORY, answered, clonedRepo, commands, fakeClaude, ghPull, newRun, setEnv } from "../fake-claude.ts";
import { BRANCH, URL, commitFiles, opened, reviewAt, watched } from "../fake-watch.ts";

const factory = readFactory(FACTORY);

const LINK = "https://linear.app/acme/issue/LAB-12/a-card";
const CARD = `LAB-12 A card\n\nLink: ${LINK}\n\nWhat to do.`;
const FILE = path.join(process.env.HOME!, ".hive/events.jsonl");

/** The events file starts empty for the test, which ends with it gone. */
function fresh(t: TestContext): void {
  rmSync(FILE, { recursive: true, force: true });
  t.after(() => rmSync(FILE, { recursive: true, force: true }));
}

const events = () => readLines<Event>(FILE);
const named = (name: Event["event"]) => events().filter(({ event }) => event === name);

/** A step's answer, with what `answered` doesn't type. */
const asks = (more: object) => answered("main", { status: "needs-human", handoff: "Text or a number?\nI recommend a number.", ...more });
const done = (handoff: string, next?: string) => answered("main", { status: "done", handoff, ...(next !== undefined && { next }) });

test("a card that gets its worktree writes one started event, with its name, title, worktree, repo and issue", async (t) => {
  fresh(t);
  const { checkout } = clonedRepo(t);
  const { run, free } = startCard(checkout, FACTORY, { card: CARD, labels: [] });
  free();
  const [line, ...others] = events();
  assert.deepEqual(others, []);
  const { id, time, ...rest } = line!;
  assert.match(id, /^[0-9a-f-]{36}$/);
  assert.equal(new Date(time).toISOString(), time);
  assert.deepEqual(rest, { event: "started", repo: checkout, summary: "Started, at plan", card: "lab-12-a-card", title: "A card", worktree: run.folder, issue: LINK });
  assert.equal(path.basename(run.folder), "lab-12-a-card");
});

/** Each row is how a run stops for the human, the factory, what the step answers, and the question and recommends that the event has. */
const gate = { name: "approval", prompt: "Approve the plan, or say what to change.", outputs: "Approved." };
const gated: Factory = { ...factory, steps: { ...factory.steps, plan: { ...factory.steps.plan!, gates: [gate] } } };
const ASKS: [what: string, factory: Factory, answer: string, question: string, recommends: boolean][] = [
  ["a question with a brief, whose yes takes what it recommends", factory, asks({ brief: "Text or a number?", recommends: true }), "Text or a number?", true],
  ["a question with no brief", factory, asks({ recommends: false }), "Text or a number?\nI recommend a number.", false],
  ["a gate in the spec", gated, done("The plan."), gate.prompt, false],
];
for (const [what, spec, answer, question, recommends] of ASKS) {
  test(`a run that stops at ${what} writes one needs-human event, also when it is run again with no answer`, async (t) => {
    fresh(t);
    const claude = fakeClaude(t, [answer]);
    const run = newRun("A card", claude.folder);
    assert.equal(await runCard(spec, run), "gate");
    assert.equal(await runCard(spec, readRun(claude.folder)!), "gate");
    assert.equal(claude.calls().length, 1);
    const lines = named("needs-human");
    assert.equal(lines.length, 1);
    assert.deepEqual(events().length, 1);
    const { question: asked, recommends: yes, summary, card, worktree, title } = lines[0]!;
    assert.deepEqual({ asked, yes, summary, card, worktree, title }, { asked: question, yes: recommends, summary: `plan asks you: ${question.split("\n")[0]}`, card: path.basename(claude.folder), worktree: claude.folder, title: "A card" });
  });
}

const plan = done("The plan.");

/** Each row is what the steps answer, how the run stops, or that it crashes, the summary of the failed event, and whether a second run stops at once. */
const FAILS: [what: string, outputs: string[], stop: string, summary: RegExp, again: boolean][] = [
  ["a step that fails", [answered("main", { status: "failed", handoff: "It can't be planned.\nMore." })], "failed", /^plan failed: It can't be planned\.$/, false],
  ["a step that crashes", [""], "crashed", /^plan crashed: the session ended with no answer/, false],
  [
    "a step that stops for want of credit",
    [`${JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text: "Credit balance is too low" }] }, error: "billing_error" })}\n${JSON.stringify({ type: "result", session_id: "s1", is_error: true, result: "Credit balance is too low" })}`],
    "crashed",
    /^plan stopped, since the account or API key has no credit left to pay for it: Credit balance is too low$/,
    false,
  ],
  ["a card that keeps going round", [plan, ...Array.from({ length: MOST_TIMES }, () => done("Built again.", "build"))], "looping", /^Stopped, since build has run 5 times with no word from you in between$/, true],
];
for (const [what, outputs, stop, summary, again] of FAILS) {
  test(`${what} writes one failed event${again ? ", and a run that stops there again at once writes none" : ""}`, async (t) => {
    fresh(t);
    const claude = fakeClaude(t, outputs);
    const run = newRun("A card", claude.folder);
    if (stop === "crashed") await assert.rejects(runCard(factory, run), SessionError);
    else assert.equal(await runCard(factory, run), stop);
    if (again) assert.equal(await runCard(factory, readRun(claude.folder)!), stop);
    const lines = named("failed");
    assert.equal(lines.length, 1);
    assert.match(lines[0]!.summary, summary);
    assert.equal(lines[0]!.card, path.basename(claude.folder));
  });
}

test("a step writes one limit-wait event for each wait for a usage limit, and none for a retry within one", async (t) => {
  fresh(t);
  const limit = { resets_at: Math.floor(Date.now() / 1000) + 3 * 3600, rate_limit_type: "five_hour" };
  const retry = (usage?: object) => JSON.stringify({ type: "system", subtype: "api_retry", attempt: 1, ...(usage === undefined ? {} : { usage_limit: usage }) });
  const said = JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text: "Going on." }] } });
  const printed = [retry(limit), retry(limit), retry(), said, retry(), retry(limit), asks({ recommends: false })].join("\n");
  const claude = fakeClaude(t, [printed]);
  const doing: string[] = [];
  assert.equal(await runCard(factory, newRun("A card", claude.folder), { doing: (text) => doing.push(text) }), "gate");
  const resets = new Date(Math.round(limit.resets_at / 60) * 60_000);
  const line = `waits for the 5-hour limit, until ${clock(resets, new Date())}`;
  const lines = named("limit-wait");
  assert.deepEqual(lines.map(({ summary, card }) => [summary, card]), [[`plan ${line}`, path.basename(claude.folder)], [`plan ${line}`, path.basename(claude.folder)]]);
  assert.deepEqual(doing, [line, "Going on.", line], "the terminal is told once for each wait");
});

test("a pr step that hands off its pull request writes one pr-opened event, and none when the watch sends it back and it hands off the same one", async (t) => {
  fresh(t);
  const pull = "https://github.com/acme/api/pull/7";
  const claude = fakeClaude(t, [done(`Opened ${pull}.`, END)]);
  const run = { ...newRun("A card", claude.folder), start: "pr" };
  assert.equal(await runCard(factory, run), "end");
  run.handoffs.at(-1)!.note = { problem: "conflicts with main", commit: "c1", text: "It conflicts." };
  assert.equal(await runCard(factory, run), "end");
  assert.equal(claude.calls().length, 2);
  const lines = named("pr-opened");
  assert.equal(lines.length, 1);
  assert.deepEqual([lines[0]!.pull, lines[0]!.summary], [pull, `pr opened its pull request, ${pull}`]);
});

test("the watch writes one waiting-on-you event when a card's open pull request comes to need the human, and none on the next pass", async (t) => {
  fresh(t);
  const { folder, gh, watch, commitToOrigin } = watched(t, [opened]);
  commitToOrigin("hive.yaml", "commands: []");
  const commit = commitFiles(folder, "a.txt");
  reviewAt(folder);
  gh.set({ [BRANCH]: ghPull({ headRefOid: commit }) });
  assert.equal((await pass(watch))[0]!.needsYou, true);
  assert.equal((await pass(watch))[0]!.needsYou, true);
  const lines = events();
  assert.deepEqual(lines.map(({ event }) => event), ["waiting-on-you"]);
  assert.deepEqual([lines[0]!.summary, lines[0]!.pull, lines[0]!.worktree], [`Needs you: ready to merge, ${URL}`, URL, folder]);
  assert.ok(!("factory" in lines[0]!), "only a merged one names the factory");
});

const OWN = "/spaces/acme/factories/own";
/** Each row is what the card's run says of its factory, beside the folder that it goes through, and the factory that the event names. */
const MERGES: [what: string, more: { from?: string }, factory: string][] = [
  ["its factory", {}, FACTORY],
  ["its factory's own folder when that was expanded into another", { from: OWN }, OWN],
];
for (const [what, more, named] of MERGES) {
  test(`the watch writes one merged event when it sees a card's pull request merged, with ${what}`, async (t) => {
    fresh(t);
    const { checkout, folder, gh, watch } = watched(t, [opened]);
    saveRun({ ...readRun(folder)!, ...more });
    gh.set({ [BRANCH]: ghPull({ state: "MERGED", headRefOid: git(folder, "rev-parse", "HEAD") }) });
    assert.deepEqual(await pass(watch), []);
    assert.deepEqual(await pass(watch), []);
    const lines = events();
    assert.deepEqual(lines.map(({ event }) => event), ["merged"]);
    const { pull, summary, repo, card, factory } = lines[0]!;
    assert.deepEqual({ pull, summary, repo, card, factory }, { pull: URL, summary: `Merged, ${URL}`, repo: checkout, card: "a-card", factory: named });
  });
}

test("a routine writes one routine-ended event when it ends with its report, and one when it fails", async (t) => {
  fresh(t);
  commands(t, { claude: `printf '%s' '${answered("s1", { report: "Nothing is flaky.", card: null })}'` });
  const { checkout } = clonedRepo(t);
  assert.notEqual(await runRoutine(shippedRoutine("flaky-tests"), checkout), null);
  git(checkout, "remote", "remove", "origin");
  await assert.rejects(runRoutine(shippedRoutine("flaky-tests"), checkout), /no remote called origin/);
  const lines = events();
  assert.deepEqual(lines.map(({ event, routine, repo }) => ({ event, routine, repo })), Array(2).fill({ event: "routine-ended", routine: "flaky-tests", repo: checkout }));
  assert.deepEqual(lines.map(({ summary }) => summary), ["flaky-tests ended: 0 of 0 runs of the tests passed, and 0 failed", "flaky-tests failed: A routine works on the default branch of the repo's origin, and this repo has no remote called origin."]);
});

test("a card goes on as ever when the events file can't be written, and hive says why once, with nothing that can act on the terminal", async (t) => {
  fresh(t);
  mkdirSync(FILE, { recursive: true });
  const folder = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-")));
  t.after(() => rmSync(folder, { recursive: true }));
  const home = path.join(folder, "home\u001b[2K"); // The tests' own home by another name, since the repo's space is in that one.
  symlinkSync(process.env.HOME!, home);
  setEnv(t, "HOME", home);
  const said = t.mock.method(console, "error", () => {});
  fakeClaude(t, [asks({ recommends: true })]);
  const { checkout } = clonedRepo(t);
  const { run, free } = startCard(checkout, FACTORY, { card: "A card", labels: [] }); // From no issue, so that no tracker is asked.
  try {
    assert.equal(await runCard(factory, run), "gate");
  } finally {
    free();
  }
  const kept = readRun(run.folder)!;
  assert.deepEqual(kept.handoffs.map(({ step, needsHuman, recommends }) => ({ step, needsHuman, recommends })), [{ step: "plan", needsHuman: true, recommends: true }]);
  const lines = said.mock.calls.map(({ arguments: [line] }) => String(line));
  assert.equal(lines.length, 1);
  const file = path.join(folder, "home␛[2K/.hive/events.jsonl");
  assert.ok(lines[0]!.startsWith(`hive couldn't write to ${file}, so it notes no events for now: `), JSON.stringify(lines[0]));
  assert.match(lines[0]!, /EISDIR/);
  assert.doesNotMatch(lines[0]!, /\p{Cc}/u);
});

test("lines older than a week are dropped once the oldest is more than 8 days old", (t) => {
  fresh(t);
  const ago = (days: number) => new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
  const line = (id: string, days: number) => ({ id, time: ago(days), event: "started", repo: "/r", summary: id });
  mkdirSync(path.dirname(FILE), { recursive: true });
  writeFileSync(FILE, [line("old", 9), line("week", 7.5), line("new", 2)].map((one) => `${JSON.stringify(one)}\n`).join(""));
  noteEvent("merged", () => ({ repo: "/r", summary: "now" }));
  assert.deepEqual(events().map(({ summary }) => summary), ["new", "now"]);
  assert.match(readFileSync(FILE, "utf8"), /\n$/);

  writeFileSync(FILE, [line("young", 7.5), line("new", 2)].map((one) => `${JSON.stringify(one)}\n`).join(""));
  noteEvent("merged", () => ({ repo: "/r", summary: "now" }));
  assert.deepEqual(events().map(({ summary }) => summary), ["young", "new", "now"], "nothing is trimmed until the oldest line is more than 8 days old");
});
