// Starts hive: carry-on
import assert from "node:assert/strict";
import { utimesSync } from "node:fs";
import { test } from "node:test";
import type { TestContext } from "node:test";
import type { CaseCard } from "../../src/card/step.ts";
import { readRun, saveRun } from "../../src/card/run-file.ts";
import type { Run } from "../../src/card/run-types.ts";
import { pass } from "../../src/watch/watch.ts";
import { STATES, fakeLinear, ghPull, linearIssue, newRun, statusAnswer } from "../fake-claude.ts";
import { BRANCH, FAILED, RUNS, URL, didFor, handoff, idle, runFile, watched } from "../fake-watch.ts";

const CARD = "LAB-12 A card\n\nLink: https://linear.app/acme/issue/LAB-12";
const TITLE = "Fix the flaky test of the timer";
const linkOf = (number: number) => `https://linear.app/acme/issue/LAB-${number}`;
const LINK = linkOf(21);
/** The card for a failed case that hive put in the issue LAB-`number`. */
const caseIn = (number: number): CaseCard => ({
  title: TITLE,
  text: "It timed out on CI.",
  case: `test/timer.test.ts > the timer ends ${number}`,
  put: { issue: { id: `id-${number}`, name: `LAB-${number}`, title: TITLE, link: linkOf(number) }, how: "made", labelled: true, readsLabels: true, start: { started: "research" } },
});
/** The pr step's hand-off when its change doesn't explain a failed check, whose card hive put in LAB-21, and marked LAB-12 as blocked by that. */
const WAITING = handoff("pr", null, { needsHuman: true, text: `The check failed on a case the change doesn't touch.\n\nThe card, ${TITLE}:\nhive made it an issue: LAB-21 ${TITLE}, ${LINK}`, cards: [caseIn(21)], blocking: {} });
/** A failed check on a branch that main has moved on from, which the watch would otherwise update. */
const BEHIND = { ...FAILED, mergeStateStatus: "BLOCKED", behind: 2 };
/** How a card stands that waits for the issues of these numbers. */
const waitsFor = (...numbers: number[]) => `waits for ${numbers.map((number) => `LAB-${number} ${TITLE}, ${linkOf(number)}`).join(", and ")}, before its failed check on ${URL} is seen to`;
const WAITS = waitsFor(21);
/** The first line of the hand-off once LAB-22 is canceled. */
const DROPPED = `LAB-22 ${TITLE}, ${linkOf(22)} was closed with nothing merged, which this card waited for, so hive asks you now. See whether the failed check on ${URL} still fails.`;
/** The team's started statuses, with Needs Human among them. */
const STARTED = [...STATES.started!, { id: "needs", name: "Needs Human", position: 3 }];

/** The issues that the card waits for, which the test can change between passes: whether they can be read, and the type of the status of each that isn't in hand, by its number. */
interface Waited {
  readable: boolean;
  types: Record<number, string>;
}
const open = (): Waited => ({ readable: true, types: {} });

/** Stands in for Linear, with the card's issue LAB-12 in progress, and the others as `issues` has them. Gives back the changes it was asked for. */
function waitLinear(t: TestContext, issues: Waited): () => object[] {
  const typeOf = (name: string) => issues.types[Number(name.split("-")[1])] ?? "started";
  const requests = fakeLinear(t, (query: string, variables: Record<string, string>) => {
    const statuses = statusAnswer(query, variables, typeOf);
    if (statuses !== null) return statuses;
    if (query.includes("commentCreate")) return { data: { commentCreate: { success: true, comment: { id: "comment-1" } } } };
    if (query.includes("issueUpdate")) return { data: { issueUpdate: { success: true } } };
    if (/team\(/.test(query)) return { data: { team: { states: { nodes: variables.type === "started" ? STARTED : (STATES[variables.type!] ?? []) } } } };
    if (variables.id === "comment-1") return { data: { viewer: { id: "me" }, comment: { children: { nodes: [] } } } }; // No reply to the question yet.
    if (variables.id === "LAB-12") return { data: { issue: linearIssue({ number: 12, title: "A card" }) } };
    if (!issues.readable) return { errors: [{ message: "It is down." }] };
    return { data: { issue: linearIssue({ number: Number(variables.id!.split("-")[1]), title: TITLE, state: typeOf(variables.id!) }) } };
  });
  return () =>
    requests
      .map(({ init }) => JSON.parse(init.body as string) as { query: string; variables: object })
      .filter(({ query }) => query.startsWith("mutation"))
      .map(({ variables }) => variables);
}

/** The card of LAB-12 that waits for `issues`, with a failed check on its pull request, whose branch is behind. `more` is what else its run has. `said` is what the watch says in the terminal. */
function waiting(t: TestContext, issues: Waited, more: Partial<Run> = {}) {
  const card = watched(t, [WAITING]);
  saveRun({ ...newRun(CARD, card.folder), handoffs: [WAITING], ...more });
  const pull = (change: object) => card.gh.set({ [BRANCH]: ghPull({ ...BEHIND, headRefOid: "c1", ...change }) });
  pull({});
  const said: string[] = [];
  card.watch.on.chained = (text) => said.push(text);
  const changes = waitLinear(t, issues);
  const stands = async () => {
    const [status] = await pass(card.watch);
    await idle(card.watch);
    return [status!.text, status!.needsYou];
  };
  return { ...card, pull, said, changes, stands };
}

test("a card that waits for the issue that its failed case was put in doesn't need you, and its pull request is left alone, until that issue is closed", async (t) => {
  const { gh, calls, changes, stands } = waiting(t, open());
  assert.deepEqual(await stands(), [WAITS, false]);
  assert.deepEqual(await stands(), [WAITS, false]);
  assert.deepEqual(gh.updates(), [], "its branch isn't updated");
  assert.deepEqual(gh.merges(), [], "nor is it merged, or its auto-merge changed");
  assert.equal(calls().length, 0, "nor is it sent back");
  assert.deepEqual(changes(), [], "nothing is asked on its issue");
});

test("a card whose issue that it waits for can't be read waits on, and the watch says why once until that changes", async (t) => {
  const issues = { ...open(), readable: false };
  const { checkout, gh, calls, said, stands } = waiting(t, issues);
  const unread = [`${WAITS}, but hive can't tell whether it is closed: `, false] as const;
  const [first] = await stands();
  assert.ok((first as string).startsWith(unread[0]), first as string);
  assert.match(first as string, /It is down\./);
  assert.deepEqual(await stands(), [first, false]);
  issues.readable = true;
  assert.deepEqual(await stands(), [WAITS, false]);
  issues.readable = false;
  assert.deepEqual(await stands(), [first, false]);

  const why = said.filter((line) => line.startsWith("hive couldn't tell whether LAB-21 is closed, which"));
  assert.equal(why.length, 2, said.join("\n---\n"));
  assert.deepEqual(said.length, 2, "nothing else is said");
  assert.equal(didFor(checkout, "LAB-12").filter((line) => line.startsWith("LAB-12: Couldn't tell whether LAB-21 is closed")).length, 2);
  assert.deepEqual([gh.updates(), gh.merges(), calls().length], [[], [], 0]);
});

test("a card waits on while an issue is open and the others are done, and once one is closed with nothing merged, it asks you on its own issue, and says why, once", async (t) => {
  const issues = open();
  const { folder, checkout, gh, calls, changes, said, stands } = waiting(t, issues, { handoffs: [{ ...WAITING, cards: [21, 22, 23].map(caseIn) }] });
  assert.deepEqual(await stands(), [waitsFor(21, 22, 23), false]);
  issues.types[21] = "completed";
  assert.deepEqual(await stands(), [waitsFor(22, 23), false]);
  issues.types[22] = "canceled";
  assert.deepEqual(await stands(), [`pr asks you: ${DROPPED}`, true], "though LAB-23 is still open");
  assert.deepEqual(await stands(), [`pr asks you: ${DROPPED}`, true], "it isn't asked again");

  const last = readRun(folder)!.handoffs.at(-1)!;
  assert.equal(last.text, `${DROPPED}\n\n${WAITING.text}`);
  assert.deepEqual([last.waited?.closed.map(({ name }) => name), last.waited?.fixed], [["LAB-21", "LAB-22"], undefined]);
  assert.deepEqual(last.question, { comment: "comment-1", answers: 0 });
  const asked = changes() as { issue: string; text?: string; state?: string }[];
  assert.equal(asked.length, 2, JSON.stringify(asked));
  assert.equal(asked[0]!.issue, "id-12");
  assert.ok(asked[0]!.text!.startsWith(`${DROPPED}\n\n${WAITING.text}\n\nAsked by hive for LAB-12`), asked[0]!.text);
  assert.deepEqual(asked[1], { issue: "id-12", state: "needs" }, "LAB-12 moves to Needs Human");
  assert.deepEqual(said, ["a-card asks you, since LAB-22 was closed with nothing merged, which it waited for."]);
  assert.deepEqual(didFor(checkout, "LAB-12"), ["LAB-12: Asks you, since LAB-22 was closed with nothing merged, which it waited for"]);
  assert.deepEqual([gh.updates(), gh.merges(), calls().length], [[], [], 0]);
});

/** A run whose branch the watch had updated, which gave c1, and that it then sent back, since a check failed on c1 too. That is when the pr step put the case in LAB-21. */
const UPDATED_BEFORE: Partial<Run> = {
  handoffs: [handoff("pr", "end", { note: { problem: "has a failed check", commit: "c1", text: "A check failed." } }), WAITING],
  updated: { commit: "c0", failed: ["tests"], after: 1, became: "c1" },
};
const UPDATED = " (the watch updated its branch with main, since a check failed: tests)";
const NEW_CHECKS = `waits for the new checks on ${URL}${UPDATED}`;

test("once the issue that a card waits for is done, its branch is updated again, and its pull request goes on like any other when the new checks pass", async (t) => {
  const issues = open();
  const { gh, calls, pull, changes, stands } = waiting(t, issues, UPDATED_BEFORE);
  assert.deepEqual(await stands(), [WAITS, false]);
  assert.deepEqual(gh.updates(), []);
  issues.types[21] = "completed";
  assert.deepEqual(await stands(), [NEW_CHECKS, false]);
  assert.deepEqual(await stands(), [NEW_CHECKS, false], "GitHub has no new commit yet");
  pull({ headRefOid: "c2", behind: 0, ...RUNS });
  assert.deepEqual(await stands(), [`waits for the checks on ${URL}${UPDATED}`, false]);
  gh.set({ [BRANCH]: ghPull({ headRefOid: "c2" }) });
  assert.deepEqual(await stands(), [`ready to merge, ${URL}`, true]);
  assert.deepEqual(gh.updates(), [URL], "once");
  assert.deepEqual([calls().length, changes()], [0, []], "it isn't sent back, and nothing is asked on its issue");
});

/** Each row is what doesn't come right once the fix has merged, what GitHub says of the pull request on that pass, how it goes on before the next one, if there is one, how often the branch is updated, and what the watch's note says. */
const BACK: [what: string, change: object, next: ((pull: (change: object) => void, folder: string) => void) | null, updates: number, note: string][] = [
  ["a check fails on the updated branch", {}, (pull) => pull({ headRefOid: "c2" }), 1, "at its newest commit, c2: tests."],
  ["the update fails", { refusesUpdate: "HTTP 403" }, null, 1, "but its branch couldn't be brought up to date with main: HTTP 403."],
  ["the branch isn't behind", { behind: 0 }, null, 0, "at its newest commit, c1: tests."],
  [
    "the update brings no new commit in 3 minutes",
    {},
    (_, folder) => {
      const long = new Date(Date.now() - 4 * 60_000);
      utimesSync(runFile(folder), long, long);
    },
    1,
    "but its branch got no new commit in the 3 minutes after the watch asked GitHub to update it with main.",
  ],
];

for (const [what, change, next, updates, note] of BACK) {
  test(`a card whose fix is done goes back to its pr step when ${what}`, async (t) => {
    const { folder, gh, calls, pull, changes, stands } = waiting(t, { ...open(), types: { 21: "completed" } }, UPDATED_BEFORE);
    pull(change);
    if (next !== null) {
      assert.deepEqual(await stands(), [NEW_CHECKS, false]);
      next(pull, folder);
    }
    const [text, needsYou] = await stands();
    assert.match(text as string, /^pr is running, since \d\d:\d\d, as its pull request has a failed check/);
    assert.equal(needsYou, false);
    assert.equal(calls().length, 1, "the step ran");
    assert.ok(readRun(folder)!.handoffs[1]!.note!.text.endsWith(note), readRun(folder)!.handoffs[1]!.note!.text);
    assert.ok(calls()[0]!.message.includes(note));
    assert.deepEqual([gh.updates().length, changes()], [updates, []]);
  });
}
