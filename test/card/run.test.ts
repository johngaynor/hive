// Starts hive: none
import assert from "node:assert/strict";
import { chmodSync, existsSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { homedir, userInfo } from "node:os";
import { SessionError } from "../../src/agent/claude.ts";
import { fromOfCase } from "../../src/card/card.ts";
import { fileFlaky } from "../../src/card/flaky.ts";
import { goOn } from "../../src/card/go-on.ts";
import type { Tell } from "../../src/card/go-on.ts";
import { appendLine, logOf, logTests } from "../../src/card/log.ts";
import type { Entry } from "../../src/card/log.ts";
import { git } from "../../src/git/git.ts";
import { makeWorktree } from "../../src/git/worktree.ts";
import { END, readFactory } from "../../src/factory/factory.ts";
import { answerGate, runCard } from "../../src/card/run.ts";
import { MOST_TIMES, approves, position, ranTooOften } from "../../src/card/position.ts";
import type { StartCard } from "../../src/card/run.ts";
import { cardsShown } from "../../src/card/step.ts";
import { startCard } from "../../src/card/start.ts";
import { fileOf } from "../../src/git/git.ts";
import { readRun, saveRun } from "../../src/card/run-file.ts";
import type { CardStart, CaseCard, Handoff, Run } from "../../src/card/run-types.ts";
import type { Factory } from "../../src/factory/factory.ts";
import { allow, entryOf, forget, hashOf } from "../../src/factory/mcp-allowed.ts";
import { FACTORY, KEY, STATES, answered, clonedRepo, commands, copyOfFactory, fakeClaude, fakeGhIssues, fakeLinear, ghLink, inSpace, linearIssue, linkSecondRepo, loseClaude, modeOf, newRun, noteDocker, swap } from "../fake-claude.ts";
import { BY_LABEL, nested } from "../factory/nested-shared.ts";
import { settingsIn } from "./step-shared.ts";

const factory = readFactory(FACTORY);

const asks = answered("main", { status: "needs-human", handoff: "Text or a number?" });
const plan = answered("main", { status: "done", handoff: "The plan." });
const build = answered("main", { status: "done", handoff: "Built." });
const sentBack = answered("review-1", { status: "done", handoff: "No test.", next: "build" });
const passed = answered("review-2", { status: "done", handoff: "All met.", next: "pr" });
const noGitHub = answered("main", { status: "failed", handoff: "Not signed in." });
const pr = answered("main", { status: "done", handoff: "The link.", next: END });

test("a card goes from its plan to its pull request, and stops only where a step asks or fails", async (t) => {
  const claude = fakeClaude(t, [asks, plan, build, sentBack, build, passed, noGitHub, pr]);
  let run = newRun("A card", claude.folder);
  /** Goes on from the run as it was kept, as a new command would. */
  const goOn = async (answer?: string) => {
    run = readRun(claude.folder) ?? run;
    if (answer !== undefined) answerGate(factory, run, answer);
    return runCard(factory, run);
  };

  assert.equal(await goOn(), "gate");
  assert.equal(await goOn(), "gate", "it still waits for the answer");
  assert.equal(await goOn("A number."), "failed");
  assert.equal(await goOn(), "end");
  assert.deepEqual(run.handoffs.map(({ step }) => step), ["plan", "plan", "build", "review", "build", "review", "pr", "pr"]);

  const calls = claude.calls();
  const resumed = calls.map(({ args }) => args.find((arg) => arg.startsWith("--resume=")));
  const main = "--resume=main";
  assert.deepEqual(resumed, [undefined, main, main, undefined, main, undefined, main, main], "only the main agent carries on its session");

  const told = (call: number, ...texts: string[]) => {
    for (const text of texts) assert.ok(calls[call]!.message.includes(text), `call ${call} is told: ${text}`);
  };
  assert.doesNotMatch(calls[0]!.message, /handed off/);
  told(1, "## 1. plan (asked the human)\n\nText or a number?\n\n**The human answered:** A number.", "It stopped to ask the human, who has answered.");
  told(5, "## 3. build\n\nBuilt.", "## 4. review\n\nNo test.", "This step has run once on this card already.");
  told(7, "## 7. pr (could not be done)\n\nNot signed in.");
});

test("only the user can read or write the run, also when a hive that was killed left a part of one that all can read", async (t) => {
  const { folder } = fakeClaude(t, [asks]);
  const file = fileOf(folder);
  writeFileSync(`${file}.new`, "{");
  chmodSync(`${file}.new`, 0o644);
  assert.equal(await runCard(factory, newRun("A card", folder)), "gate");
  assert.equal(modeOf(file), 0o600);
  assert.deepEqual(readRun(folder)!.handoffs.map(({ text }) => text), ["Text or a number?"]);
});

test("a gate in the spec asks after its step every time, and only approving goes on", async (t) => {
  const gate = { name: "approval", prompt: "Approve the plan, or say what to change.", outputs: "Approved." };
  const gated: Factory = { ...factory, steps: { ...factory.steps, plan: { ...factory.steps.plan!, gates: [gate] } } };
  const claude = fakeClaude(t, [plan, plan, noGitHub]);
  const run = newRun("A card", claude.folder);

  assert.equal(await runCard(gated, run), "gate");
  answerGate(gated, run, "Print a bare number.");
  assert.equal(await runCard(gated, run), "gate", "the changed plan is asked about again");
  answerGate(gated, run, "approve");
  assert.equal(await runCard(gated, run), "failed");
  assert.deepEqual(run.handoffs.map(({ step }) => step), ["plan", "plan", "build"]);
  const messages = claude.calls().map(({ message }) => message);
  assert.ok(messages[0]!.includes(`Once you hand off, a human is asked: "${gate.prompt}"`));
  assert.ok(messages[1]!.includes("hand off the whole of it again"));
});

// Each is the labels that the run kept, the step it starts at, what its agents hand off, what the human answers at each gate, and the steps that ran.
const LABELLED: [string[], string, string[], string[], string[]][] = [
  [[], "plan", [plan, noGitHub], [], ["plan", "build"]],
  [["Flow/research"], "plan", [plan, noGitHub], [], ["plan", "build"]],
  [["Flow/fast"], "plan", [plan, noGitHub], [], ["plan", "build"]],
  [["Flow/approve-plan"], "plan", [plan, plan, noGitHub], ["Print a bare number.", "approve"], ["plan", "plan", "build"]],
  [["Flow/research", "Flow/approve-plan"], "research", [answered("main", { status: "done", handoff: "Do 1.", next: "plan" }), plan, noGitHub], ["approve"], ["research", "plan", "build"]],
];

for (const [labels, start, outputs, answers, steps] of LABELLED) {
  test(`the test factory's gate after plan asks only a card with the label Flow/approve-plan, with ${labels.join(" and ") || "no labels"}`, async (t) => {
    const claude = fakeClaude(t, outputs);
    const run: Run = { ...newRun("A card", claude.folder), start, ...(labels.length > 0 ? { labels } : {}) };

    for (const answer of answers) {
      assert.equal(await runCard(factory, run), "gate", "it stops after plan");
      assert.equal(position(factory, run).gate?.name, "approve-plan");
      answerGate(factory, run, answer);
    }
    assert.equal(await runCard(factory, run), "failed", "it goes on to build, whose agent can't be signed in");
    assert.deepEqual(run.handoffs.map(({ step }) => step), steps);
    const planned = claude.calls()[steps.indexOf("plan")]!.message;
    assert.equal(planned.includes("Once you hand off, a human is asked"), answers.length > 0, "plan's agent is told of the gate only where it asks");
  });
}

/** A blueprint whose start is the only way to the step that has a start by labels inside it. */
const ONLY_FROM_START = BY_LABEL.replace("start: { to: triage }", "start: { to: ship }").replace("Triage it., to: ship", "Triage it., to: end");
/** A blueprint where only a start two levels down goes by a label. */
const ONLY_DEEPER = `blueprint:
  worker: lead
  start: { to: ship }
  stages:
    ship:
      worker: shipper
      start: { to: make }
      stages:
        make:
          worker: checker
          start: { to: [{ stage: rush, when: Fast., x-label: Flow/fast }, { stage: walk, when: Any other. }] }
          stages: { rush: { worker: lead, prompt: Rush., to: end }, walk: { worker: lead, prompt: Walk., to: end } }
          to: end
      to: end
`;
/** Each row is the labels of a card as it starts, the step that it starts at, the labels that its run keeps, which are only those that a gate or a start inside a step asks for, and the blueprint of its factory when that isn't the test factory. */
const KEPT: [labels: string[], start: string, kept: string[] | undefined, blueprint?: string][] = [
  [["Flow/approve-plan", "Bug", "Flow/research"], "research", ["Flow/approve-plan"]],
  [["Bug", "Flow/research"], "research", undefined],
  [["Bug", "Flow/fast"], "fast", undefined],
  [[], "plan", undefined],
  [["Bug", "Flow/fast"], "triage", ["Flow/fast"], BY_LABEL],
  [["Bug"], "triage", undefined, BY_LABEL],
  [["Bug", "Flow/fast"], "fast", ["Flow/fast"], ONLY_FROM_START],
  [["Bug", "Flow/fast"], "rush", ["Flow/fast"], ONLY_DEEPER],
];
for (const [labels, start, kept, blueprint] of KEPT) {
  test(`a card that starts with ${labels.join(", ") || "no labels"} starts at ${start} and keeps ${kept?.join(", ") ?? "no labels"} with its run${blueprint === undefined ? "" : ", where a start inside a step goes by Flow/fast"}`, (t) => {
    const { checkout } = clonedRepo(t);
    const { run, free } = startCard(checkout, blueprint === undefined ? FACTORY : nested(copyOfFactory(t), blueprint), { card: "A card", labels });
    free();
    assert.equal(run.start, start);
    assert.deepEqual(readRun(run.folder)!.labels, kept);
    assert.equal("labels" in readRun(run.folder)!, kept !== undefined);
  });
}

test("a card that hive starts itself, as the watch does, doesn't start through a factory that has x-pulls, which only a routine has, and nothing is made", (t) => {
  const { checkout } = clonedRepo(t);
  const folder = copyOfFactory(t);
  swap(folder, "factory.yaml", "repositories: []", "repositories: []\nx-pulls: 3");
  assert.throws(() => startCard(checkout, folder, { card: "A card", labels: [] }, true), { message: `${folder} can't be used:\n- factory.yaml: it has x-pulls, and only a routine has that key` });
  assert.equal(git(checkout, "branch", "--format=%(refname:short)"), "main");
  assert.ok(!existsSync(`${checkout}-worktrees`));
});

test("a card that is to start at a step that its factory doesn't have doesn't start, and nothing is made", (t) => {
  const { checkout } = clonedRepo(t);
  assert.throws(() => startCard(checkout, FACTORY, { card: "A card", labels: [], start: "look" }), { message: `${FACTORY} has no step look for the card to start at.` });
  assert.equal(git(checkout, "branch", "--format=%(refname:short)"), "main");
  assert.ok(!existsSync(`${checkout}-worktrees`));
});

test("a card is broken down only after the gates of its step, and until that is finished an answer sends it back", async (t) => {
  const gate = { name: "approval", prompt: "Approve the plan, or say what to change.", outputs: "Approved." };
  const gated: Factory = { ...factory, steps: { ...factory.steps, plan: { ...factory.steps.plan!, gates: [gate] } } };
  const slice = { title: "Download a CSV", text: "A button.", needs: [] };
  const claude = fakeClaude(t, [answered("main", { status: "done", handoff: "It is more than one slice.", slices: [slice] })]);
  const run = { ...newRun("A card", claude.folder), issue: "https://github.com/acme/api/issues/12" };

  assert.equal(await runCard(gated, run), "gate");
  answerGate(gated, run, "approve");
  assert.equal(await runCard(gated, run), "sliced");
  answerGate(gated, run, "Do it in one piece.");
  assert.equal(position(gated, run).next, "plan");

  assert.equal(await runCard(gated, run), "gate");
  assert.equal(claude.calls().length, 2);
});

test("only a plain approval approves", () => {
  for (const answer of ["approve", "Approved.", "APPROVE"]) assert.ok(approves(answer), answer);
  for (const answer of ["approve, but print a bare number", "don't approve", "looks good", "no"]) assert.ok(!approves(answer), answer);
});

test("a run that keeps going round stops, also when no step sends it back to the same one often enough to ask", async (t) => {
  const toQa = answered("review-1", { status: "done", handoff: "All met.", next: "qa" });
  const didNotWork = answered("main", { status: "done", handoff: "It didn't work.", next: "build" });
  const [byReview, byQa] = [[build, sentBack], [build, toQa, didNotWork]];
  const claude = fakeClaude(t, [plan, ...byReview, ...byReview, ...byQa, ...byQa, ...byReview, build]);
  const run = newRun("A card", claude.folder);
  assert.equal(await runCard(factory, run), "looping");
  assert.equal(run.handoffs.length, 13);
  assert.equal(run.handoffs.filter(({ step }) => step === "build").length, MOST_TIMES);
});

/** `times` rounds in which review sends the card back to build. */
const roundsBack = (times: number) => Array.from({ length: times }, () => [build, sentBack]).flat();
const ASKS_FIRST = "review has sent this card back to build 3 times with no word from you in between, and sends it back again. Approve to have build go on with it, or say what to do instead.";

test("a card that review sends back 3 times and then passes never stops to ask", async (t) => {
  const claude = fakeClaude(t, [plan, ...roundsBack(3), build, passed, pr]);
  const run = newRun("A card", claude.folder);
  assert.equal(await runCard(factory, run), "end");
  assert.equal(claude.calls().length, 10);
});

test("a step asks before it sends a card back a 4th time, and approving lets 3 more go on before it asks again", async (t) => {
  const claude = fakeClaude(t, [plan, ...roundsBack(8)]);
  const run = newRun("A card", claude.folder);
  const rounds = Array.from({ length: 4 }, () => ["build", "review"]).flat();
  const steps = () => run.handoffs.map(({ step }) => step);

  assert.equal(await runCard(factory, run), "gate");
  assert.deepEqual(steps(), ["plan", ...rounds], "build has not run again");
  assert.equal(position(factory, run).gate?.prompt, ASKS_FIRST);

  answerGate(factory, run, "approve");
  assert.equal(await runCard(factory, run), "gate");
  assert.deepEqual(steps(), ["plan", ...rounds, ...rounds]);
  assert.equal(position(factory, run).gate?.prompt, ASKS_FIRST);
});

test("any answer but approve to a step that asks before it sends a card back runs that step again with it", async (t) => {
  const claude = fakeClaude(t, [plan, ...roundsBack(4), passed, pr]);
  const run = newRun("A card", claude.folder);
  assert.equal(await runCard(factory, run), "gate");
  const before = claude.calls().length;
  answerGate(factory, run, "Leave that test out.");
  assert.equal(await runCard(factory, run), "end");
  assert.deepEqual(run.handoffs.slice(before).map(({ step }) => step), ["review", "pr"]);
  const { message } = claude.calls()[before]!;
  assert.ok(message.includes("# The review step"), message);
  assert.ok(message.includes("**The human answered:** Leave that test out."), message);
});

test("a step that fails 5 times in a row stops the run, which says how to go on", async (t) => {
  const claude = fakeClaude(t, [plan, noGitHub]);
  const run = newRun("A card", claude.folder);
  for (let times = 1; times <= MOST_TIMES; times++) assert.equal(await runCard(factory, run), "failed", `run ${times}`);
  assert.equal(await runCard(factory, run), "looping");

  const failed: string[] = [];
  const nothing = () => {};
  const tell: Tell = { say: nothing, complain: nothing, fail: (message) => failed.push(message), commands: (_folder, ...own) => own.join("\n"), doing: nothing, handoff: nothing, apart: () => 0, hive: "hive" };
  await goOn(factory, run, tell);
  assert.deepEqual(failed, ['The run stops here, since build has run 5 times with no word from you in between. To have it go on all the same, or with what to do differently:\nresume\nanswer "<what to change>"']);
  assert.equal(claude.calls().length, 1 + MOST_TIMES, "no session starts after the fifth");
});

const planned: Handoff = { step: "plan", text: "The plan.", next: "build", session: "main", answers: [] };
/** Each row is the session that a step starts in the end, the hand-offs before that, what claude prints at each start, and what it is told of its session at each. */
const BEGUN: [what: string, handoffs: Handoff[], outputs: (string | Error)[], told: RegExp[]][] = [
  ["a new one", [], [asks], [/^--session-id=/]],
  ["the one that it carries on", [planned], [asks], [/^--resume=main$/]],
  ["a new one in the place of one that is gone", [planned], [new Error("No conversation found with session ID: main"), asks], [/^--resume=main$/, /^--session-id=/]],
];
for (const [what, handoffs, outputs, told] of BEGUN) {
  test(`the saved run has the id of a step's session before claude is started for it, when that is ${what}`, async (t) => {
    const claude = fakeClaude(t, outputs);
    const run: Run = { ...newRun("A card", claude.folder), handoffs };
    saveRun(run);
    const [file, copy] = [fileOf(claude.folder), path.join(claude.folder, "run-at-start")];
    const { PATH } = process.env;
    commands(t, {
      claude: `n=0; while [ -e "${copy}-$n" ]; do n=$((n + 1)); done\ncp "${file}" "${copy}-$n"\nexec "${claude.folder}/claude" "$@"`,
      git: `case "$*" in *"--git-path hive-run.json") sleep 0.2 ;; esac\nPATH="${PATH}" exec git "$@"`, // So that a save which begins once claude is started comes too late for the copy.
    });
    assert.equal(await runCard(factory, run), "gate");

    const given = claude.calls().map(({ args }) => args.filter((arg) => /^--(resume|session-id)=/.test(arg)));
    assert.equal(given.length, told.length);
    const sessions = given.map(([flag = "", ...more], n) => {
      assert.match(flag, told[n]!);
      assert.deepEqual(more, []);
      return flag.slice(flag.indexOf("=") + 1);
    });
    const beganIn = (text: string) => (JSON.parse(text) as Run).began?.session;
    assert.deepEqual(sessions.map((_, n) => beganIn(readFileSync(`${copy}-${n}`, "utf8"))), sessions);
    assert.equal(readRun(claude.folder)!.began?.session, sessions.at(-1));
  });
}

const DOCS = entryOf("docs", { command: "docs-mcp" });
/** The test factory, whose first step has the MCP server of DOCS. */
const serving: Factory = {
  ...factory,
  agents: { ...factory.agents, foreman: { ...factory.agents.foreman!, mcpServers: { docs: { command: "docs-mcp" } } } },
  steps: { ...factory.steps, plan: { ...factory.steps.plan!, mcp: ["docs"] } },
};
/** Each row is why the first step of a card ends before its session has begun, what claude prints then, what else is set up, why the step crashed, and its factory when that isn't the test factory. */
const NEVER_BEGAN: [why: string, output: string | Error, set: (t: TestContext) => void, says: RegExp, its?: Factory][] = [
  ["claude isn't on the PATH", asks, (t) => void loseClaude(t), /^claude isn't installed/],
  ["claude fails and says nothing of a session", new Error("It broke."), () => {}, /: It broke\.$/],
  [
    "hive ends it, as its MCP server isn't connected",
    `${JSON.stringify({ type: "system", subtype: "init", session_id: "main", mcp_servers: [{ name: "docs", status: "failed" }] })}\n`,
    (t) => {
      allow(DOCS);
      t.after(() => forget(hashOf(DOCS)));
    },
    /not every MCP server of the step is connected/,
    serving,
  ],
];
for (const [why, output, set, says, its = factory] of NEVER_BEGAN) {
  test(`a run whose step crashed before its session began, since ${why}, has the session that hive began before that, if any`, async (t) => {
    const { folder } = fakeClaude(t, [output]);
    set(t);
    for (const began of [undefined, { step: "plan", session: "first", at: "2026-12-25T14:02:00.000Z", after: 0 }]) {
      const run: Run = { ...newRun("A card", folder), ...(began && { began }) };
      saveRun(run);
      await assert.rejects(runCard(its, run), (error) => error instanceof SessionError && error.session === undefined && says.test(error.message));
      assert.deepEqual(readRun(folder)!.began, began);
    }
  });
}

test("a step that crashed before its session began says why, also when hive can't save the run any more", async (t) => {
  const { folder } = fakeClaude(t, [asks]);
  const records = path.join(homedir(), ".hive/saved-runs");
  t.after(() => chmodSync(records, 0o700));
  commands(t, { claude: `chmod 500 "${records}"\necho "It broke." >&2\nexit 1` });
  await assert.rejects(runCard(factory, newRun("A card", folder)), /: It broke\.$/);
});

/** Each row is what the human says to research in the end, where the card goes then, how the run stops, and the steps that ran after the rounds. */
const RESEARCHED: [answer: string, next: string, stop: string, after: string[]][] = [
  ["Do 1", "plan", "gate", ["research", "plan"]],
  ["none", END, "end", ["research"]],
];
for (const [answer, next, stop, after] of RESEARCHED) {
  test(`a card that starts at research can be looked into any number of times, and goes on to ${next} on "${answer}"`, async (t) => {
    const rounds = MOST_TIMES + 2;
    const claude = fakeClaude(t, [...Array.from({ length: rounds }, () => asks), answered("main", { status: "done", handoff: "The research.", next }), asks]);
    const run = { ...newRun("A card", claude.folder), start: "research" };
    for (let round = 1; round <= rounds; round++) {
      assert.equal(await runCard(factory, run), "gate", `it asks in round ${round}`);
      answerGate(factory, run, round < rounds ? "Look further" : answer);
    }
    assert.equal(await runCard(factory, run), stop);
    assert.deepEqual(run.handoffs.map(({ step }) => step), [...Array(rounds).fill("research"), ...after]);
  });
}

test("what a step with the web read stays in its own session, and the steps after it share another, which starts from its hand-off", async (t) => {
  const claude = fakeClaude(t, [
    answered("research", { status: "needs-human", handoff: "Do which?" }),
    answered("research", { status: "done", handoff: "The research.", next: "plan" }),
    plan,
    build,
    passed,
    pr,
  ]);
  const run = { ...newRun("A card", claude.folder), start: "research" };
  assert.equal(await runCard(factory, run), "gate");
  answerGate(factory, run, "Do 1");
  assert.equal(await runCard(factory, run), "end");

  const calls = claude.calls();
  const resumed = calls.map(({ args }, i) => [run.handoffs[i]!.step, args.find((arg) => arg.startsWith("--resume="))]);
  assert.deepEqual(resumed, [
    ["research", undefined],
    ["research", "--resume=research"],
    ["plan", undefined],
    ["build", "--resume=main"],
    ["review", undefined],
    ["pr", "--resume=main"],
  ]);
  assert.ok(calls[2]!.message.includes("## 2. research\n\nThe research."), calls[2]!.message);
});

test("what the watch saw sends a finished card back to its last step, which has its own five runs to settle it", async (t) => {
  const claude = fakeClaude(t, [pr]);
  const run = newRun("A card", claude.folder);
  run.handoffs.push({ step: "pr", text: "The link.", next: END, session: "main", answers: [] });
  assert.equal(await runCard(factory, run), "end");
  assert.equal(claude.calls().length, 0, "a finished card stays finished");

  for (let times = 1; times <= MOST_TIMES; times++) {
    run.handoffs.at(-1)!.note = { problem: "conflict", commit: `c${times}`, text: "The pull request conflicts." };
    assert.equal(await runCard(factory, run), "end");
  }
  const { message } = claude.calls()[0]!;
  assert.ok(message.includes("## 1. pr\n\nThe link.\n\n**The watch saw:** The pull request conflicts."), message);
  assert.ok(message.includes("Put right what the watch saw"));
  assert.doesNotMatch(message, /The human answered|The human read its/);
});

const handoff = (step: string, next: string | null, more: Partial<Handoff> = {}): Handoff => ({ step, text: `What ${step} said.`, next, session: "main", answers: [], ...more });

/** The hand-off of a step that an older hive skipped, which has no session. */
const skipped = (step: string, next: string, more: Partial<Handoff> = {}): Handoff => ({ step, text: `hive skipped ${step}.`, next, skipped: true, answers: [], ...more });

/** The test factory with a step after pr that only the reviewer runs, and that can't push. */
const checked: Factory = {
  ...factory,
  steps: { ...factory.steps, pr: { ...factory.steps.pr!, next: [{ step: "check", when: "" }] }, check: { ...factory.steps.review!, name: "check", may: "read", next: [{ step: END, when: "" }] } },
};
/** The test factory with a step after pr that the main agent runs, and that may change files but not push them. */
const edited: Factory = {
  ...factory,
  steps: { ...factory.steps, pr: { ...factory.steps.pr!, next: [{ step: "tidy", when: "" }] }, tidy: { ...factory.steps.pr!, name: "tidy", may: "edit", next: [{ step: END, when: "" }] } },
};
const NOTE = { note: { problem: "conflicts with main", commit: "c1", text: "The pull request conflicts." } };

/** Each row is a factory, the hand-offs of a card that the watch sent back with a note on the last, and the step it goes on at. */
const SENT_BACK: [what: string, factory: Factory, handoffs: Handoff[], step: string][] = [
  ["the test factory, which ends at pr", factory, [handoff("build", "review"), handoff("review", "pr"), handoff("pr", END, NOTE)], "pr"],
  ["a factory whose last step is the reviewer's", checked, [handoff("review", "pr"), handoff("pr", "check"), handoff("check", END, NOTE)], "pr"],
  ["a factory whose last step is the main agent's with x-may: edit", edited, [handoff("review", "pr"), handoff("pr", "tidy"), handoff("tidy", END, NOTE)], "pr"],
  ["a factory where no step of the main agent that pushes ran", checked, [handoff("review", END, NOTE)], "review"],
  ["a factory whose last step that pushes was skipped", checked, [handoff("build", "review"), handoff("review", "pr"), skipped("pr", "check"), handoff("check", END, NOTE)], "build"],
  ["a factory where the one step that pushes was skipped", checked, [handoff("review", "pr"), skipped("pr", END, NOTE)], "review"],
];
for (const [what, from, handoffs, step] of SENT_BACK) {
  test(`what the watch saw sends a card back to the last step of the main agent with x-may: change, in ${what}`, () => {
    assert.equal(position(from, { ...newRun("A card", "."), handoffs }).next, step);
  });
}

const again = handoff("build", "review");
const back = handoff("review", "build");
/** Each row is what has the count of send-backs start again, and the hand-offs from the build after review's third send-back until it is review's turn again. */
const COUNTS_AGAIN: [what: string, between: Handoff[]][] = [
  ["the watch sent it back with a note", [again, handoff("review", "pr"), handoff("pr", END, NOTE), handoff("pr", "review")]],
  ["the human had it go on after it stopped", [handoff("build", null, { resumed: true }), again]],
];
for (const [what, between] of COUNTS_AGAIN) {
  test(`a card that review sent back 3 times can be sent back 3 more times before hive asks, once ${what}`, () => {
    const handoffs = [again, back, again, back, again, back, ...between, back];
    for (let times = 1; times <= 3; times++) {
      const { next, gate } = position(factory, { ...newRun("A card", "."), handoffs });
      assert.equal(gate, undefined, `hive doesn't ask at send-back ${times}`);
      assert.equal(next, "build", `build goes on after send-back ${times}`);
      handoffs.push(again, back);
    }
    assert.equal(position(factory, { ...newRun("A card", "."), handoffs }).gate?.prompt, ASKS_FIRST, "hive asks at send-back 4");
  });
}

test("a step that hive skipped still counts where it stops a card that goes round: at the send-back after the third, and at the step's sixth run", () => {
  const round = [skipped("qa", "pr"), skipped("pr", "qa")];
  const gateAfter = (rounds: number) => position(factory, { ...newRun("A card", "."), handoffs: Array.from({ length: rounds }, () => round).flat() }).gate;
  assert.equal(gateAfter(3), undefined);
  assert.equal(gateAfter(4)?.prompt, "pr has sent this card back to qa 3 times with no word from you in between, and sends it back again. Approve to have qa go on with it, or say what to do instead.");
  const mayNot = (times: number) => ranTooOften({ ...newRun("A card", "."), handoffs: Array.from({ length: times }, () => skipped("qa", "qa")) }, "qa");
  assert.deepEqual([mayNot(MOST_TIMES - 1), mayNot(MOST_TIMES)], [false, true]);
});

/** Each row is how a card got stuck, its hand-offs, the step it is stuck at, and whether that one crashes first. */
const STUCK: [what: string, handoffs: Handoff[], step: string, crashes: boolean][] = [
  ["failed", [handoff("plan", "build"), handoff("build", null)], "build", false],
  ["crashed", [handoff("plan", "build")], "build", true],
  ["crashed as the card's first", [], "plan", true],
  ["stopped before it was done", [handoff("build", "review")], "review", false],
  ["ran five times", Array.from({ length: MOST_TIMES }, () => handoff("build", "build")), "build", false],
];
for (const [what, handoffs, step, crashes] of STUCK) {
  test(`a step that ${what} runs again with what the human says to do differently, and has its five runs again`, async (t) => {
    const round = answered("main", { status: "done", handoff: "Again.", next: step });
    const claude = fakeClaude(t, [...(crashes ? [""] : []), round]);
    const run = { ...newRun("A card", claude.folder), handoffs };
    if (crashes) await assert.rejects(runCard(factory, run), /no answer/);
    const before = claude.calls().length;

    answerGate(factory, run, " Print a bare number.\n");
    const kept = readRun(claude.folder)!;
    assert.equal(await runCard(factory, kept), "looping");
    const messages = claude.calls().slice(before).map(({ message }) => message);
    assert.equal(messages.length, MOST_TIMES);
    for (const message of messages) assert.ok(message.includes(`# The ${step} step`), "it is the step that was stuck");
    assert.ok(messages[0]!.includes("The card was stuck at this step, and the human has said what to do differently."), messages[0]);
    assert.ok(messages[0]!.includes("**The human said:** Print a bare number.\n"), messages[0]);
    assert.ok(messages[1]!.includes(`## ${handoffs.length + 1}. ${step}\n\n**The human had said what to do differently:** Print a bare number.\n\nAgain.`), "the steps after it see it too");
    assert.doesNotMatch(messages[1]!, /The card was stuck/);
  });
}

/** Each row is the services that a repo's hive.yaml names. */
const NAMED: [what: string, yaml: string][] = [
  ["a database and an app", "services:\n  db: { recipe: postgres }\n  web: { recipe: command, command: npm start, port: 3000, health: /, depends_on: [db] }\n"],
  ["only a database", "services:\n  db: { recipe: postgres }\n"],
];
for (const [what, yaml] of NAMED) {
  test(`a card whose factory still asks for services, in a repo that names ${what}, goes through every step with no docker run and no word of services to an agent`, async (t) => {
    const its = copyOfFactory(t);
    const keys = { build: "      x-services: data\n", qa: "        services: all\n        without-app: pr\n", pr: "        services: all\n        keep-services: true\n" };
    for (const [step, lines] of Object.entries(keys)) swap(its, "factory.yaml", `      prompt: { file: stages/${step}.md }`, `${lines}      prompt: { file: stages/${step}.md }`);
    const { checkout, commitToOrigin } = clonedRepo(t);
    commitToOrigin("hive.yaml", yaml);
    commitToOrigin(".claude/settings.json", JSON.stringify({ sandbox: { network: { allowLocalBinding: true, allowedDomains: ["*"] } } }));
    const docker = noteDocker(t);
    const tried = answered("main", { status: "done", handoff: "Nothing to try.", next: "pr" });
    const claude = fakeClaude(t, [plan, build, answered("review", { status: "done", handoff: "All met.", next: "qa" }), tried, pr]);
    const run = newRun("A card", checkout);

    assert.equal(await runCard(readFactory(its), run), "end");
    assert.deepEqual(run.handoffs.map(({ step, text }) => [step, text]), [["plan", "The plan."], ["build", "Built."], ["review", "All met."], ["qa", "Nothing to try."], ["pr", "The link."]]);
    assert.deepEqual(docker(), []);
    assert.ok(!existsSync(path.join(checkout, ".hive-services.env")));
    const calls = claude.calls();
    assert.equal(calls.length, 5, "the agent of every step runs");
    for (const { args, message } of calls) {
      assert.doesNotMatch([...args, message].join("\n"), /The repo's services|tailnet/);
      assert.ok(!("network" in settingsIn(args).sandbox), "its commands may not listen on or connect to localhost");
    }
  });
}

/** Each row is where a saved run is whose qa an older hive skipped, its hand-offs since then, what the sessions answer that this hive then runs, and the steps that they run. */
const HAD_SKIPPED: [where: string, since: Handoff[], answers: string[], steps: string[]][] = [
  ["that goes on right after it", [], [pr], ["pr"]],
  ["that has come round to it again", [handoff("pr", "review"), handoff("review", "qa", { session: "review-2" })], [answered("main", { status: "done", handoff: "Tried it.", next: "pr" }), pr], ["qa", "pr"]],
];
for (const [where, since, answers, steps] of HAD_SKIPPED) {
  test(`a saved run with a step that an older hive skipped, ${where}, is read, and goes on in the main agent's session, which isn't told that the step ran`, async (t) => {
    const claude = fakeClaude(t, answers);
    const before = [handoff("plan", "build"), handoff("build", "review"), handoff("review", "qa", { session: "review-1" }), skipped("qa", "pr"), ...since];
    saveRun({ ...newRun("A card", claude.folder), handoffs: before });
    const run = readRun(claude.folder)!;
    assert.equal(await runCard(factory, run), "end");
    assert.deepEqual(run.handoffs.slice(before.length).map(({ step }) => step), steps);
    const { args, message } = claude.calls()[0]!;
    assert.ok(args.includes("--resume=main"), "a skipped step has no session to carry on");
    assert.ok(message.includes("## 4. qa\n\nhive skipped qa."), message);
    assert.doesNotMatch(message, /This step has run/);
  });
}

/** Each row is a card that no step is left to run for, and why an answer to it is refused. */
const REFUSED: [what: string, last: Handoff, why: RegExp][] = [
  ["has ended", handoff("pr", END), /been through all its steps/],
  ["was broken down", handoff("plan", END, { slices: [{ title: "Download a CSV", text: "A button.", needs: [], linked: true }] }), /was broken down into sub-issues/],
];
for (const [what, last, why] of REFUSED) {
  test(`an answer is refused for a card that ${what}`, () => {
    const run = { ...newRun("A card", "."), handoffs: [last] };
    assert.throws(() => answerGate(factory, run, "Do it in one piece."), why);
    assert.deepEqual(last.answers, []);
  });
}

/** Each row is a run that names the step `ship`, which the factory doesn't have. */
const GONE: [what: string, differs: Partial<Run>][] = [
  ["a step that ran", { handoffs: [handoff("ship", END)] }],
  ["the step it starts at", { start: "ship" }],
];
for (const [what, differs] of GONE) {
  test(`a run can't go on when ${what} is gone`, () => {
    assert.throws(() => position(factory, { ...newRun("A card", "."), ...differs }), /no step ship any more/);
  });
}

/** The card of a Linear issue, LAB-12, whose question goes there. */
const LINEAR_CARD = "LAB-12 Fix a typo in the README\n\nLink: https://linear.app/acme/issue/LAB-12\n\nIt says teh.";
const TIMER: CaseCard = { title: "Fix the timer test", text: "It timed out on CI.", case: "test/timer.test.ts > the timer ends" };
const CLOCK: CaseCard = { title: "Fix the clock test", text: "It was off by one.", case: "test/clock.test.ts > the clock ticks" };
const OWN = "The check failed on cases the change doesn't touch.";
/** What the pr step hands off when a check failed that its change doesn't explain, with a card for each of `cards`. */
const unexplained = (...cards: CaseCard[]) => answered("main", { status: "needs-human", handoff: OWN, cards });
const linearLink = (number: number) => `https://linear.app/acme/issue/LAB-${number}`;

/** An open issue that hive made for a failed case, as a Linear team or a GitHub repo holds it. */
interface Open {
  number: number;
  text: string;
}

/** A change that a tracker was asked for: the mutation, and what it was given. */
type Change = [name: string, variables: Record<string, string>];

/**
 * Stands in for Linear as the team LAB, with `open` as its open issues and the
 * label Flow/fast and that of any space, `label-<name>`, and of any repo,
 * `repo-<name>`, and with LAB-12 as the card's own issue, whose question goes to
 * it as a comment. Each issue it makes gets the next number from 21, and
 * is open from then on. A `key` of null is none. With `refusesBlocks`, it
 * refuses to mark an issue as blocked. Gives back the changes it was asked for.
 */
function trackerLinear(t: TestContext, open: Open[] = [], key: string | null = KEY, refusesBlocks = false): () => Change[] {
  const issues = [...open];
  const requests = fakeLinear(
    t,
    (query: string, variables: Record<string, string>) => {
      if (query.includes("issueRelationCreate")) return refusesBlocks ? { errors: [{ message: "It is down." }] } : { data: { issueRelationCreate: { success: true } } };
      if (query.includes("issueCreate")) {
        const number = 21 + issues.length - open.length;
        issues.push({ number, text: variables.text! });
        return { data: { issueCreate: { issue: linearIssue({ number, title: variables.title! }) } } };
      }
      if (query.includes("commentCreate")) return { data: { commentCreate: { success: true, comment: { id: "comment-1" } } } };
      if (/issues\(/.test(query)) return { data: { issues: { nodes: issues.map(({ number, text }) => ({ ...linearIssue({ number, title: TIMER.title, text }), createdAt: `2026-01-01T10:${number}:00.000Z` })) } } };
      if (/teams\(/.test(query)) return { data: { teams: { nodes: [{ id: "home", key: "LAB", name: "Lab" }] } } };
      if (/team\(/.test(query)) return { data: { team: { states: { nodes: STATES[variables.type!] ?? [] } } } };
      if (/issueLabels\(/.test(query)) {
        const { name } = variables;
        const nodes = [["fast", "Flow", "fast"], [`label-${name}`, "Space", name], [`repo-${name}`, "Repo", name]].map(([id, group, name]) => ({ id, name, parent: { name: group }, team: { id: "home" } }));
        return { data: { issueLabels: { nodes } } };
      }
      return { data: { issue: linearIssue({ number: 12, title: "Fix a typo in the README" }) } };
    },
    200,
    key,
  );
  return () =>
    requests
      .map(({ init }) => JSON.parse(init.body as string) as { query: string; variables: Record<string, string> })
      .filter(({ query }) => query.startsWith("mutation"))
      .map(({ query, variables }) => [/(comment\w+|issue\w+)\(/.exec(query)![1]!, variables]);
}

/** The changes that are to the card's own issue, LAB-12, which are its question, and the others. Those that mark it as blocked are neither. */
const ownOrNot = (changes: Change[]) => {
  const asked = changes.filter(([name]) => name !== "issueRelationCreate");
  return [asked.filter(([, { issue }]) => issue === "id-12"), asked.filter(([, { issue }]) => issue !== "id-12")] as const;
};
/** The issues that LAB-12 was asked to be marked as blocked by, as `id-12 by id-21`. */
const blocksIn = (changes: Change[]) => changes.filter(([name]) => name === "issueRelationCreate").map(([, { issue, blocker }]) => `${issue} by ${blocker}`);

/** What gh prints for the open issues of acme/api, which are `open`. */
const ghOpenIssues = (open: Open[]) =>
  JSON.stringify({ data: { repository: { nameWithOwner: "acme/api", viewerPermission: "WRITE", issues: { nodes: open.map(({ number, text }) => ({ id: `id-${number}`, number, title: TIMER.title, url: ghLink(number), state: "OPEN", body: text, viewerDidAuthor: true })), pageInfo: { hasNextPage: false } } } } });
/** What it prints for the repo with its label Flow/fast. */
const GH_HOME = JSON.stringify({ data: { repository: { id: "home", nameWithOwner: "acme/api", viewerPermission: "WRITE", label: { id: "fast", name: "Flow/fast" } } } });
/** What it prints once it has made the issue `number`. */
const ghMade = (number: number, title: string) => JSON.stringify({ data: { createIssue: { issue: { id: `id-${number}`, number, title, url: ghLink(number), state: "OPEN" } } } });

/** A checkout of a repo whose hive.yaml on origin's default branch is `file`, or that has none when that is null. */
function repoWith(t: TestContext, file: string | null): string {
  const { checkout, commitToOrigin } = clonedRepo(t, { space: false });
  if (file !== null) commitToOrigin("hive.yaml", file);
  return checkout;
}

/** What the end of the hand-off says of a card that hive made an issue of, with `more` before how to start it. */
const madeShown = (head: string, title: string, name: string, link: string, more = "") => `${head}, ${title}:\nhive made it an issue: ${name} ${title}, ${link}\n${more}To start its card: hive run ${link}`;
const printedShown = (head: string, { title, text }: CaseCard) => `${head} to make, with the label Flow/fast:\n\n${title}\n\n${text}`;
const WHY = "\n\nhive couldn't put it in an issue, so make one of it yourself, or add it as a comment to the open issue for its case. ";
const NO_LABELS = "hive reads no labels of such an issue, so its card starts at the factory's first step.\n";

/** What the trackers were asked, as a row of PUT sets them up: the changes to the place of the issues, the question on LAB-12, and the issues that LAB-12 was to be marked as blocked by. */
interface Asked {
  changes: () => string[];
  question: () => string | undefined;
  blocks: () => string[];
}

/** What Linear was asked, as `trackerLinear` has it, with the changes to the place of the issues each as `shown` has it. */
const linearAsked = (changes: () => Change[], shown: (change: Change) => string): Asked => ({
  changes: () => ownOrNot(changes())[1].map(shown),
  question: () => ownOrNot(changes())[0][0]?.[1].text,
  blocks: () => blocksIn(changes()),
});

/** How the end of the pr step's hand-off says that Linear refused to mark LAB-12 as blocked by LAB-21 and LAB-22. */
const NOT_BLOCKED = new RegExp(["21", "22"].map((n) => `hive couldn't mark LAB-12 as blocked by LAB-${n}, so mark it yourself: ${linearLink(12)}\\. .*It is down\\..*`).join("\n"));

/**
 * Each row is a repo's hive.yaml, how the trackers stand, what the end of the pr
 * step's hand-off starts with for each of its two cards, TIMER and CLOCK, after
 * its own text, what the place of the issues was asked to change, how the run
 * stops, which issues LAB-12 was asked to be marked as blocked by, and what the
 * hand-off says after its cards, if anything. `tell` sets the trackers up. A card
 * whose cards are all in issues waits for them, and only one that isn't asks.
 */
const PUT: [what: string, file: string | null, tell: (t: TestContext) => Asked, shows: string[], changed: string[], stop: "end" | "gate", blocks: string[], after: RegExp | null][] = [
  [
    "a Linear team, where neither case has an open issue",
    "issues: LAB\n",
    (t) => linearAsked(trackerLinear(t), ([name, { title, labels }]) => `${name} ${title} ${labels}`),
    [madeShown("Card 1 of 2", TIMER.title, "LAB-21", linearLink(21)), madeShown("Card 2 of 2", CLOCK.title, "LAB-22", linearLink(22))],
    [`issueCreate ${TIMER.title} fast`, `issueCreate ${CLOCK.title} fast`],
    "end",
    ["id-12 by id-21", "id-12 by id-22"],
    null,
  ],
  [
    "a Linear team, where the timer's case has an open issue that hive made, with its spaces made otherwise",
    "issues: LAB\n",
    (t) => linearAsked(trackerLinear(t, [{ number: 7, text: `It timed out before.\n\n${fromOfCase("repo", "test/timer.test.ts  >  the timer ends")}` }]), ([name, { title, issue, text }]) => `${name} ${title ?? `${issue} ${text}`}`),
    [`Card 1 of 2, ${TIMER.title}:\nhive added it as a comment to the open issue for its case: LAB-7 ${TIMER.title}, ${linearLink(7)}\nTo start its card: hive run ${linearLink(7)}`, madeShown("Card 2 of 2", CLOCK.title, "LAB-21", linearLink(21))],
    [`commentCreate id-7 ${TIMER.text}`, `issueCreate ${CLOCK.title}`],
    "end",
    ["id-12 by id-7", "id-12 by id-21"],
    null,
  ],
  [
    "a Linear team, which refuses to mark the card's issue as blocked",
    "issues: LAB\n",
    (t) => linearAsked(trackerLinear(t, [], KEY, true), ([name, { title }]) => `${name} ${title}`),
    [madeShown("Card 1 of 2", TIMER.title, "LAB-21", linearLink(21)), madeShown("Card 2 of 2", CLOCK.title, "LAB-22", linearLink(22))],
    [`issueCreate ${TIMER.title}`, `issueCreate ${CLOCK.title}`],
    "end",
    ["id-12 by id-21", "id-12 by id-22"],
    NOT_BLOCKED,
  ],
  [
    "GitHub, where neither case has an open issue",
    "issues: github\n",
    (t) => {
      const gh = fakeGhIssues(t, [ghOpenIssues([]), GH_HOME, ghMade(21, TIMER.title), ghOpenIssues([]), GH_HOME, ghMade(22, CLOCK.title)]);
      const linear = linearAsked(trackerLinear(t), () => "");
      return { ...linear, changes: () => gh.calls().flatMap(({ args }) => (args.some((arg) => arg.includes("createIssue(")) ? [args.filter((arg) => /^(title|labels)=/.test(arg)).join(" ")] : [])) };
    },
    [madeShown("Card 1 of 2", TIMER.title, "#21", ghLink(21), NO_LABELS), madeShown("Card 2 of 2", CLOCK.title, "#22", ghLink(22), NO_LABELS)],
    [`title=${TIMER.title} labels=fast`, `title=${CLOCK.title} labels=fast`],
    "end",
    [],
    null,
  ],
  ["no issues", null, (t) => linearAsked(trackerLinear(t), ([name]) => name), [printedShown("Card 1 of 2", TIMER), printedShown("Card 2 of 2", CLOCK)], [], "gate", [], null],
  [
    "a Linear team, with no key for Linear",
    "issues: LAB\n",
    (t) => {
      const changes = trackerLinear(t, [], null);
      return { changes: () => changes().map(([name]) => name), question: () => undefined, blocks: () => blocksIn(changes()) };
    },
    [`${printedShown("Card 1 of 2", TIMER)}${WHY}`, `${printedShown("Card 2 of 2", CLOCK)}${WHY}`],
    [],
    "gate",
    [],
    null,
  ],
  [
    "GitHub, where gh fails",
    "issues: github\n",
    (t) => {
      const gh = fakeGhIssues(t, [new Error("It is down.")]);
      const linear = linearAsked(trackerLinear(t), () => "");
      return { ...linear, changes: () => gh.calls().filter(({ args }) => args.some((arg) => arg.includes("mutation"))).map(() => "a change") };
    },
    [`${printedShown("Card 1 of 2", TIMER)}${WHY}`, `${printedShown("Card 2 of 2", CLOCK)}${WHY}`],
    [],
    "gate",
    [],
    null,
  ],
];

for (const [what, file, tell, shows, changed, stop, blocks, after] of PUT) {
  test(`with ${what} in hive.yaml, the pr step's cards are put where it says, its hand-off says what became of them, and the card ${stop === "end" ? "waits for their issues" : "asks"}`, async (t) => {
    const checkout = repoWith(t, file);
    fakeClaude(t, [unexplained(TIMER, CLOCK)]);
    const asked = tell(t);
    const told: string[] = [];
    const run = { ...newRun(LINEAR_CARD, checkout), start: "pr" };

    assert.equal(await runCard(factory, run, { handoff: ({ text }) => told.push(text) }), stop);
    const kept = readRun(checkout)!.handoffs.at(-1)!;
    const [own, ...cards] = kept.text.split(/\n\n(?=Card \d of 2)/);
    assert.equal(own, OWN);
    assert.equal(cards.length, 2, kept.text);
    for (const [i, shown] of shows.entries()) assert.ok(cards[i]!.startsWith(shown), `card ${i + 1}:\n${cards[i]}\n\nis to start with:\n${shown}`);
    assert.ok(kept.cards!.every(({ put }) => put !== undefined), "each card is noted as seen to");
    assert.equal(told.length, 1);
    assert.ok(kept.text.startsWith(told[0]!), "the hand-off is told as it is kept, with what came of it after");
    const added = kept.text.slice(told[0]!.length);
    if (after === null) assert.equal(added, "");
    else assert.match(added, new RegExp(`^\\n\\n${after.source}$`));
    assert.deepEqual(asked.changes(), changed);
    assert.deepEqual(asked.blocks(), blocks);
    const question = asked.question();
    if (stop === "end") assert.equal(question, undefined, "a card that waits for its issues asks nothing");
    else if (question !== undefined) assert.ok(question.startsWith(`${kept.text}\n\n`), `the question has what the hand-off says of the cards:\n${question}`);
  });
}

test("the issue that hive makes of a pr step's card has the card's text, and ends with the line for its case and repo", async (t) => {
  const checkout = repoWith(t, "issues: LAB\n");
  fakeClaude(t, [unexplained(TIMER)]);
  const changes = trackerLinear(t);
  await runCard(factory, { ...newRun(LINEAR_CARD, checkout), start: "pr" });
  const made = changes().filter(([name]) => name === "issueCreate");
  assert.deepEqual(made.map(([, { title, text }]) => [title, text]), [[TIMER.title, `${TIMER.text}\n\n${fromOfCase(path.basename(checkout), TIMER.case)}`]]);
});

/** A run of the tests that a step makes: its exit code, what their report says, the areas it ran when not all, and whether the checkout's code changed just before it. */
interface Ran {
  code: number;
  report?: string;
  areas?: string[];
  edit?: true;
}

const FAILED_A = "passed one\nfailed a test\n  test/a.test.ts:12:3\n  it broke\n";
const FAILED_AB = `${FAILED_A}failed b test\n  test/b.test.ts:4\n  it timed out\n`;
/** What the report of a run says in which the test of each of `letters` failed, as FAILED_AB does for a and b. */
const failedOf = (...letters: string[]) => letters.map((letter) => `failed ${letter} test\n  test/${letter}.test.ts:4\n  it timed out\n`).join("");
const PASS: Ran = { code: 0 };
const MADE_OF_MANY = "issueCreate Find why 4 tests failed at once and then passed on the same code";
const SAID_OF_MANY = new RegExp(`^The tests failed on this same code in an earlier run, with 4 failed cases, so hive made one issue for the run: LAB-21 Find why 4 tests failed at once and then passed on the same code, ${linearLink(21)}$`);
const made =(letter: string) => `issueCreate Fix the flaky test: ${letter} test`;
const MADE = (number: number) => new RegExp(`is flaky, and hive made it an issue: LAB-${number} .*, ${linearLink(number)}$`);

/**
 * Each row is a repo's hive.yaml, the open issues of Linear's team LAB, its key,
 * the runs of the tests of a card's build step, after each of which the step's
 * flaky tests are filed, what LAB was asked to change, and each line said on stderr.
 */
const FLAKY: [what: string, file: string | null, open: Open[], key: string | null, runs: Ran[], changed: string[], said: RegExp[]][] = [
  ["a failed run, and a pass on the same code, and another", "issues: LAB\n", [], KEY, [{ code: 1, report: FAILED_A }, PASS, PASS], [made("a")], [MADE(21)]],
  ["a failed run of two tests, and a pass", "issues: LAB\n", [], KEY, [{ code: 1, report: FAILED_AB }, PASS], [made("a"), made("b")], [MADE(21), MADE(22)]],
  ["two failed runs before one pass, with a test that failed in both", "issues: LAB\n", [], KEY, [{ code: 1, report: FAILED_A }, { code: 1, report: FAILED_AB }, PASS], [made("a"), made("b")], [MADE(21), MADE(22)]],
  ["a failed run of three tests, and a pass", "issues: LAB\n", [], KEY, [{ code: 1, report: failedOf("a", "b", "c") }, PASS], [made("a"), made("b"), made("c")], [MADE(21), MADE(22), MADE(23)]],
  ["two failed runs of the same three tests before one pass", "issues: LAB\n", [], KEY, [{ code: 1, report: failedOf("a", "b", "c") }, { code: 1, report: failedOf("a", "b", "c") }, PASS], [made("a"), made("b"), made("c")], [MADE(21), MADE(22), MADE(23)]],
  ["a failed run of four tests, and a pass", "issues: LAB\n", [], KEY, [{ code: 1, report: failedOf("a", "b", "c", "d") }, PASS], [MADE_OF_MANY], [SAID_OF_MANY]],
  ["two failed runs of two other tests each before one pass", "issues: LAB\n", [], KEY, [{ code: 1, report: failedOf("a", "b") }, { code: 1, report: failedOf("c", "d") }, PASS], [MADE_OF_MANY], [/^The tests failed on this same code in 2 earlier runs, with 4 failed cases between them, so hive made one issue for the runs: LAB-21 /]],
  [
    "a failed run of four tests and a pass, where one test has an open issue that hive made",
    "issues: LAB\n",
    [{ number: 7, text: `It failed before.\n\n${fromOfCase("repo", "test/a.test.ts > a test")}` }],
    KEY,
    [{ code: 1, report: failedOf("a", "b", "c", "d") }, PASS],
    [MADE_OF_MANY],
    [SAID_OF_MANY],
  ],
  [
    "a failed run and a pass, where the test has an open issue that hive made, with its case's spaces made otherwise",
    "issues: LAB\n",
    [{ number: 7, text: `It failed before.\n\n${fromOfCase("repo", "test/a.test.ts  >  a test")}` }],
    KEY,
    [{ code: 1, report: FAILED_A }, PASS],
    ["commentCreate id-7"],
    [new RegExp(`is flaky, and hive added it as a comment to the open issue for its case: LAB-7 .*, ${linearLink(7)}$`)],
  ],
  [
    "a failed run of a test whose name has control characters, and a pass",
    "issues: LAB\n",
    [],
    KEY,
    [{ code: 1, report: "failed an \x1b[2J\x07 test\n  test/a.test.ts:12:3\n" }, PASS],
    ["issueCreate Fix the flaky test: an \x1b[2J\x07 test"],
    [/^The tests failed on this same code in an earlier run, so test\/a\.test\.ts > an ␛\[2J␇ test is flaky, and hive made it an issue: LAB-21 /],
  ],
  ["no issues", null, [], KEY, [{ code: 1, report: FAILED_A }, PASS], [], []],
  ["a failed run that named no test, and a pass", "issues: LAB\n", [], KEY, [{ code: 1, report: "passed one\n" }, PASS], [], []],
  ["a failed run of some areas, and a pass of all", "issues: LAB\n", [], KEY, [{ code: 1, report: FAILED_A, areas: ["card"] }, PASS], [], []],
  ["a failed run, and a pass of some areas", "issues: LAB\n", [], KEY, [{ code: 1, report: FAILED_A }, { code: 0, areas: ["card"] }], [], []],
  ["a failed run, and a pass on other code", "issues: LAB\n", [], KEY, [{ code: 1, report: FAILED_A }, { code: 0, edit: true }], [], []],
  ["a pass, and a failed run after it", "issues: LAB\n", [], KEY, [PASS, { code: 1, report: FAILED_A }], [], []],
  ["a failed run of two tests and a pass, with no key for Linear", "issues: LAB\n", [], null, [{ code: 1, report: FAILED_AB }, PASS], [], [/^hive couldn't file the tests that failed on this same code in an earlier run as cards: .+/]],
];

for (const [what, file, open, key, runs, changed, said] of FLAKY) {
  test(`with ${what}, the tests of a flaky run of a card's tests are filed where hive.yaml says, once each or as one issue when they are more than 3, and filing never throws`, async (t) => {
    const checkout = repoWith(t, file);
    const changes = trackerLinear(t, open, key);
    const run = newRun(LINEAR_CARD, checkout);
    const errors = t.mock.method(console, "error", () => {});
    for (const [i, { code, report, areas, edit }] of runs.entries()) {
      if (edit) writeFileSync(path.join(checkout, `code-${i}.txt`), "Changed\n");
      await logTests(checkout, run, "build", async () => ({ code, stopped: false, seconds: 1, tests: 1, ...(report === undefined ? {} : { report }) }), areas);
      await fileFlaky(checkout, run);
    }
    assert.deepEqual(ownOrNot(changes())[1].map(([name, { title, issue }]) => `${name} ${title ?? issue}`), changed);
    const lines = errors.mock.calls.map(({ arguments: [line] }) => String(line));
    assert.equal(lines.length, said.length, lines.join("\n"));
    for (const [i, line] of lines.entries()) assert.match(line, said[i]!);
  });
}

/** Puts the repo in a space with another link that leads to itself, so that the space's links can't be read. */
function unreadSpace(t: TestContext, checkout: string): void {
  symlinkSync("loop", path.join(inSpace(t, checkout), "repos/loop"));
}
/** The open issue that hive made for the test that FAILED_A has. */
const OPEN_A: Open[] = [{ number: 7, text: `It failed before.\n\n${fromOfCase("repo", "test/a.test.ts > a test")}` }];
const UNLABELLED = /^LAB-21 has no Space\/ or Repo\/ label, so no watch starts it from Todo until you give it those that it needs\. hive couldn't tell which space this repo is in: ELOOP: .*\/acme\/repos\/loop'$/;
const COMMENTED = /is flaky, and hive added it as a comment to the open issue for its case: LAB-7 /;

/** Each row is the spaces that a card's repo is put in, the open issues of LAB, and the one change that LAB is asked for once a test of the card is flaky, with the ids of the labels that it gives, if any, each line said on stderr, and what the report of the failed run says, when that isn't FAILED_A. `link` is the name of the repo's link in its space. */
const FLAKY_SPACED: [what: string, put: (t: TestContext, checkout: string) => void, open: Open[], changed: (link: string) => [name: string, labels: string[] | undefined], said: RegExp[], report?: string][] = [
  ["a space of one repo", (t, checkout) => void inSpace(t, checkout), [], () => ["issueCreate", ["fast", "label-acme"]], [MADE(21)]],
  ["a space of two repos", (t, checkout) => void linkSecondRepo(t, inSpace(t, checkout), checkout), [], (link) => ["issueCreate", ["fast", "label-acme", `repo-${link}`]], [MADE(21)]],
  ["no space", () => {}, [], () => ["issueCreate", ["fast"]], [MADE(21)]],
  ["two spaces", (t, checkout) => ["acme", "other"].forEach((name) => inSpace(t, checkout, { name })), [], () => ["issueCreate", ["fast"]], [MADE(21)]],
  [
    "a space whose links can't be read",
    unreadSpace,
    [],
    () => ["issueCreate", ["fast"]],
    [MADE(21), UNLABELLED],
  ],
  ["a space whose links can't be read, where four tests failed", unreadSpace, [], () => ["issueCreate", ["fast"]], [SAID_OF_MANY, UNLABELLED], failedOf("a", "b", "c", "d")],
  ["a space of one repo, where four tests failed", (t, checkout) => void inSpace(t, checkout), [], () => ["issueCreate", ["fast", "label-acme"]], [SAID_OF_MANY], failedOf("a", "b", "c", "d")],
  ["a space of one repo, where the test has an open issue that hive made", (t, checkout) => void inSpace(t, checkout), OPEN_A, () => ["commentCreate", undefined], [COMMENTED]],
  ["a space whose links can't be read, where the test has an open issue that hive made", unreadSpace, OPEN_A, () => ["commentCreate", undefined], [COMMENTED]],
];

for (const [what, put, open, changed, said, report = FAILED_A] of FLAKY_SPACED) {
  test(`with the repo in ${what}, only a new issue of a flaky test gets the labels that the repo's watch starts it by, where hive can tell them`, async (t) => {
    const checkout = repoWith(t, "issues: LAB\n");
    put(t, checkout);
    const changes = trackerLinear(t, open);
    const run = newRun(LINEAR_CARD, checkout);
    const errors = t.mock.method(console, "error", () => {});
    for (const code of [1, 0]) await logTests(checkout, run, "build", async () => ({ code, stopped: false, seconds: 1, tests: 1, report }));
    await fileFlaky(checkout, run);
    assert.deepEqual(changes().map(([name, { labels }]) => [name, labels]), [changed(path.basename(path.dirname(checkout)))]);
    const lines = errors.mock.calls.map(({ arguments: [line] }) => String(line));
    assert.equal(lines.length, said.length, lines.join("\n"));
    for (const [i, line] of lines.entries()) assert.match(line, said[i]!);
  });
}

test("a flaky test's new issue on GitHub, which has no such labels, is made with no word of them when the space's links can't be read", async (t) => {
  const checkout = repoWith(t, "issues: github\n");
  unreadSpace(t, checkout);
  fakeGhIssues(t, [ghOpenIssues([]), GH_HOME, ghMade(21, "Fix the flaky test: a test")]);
  const run = newRun(LINEAR_CARD, checkout);
  const errors = t.mock.method(console, "error", () => {});
  for (const code of [1, 0]) await logTests(checkout, run, "build", async () => ({ code, stopped: false, seconds: 1, tests: 1, report: FAILED_A }));
  await fileFlaky(checkout, run);
  const lines = errors.mock.calls.map(({ arguments: [line] }) => String(line));
  assert.equal(lines.length, 1, lines.join("\n"));
  assert.ok(lines[0]!.endsWith(`hive made it an issue: #21 Fix the flaky test: a test, ${ghLink(21)}`), lines[0]);
});

/** What the tests below give of a line of the log for a run of all the tests. The rest is the same for each, also the code that it ran on, unless the line has a `tree` or a `commit` of its own. */
type RanLine = Pick<Entry, "step" | "event"> & Partial<Pick<Entry, "seconds" | "waited" | "turn" | "failedTests" | "uncommitted" | "tree" | "commit">>;
const COMMIT = "1895e6191c2f35ee86f96823770ed2261b6c9eb9";
const LATER_COMMIT = "5fda31da0c2f35ee86f96823770ed2261b6c9eb9";

/** Writes `lines` to the log of `checkout` as runs of `run`, one after another. */
function logRuns(checkout: string, run: Run, lines: RanLine[]): void {
  for (const line of lines) appendLine(logOf(checkout), { time: "2026-01-01T00:00:00.000Z", card: path.basename(checkout), run: run.started, commit: COMMIT, tree: "c0de", on: "johns-mac-mini", seconds: 1, ...line });
}

const A_TEST = [{ name: "a test", file: "test/a.test.ts" }];
/** Each row is the lines of the log for a card's runs of all the tests, of which the first failed and the last passed on the same code, and what the issue says of the commit. */
const OF_ONE: [what: string, lines: RanLine[], commit: string][] = [
  ["passed next", [{ step: "build/tests", event: "failed", failedTests: A_TEST }, { step: "build/tests", event: "passed" }], `It ran on the commit ${COMMIT}.`],
  [
    "passed in another step, once it was committed and other code had run in between",
    [
      { step: "build/tests", event: "failed", failedTests: A_TEST, uncommitted: true },
      { step: "build/tests", event: "passed", tree: "0dd" },
      { step: "review/tests", event: "passed", commit: LATER_COMMIT },
    ],
    `It ran on the commit ${COMMIT}, with changes that weren't committed yet.`,
  ],
];

for (const [what, lines, commit] of OF_ONE) {
  test(`the issue that hive makes of a flaky test whose code ${what} names its case, the card, the step and the commit that it failed in, and that a later run passed, with the line for its case, and no folder or machine`, async (t) => {
    const checkout = repoWith(t, "issues: LAB\n");
    const changes = trackerLinear(t);
    const run = newRun(LINEAR_CARD, checkout);
    t.mock.method(console, "error", () => {});
    logRuns(checkout, run, lines);
    await fileFlaky(checkout, run);
    const [[, { title, text, labels }]] = changes().filter(([name]) => name === "issueCreate") as [Change];
    assert.equal(title, "Fix the flaky test: a test");
    assert.equal(String(labels), "fast");
    assert.equal(
      text,
      [
        "A run of all the tests failed in the build step of the card LAB-12, and a later run of all of them passed on the same code.",
        "The case:\n\n```\ntest/a.test.ts > a test\n```",
        commit,
        "Since the same code passed in a later run, the card's change doesn't explain the failure.",
        fromOfCase("repo", "test/a.test.ts > a test"),
      ].join("\n\n"),
    );
    for (const private_ of [path.dirname(checkout), "johns-mac-mini", userInfo().username]) assert.ok(!text!.includes(private_), `it doesn't have ${private_}`);
  });
}

/** The failed tests with the numbers from `first` to `last`, as a line of the log has them, and the case of each. */
const numbered = (first: number, last: number) => Array.from({ length: last - first + 1 }, (_, i) => ({ name: `test ${first + i}`, file: "test/a.test.ts" }));
const casesOf = (first: number, last: number) => numbered(first, last).map(({ name, file }) => `${file} > ${name}`).join("\n");
const TOOK = "How long each run took, without its wait for a machine, or for its turn when it had no dispatcher. The wait of a run in shards is the shortest wait of a shard:";

/** Each row is a card, the lines of the log for its runs of all the tests, and the title and the text of the one issue that hive makes of them. */
const OF_MANY: [what: string, card: string, lines: RanLine[], title: string, text: string[]][] = [
  [
    "two failed runs with 103 cases between them, one with no dispatcher that waited for its turn, and a pass in another step",
    LINEAR_CARD,
    [
      { step: "build/tests", event: "failed", seconds: 2733, turn: 400, failedTests: numbered(1, 60) },
      { step: "build/tests", event: "failed", seconds: 340, waited: 40, failedTests: numbered(50, 103) },
      { step: "review/tests", event: "passed", seconds: 281, waited: 12, uncommitted: true },
    ],
    "Find why 103 tests failed at once and then passed on the same code",
    [
      "2 runs of all the tests of the card LAB-12 failed, and a later run of all of them passed on the same code. So the card's change doesn't explain the failures, which may have one cause.",
      `The 103 different cases that failed:\n\n\`\`\`\n${casesOf(1, 100)}\n\`\`\``,
      "And 3 more.",
      `The run that passed was on the commit ${COMMIT}, with changes that weren't committed yet.`,
      TOOK,
      "- Failed run 1, in the build step: 2333 seconds, with no dispatcher\n- Failed run 2, in the build step: 300 seconds, through the dispatcher\n- The run that passed, in the review step: 269 seconds",
    ],
  ],
  [
    "a failed run with 100 cases, and a pass, of a card that came from no issue",
    "Fix a typo",
    [
      { step: "build/tests", event: "failed", seconds: 9, waited: 0, failedTests: numbered(1, 100) },
      { step: "build/tests", event: "passed", seconds: 1 },
    ],
    "Find why 100 tests failed at once and then passed on the same code",
    [
      "A run of all the tests of a card failed, and a later run of all of them passed on the same code. So the card's change doesn't explain the failures, which may have one cause.",
      `The 100 different cases that failed:\n\n\`\`\`\n${casesOf(1, 100)}\n\`\`\``,
      `The run that passed was on the commit ${COMMIT}.`,
      TOOK,
      "- Failed run 1, in the build step: 9 seconds, through the dispatcher\n- The run that passed, in the build step: 1 second",
    ],
  ],
  [
    "a failed run that names no case, one with 4 cases, and a pass",
    LINEAR_CARD,
    [
      { step: "build/tests", event: "failed", seconds: 75, waited: 5 },
      { step: "build/tests", event: "failed", seconds: 80, failedTests: numbered(1, 4) },
      { step: "build/tests", event: "passed", seconds: 60 },
    ],
    "Find why 4 tests failed at once and then passed on the same code",
    [
      "2 runs of all the tests of the card LAB-12 failed, and a later run of all of them passed on the same code. So the card's change doesn't explain the failures, which may have one cause.",
      `The 4 different cases that failed:\n\n\`\`\`\n${casesOf(1, 4)}\n\`\`\``,
      `The run that passed was on the commit ${COMMIT}.`,
      TOOK,
      "- Failed run 1, in the build step: 70 seconds, through the dispatcher, and hive's log doesn't say which tests failed in it\n- Failed run 2, in the build step: 80 seconds, with no dispatcher\n- The run that passed, in the build step: 60 seconds",
    ],
  ],
  [
    "a failed run with 4 cases, one of other code that failed 5 others, and a pass on the code of the first",
    LINEAR_CARD,
    [
      { step: "build/tests", event: "failed", seconds: 90, failedTests: numbered(1, 4) },
      { step: "build/tests", event: "failed", seconds: 70, failedTests: numbered(5, 9), tree: "0dd" },
      { step: "build/tests", event: "passed", seconds: 50 },
    ],
    "Find why 4 tests failed at once and then passed on the same code",
    [
      "A run of all the tests of the card LAB-12 failed, and a later run of all of them passed on the same code. So the card's change doesn't explain the failures, which may have one cause.",
      `The 4 different cases that failed:\n\n\`\`\`\n${casesOf(1, 4)}\n\`\`\``,
      `The run that passed was on the commit ${COMMIT}.`,
      TOOK,
      "- Failed run 1, in the build step: 90 seconds, with no dispatcher\n- The run that passed, in the build step: 50 seconds",
    ],
  ],
];

for (const [what, card, lines, title, text] of OF_MANY) {
  test(`with ${what}, the one issue names the card, the cases up to 100, the commit, and the step and the time of each run, and no folder or machine`, async (t) => {
    const checkout = repoWith(t, "issues: LAB\n");
    const changes = trackerLinear(t);
    const run = newRun(card, checkout);
    t.mock.method(console, "error", () => {});
    logRuns(checkout, run, lines);
    await fileFlaky(checkout, run);
    const [[, issue], ...more] = changes() as [Change, ...Change[]];
    assert.equal(more.length, 0);
    assert.equal(issue.title, title);
    assert.equal(issue.text, [...text, "Made by hive for a run that failed many tests, in the repo repo."].join("\n\n"));
    for (const private_ of [path.dirname(checkout), "johns-mac-mini", userInfo().username]) assert.ok(!issue.text!.includes(private_), `it doesn't have ${private_}`);
  });
}

test("while the one issue for a run that failed many tests is open, that of another card of the repo with other tests is a comment on it", async (t) => {
  const checkout = repoWith(t, "issues: LAB\n");
  const changes = trackerLinear(t);
  const errors = t.mock.method(console, "error", () => {});
  const other = makeWorktree(checkout, "Another card").folder;
  for (const [folder, letters] of [[checkout, ["a", "b", "c", "d"]], [other, ["e", "f", "g", "h", "i"]]] as const) {
    const run = newRun(LINEAR_CARD, folder);
    for (const code of [1, 0]) await logTests(folder, run, "build", async () => ({ code, stopped: false, seconds: 1, tests: 1, report: failedOf(...letters) }));
    await fileFlaky(folder, run);
  }
  assert.deepEqual(changes().map(([name, { title, issue }]) => `${name} ${title ?? issue}`), [MADE_OF_MANY, "commentCreate id-21"]);
  const { text } = changes()[1]![1];
  assert.match(text!, /^A run of all the tests of the card LAB-12 failed, .*\n\nThe 5 different cases that failed:\n\n```\ntest\/e\.test\.ts > e test\n(.+\n){4}```\n\n/);
  assert.match(text!, /\n- The run that passed, in the build step: \d+ seconds?$/, "it ends with the runs, and not with hive's own line");
  const lines = errors.mock.calls.map(({ arguments: [line] }) => String(line));
  assert.equal(lines.length, 2, lines.join("\n"));
  assert.match(lines[0]!, SAID_OF_MANY);
  assert.match(lines[1]!, new RegExp(`^The tests failed on this same code in an earlier run, with 5 failed cases, so hive added it as a comment to the open issue for such runs: LAB-21 .+, ${linearLink(21)}$`));
});

/** Each row is what came between two runs of the pr step that both give a card for the timer's case, and whether the second is added to its issue as a comment. */
const AGAIN: [what: string, between: (run: Run) => void, comments: boolean][] = [
  ["the human answered", (run) => answerGate(factory, run, "Leave the pull request open."), false],
  [
    "the human answered, and the watch saw a check fail again",
    (run) => {
      answerGate(factory, run, "Leave the pull request open.");
      run.handoffs.at(-1)!.note = { problem: "check", commit: "c2", text: "The check failed again." };
      saveRun(run);
    },
    true,
  ],
];

for (const [what, between, comments] of AGAIN) {
  test(`when ${what}, the pr step's card for a case that the run put in an issue already ${comments ? "is added to that issue" : "adds nothing to it"}, and its card isn't started again`, async (t) => {
    const checkout = repoWith(t, "issues: LAB\n");
    fakeClaude(t, [unexplained(TIMER), unexplained({ ...TIMER, text: "It timed out on CI again.", case: ` ${TIMER.case.replace(" > ", "  >  ")}` })]);
    const changes = trackerLinear(t);
    const { calls, startCard } = starter({ started: "fast" });
    const run = { ...newRun(LINEAR_CARD, checkout), start: "pr" };
    assert.equal(await runCard(factory, run, { startCard }), "end", "the card waits for the issue");
    run.handoffs.at(-1)!.waited = { closed: [] }; // As the watch notes once the issue is closed, so that the card asks.
    between(run);
    assert.equal(await runCard(factory, run, { startCard }), "end", "the card waits for the issue again");
    assert.deepEqual(calls, ["LAB-21 Flow/fast"], "only the issue that was made has its card started");

    const toIssues = ownOrNot(changes())[1];
    assert.deepEqual(toIssues.map(([name, { title, issue }]) => `${name} ${title ?? issue}`), [`issueCreate ${TIMER.title}`, ...(comments ? ["commentCreate id-21"] : [])]);
    const last = readRun(checkout)!.handoffs.at(-1)!;
    assert.equal(run.handoffs.length, 2);
    assert.match(last.text, comments ? /hive added it as a comment to the open issue for its case: LAB-21 / : /This run put the same case in an issue already, and nothing new failed since, so hive added nothing to it: LAB-21 /);
    assert.ok(last.text.endsWith(`To start its card: hive run ${linearLink(21)}`), last.text);
  });
}

/** Each row is a hand-off's text, given its cards as hive shows them: the cards at its end, or before the line that an older hive ended a reviewer's with, for where the app was on the tailnet, which stays last. Or a text that doesn't have them so, which stays as it is. */
const WITH_CARDS: [what: string, text: (cards: string) => string][] = [
  ["", (cards) => `${OWN}${cards}`],
  [", with an older hive's line of where the app is last,", (cards) => `${OWN}${cards}\n\nRunning on the tailnet: web at http://[::1]:56009`],
  [", which its text doesn't have as this hive shows them,", () => `${OWN}\n\nTwo cards, shown some other way.`],
];

for (const [what, textWith] of WITH_CARDS) {
  test(`a hive that was stopped before it had put all of a hand-off's cards${what} in issues puts the rest before it waits for them, and none again`, async (t) => {
    const checkout = repoWith(t, "issues: LAB\n");
    const changes = trackerLinear(t);
    const issue = { id: "id-7", name: "LAB-7", title: TIMER.title, link: linearLink(7) };
    const cards: CaseCard[] = [{ ...TIMER, put: { issue, how: "made", labelled: true, readsLabels: true } }, { ...CLOCK }];
    const text = textWith(cardsShown(cards, "Flow/fast"));
    const run: Run = { ...newRun(LINEAR_CARD, checkout), start: "pr", handoffs: [{ step: "pr", text, next: null, needsHuman: true, cards, session: "main", answers: [] }] };
    saveRun(run);

    assert.equal(await runCard(factory, run), "end");
    const [question, others] = ownOrNot(changes());
    assert.deepEqual(others.map(([name, { title }]) => `${name} ${title}`), [`issueCreate ${CLOCK.title}`], "the card that was put already isn't");
    assert.deepEqual(question, [], "nothing is asked");
    assert.deepEqual(blocksIn(changes()), ["id-12 by id-7", "id-12 by id-21"], "the card's issue is blocked by both, once both are put");
    const kept = readRun(checkout)!.handoffs.at(-1)!;
    assert.equal(kept.text, textWith(`\n\n${madeShown("Card 1 of 2", TIMER.title, "LAB-7", linearLink(7))}\n\n${madeShown("Card 2 of 2", CLOCK.title, "LAB-21", linearLink(21))}`));
  });
}

/** Starts no card, but notes each issue whose card it is asked to start, with the label, and gives back `answer`. With `questions`, each note ends with how many questions there were by then. */
function starter(answer: CardStart, questions?: () => number): { calls: string[]; startCard: StartCard } {
  const calls: string[] = [];
  const startCard: StartCard = async ({ issue }, label) => {
    calls.push(`${issue.name} ${label}${questions === undefined ? "" : ` ${questions()}`}`);
    return answer;
  };
  return { calls, startCard };
}

/** How the end of the hand-off starts for the card of the timer, once hive made LAB-21 of it. */
const MADE_21 = `The card, ${TIMER.title}:\nhive made it an issue: LAB-21 ${TIMER.title}, ${linearLink(21)}\n`;

/**
 * Each row is a repo's hive.yaml, the open issues of the team LAB and whether
 * there is a key for Linear, what the start of the card of an issue that hive
 * makes gives back, whether the start is asked for, and what the end of the pr
 * step's hand-off has then.
 */
const STARTS: [what: string, file: string | null, open: Open[], key: string | null, answer: CardStart, starts: boolean, shows: string][] = [
  ["the issue's card starts", "issues: LAB\n", [], KEY, { started: "fast" }, true, `${MADE_21}Its card has started at fast, in a hive of its own.`],
  ["something else started the issue's card first", "issues: LAB\n", [], KEY, { elsewhere: true }, true, `${MADE_21}Something else, such as hive watch, has started its card already, so hive leaves it to that.`],
  ["the issue's card can't be started", "issues: LAB\n", [], KEY, { why: "Linear is\ndown." }, true, `${MADE_21}hive couldn't start its card. Linear is down.\nTo start it: hive run ${linearLink(21)}`],
  [
    "the issue's card got its worktree, but can't run there",
    "issues: LAB\n",
    [],
    KEY,
    { why: "It can't go on.", folder: "/repo-worktrees/lab-21-fix-the-timer-test" },
    true,
    `${MADE_21}Its card has its worktree, but hive couldn't run it there. It can't go on.\nOnce that is put right, go on with it:\n  cd "/repo-worktrees/lab-21-fix-the-timer-test"\n  hive resume`,
  ],
  [
    "the card is added as a comment to the open issue for its case",
    "issues: LAB\n",
    [{ number: 7, text: `It timed out before.\n\n${fromOfCase("repo", TIMER.case)}` }],
    KEY,
    { started: "fast" },
    false,
    `The card, ${TIMER.title}:\nhive added it as a comment to the open issue for its case: LAB-7 ${TIMER.title}, ${linearLink(7)}\nTo start its card: hive run ${linearLink(7)}`,
  ],
  ["the repo names no place for issues", null, [], KEY, { started: "fast" }, false, printedShown("The card", TIMER)],
  ["the card can't be put in an issue", "issues: LAB\n", [], null, { started: "fast" }, false, `${printedShown("The card", TIMER)}${WHY}`],
];

for (const [what, file, open, key, answer, starts, shows] of STARTS) {
  // Only a card that is in an issue is waited for. One that isn't is the human's to make, so the card asks.
  const waits = file !== null && key !== null;
  test(`when ${what}, the pr step's hand-off says so${waits ? "" : ", and so does its question"}, and the card ${waits ? "waits for the issue" : "asks the human"}`, async (t) => {
    const checkout = repoWith(t, file);
    fakeClaude(t, [unexplained(TIMER)]);
    const changes = trackerLinear(t, open, key);
    const question = () => ownOrNot(changes())[0][0]?.[1].text;
    const { calls, startCard } = starter(answer, () => ownOrNot(changes())[0].length);

    assert.equal(await runCard(factory, { ...newRun(LINEAR_CARD, checkout), start: "pr" }, { startCard }), waits ? "end" : "gate");
    assert.deepEqual(calls, starts ? ["LAB-21 Flow/fast 0"] : [], "the start comes before any question, and only for an issue that hive made");
    const kept = readRun(checkout)!.handoffs.at(-1)!;
    assert.ok(kept.text.startsWith(`${OWN}\n\n${shows}`), `${kept.text}\n\nis to start with:\n${OWN}\n\n${shows}`);
    if (starts) assert.ok(kept.text.endsWith(shows), kept.text);
    if (waits) assert.equal(question(), undefined);
    else if (key !== null) assert.ok(question()?.startsWith(`${kept.text}\n\n`), `the question has what the hand-off says:\n${question()}`);
  });
}

test("a hive that was stopped before it had started the card of an issue that it made starts it before it waits for the issues, and none whose start was tried", async (t) => {
  const checkout = repoWith(t, "issues: LAB\n");
  const changes = trackerLinear(t);
  const { calls, startCard } = starter({ started: "fast" }, () => ownOrNot(changes())[0].length);
  const issueOf = (number: number, title: string) => ({ id: `id-${number}`, name: `LAB-${number}`, title, link: linearLink(number) });
  const cards: CaseCard[] = [
    { ...TIMER, put: { issue: issueOf(7, TIMER.title), how: "made", labelled: true, readsLabels: true } },
    { ...CLOCK, put: { issue: issueOf(8, CLOCK.title), how: "made", labelled: true, readsLabels: true, start: { elsewhere: true } } },
  ];
  const text = `${OWN}${cardsShown(cards, "Flow/fast")}`;
  const run: Run = { ...newRun(LINEAR_CARD, checkout), start: "pr", handoffs: [{ step: "pr", text, next: null, needsHuman: true, cards, session: "main", answers: [] }] };
  saveRun(run);

  assert.equal(await runCard(factory, run, { startCard }), "end");
  assert.deepEqual(calls, ["LAB-7 Flow/fast 0"]);
  assert.deepEqual(ownOrNot(changes())[1], [], "nothing is put in an issue again");
  const kept = readRun(checkout)!.handoffs.at(-1)!;
  assert.match(kept.text, new RegExp(`LAB-7 ${TIMER.title}, \\S+\nIts card has started at fast, in a hive of its own\\.\n\nCard 2 of 2`));
  assert.ok(kept.text.endsWith("Something else, such as hive watch, has started its card already, so hive leaves it to that."), kept.text);
});
