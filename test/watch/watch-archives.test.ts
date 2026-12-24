// Starts hive: carry-on
import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { saveRun } from "../../src/card/run-file.ts";
import { newWatch, pass } from "../../src/watch/watch.ts";
import { makeWorktree, removeWorktree } from "../../src/git/worktree.ts";
import { all, clonedRepo, fakeClaude, fakeGh, fakeLinear, newRun, statusAnswer } from "../fake-claude.ts";
import { didFor, handoff } from "../fake-watch.ts";
import "../leftovers.ts";

/** An issue in Linear, as far as the list of closed ones tells of it. */
interface Listed {
  number: number;
  type?: string;
  /** How many hours ago it was completed, and cancelled, if it was. */
  completed?: number;
  canceled?: number;
  team?: string;
  openPart?: boolean;
}

const HOUR = 60 * 60_000;
const ago = (hours?: number) => (hours === undefined ? null : new Date(Date.now() - hours * HOUR).toISOString());

/**
 * Stands in for Linear with `issues`, which it lists whatever the query asks
 * for, but for those that it has archived. `fails` can be changed, and what it
 * finds, in a query with its variables after it as JSON, gets an error.
 * `lists` is each query for the list, with its variables, and `archived` the ids that it was asked to archive.
 */
function archivingLinear(t: TestContext, issues: Listed[], fails?: RegExp) {
  const linear = { issues, fails, lists: [] as { query: string; variables: object }[], archived: [] as string[] };
  const gone = new Set<string>();
  fakeLinear(t, (query: string, variables: Record<string, string>) => {
    const isArchive = query.includes("issueArchive");
    const isList = query.includes("completedAt");
    if (isList) linear.lists.push({ query, variables });
    if (isArchive) linear.archived.push(variables.id!);
    if (linear.fails?.test(`${query} ${JSON.stringify(variables)}`)) return { errors: [{ message: "It is down." }] };
    if (isArchive) {
      gone.add(variables.id!);
      return { data: { issueArchive: { success: true } } };
    }
    if (!isList) return statusAnswer(query, variables, () => "completed") ?? { data: { issues: all([]) } }; // None is in Todo.
    const nodes = linear.issues.map(({ number, type = "completed", completed, canceled, team = "LAB", openPart = false }) => ({
      id: `id-${number}`,
      identifier: `LAB-${number}`,
      title: `Issue ${number}`,
      url: `https://linear.app/acme/issue/LAB-${number}`,
      completedAt: ago(completed),
      canceledAt: ago(canceled),
      state: { type },
      team: { key: team },
      children: { nodes: openPart ? [{ id: "id-part" }] : [] },
    }));
    return { data: { issues: all(nodes.filter(({ id }) => !gone.has(id))) } };
  });
  return linear;
}

/** A repo in no space whose origin has `hiveYaml`, which names the Linear team LAB, and a watch on it. `said` is what the watch says of issues, and `later` has its last try be more than an hour ago. */
function archiveRepo(t: TestContext, hiveYaml = "issues: LAB\n") {
  fakeClaude(t, []);
  fakeGh(t);
  const { checkout, commitToOrigin } = clonedRepo(t, { space: false });
  commitToOrigin("hive.yaml", hiveYaml);
  const said: string[] = [];
  const watch = newWatch(checkout, { chained: (text) => said.push(text) });
  const ofArchive = () => said.filter((line) => line.includes("archive"));
  return { checkout, watch, said: ofArchive, later: () => void (watch.archiveTried! -= HOUR + 1000) };
}

/** Each row is an issue that Linear lists, whether the watch archives it, and the repo's archive-done, if its hive.yaml has one. */
const ROWS: [what: string, issue: Omit<Listed, "number">, archives: boolean, archiveDone?: boolean][] = [
  ["completed a minute ago", { completed: 1 / 60 }, true],
  ["completed at a time that this computer's clock hasn't reached", { completed: -1 / 60 }, true],
  ["canceled more than a day ago", { type: "canceled", canceled: 25 }, true],
  ["canceled less than a day ago, and completed long before", { type: "canceled", canceled: 23, completed: 100 }, false],
  ["completed at a time that Linear doesn't give", {}, false],
  ["open again, though it was completed", { type: "unstarted", completed: 100 }, false],
  ["a duplicate, marked as one less than a day ago", { type: "duplicate", canceled: 23 }, false],
  ["a duplicate, marked as one more than a day ago", { type: "duplicate", canceled: 25 }, true],
  ["a duplicate, marked as one at a time that Linear doesn't give, and completed long before", { type: "duplicate", completed: 100 }, false],
  ["of another team", { completed: 100, team: "WEB" }, false],
  ["completed a minute ago", { completed: 1 / 60 }, true, true],
  ["completed less than a day ago", { completed: 23 }, false, false],
  ["completed more than a day ago", { completed: 25 }, true, false],
  ["canceled less than a day ago, and completed long before", { type: "canceled", canceled: 23, completed: 100 }, false, false],
  ["canceled more than a day ago", { type: "canceled", canceled: 25 }, true, false],
  ["a duplicate, marked as one less than a day ago", { type: "duplicate", canceled: 23 }, false, false],
  ["a duplicate, marked as one more than a day ago", { type: "duplicate", canceled: 25 }, true, false],
];

for (const [what, issue, archives, archiveDone] of ROWS) {
  const key = archiveDone === undefined ? "" : `archive-done: ${archiveDone}`;
  test(`a pass ${archives ? "archives" : "doesn't archive"} an issue that is ${what}${key && `, with ${key}`}`, async (t) => {
    const { checkout, watch, said } = archiveRepo(t, `issues: LAB\n${key}\n`);
    const linear = archivingLinear(t, [{ number: 5, ...issue }]);
    await pass(watch);
    assert.deepEqual(linear.archived, archives ? ["id-5"] : []);
    assert.deepEqual(didFor(checkout, "LAB").filter((line) => line.includes("rchive")), archives ? ["LAB: Archived 1 closed issue"] : []);
    assert.deepEqual(said(), []);
    const [{ query, variables }] = linear.lists as [{ query: string; variables: object }];
    assert.deepEqual(variables, { team: "LAB" });
    const completed = archiveDone === false ? '{ state: { type: { eq: "completed" } }, completedAt: { lt: "-P1D" } }' : '{ state: { type: { eq: "completed" } } }';
    for (const part of ["team: { key: { eq: $team } }", completed, '{ state: { type: { in: ["canceled", "duplicate"] } }, canceledAt: { lt: "-P1D" } }']) assert.ok(query.includes(part), part);
  });
}

test("a pass that archives three of four issues, as Linear refuses one, notes three", async (t) => {
  const { checkout, watch } = archiveRepo(t);
  const linear = archivingLinear(t, [5, 6, 7, 8].map((number) => ({ number, completed: 1 / 60 })), /issueArchive.*"id-6"/s);
  await pass(watch);
  assert.deepEqual(linear.archived, ["id-5", "id-6", "id-7", "id-8"], "each is asked for, the refused one too");
  assert.deepEqual(didFor(checkout, "LAB").filter((line) => line.includes("Archived")), ["LAB: Archived 3 closed issues"]);
});

/** Each row is why a closed issue is held back, the issue, and what holds it, which gives back what ends that. */
const HELD: [what: string, issue: Listed, hold: (checkout: string, issue: Listed) => () => void][] = [
  ["it has an open sub-issue", { number: 5, completed: 1 / 60, openPart: true }, (_, issue) => () => void (issue.openPart = false)],
  [
    "its card has a worktree",
    { number: 5, completed: 1 / 60 },
    (checkout) => {
      const card = "LAB-5 Issue 5\n\nLink: https://linear.app/acme/issue/LAB-5";
      const made = makeWorktree(checkout, card);
      saveRun({ ...newRun(card, made.folder), handoffs: [handoff("plan", null, { needsHuman: true })] });
      return () => assert.equal(removeWorktree(made, "HEAD"), null);
    },
  ],
];

for (const [what, issue, hold] of HELD) {
  test(`a closed issue isn't archived while ${what}, and is by the first try after that`, async (t) => {
    const { checkout, watch, said, later } = archiveRepo(t);
    const own = { ...issue };
    const linear = archivingLinear(t, [own, { number: 6, completed: 100 }]);
    const end = hold(checkout, own);
    await pass(watch);
    assert.deepEqual(linear.archived, ["id-6"]);
    end();
    later();
    await pass(watch);
    assert.deepEqual(linear.archived, ["id-6", "id-5"]);
    assert.deepEqual(said(), []);
  });
}

/** Each row is whether the list of closed issues can be read. */
for (const [what, fails] of [["worked", undefined], ["failed", /completedAt/]] as const) {
  test(`after a try that ${what}, the watch tries to archive again only once an hour has gone by`, async (t) => {
    const { watch, later } = archiveRepo(t);
    const linear = archivingLinear(t, [], fails);
    await pass(watch);
    await pass(watch);
    assert.equal(linear.lists.length, 1);
    later();
    await pass(watch);
    assert.equal(linear.lists.length, 2);
  });
}

/** Each row is what Linear refuses, what it is asked to archive in two tries, and how the watch says it in the terminal and in the Services tile. */
const REFUSED: [what: string, fails: RegExp, archived: string[], line: RegExp, did: RegExp][] = [
  [
    "the list of closed issues",
    /completedAt/,
    [],
    /^hive couldn't read the closed issues of the team LAB, so it archived none of them, and tries again in an hour:\nLinear couldn't list the closed issues of the team LAB: It is down\./,
    /^LAB: Its closed issues couldn't be read, so none was archived: Linear couldn't list .*It is down\.$/,
  ],
  [
    "one of the issues",
    /issueArchive.*"id-5"/s,
    ["id-5", "id-6", "id-5"],
    /^hive couldn't archive every closed issue of the team LAB, and tries again in an hour:\nLinear couldn't archive LAB-5: It is down\./,
    /^LAB: Not every closed issue could be archived: Linear couldn't archive LAB-5: It is down\.$/,
  ],
  [
    "every issue, so that it gives up after three",
    /issueArchive/,
    ["id-5", "id-6", "id-7", "id-5", "id-6", "id-7"],
    /^hive couldn't archive every closed issue of the team LAB, /,
    /^LAB: Not every closed issue could be archived: /,
  ],
];

for (const [what, fails, archived, line, did] of REFUSED) {
  test(`when Linear refuses ${what}, the watch says why once over two tries, and again after one that worked`, async (t) => {
    const { checkout, watch, said, later } = archiveRepo(t);
    const card = makeWorktree(checkout, "A card");
    saveRun({ ...newRun("A card", card.folder), handoffs: [handoff("plan", null, { needsHuman: true })] });
    const own = [5, 6, ...(archived.includes("id-7") ? [7, 8] : [])].map((number) => ({ number, completed: 100 }));
    const linear = archivingLinear(t, own, fails);
    const complaints = () => didFor(checkout, "LAB").filter((text) => did.test(text));
    for (let i = 0; i < 2; i++) {
      const stands = await pass(watch);
      assert.deepEqual(stands.map(({ card }) => card), [path.basename(card.folder)], "the rest of the pass goes on");
      later();
    }
    assert.deepEqual(linear.archived, archived);
    assert.equal(said().length, 1, said().join("\n"));
    assert.match(said()[0]!, line);
    assert.equal(complaints().length, 1, didFor(checkout, "LAB").join("\n"));

    linear.fails = undefined;
    await pass(watch);
    later();
    linear.issues.push({ number: 5, completed: 100 });
    linear.fails = /completedAt/;
    await pass(watch);
    assert.equal(said().length, 2, said().join("\n"));
  });
}
