// Files the tests of a flaky run of a card as cards: when a run of all the
// tests passes on the same code as a run of them that failed in the same run of
// the card, as hive log counts it, each test that failed goes to the repo's
// place for issues, as the pr step's cards for a case that the change doesn't
// explain do. Each is a case of its own, so the open issue for it gets a comment.
// When they are many, they likely share a cause, so all of them go to one issue.

import path from "node:path";
import { fromOfCase, fromOfMany, headOf, putInIssue } from "./card.ts";
import type { Entry, FailedTest } from "./log.ts";
import { linesOf, logOf, readLog } from "./log.ts";
import { flakyPairs } from "./log-summary.ts";
import type { Run } from "./run-types.ts";
import { factoryFor } from "./run-factory.ts";
import { readRepo } from "../repo/commands.ts";
import { worktreesOf, wrongWith } from "../git/worktree.ts";
import { HiveError } from "../error.ts";
import { plain } from "../plain.ts";
import { SpacesUnread, issueLabels } from "../space/space.ts";

/** How many different cases get an issue each. With more, there is one issue for all of them. */
const MOST_ISSUES = 3;

/** How many cases that one issue lists. */
const MOST_LISTED = 100;

/**
 * Files each test that failed in the runs that the newest passed run of all the
 * tests of `run`, in `checkout`, makes flaky, and says on stderr where each went.
 * More than MOST_ISSUES go to one issue, which is the open one that hive made for
 * such runs of the repo, as a comment, when there is one.
 * A new issue gets those of the labels that issueLabels gives that the tracker
 * has, where hive reads its labels, since the repo's watch starts it from Todo by
 * them. It gets none of them when the repo is in no space or in more than one,
 * nor when the spaces can't be read, which it says on stderr.
 * It files nothing when that run makes none flaky, when those named no test, when
 * the repo's hive.yaml names no place for issues, or when `run` is a benchmark's
 * trial. When filing fails, it says why once on stderr and files no more. It never
 * throws.
 */
export async function fileFlaky(checkout: string, run: Run): Promise<void> {
  if (run.trial !== undefined) return;
  try {
    const lines = linesOf(run, readLog(logOf(checkout)));
    const last = lines.findLast(({ step, event }) => step.endsWith("/tests") && (event === "passed" || event === "failed"));
    const pair = flakyPairs(lines).at(-1);
    if (last === undefined || pair?.passed !== last) return; // The newest run didn't pass, or made no run flaky.
    /** Each case with its test's name and the last of the runs that it failed in. */
    const tests = new Map<string, { name: string; failed: Entry }>();
    for (const failed of pair.failed) for (const test of failed.failedTests ?? []) tests.set(caseOf(test), { name: test.name, failed });
    if (tests.size === 0) return;
    const place = readRepo(checkout).issues;
    if (place === null) return;
    const repo = path.basename(worktreesOf(checkout).repo);
    const label = Object.values(factoryFor(run).steps).find(({ card }) => card !== "")?.card ?? "";
    const { id } = headOf(run.card);
    let labels: string[] = [];
    let unread: string | null = null; // Why hive couldn't tell the labels, when that is for another reason than that the repo is in no space or in more than one.
    try {
      labels = issueLabels(checkout);
    } catch (error) {
      // The issue is still worth filing with no labels, though no watch starts it then.
      if (error instanceof SpacesUnread) unread = error.why;
      else if (!(error instanceof HiveError)) unread = wrongWith(error);
    }
    /** Puts a card in an issue, and says where it went: `made` when that is a new one, or else `added`. */
    const file = async (card: { title: string; text: string; from: string }, made: string, added: string) => {
      const put = await putInIssue(place, { ...card, label }, labels);
      const { name: issue, title, link } = put.issue;
      say(`The tests failed on this same code in ${put.isNew ? made : added}: ${issue} ${title}, ${link}`);
      if (unread !== null && put.isNew && put.readsLabels) say(`${issue} has no Space/ or Repo/ label, so no watch starts it from Todo until you give it those that it needs. hive couldn't tell which space this repo is in: ${unread}`);
    };
    if (tests.size > MOST_ISSUES) {
      const title = `Find why ${tests.size} tests failed at once and then passed on the same code`;
      const text = textOfMany({ card: id, cases: [...tests.keys()], failed: pair.failed, passed: last });
      const runs = pair.failed.length;
      const so = runs === 1 ? `an earlier run, with ${tests.size} failed cases, so hive` : `${runs} earlier runs, with ${tests.size} failed cases between them, so hive`;
      await file({ title, text, from: fromOfMany(repo) }, `${so} made one issue for the ${runs === 1 ? "run" : "runs"}`, `${so} added it as a comment to the open issue for such runs`);
      return;
    }
    for (const [testCase, { name, failed }] of tests) {
      const text = cardText({ card: id, testCase, failed });
      const so = `an earlier run, so ${testCase} is flaky, and hive`;
      await file({ title: `Fix the flaky test: ${name}`, text, from: fromOfCase(repo, testCase) }, `${so} made it an issue`, `${so} added it as a comment to the open issue for its case`);
    }
  } catch (error) {
    say(`hive couldn't file the tests that failed on this same code in an earlier run as cards: ${wrongWith(error)}`);
  }
}

/** Says it on stderr, with a sign for each control character, since it has what others wrote: the test's name, the issue's title and what a tracker said. */
function say(text: string): void {
  console.error(plain(text));
}

/** The case of a test that failed, as the pr step's cards have it: its file from the repo's root and its full name, or the name alone when the report gave no file. */
function caseOf({ name, file }: FailedTest): string {
  return file === undefined ? name : `${file} > ${name}`;
}

/** The text of the card for a test that failed in the run `failed`, which is flaky, in the form that a factory's step with `x-card` gives for a case that the change doesn't explain, such as the pr step of `factories/default` of johngaynor/hive-factories. It is the same for a factory with no such step. It names no folder or machine, since the issue can be public. */
function cardText({ card, testCase, failed }: { card: string | null; testCase: string; failed: Entry }): string {
  const { commit, uncommitted } = failed;
  const on = commit === undefined ? "" : `It ran on the commit ${commit}${uncommitted === true ? ", with changes that weren't committed yet" : ""}.\n\n`;
  return [
    `A run of all the tests failed in the ${stepOf(failed)} step of ${card === null ? "a card" : `the card ${card}`}, and a later run of all of them passed on the same code.`,
    `The case:\n\n\`\`\`\n${testCase}\n\`\`\``,
    `${on}Since the same code passed in a later run, the card's change doesn't explain the failure.`,
  ].join("\n\n");
}

/** The text of the one card for the `failed` runs of all the tests of the card called `card`, which `passed` makes flaky, and whose different cases are `cases`. As cardText, it names no folder or machine, only whether a failed run had a dispatcher. */
function textOfMany({ card, cases, failed, passed }: { card: string | null; cases: string[]; failed: Entry[]; passed: Entry }): string {
  const runs = failed.length === 1 ? "A run" : `${failed.length} runs`;
  const more = cases.length - MOST_LISTED;
  const uncommitted = passed.uncommitted === true ? ", with changes that weren't committed yet" : "";
  return [
    `${runs} of all the tests of ${card === null ? "a card" : `the card ${card}`} failed, and a later run of all of them passed on the same code. So the card's change doesn't explain the failures, which may have one cause.`,
    `The ${cases.length} different cases that failed:\n\n\`\`\`\n${cases.slice(0, MOST_LISTED).join("\n")}\n\`\`\``,
    ...(more > 0 ? [`And ${more} more.`] : []),
    ...(passed.commit === undefined ? [] : [`The run that passed was on the commit ${passed.commit}${uncommitted}.`]),
    "How long each run took, without its wait for a machine, or for its turn when it had no dispatcher. The wait of a run in shards is the shortest wait of a shard:",
    [
      ...failed.map((line, i) => `- Failed run ${i + 1}, ${tookOf(line)}, ${line.waited === undefined ? "with no dispatcher" : "through the dispatcher"}${line.failedTests === undefined ? ", and hive's log doesn't say which tests failed in it" : ""}`),
      `- The run that passed, ${tookOf(passed)}`,
    ].join("\n"),
  ].join("\n\n");
}

/** The step of a run of the tests, by its line in the log, and how long the run took without its wait, as in `in the build step: 48 seconds`. */
function tookOf(line: Entry): string {
  const { seconds = 0, waited = 0, turn = 0 } = line;
  const took = Math.max(0, seconds - waited - turn);
  return `in the ${stepOf(line)} step: ${took} ${took === 1 ? "second" : "seconds"}`;
}

/** The name of the step that a line of the log on a run of its tests is of. */
function stepOf({ step }: Entry): string {
  return step.slice(0, -"/tests".length);
}
