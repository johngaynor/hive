// Starts hive: carry-on
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { isDeepStrictEqual } from "node:util";
import { END } from "../../src/factory/factory.ts";
import { git, ignoreFolder } from "../../src/git/git.ts";
import { readRun, saveRun } from "../../src/card/run-file.ts";
import { newWatch, pass } from "../../src/watch/watch.ts";
import { cardName, worktreesOf } from "../../src/git/worktree.ts";
import { ME, SOMEONE, all, besidesStatuses, clonedRepo, inSpace, leaveSpace, linearHistory, ownSpaceFolder } from "../fake-claude.ts";
import { FIRST, GITHUB, LINEAR, LOGIN, NEXT, SLICE, asks, chain, didFor, folderOf, handoff, idle, madeOf, sliced, slicedIn, slicing, slicingApart, watched } from "../fake-watch.ts";
import type { Chained } from "../fake-watch.ts";

/** Each row is a card that a merge started, its tracker, whether its issue is blocked by another one by the time that it is broken down, and the folder of the merged card's own factory when that was expanded. */
const BREAKS: [what: string, tracker: Chained, blocked: boolean, from?: string][] = [
  ["a card that a merge started through the factory of the merged card, which was expanded, keeps whose factory that is and the SHAs that this imported, and so does its sub-issue", LINEAR, false, "/acme/factories/small"],
  ["a Linear card that a merge started is broken down into its sub-issues and cleared away, and the one that nothing blocks is started", LINEAR, false],
  ["a GitHub card that a merge started is broken down into its sub-issues and cleared away, and the one that nothing blocks is started", GITHUB, false],
  ["a card whose issue is blocked since is broken down all the same, and none of its sub-issues is started", LINEAR, true],
];

for (const [what, tracker, blocked, from] of BREAKS) {
  test(what, async (t) => {
    const next = { ...NEXT };
    const { checkout, folder: merged, factory, watch, said, calls, changes, go } = chain(t, [next], { claude: [slicing, asks], tracker });
    const imports = from === undefined ? undefined : { base: "b".repeat(40) };
    if (from !== undefined) saveRun({ ...readRun(merged)!, from, imports: imports! });
    const { name, link } = tracker;
    const told: [card: string, stands: string, kept: string | null][] = [];
    watch.on.sliced = ({ folder }, stands, kept) => told.push([path.basename(folder), stands, kept]);
    await pass(watch);
    const parent = folderOf(checkout, cardName(`${name(13)} Next card`));
    for (const file of ["project/A.dc.html", "prototypes/x.html"]) {
      mkdirSync(path.dirname(path.join(parent, ".hive-design", file)), { recursive: true });
      writeFileSync(path.join(parent, ".hive-design", file), `<html>${file}</html>`);
    }
    ignoreFolder(parent, ".hive-design"); // As the steps of a card that links a design have git do.
    if (blocked) next.blockers = [FIRST, LOGIN];
    await go();
    assert.deepEqual(madeOf(changes()), slicedIn(tracker, checkout));

    const card = cardName(`${name(14)} Download a CSV`);
    const own = folderOf(checkout, card);
    const started = blocked ? [] : [{ folder: own, branch: `card/${card}` }];
    assert.deepEqual(worktreesOf(checkout).worktrees, started, "the one that was broken down goes");
    assert.equal(git(checkout, "branch", "--format=%(refname:short)"), [...started.map(({ branch }) => branch), "main"].join("\n"));
    if (!blocked) {
      const run = readRun(own)!;
      assert.deepEqual([run.factory, run.from, run.imports, run.byWatch, run.card.split("\n")[0]], [factory, from, imports, true, `${name(14)} Download a CSV`]);
      assert.equal(readFileSync(path.join(own, ".hive-design/project/A.dc.html"), "utf8"), "<html>project/A.dc.html</html>", "it has the files that were saved for the card it is a part of");
      assert.equal(existsSync(path.join(own, ".hive-design/prototypes")), false, "and not the repo's designs");
      assert.equal(git(own, "status", "--porcelain", "--untracked-files=all"), "");
    }
    const moves = blocked || tracker.begins === undefined ? [] : [tracker.begins(14)];
    assert.deepEqual(changes().filter((change) => isDeepStrictEqual(Object.keys(change), ["issue", "state"]) && !JSON.stringify(change).match(/id-1[23]"/)), moves);
    const lines = blocked ? [] : [`${name(14)} has started, since ${name(13)} was broken down and nothing blocks it. It runs in ${own}, on the branch card/${card}, through the factory in ${from ?? factory}.`];
    assert.deepEqual(said.filter((line) => !line.startsWith(`${name(13)} `)), [...lines, ...moves.map(() => `${name(14)} is now In Progress.`)]);

    assert.deepEqual(didFor(checkout, name(13)).slice(-2), [`${name(13)}: plan is done, and breaks the card down`, `${name(13)}: Broken down into 2 sub-issues. Its worktree and branch are gone.`]);
    assert.deepEqual(didFor(checkout, name(14)), blocked ? [] : [`${name(14)}: Started, since ${name(13)} was broken down`, `${name(14)}: plan asks you`]);
    assert.deepEqual(told.map(([card, , kept]) => [card, kept]), [[cardName(`${name(13)} Next card`), null]]);
    const [first, second] = [`- ${name(14)} Download a CSV, ${link(14)}`, `- ${name(15)} Keep the filters, ${link(15)}`];
    const stands = blocked
      ? `Blocked:\n${first}\n  It waits for LAB-9 Log in. No merge starts this one, so start it yourself once nothing blocks it any more.\n${second}\n  It waits for LAB-14 Download a CSV and LAB-9 Log in.`
      : `Nothing blocks:\n${first}\n  It has started.\n\nBlocked:\n${second}\n  It waits for ${name(14)} Download a CSV.`;
    assert.ok(told[0]![1].endsWith(`Closed so far: 0 of 2.\n\n${stands}`), told[0]![1]);

    assert.deepEqual((await pass(watch)).map(({ text }) => text), blocked ? [] : ["plan asks you: Which one?"]);
    await idle(watch);
    assert.equal(calls().length, blocked ? 1 : 2);
  });
}

test("a GitHub card whose issue someone else wrote and edited last is broken down, and the sub-issue that nothing blocks is started", async (t) => {
  const { checkout, folder, gh, calls, watch } = watched(t, [handoff("plan", END, { slices: [SLICE] })], [asks]);
  saveRun({ ...readRun(folder)!, card: `#12 A card\n\nLink: ${GITHUB.link(12)}`, issue: GITHUB.link(12), byWatch: true });
  gh.tell([{ ...FIRST, creator: SOMEONE, editor: SOMEONE }]);
  const said: string[] = [];
  watch.on.chained = (line) => said.push(line);
  await pass(watch);
  await idle(watch);
  const own = folderOf(checkout, cardName("#13 Download a CSV"));
  assert.deepEqual(worktreesOf(checkout).worktrees.map((worktree) => worktree.folder), [own]);
  assert.equal(said.length, 1, said.join("\n"));
  assert.ok(said[0]!.startsWith("#13 has started, since #12 was broken down and nothing blocks it. "), said[0]);
  assert.deepEqual(calls().map(({ cwd }) => cwd), [own]);
});

test("in a space with two repos, each sub-issue that a card's breakdown makes has the Repo label of the card's repo beside the space's", async (t) => {
  const next = { ...NEXT };
  const { checkout, watch, changes, go } = chain(t, [next], { claude: [slicing, asks] });
  const name = path.basename(ownSpaceFolder(checkout)); // Its link in the space has this name too.
  next.labels = [{ name, group: "Repo" }]; // Without it, the merge wouldn't start the card.
  inSpace(t, clonedRepo(t, { space: false }).checkout, { name, file: null });
  await pass(watch);
  await go();
  const labels = madeOf(changes()).flatMap((change) => ("labels" in change ? [change.labels] : []));
  assert.deepEqual(labels, Array(2).fill([`label-${name}`, `repo-${name}`]));
});

test("when a sub-issue can't be started, the watch says why, starts the others, and no watch tries that one again", async (t) => {
  const { checkout, watch, said, calls, requests, go } = chain(t, [NEXT], { claude: [slicingApart, asks] });
  const stands: string[] = [];
  watch.on.sliced = (_, text) => stands.push(text);
  await pass(watch);
  git(checkout, "branch", "card/lab-14-download-a-csv");
  const folder = folderOf(checkout, "lab-13-next-card");
  writeFileSync(path.join(folder, "notes.txt"), "Mine"); // So that the next watch looks at the card again.
  await go();
  const cards = () => worktreesOf(checkout).worktrees.map((worktree) => path.basename(worktree.folder)).sort();
  assert.deepEqual(cards(), ["lab-13-next-card", "lab-15-keep-the-filters"]);
  const failed = said.filter((line) => line.includes("couldn't start"));
  assert.equal(failed.length, 1, said.join("\n"));
  assert.match(failed[0]!, /^hive couldn't start LAB-14 after LAB-13 was broken down: https:\/\/linear\.app\/acme\/issue\/LAB-14\nThere is a branch card\/lab-14-download-a-csv already\./);
  assert.match(didFor(checkout, "LAB-14").join("\n"), /^LAB-14: Couldn't be started after LAB-13 was broken down: There is a branch card\/lab-14-download-a-csv already\.[^\n]*$/);
  assert.match(stands[0]!, /Nothing blocks:\n- LAB-14 Download a CSV, \S+\n  hive didn't start it, so start it yourself\.\n- LAB-15 Keep the filters, \S+\n  It has started\.$/);

  git(checkout, "branch", "-D", "card/lab-14-download-a-csv"); // It could be started now.
  rmSync(path.join(folder, "notes.txt"));
  const before = [said.length, calls().length, besidesStatuses(requests).length];
  const next = newWatch(checkout, { chained: (line) => said.push(line) });
  await pass(next);
  await idle(next);
  assert.deepEqual(cards(), ["lab-15-keep-the-filters"]);
  assert.deepEqual([said.length, calls().length, besidesStatuses(requests).length], before, "nothing is tried, and Linear is asked only for statuses");
});

const OTHERS = "someone other than the owner of hive's Linear key moved it to Todo or made it there";
const CHANGED = "someone other than the owner of hive's Linear key changed its title or description after it was moved to Todo or made there";
const NO_START = "after LAB-13 was broken down, since it is in no status that the watch starts an issue in, so start it with hive run";
const PARENT_CHANGED = "someone other than the owner of hive's Linear key changed the title or description of LAB-13, which it is part of, after LAB-14 was moved to Todo or made there";
/** Each row is what Linear says of a sub-issue when it is asked who put it in its status, and what the watch then says of it in the terminal, before the link, and in Herdr's Services tile. `ofParent` is what Linear says of LAB-13, which the sub-issue is part of, when it is asked who changed that. */
const UNSTARTED: [what: string, differs: object, line: string, did: string, ofParent?: object][] = [
  ["someone other than the owner of hive's key made", { history: all([]), creator: { id: SOMEONE } }, `hive didn't start LAB-14, since ${OTHERS}. Only that owner starts it: move it to Todo with that account, or start it with hive run`, `Not started, since ${OTHERS}`],
  ["someone other than the owner of hive's key changed after that owner made it", { history: all(linearHistory([], [{ at: 1, by: SOMEONE, title: true }])), creator: { id: ME } }, `hive didn't start LAB-14, since ${CHANGED}. Once you trust its text, move it to Todo anew with that account, or start it with hive run`, `Not started, since ${CHANGED}`],
  ["is in the backlog, as in a team with no status of the type unstarted,", { state: { name: "Backlog", type: "backlog" } }, `hive didn't start LAB-14 ${NO_START}`, `Not started ${NO_START}`],
  [
    "is part of an issue that someone other than the owner of hive's key changed after that owner made it",
    { history: all([]), creator: { id: ME } },
    `hive didn't start LAB-14, since ${PARENT_CHANGED}. Once you trust the text of LAB-13, move LAB-14 to Todo anew with that account, or start it with hive run`,
    `Not started, since ${PARENT_CHANGED}`,
    { history: all(linearHistory([], [{ at: 1, by: SOMEONE, text: [SOMEONE] }])) },
  ],
];

for (const [what, differs, line, did, ofParent = {}] of UNSTARTED) {
  test(`a sub-issue that Linear says ${what} isn't started, and the watch says why`, async (t) => {
    const { checkout, watch, said, calls, go } = chain(t, [NEXT], { claude: [slicing, asks] });
    const inner = globalThis.fetch;
    t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
      const response = await inner(url, init);
      const { query, variables } = JSON.parse(init.body as string) as { query: string; variables: Record<string, string> };
      const answers: Record<string, object> = { "LAB-14": differs, "id-13": ofParent }; // The watch asks for the parent by its id.
      const answer = answers[variables.id ?? ""];
      if (!query.includes("history(") || answer === undefined) return response;
      const { data } = (await response.json()) as { data: { issue: object } };
      return new Response(JSON.stringify({ data: { ...data, issue: { ...data.issue, ...answer } } }));
    });
    await pass(watch);
    await go();
    assert.deepEqual(said.filter((one) => one.includes("LAB-14")), [`${line}: https://linear.app/acme/issue/LAB-14`]);
    assert.deepEqual(didFor(checkout, "LAB-14"), [`LAB-14: ${did}`]);
    assert.deepEqual(worktreesOf(checkout).worktrees, []);
    assert.equal(calls().length, 1, "only the step that broke the card down ran");
  });
}

test("in a repo that is in no space by then, the watch breaks a card down and clears it away, and says why it starts no sub-issue", async (t) => {
  const { checkout, watch, said, calls, changes, go } = chain(t, [NEXT], { claude: [slicingApart, asks] });
  const stands: string[] = [];
  watch.on.sliced = (_, text) => stands.push(text);
  await pass(watch);
  leaveSpace(checkout);
  await go();
  assert.deepEqual(madeOf(changes()), slicedIn(LINEAR, null).slice(0, 2), "both sub-issues are made, with no label");
  assert.deepEqual(worktreesOf(checkout).worktrees, [], "the one that was broken down goes, and none comes");
  assert.equal(git(checkout, "branch", "--format=%(refname:short)"), "main");
  assert.equal(calls().length, 1);
  for (const name of ["LAB-14", "LAB-15"]) {
    assert.ok(said.some((line) => line.startsWith(`hive couldn't start ${name} after LAB-13 was broken down: ${LINEAR.link(Number(name.slice(4)))}\n${checkout} is in no space, `)), said.join("\n"));
    assert.match(didFor(checkout, name).join("\n"), /^LAB-1\d: Couldn't be started after LAB-13 was broken down: \S+ is in no space, [^\n]*$/);
  }
  assert.equal(stands[0]!.match(/hive didn't start it, so start it yourself\./g)?.length, 2, stands[0]);
});

test("a card that the watch broke down is listed with why its worktree is still there, and nothing is made again", async (t) => {
  const { checkout, watch, changes, go } = chain(t, [NEXT], { claude: [slicing, asks] });
  await pass(watch);
  const folder = folderOf(checkout, "lab-13-next-card");
  writeFileSync(path.join(folder, "notes.txt"), "Mine");
  await go();
  const stands = await pass(watch);
  await idle(watch);
  const kept = "its worktree is still there, since it has changes that aren't committed";
  assert.deepEqual(stands.find(({ card }) => card === "lab-13-next-card"), { card: "lab-13-next-card", folder, text: `broken down, but ${kept}`, needsYou: true, resume: true, answer: false });
  assert.equal(didFor(checkout, "LAB-13").at(-1), `LAB-13: Broken down into 2 sub-issues, but ${kept}`);

  rmSync(path.join(folder, "notes.txt"));
  const next = newWatch(checkout);
  await pass(next);
  await idle(next);
  assert.equal(existsSync(folder), false);
  assert.deepEqual(madeOf(changes()), sliced(checkout));
});
