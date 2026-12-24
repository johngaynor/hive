// Files the tests of a flaky run of a card as cards: when a run of all the
// tests passes on the same code as a run of them that failed in the same run of
// the card, as hive log counts it, each test that failed goes to the repo's
// place for issues, as the pr step's cards for a case that the change doesn't
// explain do. Each is a case of its own, so the open issue for it gets a comment.

import path from "node:path";
import { fromOfCase, headOf, putInIssue } from "./card.ts";
import type { FailedTest } from "./log.ts";
import { linesOf, logOf, readLog } from "./log.ts";
import { flakyPairs } from "./log-summary.ts";
import type { Run } from "./run-types.ts";
import { factoryFor } from "./run-factory.ts";
import { readRepo } from "../repo/commands.ts";
import { worktreesOf, wrongWith } from "../git/worktree.ts";
import { HiveError } from "../error.ts";
import { plain } from "../plain.ts";
import { SpacesUnread, issueLabels } from "../space/space.ts";

/**
 * Files each test that failed in the runs that the newest passed run of all the
 * tests of `run`, in `checkout`, makes flaky, and says on stderr where each went.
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
    const tests = new Map<string, FailedTest>();
    for (const { failedTests } of pair.failed) for (const test of failedTests ?? []) tests.set(caseOf(test), test);
    if (tests.size === 0) return;
    const place = readRepo(checkout).issues;
    if (place === null) return;
    const repo = path.basename(worktreesOf(checkout).repo);
    const label = Object.values(factoryFor(run).steps).find(({ card }) => card !== "")?.card ?? "";
    const step = last.step.slice(0, -"/tests".length);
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
    for (const [testCase, { name }] of tests) {
      const title = `Fix the flaky test: ${name}`;
      const text = cardText({ step, card: id, testCase, commit: last.commit, uncommitted: last.uncommitted === true });
      const put = await putInIssue(place, { title, text, label, from: fromOfCase(repo, testCase) }, labels);
      const { name: issue, title: its, link } = put.issue;
      const how = put.isNew ? "hive made it an issue" : "hive added it as a comment to the open issue for its case";
      say(`The tests failed on this same code in an earlier run, so ${testCase} is flaky, and ${how}: ${issue} ${its}, ${link}`);
      if (unread !== null && put.isNew && put.readsLabels) say(`${issue} has no Space/ or Repo/ label, so no watch starts it from Todo until you give it those that it needs. hive couldn't tell which space this repo is in: ${unread}`);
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

/** The text of the card for a test of a flaky run, in the form that a factory's step with `x-card` gives for a case that the change doesn't explain, such as the pr step of hive's factory default. It is the same for a factory with no such step. It names no folder or machine, since the issue can be public. */
function cardText({ step, card, testCase, commit, uncommitted }: { step: string; card: string | null; testCase: string; commit: string | undefined; uncommitted: boolean }): string {
  const where = card === null ? `the ${step} step of a card` : `the ${step} step of the card ${card}`;
  const on = commit === undefined ? "" : `It ran on the commit ${commit}${uncommitted ? ", with changes that weren't committed yet" : ""}.\n\n`;
  return [
    `A run of all the tests failed in ${where}, and the next run of all of them passed on the same code.`,
    `The case:\n\n\`\`\`\n${testCase}\n\`\`\``,
    `${on}The same code passed in the next run, with nothing changed in between, so the card's change doesn't explain the failure.`,
  ].join("\n\n");
}
