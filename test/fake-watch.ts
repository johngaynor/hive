// What the tests of the watch share: cards that have got somewhere, a watch on
// their repo, and the issues that those cards came from. The tests are split by
// topic into the watch-*.test.ts files, since those run side by side.

import assert from "node:assert/strict";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { isDeepStrictEqual } from "node:util";
import type { Closing } from "../src/card/run-types.ts";
import { END } from "../src/factory/factory.ts";
import { MOST_TIMES } from "../src/card/position.ts";
import type { Handoff } from "../src/card/run-types.ts";
import { git } from "../src/git/git.ts";
import { readRun, recordOf, saveRun } from "../src/card/run-file.ts";
import { newWatch, pass } from "../src/watch/watch.ts";
import type { Watch } from "../src/watch/types.ts";
import { makeWorktree } from "../src/git/worktree.ts";
import { spaceLabel } from "../src/space/space.ts";
import { answered, clonedRepo, commands, commitAll, copyOfFactory, didOf, fakeClaude, fakeGh, ghLink, ghPull, linearWith, newRun } from "./fake-claude.ts";
import type { Told } from "./fake-claude.ts";

export const BRANCH = "card/a-card";
export const URL = "https://gh.test/1";
export const CONFLICT = { mergeable: "CONFLICTING" };
export const FAILED = { checks: [{ name: "tests", state: "FAILURE" }] };

export const handoff = (step: string, next: string | null, more: Partial<Handoff> = {}): Handoff => ({ step, text: `What ${step} said.\nMore.`, next, session: "main", answers: [], ...more });
export const opened = handoff("pr", END);
export const fixed = answered("main", { status: "done", handoff: "Fixed.", next: END });
/** A fix that the reviewer checks before the pr step pushes it. */
export const REVIEWED = [
  answered("main", { status: "done", handoff: "Settled, not pushed.", next: "review" }),
  answered("review", { status: "done", handoff: "Nothing to fix.", next: "pr" }),
  fixed,
];

/** The pr step's hand-offs, each with a note the watch put on it for another commit. */
export const sentBack = (times: number) => Array.from({ length: times }, (_, i) => handoff("pr", END, { note: { problem: "conflicts with main", commit: `old${i}`, text: "" } }));

/** A card in a worktree of its own that has got as far as `handoffs`, and a watch on its repo. */
export function watched(t: TestContext, handoffs: Handoff[], claude: string[] = [fixed], code = 0) {
  const calls = fakeClaude(t, claude, code).calls;
  const gh = fakeGh(t);
  const { checkout, commitToOrigin } = clonedRepo(t);
  const { folder } = makeWorktree(checkout, "A card");
  saveRun({ ...newRun("A card", folder), handoffs });
  return { checkout, folder, gh, calls, watch: newWatch(checkout), commitToOrigin };
}

/** Has the claude that is first on the PATH wait until `finish` before it answers. `started` is whether one has been called. */
export function waitingClaude(t: TestContext) {
  const { PATH } = process.env;
  const folder = commands(t, {});
  const [called, go] = [path.join(folder, "called"), path.join(folder, "go")];
  // It ends too once the test has, which takes the folder away.
  writeFileSync(path.join(folder, "claude"), `#!/bin/sh\ntouch "${called}"\nwhile [ -d "${folder}" ] && [ ! -e "${go}" ]; do sleep 0.05; done\nPATH="${PATH}" exec claude "$@"\n`, { mode: 0o755 });
  return { started: () => existsSync(called), finish: () => writeFileSync(go, "") };
}

/** Ends once the watch has no card left that it works on, with those that one of them has started meanwhile. */
export const idle = async (watch: Watch) => {
  while (watch.working.size > 0) await Promise.all(watch.working.values());
};

export const SLICE = { title: "Download a CSV", text: "A button.", needs: [] };

export const detach = (folder: string) => git(folder, "checkout", "--quiet", "--detach");
export const NOTE = "(its worktree is on no branch, and needs to go back to card/a-card)";

export const RUNS = { checks: [{ name: "tests", state: "IN_PROGRESS" }] };
export const ON = { autoMergeRequest: { mergeMethod: "SQUASH" } };
export const TURN_OFF = `${URL} --disable-auto`;
export const turnOn = (commit: string) => `${URL} --auto --squash --match-head-commit ${commit}`;
export const MERGES_ITSELF = `GitHub merges it once its required checks pass, ${URL}`;

/** Commits a file of each of these names in `folder`, and gives back the commit. */
export function commitFiles(folder: string, ...files: string[]): string {
  for (const file of files) {
    mkdirSync(path.dirname(path.join(folder, file)), { recursive: true });
    writeFileSync(path.join(folder, file), "Mine");
  }
  commitAll(folder);
  return git(folder, "rev-parse", "HEAD");
}

/** Has the review step of the card in `folder` pass `commit`, which is the newest there unless it is given, just before the card's last step. With null, its hand-off has no commit, as from an older hive. It saves the run. */
export function reviewAt(folder: string, commit: string | null = git(folder, "rev-parse", "HEAD")): void {
  const run = readRun(folder)!;
  run.handoffs.splice(-1, 0, handoff("review", "pr", { session: "review", ...(commit === null ? {} : { commit }) }));
  saveRun(run);
}

/** Merges `from`, which is origin's main as it is now unless it is given, into the branch of `folder`, as git does by itself, and gives back the commit. `edit` changes the files before that is made, also when git finds a conflict. */
export function mergeIn(folder: string, { from = "origin/main", edit }: { from?: string; edit?: () => void } = {}): string {
  git(folder, "fetch", "--quiet", "origin", "main:refs/remotes/origin/main");
  const merge = (...args: string[]) => git(folder, "-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", "merge", "--quiet", "--no-ff", "--no-edit", ...args, from);
  if (edit === undefined) merge();
  else {
    try {
      merge("--no-commit");
    } catch {
      // It has a conflict, which `edit` settles.
    }
    edit();
    commitAll(folder);
  }
  assert.equal(git(folder, "rev-list", "--parents", "--max-count=1", "HEAD").split(" ").length, 3, "it made a merge");
  return git(folder, "rev-parse", "HEAD");
}

export const LISTED = "automerge: true\nautomerge-except: [infra.d/, .claude/, .github/workflows/]\n";

/** What the watches did that is about the card, the issue, the machine or the repo called `name`. */
export const didFor = (checkout: string, name: string) => didOf(checkout).filter((line) => line.startsWith(`${name}: `));

/** What a card is sent back for, what GitHub says after each time, and whether the card stops at the limit. */
export type Round = [what: string, problem: object, after: object, stops: boolean];

/** Tests a card that is sent back twice more than the limit. These tests are the slowest, so two files share them. */
export function round([what, problem, after, stops]: Round): void {
  test(`${what} ${stops ?"stops at the limit" : "is put right however often it comes back"}`, async (t) => {
    const { gh, calls, watch } = watched(t, [opened], Array.from({ length: MOST_TIMES + 2 }, () => REVIEWED).flat());
    let status;
    for (let commit = 1; commit <= MOST_TIMES + 2; commit++) {
      gh.set({ [BRANCH]: ghPull({ ...problem, headRefOid: `c${commit}` }) });
      [status] = await pass(watch);
      await idle(watch);
      // After the agent's push, the pull request has a newer commit.
      if (after !== problem) gh.set({ [BRANCH]: ghPull({ ...after, headRefOid: `c${commit + 1}` }) });
      if (after !== problem) await pass(watch);
    }
    assert.equal(calls().length, REVIEWED.length * (stops ? MOST_TIMES : MOST_TIMES + 2));
    assert.match(status!.text, stops ? /5 tries haven't put it right$/ : /^pr is running/);
  });
}

/** The file that holds the run of the card in `folder`. */
export const runFile = (folder: string) => git(folder, "rev-parse", "--path-format=absolute", "--git-path", "hive-run.json");

/** Writes `text` as the run of the card in `folder`, with no record of hive's, as in a repo that was moved, so that hive takes it as it is. */
export function writeRun(folder: string, text: string): void {
  writeFileSync(runFile(folder), text);
  recordOf(folder).drop();
}

/** Makes a commit on top of the one `folder` is at, on no branch, and gives back its hash. */
export function commitOn(folder: string): string {
  return git(folder, "-c", "user.name=Test", "-c", "user.email=test@example.com", "commit-tree", "HEAD^{tree}", "-p", "HEAD", "-m", "Mine");
}

export const LAB = { name: "LAB-12", link: "https://linear.app/acme/issue/LAB-12" };

/** A tracker, as the watch goes on from one of its issues to the next. */
export interface Chained {
  /** What it calls an issue, and the issue's link, in the place `home` when that isn't the one that most are in. */
  name: (number: number) => string;
  link: (number: number, home?: string) => string;
  /** What it calls the place that an issue is in. */
  place: string;
  /** Stands in for it as it has `issues`, which `fails` can spoil as linearWith has it, and gives back what it was asked. */
  tell: (t: TestContext, gh: ReturnType<typeof fakeGh>, issues: Told[], fails?: RegExp) => ReturnType<typeof linearWith>;
  /** The change that it is asked for to move an issue to In Progress, when it has that. */
  begins?: (number: number) => object;
}

export const LINEAR: Chained = {
  name: (number) => `LAB-${number}`,
  link: (number) => `https://linear.app/acme/issue/LAB-${number}`,
  place: "team",
  tell: (t, _, issues, fails) => linearWith(t, issues, fails),
  begins: (number) => ({ issue: `id-${number}`, state: "progress" }),
};
export const GITHUB: Chained = {
  name: (number) => `#${number}`,
  link: ghLink,
  place: "repo",
  tell: (_, gh, issues, fails) => {
    gh.tell(issues, fails);
    return { requests: [], changes: () => [...gh.closes().map((issue) => ({ issue, state: "done" })), ...gh.makes()] };
  },
};

/** A card from issue 12 of `tracker` whose pull request is in `state`. Only its text says where it came from, as in the run of a sub-issue. `told` is what the watch says of the issue each time the card goes. */
export function fromIssue(t: TestContext, state: "MERGED" | "CLOSED", claude = [fixed], code = 0, tracker = LINEAR) {
  const card = watched(t, [opened], claude, code);
  saveRun({ ...readRun(card.folder)!, card: `${tracker.name(12)} A card\n\nLink: ${tracker.link(12)}` });
  card.gh.set({ [BRANCH]: ghPull({ state, headRefOid: git(card.folder, "rev-parse", "HEAD") }) });
  const told: (Closing | null)[] = [];
  card.watch.on.merged = (_, __, closing) => told.push(closing);
  return { ...card, told };
}

export const CLOSES_PARENT = "LAB-10 is closed, since its last open sub-issue, LAB-12, has merged: https://linear.app/acme/issue/LAB-10";
/** The queries that close the parent. */
export const ENDS_PARENT =/"issue":"id-10"/;

/** The issue that the merged card came from, and one that waits for it. */
export const FIRST: Told = { number: 12, title: "A card" };
export const NEXT: Told = { number: 13, title: "Next card", state: "unstarted", blockers: [FIRST] };
export const ORDERS: Told = { number: 10, title: "Export orders" };
export const LOGIN: Told = { number: 9, title: "Log in" };
export const mergedOf = ({ name }: Chained) => `${name(12)}: Merged, #1. Its worktree and branch are gone.`;
export const MERGED = mergedOf(LINEAR);
export const asks = answered("main", { status: "needs-human", handoff: "Which one?" });

/** The card of issue 12, whose pull request has merged, in a `tracker` that has `issues` too, which `fails` can spoil as linearWith has it. `said` is what the watch says of them. Its steps ask the human, once `go` lets them. */
export function chain(t: TestContext, issues: Told[], { first = FIRST, fails, claude = [asks], code = 0, tracker = LINEAR }: { first?: Told; fails?: RegExp; claude?: string[]; code?: number; tracker?: Chained } = {}) {
  const card = fromIssue(t, "MERGED", claude, code, tracker);
  const factory = copyOfFactory(t);
  saveRun({ ...readRun(card.folder)!, factory });
  const said: string[] = [];
  card.watch.on.chained = (text) => said.push(text);
  const gate = path.join(path.dirname(card.checkout), "go");
  // It ends too once the test has, which takes the folder away.
  commands(t, { claude: `while [ -d "${path.dirname(gate)}" ] && [ ! -e "${gate}" ]; do sleep 0.05; done\nPATH="${process.env.PATH}" exec claude "$@"` });
  const go = async () => {
    writeFileSync(gate, "");
    await idle(card.watch);
  };
  return { ...card, ...tracker.tell(t, card.gh, [first, ...issues], fails), factory, said, go };
}

export const folderOf = (checkout: string, name: string) => path.join(`${checkout}-worktrees`, name);

/**
 * The merged card of LAB-12, which is a part of LAB-10 as LAB-11 is. `parent`,
 * `first` and `sister` are what differs in each, and `more` are other issues.
 * `lines` is what the watch says of LAB-10, and `noted` what it notes of it.
 * `mergeSister` gives LAB-11 a card that has merged too, and gives back its
 * folder.
 */
export function family(t: TestContext, { parent = {}, first = {}, sister = { closed: true }, more = [], fails }: { parent?: Partial<Told>; first?: Partial<Told>; sister?: Partial<Told>; more?: Told[]; fails?: RegExp } = {}) {
  const other: Told = { number: 11, title: "Sister card", ...sister };
  const card = chain(t, [{ ...ORDERS, ...parent, subIssues: [FIRST, other] }, { ...other, parent: ORDERS }, ...more], { first: { ...FIRST, ...first, parent: ORDERS }, ...(fails && { fails }) });
  const lines: string[] = [];
  card.watch.on.parent = (text) => lines.push(text);
  const noted = () => didOf(card.checkout).filter((line) => line.startsWith("LAB-10: "));
  const mergeSister = () => {
    const { folder, branch } = makeWorktree(card.checkout, "Sister card");
    saveRun({ ...newRun("LAB-11 Sister card\n\nLink: https://linear.app/acme/issue/LAB-11", folder), factory: card.factory, handoffs: [opened] });
    const merged = ghPull({ state: "MERGED", headRefOid: git(folder, "rev-parse", "HEAD") });
    card.gh.set({ [BRANCH]: merged, [branch]: merged });
    return folder;
  };
  return { ...card, lines, noted, mergeSister };
}

export const NOTES_PARENT = "LAB-10: Closed, since its last open sub-issue, LAB-12, has merged";
export const DONE = (number: number) => ({ issue: `id-${number}`, state: "done" });
/** An issue that the parent blocks. */
export const AFTER: Told = { ...NEXT, blockers: [ORDERS] };

/** The queries for what the issue with this number blocks. */
export const readsBlocked = (number: number) => new RegExp(`\\brelations\\([^]*"id":"id-${number}"`);

/** Which of the issues have started, and since when, as the watch says it. */
export const startsIn = (said: string[]) => said.flatMap((line) => /^\S+ has started, since \S+ is closed/.exec(line) ?? []).sort();

/** What a plan step answers that breaks its card down into two, the second after the first. */
export const slicing = answered("main", { status: "done", handoff: "Too big.", slices: [SLICE, { title: "Keep the filters", text: "The ones on screen.", needs: [1] }] });
/**
 * What `tracker` is asked for then, when the card came from issue 13 in the repo
 * of `checkout`. Linear makes each sub-issue in the team's first status to do,
 * with the label of the repo's space, which has no other repo, as the fake Linear
 * has it, or with none when `checkout` is null, for a repo that is in no space by
 * then.
 */
export const slicedIn = (tracker: Chained, checkout: string | null) => {
  const linear = (labels: string[]) => (tracker === LINEAR ? { state: "todo", labels } : {});
  const labels = checkout === null ? [] : [`label-${spaceLabel(checkout).slice("Space/".length)}`];
  return [
    { home: "home", parent: "id-13", ...linear(labels), title: "Download a CSV", text: "A button." },
    { home: "home", parent: "id-13", ...linear(labels), title: "Keep the filters", text: "The ones on screen." },
    { issue: "id-15", blocker: "id-14" },
  ];
};
/** What Linear is asked for then. */
export const sliced = (checkout: string) => slicedIn(LINEAR, checkout);
/** Those of the changes that the tracker was asked for that don't move an issue to another status. */
export const madeOf = (changes: object[]) => changes.filter((change) => !isDeepStrictEqual(Object.keys(change), ["issue", "state"]));

/** What a plan step answers that breaks its card down into two, neither of which needs the other. */
export const slicingApart = answered("main", { status: "done", handoff: "Too big.", slices: [SLICE, { title: "Keep the filters", text: "The ones on screen.", needs: [] }] });
