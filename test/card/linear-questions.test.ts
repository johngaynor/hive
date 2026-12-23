// Starts hive: answer
import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { settleQuestion } from "../../src/card/card.ts";
import { readFactory } from "../../src/factory/factory.ts";
import type { Factory } from "../../src/factory/factory.ts";
import { answerGate, runCard } from "../../src/card/run.ts";
import { readRun, saveRun } from "../../src/card/run-file.ts";
import type { Run } from "../../src/card/run-types.ts";
import { makeWorktree } from "../../src/git/worktree.ts";
import { KEY, STATES, answered, clonedRepo, fakeClaude, fakeLinear, linearInTurn, linearIssue, newRun } from "../fake-claude.ts";
import { FACTORY, asks, hive } from "../fake-cli.ts";
import "../leftovers.ts";

const factory = readFactory(FACTORY);
const gate = { name: "approval", prompt: "Approve the plan, or say what to change.", outputs: "Approved." };
const gated: Factory = { ...factory, steps: { ...factory.steps, plan: { ...factory.steps.plan!, gates: [gate] } } };

const ISSUE = { number: 12, title: "Keep the filters" };
const CARD = "LAB-12 Keep the filters\n\nLink: https://linear.app/acme/issue/LAB-12\n\nKeep them.";
const MARK = "Asked by hive for LAB-12, at its plan step. Reply in this thread to answer. Only a reply by the owner of hive's Linear key counts.";
/** The team's Needs Human, written in another case, and before its In Progress, so that it is found by its name alone. */
const NEEDS_HUMAN = { id: "needs", name: " needs HUMAN", position: 0.5 };
const WITH_NEEDS_HUMAN = [NEEDS_HUMAN, ...STATES.started!];

/** What Linear answers, as a team whose started statuses are `started`. The requests that `fails` finds get an error. Each comment gets the next id. */
function questionLinear(t: TestContext, started = WITH_NEEDS_HUMAN, fails?: RegExp): () => { query: string; variables: Record<string, string> }[] {
  let comments = 0;
  const requests = fakeLinear(t, (query: string, variables: Record<string, string>) => {
    if (fails?.test(query)) return { errors: [{ message: `It is refused for ${KEY}.` }] };
    if (query.includes("commentCreate")) return { data: { commentCreate: { success: true, comment: { id: `comment-${++comments}` } } } };
    if (query.includes("commentResolve")) return { data: { commentResolve: { success: true } } };
    if (query.includes("issueUpdate")) return { data: { issueUpdate: { success: true } } };
    if (/team\(/.test(query)) return { data: { team: { states: { nodes: variables.type === "started" ? started : STATES[variables.type!] } } } };
    return { data: { issue: linearIssue(ISSUE) } };
  });
  return () => requests.map(({ init }) => JSON.parse(init.body as string) as { query: string; variables: Record<string, string> });
}

/** The changes among `requests`, each by what it does and what it was given. */
function mutations(requests: { query: string; variables: Record<string, string> }[]): [string, object][] {
  return requests.filter(({ query }) => query.startsWith("mutation")).map(({ query, variables }) => [/(comment\w+|issue\w+)\(/.exec(query)![1]!, variables]);
}

const long = Array.from({ length: 250 }, (_, line) => `${String(line).padStart(3, "0")} ${"x".repeat(95)}`).join("\n");

/** Each row is a gate that a Linear card stops at: its factory, what claude hands off, and what the comment says before its mark, in the run's folder. */
const POSTED: [what: string, factory: Factory, output: string, body: (folder: string) => string][] = [
  ["a step that asks", factory, asks, () => "Text or a number?"],
  [
    "a step that asks and gives a brief too",
    factory,
    answered("main", { status: "needs-human", handoff: "Is the size text or a number?", ...{ brief: "The filters are kept.\nIt needs a type from you." } }),
    () => "Is the size text or a number?",
  ],
  ["a gate in the factory", gated, answered("main", { status: "done", handoff: "The plan." }), () => `The plan.\n\n${gate.prompt}`],
  [
    "a step that asks more than a comment may hold",
    factory,
    answered("main", { status: "needs-human", handoff: long }),
    (folder) => `${long.slice(0, 19_999)}\n\nThe question goes on from here, longer than a comment may be. It is whole in Herdr's Dashboard, or with \`hive resume\` in the card's worktree, ${folder}`,
  ],
];

for (const [what, own, output, body] of POSTED) {
  test(`when a Linear card stops at ${what}, the question goes to its issue as one comment, and the issue to Needs Human, once`, async (t) => {
    const claude = fakeClaude(t, [output]);
    const requests = questionLinear(t);
    const run = newRun(CARD, claude.folder);
    const lines: string[] = [];

    assert.equal(await runCard(own, run, { asked: (line) => lines.push(line) }), "gate");
    const text = `${body(claude.folder)}\n\n${MARK}`;
    assert.deepEqual(mutations(requests()), [["commentCreate", { issue: "id-12", text }], ["issueUpdate", { issue: "id-12", state: "needs" }]]);
    assert.equal(lines.length, 0, lines.join("\n"));
    assert.deepEqual(readRun(claude.folder)!.handoffs.at(-1)!.question, { comment: "comment-1", answers: 0 });

    const before = requests().length;
    assert.equal(await runCard(own, readRun(claude.folder)!, { asked: (line) => lines.push(line) }), "gate");
    assert.equal(requests().length, before, "stopping at the same gate again asks Linear nothing");
    assert.equal(claude.calls().length, 1);
  });
}

/** Each row is what can go wrong while a question is posted, or a card that isn't a Linear issue's: its card, its team's started statuses, the requests that fail, what each of two questions says in turn, and the changes that Linear is sent. */
const GOES_WRONG: [what: string, card: string, started: typeof WITH_NEEDS_HUMAN, fails: RegExp | undefined, said: RegExp[][], changes: string[]][] = [
  ["the team has no Needs Human", CARD, STATES.started!, undefined, [[/^hive posted the question on LAB-12, but its team has no started status called Needs Human, so the issue stays where it is\. Make one in the team's settings, under Issue statuses, among those that are Started\.$/], []], ["commentCreate", "commentCreate"]],
  ["Linear refuses the comment", CARD, WITH_NEEDS_HUMAN, /commentCreate/, [[/^hive couldn't post the question on LAB-12, so it is only in Herdr and here: https:\/\/linear\.app\/acme\/issue\/LAB-12\. Linear couldn't add the question to LAB-12 .*It is refused for <the key>\./]], ["commentCreate"]],
  ["Linear refuses the move", CARD, WITH_NEEDS_HUMAN, /issueUpdate/, [[/^hive posted the question on LAB-12, but couldn't move it to Needs Human, so move it yourself: https:\/\/linear\.app\/acme\/issue\/LAB-12\. Linear couldn't move LAB-12 to Needs Human: It is refused for <the key>\./]], ["commentCreate", "issueUpdate"]],
  ["the card is a GitHub issue's", "#12 Keep the filters\n\nLink: https://github.com/acme/api/issues/12\n\nKeep them.", WITH_NEEDS_HUMAN, undefined, [[]], []],
  ["the card is only text", "Keep the filters", WITH_NEEDS_HUMAN, undefined, [[]], []],
];

for (const [what, card, started, fails, said, changes] of GOES_WRONG) {
  test(`when ${what}, the card stops at its question as before, and hive says in one line what became of it in Linear`, async (t) => {
    const claude = fakeClaude(t, [asks]);
    const requests = questionLinear(t, started, fails);
    const run = newRun(card, claude.folder);

    for (const [round, lines] of said.entries()) {
      if (round > 0) answerGate(factory, run, "A number.");
      const heard: string[] = [];
      assert.equal(await runCard(factory, run, { asked: (line) => heard.push(line) }), "gate");
      assert.equal(heard.length, lines.length, `question ${round + 1}: ${heard.join("\n")}`);
      lines.forEach((line, at) => assert.match(heard[at]!, line));
      for (const line of heard) assert.ok(!line.includes("\n") && !line.includes(KEY), line);
      assert.equal(run.handoffs.at(-1)!.text, "Text or a number?");
    }
    assert.deepEqual(mutations(requests()).map(([what]) => what), changes);
    if (changes.length === 0) assert.deepEqual(requests(), [], "Linear is asked nothing");
  });
}

/** Each row is whether the question's thread can be resolved, and the line that hive says when it can't. */
const ANSWERS: [what: string, resolved: boolean, line: string | null][] = [
  ["resolves the question's thread and moves the issue back to In Progress", true, null],
  ["moves the issue back to In Progress when the thread can't be resolved", false, "hive couldn't resolve the question's thread on LAB-12, so resolve it yourself: https://linear.app/acme/issue/LAB-12. Linear couldn't resolve the thread of the question on LAB-12: it gave no reason Check that the key in LINEAR_API_KEY may write, and that the account it belongs to can change the team's issues."],
];

for (const [what, resolved, line] of ANSWERS) {
  test(`hive answer ${what}, runs the step, and a new question is posted anew`, (t) => {
    const claude = fakeClaude(t, [asks]);
    const { checkout } = clonedRepo(t);
    const { folder } = makeWorktree(checkout, CARD);
    const asked: Run["handoffs"] = [{ step: "plan", text: "Two?", next: null, needsHuman: true, session: "main", answers: [], question: { comment: "comment-1", answers: 0 } }];
    saveRun({ ...newRun(CARD, folder), handoffs: asked });
    const issue = { issue: linearIssue(ISSUE) };
    const states = { team: { states: { nodes: WITH_NEEDS_HUMAN } } };
    const requests = linearInTurn(t, [issue, { commentResolve: { success: resolved } }, states, { issueUpdate: { success: true } }, issue, { commentCreate: { success: true, comment: { id: "comment-2" } } }, states, { issueUpdate: { success: true } }]);

    const { status, stdout, stderr } = hive(folder, "answer", "Text.");
    assert.equal(status, 0, stderr);
    assert.equal(stdout.includes(`${line}\n`), line !== null, stdout);
    assert.ok(!stdout.includes("couldn't move"), stdout);
    assert.equal(claude.calls().length, 1, "the step runs all the same");
    const changes = requests().filter(({ query }) => query.startsWith("mutation")).map(({ variables }) => variables);
    assert.deepEqual(changes, [{ id: "comment-1" }, { issue: "id-12", state: "progress" }, { issue: "id-12", text: `Text or a number?\n\n${MARK}` }, { issue: "id-12", state: "needs" }]);
    const run = readRun(folder)!;
    assert.deepEqual(run.handoffs.map(({ question }) => question), [{ comment: "comment-1", answers: 0, settled: true }, { comment: "comment-2", answers: 0 }]);
  });
}

test("hive answer settles nothing of a question that wasn't posted, and only once of one that was", async (t) => {
  const requests = questionLinear(t);
  const handoff = { step: "plan", text: "Two?", next: null, needsHuman: true, session: "main", answers: ["Yes."] };
  const unposted = { ...newRun(CARD, path.sep), handoffs: [handoff] };
  assert.deepEqual(await settleQuestion(unposted), []);
  const posted = { ...newRun(CARD, path.sep), handoffs: [{ ...handoff, question: { comment: "comment-1", answers: 0 } }] };
  assert.deepEqual(await settleQuestion(posted), []);
  assert.deepEqual(await settleQuestion(posted), []);
  assert.deepEqual(mutations(requests()).map(([what]) => what), ["commentResolve", "issueUpdate"]);
});
