// Cards that run as a benchmark's trial, each in a repo that makeTrialRepo made.
// Starts hive: notifier
import assert from "node:assert/strict";
import { existsSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { makeTrialRepo } from "../../src/bench/trial-repo.ts";
import { noteEvent } from "../../src/card/events.ts";
import { fileFlaky } from "../../src/card/flaky.ts";
import { goOn } from "../../src/card/go-on.ts";
import type { Tell } from "../../src/card/go-on.ts";
import { flakyPairs } from "../../src/card/log-summary.ts";
import { linesOf, logOf, logTests, readLog } from "../../src/card/log.ts";
import { position } from "../../src/card/position.ts";
import { readRun } from "../../src/card/run-file.ts";
import type { CaseCard, Run } from "../../src/card/run-types.ts";
import { runCard } from "../../src/card/run.ts";
import { sourceOf } from "../../src/card/source.ts";
import { startCard } from "../../src/card/start.ts";
import { startTrial } from "../../src/card/trial.ts";
import type { TrialStart } from "../../src/card/trial.ts";
import { END, readFactory } from "../../src/factory/factory.ts";
import { read } from "../../src/files.ts";
import { git } from "../../src/git/git.ts";
import { until } from "../dispatching.ts";
import { nested } from "../factory/nested-shared.ts";
import { FACTORY, answered, clonedRepo, commands, copyOfFactory, fakeClaude, fakeGhIssues, fakeLinear, setEnv, swap } from "../fake-claude.ts";
import { fresh, sentOf, startNotifier, textOf } from "../notify/notifier-shared.ts";

/** A past card of the issue LAB-12, as hive wrote its text, with another line of a link below. */
const PROMPT = "LAB-12 Export orders\n\nLink: https://linear.app/acme/issue/LAB-12\n\nOrders can be exported, under Link: Export.\nLink: https://linear.app/acme/issue/LAB-13";
/** The same without the two lines that start with a link. */
const CARD = "LAB-12 Export orders\n\n\nOrders can be exported, under Link: Export.";

/** The events file, which is in the tests' own home folder. */
const EVENTS = path.join(homedir(), ".hive/events.jsonl");

/** The main folder of a real repo, and the trial's repo made from its newest commit, which has `file` as its hive.yaml, or none. Neither is in a space. */
function trialRepo(t: TestContext, file?: string): { real: string; repo: string } {
  setEnv(t, "GIT_DEFAULT_HASH", "sha1"); // So that a hash has 40 characters, whatever git's own default is.
  const { checkout, commitToOrigin } = clonedRepo(t, { space: false });
  if (file !== undefined) commitToOrigin("hive.yaml", file);
  git(checkout, "pull", "--quiet", "--ff-only");
  const { repo } = makeTrialRepo(checkout, git(checkout, "rev-parse", "HEAD"), path.join(path.dirname(checkout), "trial"));
  return { real: checkout, repo };
}

/** Starts a trial of PROMPT through the test factory, but for what `more` says, and lets go of its run, since no other hive is to run it. */
function started(more: Pick<TrialStart, "repo" | "real"> & Partial<TrialStart>): Run {
  const { run, free } = startTrial({ factory: FACTORY, prompt: PROMPT, labels: [], stopBefore: [], ...more });
  free();
  return run;
}

/** Stands in for Linear and gh, and gives back how often each was asked. Neither has an answer that hive can use. */
function trackers(t: TestContext): () => { linear: number; gh: number } {
  const linear = fakeLinear(t, { errors: [{ message: "It wasn't to be asked." }] });
  const gh = fakeGhIssues(t, [new Error("It wasn't to be asked.")]);
  return () => ({ linear: linear.length, gh: gh.calls().length });
}
const ASKED_NOTHING = { linear: 0, gh: 0 };

/** A step's answer that it is done, with what `answered` doesn't type in `more`, and what its session has cost by then. */
const done = (handoff: string, next?: string, { session = "main", cost = 0, ...more }: { session?: string; cost?: number; findings?: object[] } = {}) => answered(session, { status: "done", handoff, ...(next !== undefined && { next }), ...more }, cost);
const asks = (cards?: CaseCard[]) => answered("main", { status: "needs-human", handoff: "Which orders?", ...(cards !== undefined && { cards }) });

test("a trial goes through a factory's steps up to the one its list names, in a repo in no space, and only its own log and run say so", async (t) => {
  const { telegram } = fresh(t);
  const { real, repo } = trialRepo(t);
  const findings = [{ grade: "Important", class: "missing check" }];
  const claude = fakeClaude(t, [
    done("The plan.", undefined, { cost: 0.5 }),
    done("Built.", undefined, { cost: 1.25 }),
    done("A check is missing.", "build", { session: "reviewer", cost: 0.3, findings }),
    done("Added the check.", undefined, { cost: 1.5 }),
    done("Nothing to fix.", "qa", { session: "reviewer", cost: 0.4 }),
    done("It works.", "pr", { cost: 2.1 }),
    done("Opened https://github.com/acme/api/pull/7.", END, { cost: 2.2 }),
  ]);
  // Its pr step opens a pull request, so that one which starts is seen.
  commands(t, { claude: `message=$(cat)\ncase "$message" in *"Do only the pr step"*) gh pr create > /dev/null 2>&1 ;; esac\nprintf '%s' "$message" | "${claude.folder}/claude" "$@"` });
  const asked = trackers(t);
  const notifier = await startNotifier(t, telegram);

  const run = started({ repo, real, labels: ["Repo/other"], stopBefore: ["pr"] });
  assert.deepEqual(readRun(run.folder)!.trial, { stopBefore: ["pr"], repo: real });
  assert.equal(await runCard(readFactory(run.factory), run), "end");

  const saved = readRun(run.folder)!;
  assert.deepEqual(saved.handoffs.map(({ step }) => step), ["plan", "build", "review", "build", "review", "qa"]);
  assert.equal(claude.calls().length, 6);
  assert.deepEqual(saved.trial, { stopBefore: ["pr"], repo: real, ended: "done" });
  assert.equal(saved.card, CARD);
  assert.equal(sourceOf(saved.card), null);
  assert.deepEqual(asked(), ASKED_NOTHING);

  const lines = linesOf(saved, readLog(logOf(repo)));
  assert.deepEqual(lines.map(({ step, event, cost }) => [step, event, cost]), [
    ["plan", "started", undefined],
    ["plan", "done", 0.5],
    ["build", "started", undefined],
    ["build", "done", 0.75],
    ["review", "started", undefined],
    ["review", "done", 0.3],
    ["build", "started", undefined],
    ["build", "done", 0.25],
    ["review", "started", undefined],
    ["review", "done", 0.1],
    ["qa", "started", undefined],
    ["qa", "done", 0.6],
  ]);
  assert.ok(lines.every(({ event, seconds }) => event === "started" || typeof seconds === "number"), "each step that ended has its seconds");
  assert.deepEqual(lines.flatMap(({ findings = [] }) => findings), findings);
  assert.ok(!existsSync(logOf(real)), "the real repo's log has no line");

  // The notifier sends in the order of the file, so whatever the trial had written would come before this.
  noteEvent("routine-ended", () => ({ repo: real, routine: "flaky-tests", summary: "flaky-tests ended: none flaky" }));
  await until("the routine's message is sent", () => sentOf(telegram).some((message) => textOf(message).includes("flaky-tests ended")));
  assert.deepEqual(sentOf(telegram).map(textOf), ["Routine flaky-tests\nflaky-tests ended: none flaky"]);
  assert.equal(await notifier.stop(), 130);
});

test("a card that is no trial doesn't start in a trial's repo, since that is in no space", (t) => {
  const { repo } = trialRepo(t);
  assert.throws(() => startCard(repo, FACTORY, { card: CARD, labels: [] }), /is in no space, so hive can't tell which factory its cards go through/);
  assert.equal(git(repo, "worktree", "list").split("\n").length, 1, "it has no worktree");
  assert.equal(git(repo, "branch", "--list", "card/*"), "");
});

/** Each row is the real repo's name on GitHub, and what is said when no trial starts for it through a factory for acme/api, or null when one does. */
const FOR_ONE: [name: string, refused: RegExp | null][] = [
  ["api", null],
  ["web", / is for acme\/api, not for acme\/web$/],
];
for (const [name, refused] of FOR_ONE) {
  test(`through a factory that is for acme/api, a trial ${refused === null ? "starts" : "doesn't start"} when the real repo is acme/${name}`, (t) => {
    const { real, repo } = trialRepo(t);
    git(real, "remote", "set-url", "origin", `https://github.com/acme/${name}.git`); // Only now, since the trial's repo is made with what the origin says.
    const factory = copyOfFactory(t);
    swap(factory, "factory.yaml", "repositories: []", "repositories: [{ owner: acme, name: api }]");
    const start = () => started({ repo, real, factory });
    if (refused === null) assert.equal(readRun(start().folder)!.trial!.repo, real);
    else assert.throws(start, refused);
    assert.equal(git(repo, "worktree", "list").split("\n").length, refused === null ? 2 : 1);
  });
}

const FAST = ["Flow/fast"];
const PULL = "Opened https://github.com/acme/api/pull/7.";

/** Each row is a factory, the card's labels, the steps to end before, what the steps answer, those that run, how the run stops, and the gate that it waits at, if any. */
const ENDINGS: [what: string, factory: (t: TestContext) => string, labels: string[], stopBefore: string[], answers: string[], steps: string[], stop: "end" | "failed" | "gate", gate?: string][] = [
  ["ends before the step that is in its list", () => FACTORY, FAST, ["pr"], [done("Built."), done(PULL, END)], ["fast"], "end"],
  ["ends before the steps inside the one that is in its list", (t) => nested(copyOfFactory(t)), [], ["ship"], [done("Triaged."), done("Built.")], ["triage"], "end"],
  ["with an empty list goes on to the factory's end", () => FACTORY, FAST, [], [done("Built."), done(PULL, END)], ["fast", "pr"], "end"],
  ["ends as failed at a step that fails", () => FACTORY, [], ["pr"], [answered("main", { status: "failed", handoff: "It can't be planned." })], ["plan"], "failed"],
  ["waits at a step that asks", () => FACTORY, [], ["pr"], [asks()], ["plan"], "gate", "needs-human"],
  ["waits at a gate, also when the next step is in its list", () => FACTORY, ["Flow/approve-plan"], ["build"], [done("The plan."), done("Built.")], ["plan"], "gate", "approve-plan"],
];
for (const [what, factoryOf, labels, stopBefore, answers, steps, stop, gate] of ENDINGS) {
  test(`a trial ${what}, with no event and no request, and so again when it is run again`, async (t) => {
    rmSync(EVENTS, { recursive: true, force: true });
    const { real, repo } = trialRepo(t);
    const claude = fakeClaude(t, answers);
    const asked = trackers(t);
    const run = started({ repo, real, factory: factoryOf(t), labels, stopBefore });
    const factory = readFactory(run.factory);
    for (const time of ["first", "second"]) {
      assert.equal(await runCard(factory, readRun(run.folder)!), stop, `the ${time} time`);
      const saved = readRun(run.folder)!;
      assert.deepEqual(saved.handoffs.map(({ step }) => step), steps, `the ${time} time`);
      assert.equal(saved.trial!.ended, { end: "done", failed: "failed", gate: undefined }[stop]);
      if (stop === "gate") assert.equal(position(factory, saved).gate?.name, gate);
    }
    if (stop !== "gate") {
      const told: string[] = [];
      const nothing = () => {};
      const tell: Tell = { say: (text) => told.push(`said: ${text}`), complain: nothing, fail: (text) => told.push(`failed: ${text}`), commands: (_folder, ...own) => own.join("\n"), doing: nothing, handoff: nothing, apart: () => 0, hive: "hive" };
      await goOn(factory, readRun(run.folder)!, tell); // As hive resume does.
      assert.deepEqual(told, [stop === "end" ? "said: \nThis trial has ended, so none of its steps runs again." : "failed: \nThis trial has ended as failed, so none of its steps runs again."]);
    }
    assert.equal(claude.calls().length, steps.length);
    assert.equal(read(EVENTS), null, "there is no events file");
    assert.deepEqual(asked(), ASKED_NOTHING);
  });
}

const TIMER: CaseCard = { title: "Fix the timer test", text: "It timed out on CI.", case: "test/timer.test.ts > the timer ends" };

/** Each place for issues that a repo's hive.yaml can name. */
for (const place of ["LAB", "github"]) {
  test(`with issues: ${place} in hive.yaml, the card that a step of a trial gives stays in its hand-off, and the trial asks`, async (t) => {
    const { real, repo } = trialRepo(t, `issues: ${place}\n`);
    fakeClaude(t, [done("Built."), asks([TIMER])]);
    const asked = trackers(t);
    const run = started({ repo, real, labels: FAST });
    assert.equal(await runCard(readFactory(run.factory), run), "gate");
    assert.deepEqual(asked(), ASKED_NOTHING);
    const { step, cards, text } = readRun(run.folder)!.handoffs.at(-1)!;
    assert.equal(step, "pr");
    assert.deepEqual(cards, [{ ...TIMER, put: { printed: true } }]);
    assert.ok(text.endsWith(`${TIMER.title}\n\n${TIMER.text}`), text);
  });

  test(`with issues: ${place} in hive.yaml, a flaky test of a trial is filed nowhere, and nothing is said of it`, async (t) => {
    const { real, repo } = trialRepo(t, `issues: ${place}\n`);
    const asked = trackers(t);
    const run = readRun(started({ repo, real }).folder)!;
    const said = t.mock.method(console, "error", () => {});
    for (const code of [1, 0]) await logTests(run.folder, run, "build", async () => ({ code, stopped: false, seconds: 1, tests: 1, report: "failed a test\n  test/a.test.ts:12:3\n  it broke\n" }));
    assert.equal(flakyPairs(linesOf(run, readLog(logOf(repo)))).length, 1, "the trial's log has a flaky run");
    await fileFlaky(run.folder, run);
    assert.deepEqual(asked(), ASKED_NOTHING);
    assert.deepEqual(said.mock.calls.map(({ arguments: [line] }) => String(line)), []);
  });
}
