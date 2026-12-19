import assert from "node:assert/strict";
import { test } from "node:test";
import type { TestContext } from "node:test";
import type { CaseCard } from "../src/step.ts";
import { readRun, saveRun } from "../src/store.ts";
import { pass } from "../src/watch.ts";
import { STATES, fakeLinear, ghPull, linearIssue, newRun, statusAnswer } from "./fake-claude.ts";
import { BRANCH, FAILED, URL, didFor, handoff, idle, watched } from "./fake-watch.ts";

const CARD = "LAB-12 A card\n\nLink: https://linear.app/acme/issue/LAB-12";
const TITLE = "Fix the flaky test of the timer";
const LINK = "https://linear.app/acme/issue/LAB-21";
const CASE: CaseCard = {
  title: TITLE,
  text: "It timed out on CI.",
  case: "test/timer.test.ts > the timer ends",
  put: { issue: { id: "id-21", name: "LAB-21", title: TITLE, link: LINK }, how: "made", labelled: true, readsLabels: true, start: { started: "research" } },
};
/** The pr step's hand-off when its change doesn't explain a failed check, whose card hive put in LAB-21, and marked LAB-12 as blocked by that. */
const WAITING = handoff("pr", null, { needsHuman: true, text: `The check failed on a case the change doesn't touch.\n\nThe card, ${TITLE}:\nhive made it an issue: LAB-21 ${TITLE}, ${LINK}`, cards: [CASE], blocking: {} });
/** A failed check on a branch that main has moved on from, which the watch would otherwise update. */
const BEHIND = { ...FAILED, mergeStateStatus: "BLOCKED", behind: 2 };
const WAITS = `waits for LAB-21 ${TITLE}, ${LINK}, before its failed check on ${URL} is seen to`;
/** The first line of the hand-off once LAB-21 is closed. */
const CLOSED = `LAB-21 ${TITLE}, ${LINK} is closed, which this card waited for, so hive asks you now. Whether a fix merged isn't looked at, so see whether the failed check on ${URL} still fails.`;
/** The team's started statuses, with Needs Human among them. */
const STARTED = [...STATES.started!, { id: "needs", name: "Needs Human", position: 3 }];

/** Stands in for Linear, with the card's issue LAB-12 in progress, and LAB-21 as `issue` has it, which the test can change between passes. Gives back the changes it was asked for. */
function waitLinear(t: TestContext, issue: { closed: boolean; readable: boolean }): () => object[] {
  const requests = fakeLinear(t, (query: string, variables: Record<string, string>) => {
    const statuses = statusAnswer(query, variables, (name) => (name === "LAB-12" ? "started" : undefined));
    if (statuses !== null) return statuses;
    if (query.includes("commentCreate")) return { data: { commentCreate: { success: true, comment: { id: "comment-1" } } } };
    if (query.includes("issueUpdate")) return { data: { issueUpdate: { success: true } } };
    if (/team\(/.test(query)) return { data: { team: { states: { nodes: variables.type === "started" ? STARTED : (STATES[variables.type!] ?? []) } } } };
    if (variables.id === "comment-1") return { data: { viewer: { id: "me" }, comment: { children: { nodes: [] } } } }; // No reply to the question yet.
    if (variables.id === "LAB-21") return issue.readable ? { data: { issue: linearIssue({ number: 21, title: TITLE, closed: issue.closed }) } } : { errors: [{ message: "It is down." }] };
    return { data: { issue: linearIssue({ number: 12, title: "A card" }) } };
  });
  return () =>
    requests
      .map(({ init }) => JSON.parse(init.body as string) as { query: string; variables: object })
      .filter(({ query }) => query.startsWith("mutation"))
      .map(({ variables }) => variables);
}

/** The card of LAB-12 that waits for LAB-21, with a failed check on its pull request, whose branch is behind. `said` is what the watch says in the terminal. */
function waiting(t: TestContext, issue: { closed: boolean; readable: boolean }) {
  const card = watched(t, [WAITING]);
  saveRun({ ...newRun(CARD, card.folder), handoffs: [WAITING] });
  card.gh.set({ [BRANCH]: ghPull({ ...BEHIND, headRefOid: "c1" }) });
  const said: string[] = [];
  card.watch.on.chained = (text) => said.push(text);
  const changes = waitLinear(t, issue);
  const stands = async () => {
    const [status] = await pass(card.watch);
    await idle(card.watch);
    return [status!.text, status!.needsYou];
  };
  return { ...card, said, changes, stands };
}

test("a card that waits for the issue that its failed case was put in doesn't need you, and its pull request is left alone, until that issue is closed", async (t) => {
  const { gh, calls, changes, stands } = waiting(t, { closed: false, readable: true });
  assert.deepEqual(await stands(), [WAITS, false]);
  assert.deepEqual(await stands(), [WAITS, false]);
  assert.deepEqual(gh.updates(), [], "its branch isn't updated");
  assert.deepEqual(gh.merges(), [], "nor is it merged, or its auto-merge changed");
  assert.equal(calls().length, 0, "nor is it sent back");
  assert.deepEqual(changes(), [], "nothing is asked on its issue");
});

test("a card whose issue that it waits for can't be read waits on, and the watch says why once until that changes", async (t) => {
  const issue = { closed: false, readable: false };
  const { checkout, gh, calls, said, stands } = waiting(t, issue);
  const unread = [`${WAITS}, but hive can't tell whether it is closed: `, false] as const;
  const [first] = await stands();
  assert.ok((first as string).startsWith(unread[0]), first as string);
  assert.match(first as string, /It is down\./);
  assert.deepEqual(await stands(), [first, false]);
  issue.readable = true;
  assert.deepEqual(await stands(), [WAITS, false]);
  issue.readable = false;
  assert.deepEqual(await stands(), [first, false]);

  const why = said.filter((line) => line.startsWith("hive couldn't tell whether LAB-21 is closed, which"));
  assert.equal(why.length, 2, said.join("\n---\n"));
  assert.deepEqual(said.length, 2, "nothing else is said");
  assert.equal(didFor(checkout, "LAB-12").filter((line) => line.startsWith("LAB-12: Couldn't tell whether LAB-21 is closed")).length, 2);
  assert.deepEqual([gh.updates(), gh.merges(), calls().length], [[], [], 0]);
});

test("once the issue that a card waits for is closed, the card asks you on its own issue, and says why, once", async (t) => {
  const issue = { closed: false, readable: true };
  const { folder, checkout, gh, calls, changes, said, stands } = waiting(t, issue);
  assert.deepEqual(await stands(), [WAITS, false]);
  issue.closed = true;
  assert.deepEqual(await stands(), [`pr asks you: ${CLOSED}`, true]);
  assert.deepEqual(await stands(), [`pr asks you: ${CLOSED}`, true], "it isn't asked again");

  const last = readRun(folder)!.handoffs.at(-1)!;
  assert.equal(last.text, `${CLOSED}\n\n${WAITING.text}`);
  assert.deepEqual(last.waited?.closed.map(({ name }) => name), ["LAB-21"]);
  assert.deepEqual(last.question, { comment: "comment-1", answers: 0 });
  const asked = changes() as { issue: string; text?: string; state?: string }[];
  assert.equal(asked.length, 2, JSON.stringify(asked));
  assert.equal(asked[0]!.issue, "id-12");
  assert.ok(asked[0]!.text!.startsWith(`${CLOSED}\n\n${WAITING.text}\n\nAsked by hive for LAB-12`), asked[0]!.text);
  assert.deepEqual(asked[1], { issue: "id-12", state: "needs" }, "LAB-12 moves to Needs Human");
  assert.deepEqual(said, ["a-card asks you, since LAB-21 is closed, which it waited for."]);
  assert.deepEqual(didFor(checkout, "LAB-12"), ["LAB-12: Asks you, since LAB-21 is closed, which it waited for"]);
  assert.deepEqual([gh.updates(), gh.merges(), calls().length], [[], [], 0]);
});
