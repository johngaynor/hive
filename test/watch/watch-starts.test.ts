// Starts hive: carry-on
import assert from "node:assert/strict";
import { existsSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { git } from "../../src/git/git.ts";
import { holdOf, readRun, saveRun } from "../../src/card/run-file.ts";
import { pass } from "../../src/watch/watch.ts";
import { cardName, makeWorktree } from "../../src/git/worktree.ts";
import { ME, SOMEONE, commands, didOf, ghIssue, ghPull, linkSecondRepo, newRun, ownSpaceFolder } from "../fake-claude.ts";
import type { Told } from "../fake-claude.ts";
import { BRANCH, FIRST, GITHUB, LINEAR, LOGIN, NEXT, ORDERS, chain, didFor, folderOf, idle, mergedOf, opened } from "../fake-watch.ts";
import type { Chained } from "../fake-watch.ts";

/** Each row is the issues that a merged one blocked, all of which are free now, whether it was closed by the time the watch looked, or cancelled, which had its card held from Linear, and their tracker, when that isn't Linear. */
const FREED: [what: string, issues: Told[], closed?: boolean | "canceled", tracker?: Chained][] = [
  ["an issue that is to do", [NEXT]],
  ["an issue that is in progress", [{ ...NEXT, state: "started" }]],
  ["an issue that a closed one blocked too", [{ ...NEXT, blockers: [{ ...LOGIN, closed: true }, FIRST] }]],
  ["a sub-issue", [{ ...NEXT, parent: ORDERS }]],
  ["two issues", [NEXT, { ...NEXT, number: 14 }]],
  ["an issue whose blocker was closed already", [NEXT], true],
  ["an issue whose blocker was stopped from Linear", [{ ...NEXT, blockers: [{ ...FIRST, state: "canceled" }] }], "canceled"],
  ["an open GitHub issue",[NEXT], false, GITHUB],
  ["a GitHub sub-issue", [{ ...NEXT, parent: ORDERS }], false, GITHUB],
  ["two GitHub issues", [NEXT, { ...NEXT, number: 14 }], false, GITHUB],
  ["a GitHub issue whose blocker was closed already", [NEXT], true, GITHUB],
];

for (const [what, issues, closed = false, tracker = LINEAR] of FREED) {
  test(`a merge starts ${what}`, async (t) => {
    const { checkout, folder, factory, watch, said, calls, changes, go } = chain(t, issues, { first: { ...FIRST, ...(closed === "canceled" ? { state: closed } : { closed }) }, tracker });
    if (closed === "canceled") holdOf(folder).put("Linear");
    const { name, begins } = tracker;
    const cardOf = (number: number) => cardName(`${name(number)} Next card`);
    const stands = await pass(watch);
    assert.deepEqual(stands.map(({ card }) => card), issues.map(({ number }) => cardOf(number)));
    for (const { text, needsYou } of stands) assert.deepEqual([/^plan is running, since \d\d:\d\d$/.test(text), needsYou], [true, false], text);
    assert.equal(existsSync(folder), false, "the merged one is cleared away");

    await go();
    const moved = begins === undefined ? [] : issues.filter(({ state }) => state !== "started");
    const moves = [...(closed ? [] : [{ issue: "id-12", state: "done" }]), ...moved.map(({ number }) => begins!(number))];
    const sorted = (list: object[]) => list.map((item) => JSON.stringify(item)).sort();
    assert.deepEqual(sorted(changes()), sorted(moves));
    for (const { number } of issues) {
      const own = folderOf(checkout, cardOf(number));
      const run = readRun(own)!;
      assert.equal(git(own, "branch", "--show-current"), `card/${cardOf(number)}`);
      assert.deepEqual([run.factory, run.card.split("\n")[0], run.handoffs.length], [factory, `${name(number)} Next card`, 1]);
      assert.ok(said.includes(`${name(number)} has started, since ${name(12)} has merged and nothing blocks it any more. It runs in ${own}, on the branch card/${cardOf(number)}, through the factory in ${factory}.`), said.join("\n"));
    }
    for (const { number } of moved) assert.ok(said.includes(`${name(number)} is now In Progress.`), said.join("\n"));
    assert.equal(said.length, issues.length + moved.length);
    assert.deepEqual(calls().map(({ cwd }) => cwd).sort(), issues.map(({ number }) => folderOf(checkout, cardOf(number))));
    const did = didOf(checkout);
    assert.deepEqual(did.slice(0, issues.length + 1), [...issues.map(({ number }) => `${name(number)}: Started, since ${name(12)} has merged`), mergedOf(tracker)]);
    assert.deepEqual(did.slice(issues.length + 1).sort(), issues.map(({ number }) => `${name(number)}: plan asks you`), "in whichever order they end");
  });
}

/** What the watch says of LAB-13 after why it doesn't start it, when someone else put it there, when someone else changed it since, and when someone else changed its parent since or put it under that. */
const PUT_IT = "Only that owner starts it: move it to Todo with that account";
const CHANGED_IT = "Once you trust its text, move it to Todo anew with that account";
const CHANGED_PARENT = "Once you trust the text of LAB-10, move LAB-13 to Todo anew with that account";
/** Each row is an issue that a merge frees, by who moved it to its status or made it there, and who changed it or its parent since, and why the merge doesn't start it, with what the watch says after that, or null when it does. */
const PUT: [what: string, next: Told, left: [why: string, then: string] | null][] = [
  ["in Todo that the owner of hive's key moved there", { ...NEXT, moves: [["backlog", SOMEONE], ["unstarted", ME]], creator: SOMEONE }, null],
  ["in Todo that the owner of hive's key made there", { ...NEXT, moves: [], creator: ME }, null],
  ["in Todo that someone else moved there", { ...NEXT, moves: [["backlog", ME], ["unstarted", SOMEONE]] }, ["moved it to Todo or made it there", PUT_IT]],
  ["in Todo that someone else made there", { ...NEXT, moves: [], creator: SOMEONE }, ["moved it to Todo or made it there", PUT_IT]],
  ["in progress that the owner of hive's key moved there", { ...NEXT, state: "started", moves: [["unstarted", SOMEONE], ["started", ME]] }, null],
  ["in progress that someone else moved there", { ...NEXT, state: "started", moves: [["unstarted", ME], ["started", SOMEONE]] }, ["moved it to In Progress or made it there", PUT_IT]],
  [
    "in progress that someone else changed after the owner of hive's key moved it there",
    { ...NEXT, state: "started", moves: [["unstarted", ME], ["started", ME]], edits: [{ at: 2, by: SOMEONE, text: [SOMEONE] }] },
    ["changed its title or description after it was moved to In Progress or made there", CHANGED_IT],
  ],
  [
    "in Todo whose parent someone else changed after the owner of hive's key moved it there",
    { ...NEXT, moves: [["backlog", ME], ["unstarted", ME]], parent: { ...ORDERS, edits: [{ at: 2, by: SOMEONE, text: [SOMEONE] }] } },
    ["changed the title or description of LAB-10, which it is part of, after LAB-13 was moved to Todo or made there", CHANGED_PARENT],
  ],
  [
    "in Todo that someone else put under its parent after the owner of hive's key moved it there",
    { ...NEXT, moves: [["backlog", ME], ["unstarted", ME]], edits: [{ at: 2, by: SOMEONE, under: 10 }], parent: ORDERS },
    ["put it under LAB-10 after it was moved to Todo or made there", CHANGED_PARENT],
  ],
];

for (const [what, next, left] of PUT) {
  test(`a merge ${left === null ? "starts" : "doesn't start"} an issue ${what}`, async (t) => {
    const { checkout, factory, watch, said, calls, go } = chain(t, [next]);
    await pass(watch);
    await go();
    const card = cardName("LAB-13 Next card");
    if (left === null) {
      assert.ok(said.includes(`LAB-13 has started, since LAB-12 has merged and nothing blocks it any more. It runs in ${folderOf(checkout, card)}, on the branch card/${card}, through the factory in ${factory}.`), said.join("\n"));
      assert.equal(calls().length, 1);
      return;
    }
    const why = `someone other than the owner of hive's Linear key ${left[0]}`;
    assert.deepEqual(said, [`hive didn't start LAB-13, since ${why}. ${left[1]}, or start it with hive run: https://linear.app/acme/issue/LAB-13`]);
    assert.deepEqual(didFor(checkout, "LAB-13"), [`LAB-13: Not started, since ${why}`]);
    assert.equal(calls().length, 0);
    assert.equal(existsSync(folderOf(checkout, card)), false);
  });
}

/** Each row is a GitHub issue that a merge frees, by who wrote it, who edited it last and who changed its title last, and why the merge doesn't start it, or null when it does. */
const WROTE: [what: string, differs: Partial<Told>, why: string | null][] = [
  ["that the owner wrote and no one edited", { creator: ME }, null],
  ["that the owner wrote and edited last", { creator: ME, editor: ME }, null],
  ["that someone else wrote", { creator: SOMEONE }, "someone other than the account that gh is signed in as wrote it"],
  ["that someone else wrote and the owner edited last", { creator: SOMEONE, editor: ME }, "someone other than the account that gh is signed in as wrote it"],
  ["that the owner wrote and someone else edited last", { creator: ME, editor: SOMEONE }, "someone other than the account that gh is signed in as was the last to edit its text"],
  ["whose author GitHub doesn't name", { creator: null }, "GitHub doesn't say who wrote it"],
  ["whose last editor GitHub doesn't name", { creator: ME, editor: null }, "GitHub doesn't say who was the last to edit its text"],
  ["that the owner wrote and renamed last", { creator: ME, renamer: ME }, null],
  ["that the owner wrote and someone else renamed last", { creator: ME, renamer: SOMEONE }, "someone other than the account that gh is signed in as was the last to change its title"],
  ["that the owner wrote and edited last, and someone else renamed last", { creator: ME, editor: ME, renamer: SOMEONE }, "someone other than the account that gh is signed in as was the last to change its title"],
  ["that the owner wrote, and someone else edited last and renamed last", { creator: ME, editor: SOMEONE, renamer: SOMEONE }, "someone other than the account that gh is signed in as was the last to edit its text"],
  ["where GitHub doesn't name who renamed it last", { creator: ME, renamer: null }, "GitHub doesn't say who was the last to change its title"],
];

/** When the sub-issue #13 of the rows below was made, a time before that, two after it, and one that can't be read. */
const [BEFORE, MADE, SINCE, LATEST] = ["2026-01-01T00:00:00Z", "2026-01-02T00:00:00Z", "2026-01-03T00:00:00Z", "2026-01-04T00:00:00Z"] as const;
const UNREADABLE = "some day";
const OTHER_CHANGED = "someone other than the account that gh is signed in as changed #10, which it is part of, after #13 was made";
const UNNAMED_CHANGED = "GitHub doesn't say who changed #10, which it is part of, after #13 was made";
/** Each row is the parent of a GitHub sub-issue that the owner wrote and a merge frees, by who wrote and changed the parent and when, why the merge doesn't start the sub-issue, or null when it does, and what differs in the sub-issue. */
const PARENTS: [what: string, parent: Partial<Told>, why: string | null, differs?: Partial<Told>][] = [
  ["someone else edited last since", { editor: SOMEONE, editedAt: SINCE }, OTHER_CHANGED],
  ["someone else renamed last since", { renamer: SOMEONE, renamedAt: SINCE }, OTHER_CHANGED],
  ["someone else edited last since, and the owner renamed after that", { editor: SOMEONE, editedAt: SINCE, renamer: ME, renamedAt: LATEST }, OTHER_CHANGED],
  ["someone else wrote since", { creator: SOMEONE, madeAt: SINCE }, OTHER_CHANGED.replace("changed", "wrote")],
  ["someone else wrote and edited since", { creator: SOMEONE, madeAt: SINCE, editor: SOMEONE, editedAt: LATEST }, OTHER_CHANGED],
  ["someone else edited just as the sub-issue was made", { editor: SOMEONE, editedAt: MADE }, OTHER_CHANGED],
  ["someone else edited at a time that can't be read", { editor: SOMEONE, editedAt: UNREADABLE }, OTHER_CHANGED],
  ["someone else renamed at a time that can't be read", { renamer: SOMEONE, renamedAt: UNREADABLE }, OTHER_CHANGED],
  ["someone else edited, where the time that the sub-issue was made can't be read", { editor: SOMEONE, editedAt: BEFORE }, OTHER_CHANGED, { madeAt: UNREADABLE }],
  ["is in another repo and someone else edited last since", { team: "plans", editor: SOMEONE, editedAt: SINCE }, OTHER_CHANGED.replace("#10", "acme/plans#10")],
  ["someone that GitHub doesn't name edited last since", { editor: null, editedAt: SINCE }, UNNAMED_CHANGED],
  ["someone that GitHub doesn't name renamed last since", { renamer: null, renamedAt: SINCE }, UNNAMED_CHANGED],
  ["someone that GitHub doesn't name wrote since", { creator: null, madeAt: SINCE }, UNNAMED_CHANGED.replace("changed", "wrote")],
  ["someone else edited last since, as they did the sub-issue", { editor: SOMEONE, editedAt: SINCE }, "someone other than the account that gh is signed in as was the last to edit its text", { editor: SOMEONE, editedAt: SINCE }],
  ["someone else wrote before", { creator: SOMEONE, madeAt: BEFORE }, null],
  ["someone else wrote, edited and renamed before", { creator: SOMEONE, madeAt: BEFORE, editor: SOMEONE, editedAt: BEFORE, renamer: SOMEONE, renamedAt: BEFORE }, null],
  ["someone that GitHub doesn't name wrote before", { creator: null, madeAt: BEFORE }, null],
  ["someone else wrote before and the owner edited since", { creator: SOMEONE, madeAt: BEFORE, editor: ME, editedAt: SINCE }, null],
  ["someone else wrote before and the owner renamed since", { creator: SOMEONE, madeAt: BEFORE, renamer: ME, renamedAt: SINCE }, null],
  ["someone else wrote since and the owner edited after that", { creator: SOMEONE, madeAt: SINCE, editor: ME, editedAt: LATEST }, null],
  ["someone else wrote since and the owner renamed after that", { creator: SOMEONE, madeAt: SINCE, renamer: ME, renamedAt: LATEST }, null],
];
const OF_PARENTS = PARENTS.map(([what, parent, why, differs]): (typeof WROTE)[number] => [`whose parent ${what}`, { madeAt: MADE, parent: { ...ORDERS, ...parent }, ...differs }, why]);

for (const [what, differs, why] of [...WROTE, ...OF_PARENTS]) {
  test(`a merge ${why === null ? "starts" : "doesn't start"} a GitHub issue ${what}`, async (t) => {
    const { checkout, factory, watch, said, calls, go } = chain(t, [{ ...NEXT, ...differs }], { tracker: GITHUB });
    await pass(watch);
    await go();
    const card = cardName("#13 Next card");
    if (why === null) {
      assert.deepEqual(said, [`#13 has started, since #12 has merged and nothing blocks it any more. It runs in ${folderOf(checkout, card)}, on the branch card/${card}, through the factory in ${factory}.`]);
      assert.equal(calls().length, 1);
      return;
    }
    await pass(watch);
    await idle(watch);
    const [parent] = /\S*#10(?=,)/.exec(why) ?? [];
    const whose = parent === undefined ? "its text" : `the text of ${parent}`;
    assert.deepEqual(said, [`hive didn't start #13, since ${why}. Once you trust ${whose}, start it with: hive run ${GITHUB.link(13)}`], "it is said once");
    assert.deepEqual(didFor(checkout, "#13"), [`#13: Not started, since ${why}`]);
    assert.equal(calls().length, 0);
    assert.equal(existsSync(folderOf(checkout, card)), false);
  });
}

/** A parent that someone else wrote after #13 was made, which stops #13 while it is its parent. */
const THEIRS: Told = { number: 20, title: "Their plan", creator: SOMEONE, madeAt: SINCE };
/** Each row is what happens to #13 on GitHub between when the watch reads its card and when it asks who wrote it and its parent, and its parent at the first and at the second. */
const MOVED: [what: string, read: Told | undefined, asked: Told | undefined][] = [
  ["is taken out of its parent", THEIRS, undefined],
  ["is put under another parent", THEIRS, ORDERS],
  ["is put under a parent", undefined, ORDERS],
];

for (const [what, read, asked] of MOVED) {
  test(`a merge doesn't start a GitHub issue that ${what} just as the watch looks at it, and says why`, async (t) => {
    const next: Told = { ...NEXT, madeAt: MADE };
    const { checkout, watch, said, calls, go } = chain(t, [{ ...next, ...(read && { parent: read }) }], { tracker: GITHUB });
    const answer = path.join(path.dirname(checkout), "asked.json");
    writeFileSync(answer, ghIssue({ ...next, ...(asked && { parent: asked }) }));
    commands(t, { gh: `case "$*" in *lastEditedAt*number=13*) exec cat "${answer}" ;; esac\nPATH="${process.env.PATH}" exec gh "$@"` });
    await pass(watch);
    await go();
    const why = "what it is part of changed just now, so start it with hive run once you trust the text of any issue that it is part of";
    assert.deepEqual(said, [`hive didn't start #13 after #12 merged, since ${why}: ${GITHUB.link(13)}`]);
    assert.deepEqual(didFor(checkout, "#13"), [`#13: Not started after #12 merged, since ${why}`]);
    assert.equal(calls().length, 0);
    assert.equal(existsSync(folderOf(checkout, cardName("#13 Next card"))), false);
  });
}

test("a merge doesn't start a Linear issue that is taken out of its parent just as the watch looks at it, and says why", async (t) => {
  const { checkout, watch, said, calls, go } = chain(t, [{ ...NEXT, parent: ORDERS }]);
  const inner = globalThis.fetch;
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    const response = await inner(url, init);
    if (historiesOf13([{ init }]).length === 0) return response;
    const { data } = (await response.json()) as { data: { issue: object } };
    return new Response(JSON.stringify({ data: { ...data, issue: { ...data.issue, parent: null } } }));
  });
  await pass(watch);
  await go();
  const why = "what it is part of changed just now, so start it with hive run once you trust the text of any issue that it is part of";
  assert.deepEqual(said, [`hive didn't start LAB-13 after LAB-12 merged, since ${why}: ${LINEAR.link(13)}`]);
  assert.deepEqual(didFor(checkout, "LAB-13"), [`LAB-13: Not started after LAB-12 merged, since ${why}`]);
  assert.equal(calls().length, 0);
  assert.equal(existsSync(folderOf(checkout, cardName("LAB-13 Next card"))), false);
});

/** The requests for who moved LAB-13 to its status. */
const historiesOf13 = (requests: object[]) => (requests as { init: RequestInit }[]).filter(({ init }) => /history\(/.test(init.body as string) && (init.body as string).includes('"id":"LAB-13"'));

test("a merge leaves an issue that has a card already, and someone else moved since, as having a card, and doesn't ask Linear who moved it", async (t) => {
  const { checkout, watch, said, requests, go } = chain(t, [{ ...NEXT, state: "started", moves: [["started", ME], ["started", SOMEONE]] }]);
  makeWorktree(checkout, "LAB-13 Next card");
  await pass(watch);
  await go();
  assert.deepEqual(said, ["hive didn't start LAB-13 after LAB-12 merged, since it has a card already: https://linear.app/acme/issue/LAB-13"]);
  assert.deepEqual(historiesOf13(requests), []);
});

for (const [called, tracker, differs] of [
  ["a GitHub issue that someone else wrote", GITHUB, { creator: SOMEONE }],
  ["a Linear issue that someone else moved to Todo", LINEAR, { moves: [["unstarted", SOMEONE]] }],
] as [string, Chained, Partial<Told>][]) {
  test(`a merge doesn't start ${called} when the card that it has goes just as the watch looks at it, and says why`, async (t) => {
    const { checkout, watch, said, requests, calls, go } = chain(t, [{ ...NEXT, ...differs }], { tracker });
    const { name, link } = tracker;
    const { folder, branch } = makeWorktree(checkout, `${name(13)} Next card`);
    const marker = path.join(path.dirname(checkout), "read-13");
    commands(t, { gh: `case "$*" in *number=13*) touch "${marker}" ;; esac\nPATH="${process.env.PATH}" exec gh "$@"` });
    const isRead = () => existsSync(marker) || JSON.stringify(requests).includes('\\"id\\":\\"LAB-13\\"');
    // The watch asks this once it has read the issue and seen that it has a card, and before it looks for the card again.
    const stop = Object.defineProperty(new AbortController().signal, "aborted", {
      get() {
        if (isRead() && existsSync(folder)) {
          git(checkout, "worktree", "remove", "--force", folder);
          git(checkout, "branch", "-D", branch);
        }
        return false;
      },
    });
    await pass(watch, stop);
    await go();
    assert.equal(existsSync(folder), false, "its card has gone, and no other was made");
    assert.deepEqual(said, [`hive didn't start ${name(13)} after ${name(12)} merged, since the card that it had went just now, so start it with hive run: ${link(13)}`]);
    assert.equal(calls().length, 0);
  });
}

/** In a space with two repos, or with one where `one` says so, each row is an issue that a merge in one frees, its `Repo/` label, where `own` stands for the merged card's own repo and `api` is the other, and why the watch leaves it, by the name of the own repo, or null when the merge starts it. */
const REPOS: [what: string, differs: Partial<Told>, repo: string | null, why: ((own: string) => string) | null, more?: { one?: true; hasCard?: true; tracker?: Chained }][] = [
  ["for the merged card's own repo", {}, "own", null],
  ["for the other repo", {}, "api", () => "it is for the repo api, whose watch starts it from Todo"],
  ["with no Repo label", {}, null, (own) => `it has no Repo label, and the space ${own} has several repos: give it Repo/${own} to start it here`],
  ["with a Repo label that names no repo of the space", {}, "gone", (own) => `it has the label Repo/gone, and the space ${own} has no repo of that name`],
  ["with a Repo label that names no repo of the space", {}, "gone", (own) => `it has the label Repo/gone, and the space ${own} has no repo of that name`, { one: true }],
  ["for the other repo that is still blocked", { blockers: [FIRST, LOGIN] }, "api", () => "it waits for LAB-9"],
  ["for the other repo that is in the backlog", { state: "backlog" }, "api", () => "it is for the repo api, whose watch starts it from Todo"],
  ["with no Repo label that has a card", {}, null, () => "it has a card already", { hasCard: true }],
  ["on GitHub, where hive reads no labels,", {}, null, null, { tracker: GITHUB }],
];

for (const [what, differs, repo, why, { one = false, hasCard = false, tracker = LINEAR } = {}] of REPOS) {
  test(`in a space with ${one ? "one repo" : "two repos"}, a merge ${why === null ? "starts" : "leaves"} an issue ${what}${why === null ? "" : ", and says why"}`, async (t) => {
    const next: Told = { ...NEXT, ...differs };
    const { checkout, factory, watch, said, calls, requests, go } = chain(t, [next], { tracker });
    const space = ownSpaceFolder(checkout);
    const own = path.basename(space); // Its link in the space has this name too.
    if (!one) linkSecondRepo(t, space, checkout);
    if (repo !== null) next.labels = [{ name: repo === "own" ? own : repo, group: "Repo" }];
    const { name, link } = tracker;
    const card = cardName(`${name(13)} Next card`);
    if (hasCard) makeWorktree(checkout, `${name(13)} Next card`);
    await pass(watch);
    await go();
    if (why === null) {
      assert.ok(said.includes(`${name(13)} has started, since ${name(12)} has merged and nothing blocks it any more. It runs in ${folderOf(checkout, card)}, on the branch card/${card}, through the factory in ${factory}.`), said.join("\n"));
      assert.equal(calls().length, 1);
      return;
    }
    assert.deepEqual(said, [`hive didn't start ${name(13)} after ${name(12)} merged, since ${why(own)}: ${link(13)}`]);
    assert.deepEqual(didFor(checkout, name(13)), [`${name(13)}: Not started after ${name(12)} merged, since ${why(own)}`]);
    assert.deepEqual([calls(), historiesOf13(requests)], [[], []], "no agent runs, and Linear isn't asked who moved it");
    assert.equal(existsSync(folderOf(checkout, card)), hasCard);
  });
}

/** Each row is what can't be read of an issue that a merge frees, its tracker, the query that fails, and what the watch says and notes then. */
const UNREAD: [what: string, tracker: Chained, fails: RegExp, says: RegExp, did: string][] = [
  [
    "who put an issue in In Progress",
    LINEAR,
    /history\([^]*"id":"LAB-13"/,
    /^hive couldn't read who moved LAB-13 to its status or made it there, and who changed its text or any issue that it is part of since, so it didn't start it\. Once you have checked who did, start it with hive run: https:\/\/linear\.app\/acme\/issue\/LAB-13\nLinear couldn't say who moved LAB-13 to its status and who changed its text since: It is down\./,
    "Who moved it to its status or made it there, and who changed its text or any issue that it is part of since couldn't be read, so it wasn't started: Linear couldn't say who moved LAB-13 to its status and who changed its text since: It is down.",
  ],
  [
    "who changed the parent of an issue in In Progress",
    LINEAR,
    /history\([^]*"id":"id-10"/,
    /^hive couldn't read who moved LAB-13 to its status or made it there, and who changed its text or any issue that it is part of since, so it didn't start it\. Once you have checked who did, start it with hive run: https:\/\/linear\.app\/acme\/issue\/LAB-13\nLinear couldn't say who changed LAB-10, which LAB-13 is part of, since LAB-13 was moved to its status or made there: It is down\./,
    "Who moved it to its status or made it there, and who changed its text or any issue that it is part of since couldn't be read, so it wasn't started: Linear couldn't say who changed LAB-10, which LAB-13 is part of, since LAB-13 was moved to its status or made there: It is down.",
  ],
  [
    "who wrote a GitHub issue",
    GITHUB,
    /lastEditedAt[^]*"number":"13"/,
    /^hive couldn't read who wrote and last changed #13 and any issue that it is part of, so it didn't start it\. Once you have checked who did, start it with: hive run https:\/\/github\.com\/acme\/api\/issues\/13\ngh couldn't read who wrote and last changed #13 and any issue that it is part of: It is down\./,
    "Who wrote and last changed it and any issue that it is part of couldn't be read, so it wasn't started: gh couldn't read who wrote and last changed #13 and any issue that it is part of: It is down.",
  ],
];

for (const [what, tracker, fails, says, did] of UNREAD) {
  test(`when ${what} can't be read after a merge, the watch says why and that hive run starts it, since no pass tries it again`, async (t) => {
    const { checkout, watch, said, requests, calls, go } = chain(t, [{ ...NEXT, state: "started", parent: ORDERS }], { fails, tracker });
    await pass(watch);
    await go();
    await pass(watch);
    await idle(watch);
    assert.equal(said.length, 1, said.join("\n"));
    assert.match(said[0]!, says);
    const name = tracker.name(13);
    assert.deepEqual(didFor(checkout, name), [`${name}: ${did}`]);
    if (tracker === LINEAR) assert.equal(historiesOf13(requests).length, 1, "it is tried once");
    assert.equal(calls().length, 0);
  });
}

test("an issue that two cards blocked is started once when both have merged by the same look", async (t) => {
  const { checkout, gh, watch, said, calls, go } = chain(t, [ORDERS, { ...NEXT, blockers: [FIRST, ORDERS] }]);
  const { folder, branch } = makeWorktree(checkout, "Other");
  saveRun({ ...newRun("LAB-10 Export orders\n\nLink: https://linear.app/acme/issue/LAB-10", folder), handoffs: [opened] });
  const merged = ghPull({ state: "MERGED", headRefOid: git(folder, "rev-parse", "HEAD") });
  gh.set({ [BRANCH]: merged, [branch]: merged });
  assert.deepEqual((await pass(watch)).map(({ card }) => card), ["lab-13-next-card"]);
  await go();
  assert.equal(said.filter((text) => text.startsWith("LAB-13 has started, ")).length, 1, said.join("\n"));
  assert.equal(calls().length, 1);
});
