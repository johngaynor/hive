// Cards that run as a benchmark's trial, each in a repo that makeTrialRepo made.
// Starts hive: notifier, resume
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
import { outputOf, readRun } from "../../src/card/run-file.ts";
import type { CaseCard, Run, Trial } from "../../src/card/run-types.ts";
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
import { FACTORY, answered, clonedRepo, commands, copyOfFactory, fakeClaude, fakeGhIssues, fakeLinear, newRun, setEnv, swap } from "../fake-claude.ts";
import { hive } from "../fake-cli.ts";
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
const asks = (more: { cards?: CaseCard[]; recommends?: boolean } = {}) => answered("main", { status: "needs-human", handoff: "Which orders?", ...more });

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
const APPROVE = ["Flow/approve-plan"];
const PULL = "Opened https://github.com/acme/api/pull/7.";
const PLANNED = done("The plan.");
const BUILT = done("Built.");
/** A question whose plain yes takes what the step recommends. */
const RECOMMENDS = asks({ recommends: true });

interface Ending {
  what: string;
  /** Its factory, when that isn't the test factory. */
  factory?: (t: TestContext) => string;
  labels?: string[];
  stopBefore: string[];
  /** What the steps answer, in turn. */
  outputs: string[];
  stop: "end" | "failed" | "gate";
  /** Each step that runs, with what hive answers it. */
  ran: [step: string, ...answers: string[]][];
  /** How many of the log's lines say that a step asked. */
  questions?: number;
  /** What the run says of the answers that hive gave. */
  answered?: Trial["answered"];
  /** What it asked as it ended, when it ended at that. */
  gate?: string;
}
const ENDINGS: Ending[] = [
  { what: "ends before the step that is in its list", labels: FAST, stopBefore: ["pr"], outputs: [BUILT, done(PULL, END)], stop: "end", ran: [["fast"]] },
  { what: "ends before the steps inside the one that is in its list", factory: (t) => nested(copyOfFactory(t)), stopBefore: ["ship"], outputs: [done("Triaged."), BUILT], stop: "end", ran: [["triage"]] },
  { what: "with an empty list goes on to the factory's end", labels: FAST, stopBefore: [], outputs: [BUILT, done(PULL, END)], stop: "end", ran: [["fast"], ["pr"]] },
  { what: "ends as failed at a step that fails", stopBefore: ["pr"], outputs: [answered("main", { status: "failed", handoff: "It can't be planned." })], stop: "failed", ran: [["plan"]] },
  { what: "ends as asked at a question for which the step recommends nothing", stopBefore: ["pr"], outputs: [asks(), PLANNED], stop: "gate", ran: [["plan"]], questions: 1,gate: "needs-human" },
  { what: "gets hive's yes to what a step recommends, and goes on", stopBefore: ["review"], outputs: [RECOMMENDS, PLANNED, BUILT], stop: "end", ran: [["plan", "yes"], ["plan"], ["build"]], questions: 1,answered: [{ after: 1, gate: "needs-human" }] },
  { what: "gets hive's approval at a gate, and goes on", labels: APPROVE, stopBefore: ["review"], outputs: [PLANNED, BUILT], stop: "end", ran: [["plan", "approve"], ["build"]], answered: [{ after: 1, gate: "approve-plan" }] },
  { what: "gets hive's approval at a gate before a step in its list, and ends there", labels: APPROVE, stopBefore: ["build"], outputs: [PLANNED, BUILT], stop: "end", ran: [["plan", "approve"]], answered: [{ after: 1, gate: "approve-plan" }] },
  {
    what: "gets hive's approval at the 4th time that review sends it back to build, and goes on",
    stopBefore: ["qa"],
    outputs: [PLANNED, ...Array.from({ length: 4 }, () => [BUILT, done("No test.", "build", { session: "reviewer" })]).flat(), BUILT, done("All met.", "qa", { session: "reviewer" })],
    stop: "end",
    ran: [["plan"], ["build"], ["review"], ["build"], ["review"], ["build"], ["review"], ["build"], ["review", "approve"], ["build"], ["review"]],
    answered: [{ after: 9, gate: "send-back" }],
  },
  {
    what: "ends as asked at a third ask that is a question, also when the step recommends something",
    labels: APPROVE,
    stopBefore: ["pr"],
    outputs: [RECOMMENDS, PLANNED, RECOMMENDS, BUILT],
    stop: "gate",
    ran: [["plan", "yes"], ["plan", "approve"], ["build"]],
    questions: 2,
    answered: [{ after: 1, gate: "needs-human" }, { after: 2, gate: "approve-plan" }],
    gate: "needs-human",
  },
  {
    what: "ends as asked at a third ask that is a gate, also when the next step is in its list",
    labels: APPROVE,
    stopBefore: ["build"],
    outputs: [RECOMMENDS, RECOMMENDS, PLANNED, BUILT],
    stop: "gate",
    ran: [["plan", "yes"], ["plan", "yes"], ["plan"]],
    questions: 2,
    answered: [{ after: 1, gate: "needs-human" }, { after: 2, gate: "needs-human" }],
    gate: "approve-plan",
  },
];
/** What hive says of a trial that has ended, by how its run stopped. */
const SAID = {
  end: "said: \nThis trial has ended, so none of its steps runs again.",
  failed: "failed: \nThis trial has ended as failed, so none of its steps runs again.",
  gate: "failed: \nThis trial has ended as asked, so none of its steps runs again.",
};
for (const { what, factory: factoryOf = () => FACTORY, labels = [], stopBefore, outputs, stop, ran, questions = 0, answered, gate } of ENDINGS) {
  test(`a trial ${what}, with no event and no request, and so again when it is run again`, async (t) => {
    rmSync(EVENTS, { recursive: true, force: true });
    const { real, repo } = trialRepo(t);
    const claude = fakeClaude(t, outputs);
    const asked = trackers(t);
    const run = started({ repo, real, factory: factoryOf(t), labels, stopBefore });
    const factory = readFactory(run.factory);
    for (const time of ["first", "second"]) {
      assert.equal(await runCard(factory, readRun(run.folder)!), stop, `the ${time} time`);
      const saved = readRun(run.folder)!;
      assert.deepEqual(saved.handoffs.map(({ step, answers }) => [step, ...answers]), ran, `the ${time} time`);
      assert.equal(saved.trial!.ended, { end: "done", failed: "failed", gate: "asked" }[stop]);
      assert.deepEqual(saved.trial!.answered, answered);
      assert.equal(position(factory, saved).gate?.name, gate);
    }
    const told: string[] = [];
    const nothing = () => {};
    const tell: Tell = { say: (text) => told.push(`said: ${text}`), complain: nothing, fail: (text) => told.push(`failed: ${text}`), commands: (_folder, ...own) => own.join("\n"), doing: nothing, handoff: nothing, apart: () => 0, hive: "hive" };
    await goOn(factory, readRun(run.folder)!, tell); // As hive resume does.
    assert.deepEqual(told, [SAID[stop]]);
    assert.equal(claude.calls().length, ran.length);
    assert.equal(linesOf(run, readLog(logOf(repo))).filter(({ event }) => event === "needs-human").length, questions);
    assert.equal(read(EVENTS), null, "there is no events file");
    assert.deepEqual(asked(), ASKED_NOTHING);
  });
}

/** Each row is a question of plan, what plan answers in turn, what hive prints of each time that plan ends, the last line that it prints, and its exit code. */
const PRINTED: [what: string, outputs: string[], says: string[], last: string, code: number][] = [
  ["hive answers", [RECOMMENDS, PLANNED], ["plan asks something.", "plan is done."], "This trial has ended, so none of its steps runs again.", 0],
  ["hive doesn't answer", [asks()], ["plan asks something."], "This trial has ended as asked, so none of its steps runs again.", 1],
];
for (const [what, outputs, says, last, code] of PRINTED) {
  test(`at a question that ${what}, hive says of a trial's step that it asks something, and not that it needs you, and keeps nothing of what it prints`, (t) => {
    const { real, repo } = trialRepo(t);
    fakeClaude(t, outputs);
    const { folder } = started({ repo, real, stopBefore: ["build"] });
    const { status, stdout, stderr } = hive(folder, "resume");
    assert.equal(status, code, stderr);
    assert.deepEqual(stdout.split("\n").filter((line) => line.startsWith("plan ")), says.map((one) => `${one} To see how it went: claude --resume main`));
    assert.equal(`${stdout}${stderr}`.trimEnd().split("\n").at(-1), last);
    assert.equal(existsSync(outputOf(folder)), false);
  });
}

test("a card that is no trial waits at a question also when the step recommends something, and hive answers nothing for it", async (t) => {
  const claude = fakeClaude(t, [RECOMMENDS, PLANNED]);
  const factory = readFactory(FACTORY);
  assert.equal(await runCard(factory, newRun("A card", claude.folder)), "gate");
  assert.equal(await runCard(factory, readRun(claude.folder)!), "gate", "it still waits when it is run again");
  assert.equal(claude.calls().length, 1);
  assert.deepEqual(readRun(claude.folder)!.handoffs.map(({ step, answers }) => [step, answers]), [["plan", []]]);
});

const TIMER: CaseCard = { title: "Fix the timer test", text: "It timed out on CI.", case: "test/timer.test.ts > the timer ends" };

/** Each place for issues that a repo's hive.yaml can name. */
for (const place of ["LAB", "github"]) {
  test(`with issues: ${place} in hive.yaml, the card that a step of a trial gives stays in its hand-off, and the trial ends as asked`, async (t) => {
    const { real, repo } = trialRepo(t, `issues: ${place}\n`);
    fakeClaude(t, [BUILT, asks({ cards: [TIMER] })]);
    const asked = trackers(t);
    const run = started({ repo, real, labels: FAST });
    assert.equal(await runCard(readFactory(run.factory), run), "gate");
    assert.deepEqual(asked(), ASKED_NOTHING);
    assert.equal(readRun(run.folder)!.trial!.ended, "asked");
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
