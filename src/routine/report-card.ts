// Does a routine for `hive do`, prints its report, and sees to the card that it
// gives: puts it in an issue where the repo says to, and starts the card of a new
// one. It prints only through the Tell that its caller gives it.

import { linked, putInIssue, startHint } from "../card/card.ts";
import type { NewIssue, ReportCard } from "../card/card.ts";
import { routineUnderWay } from "../card/detach.ts";
import type { Tell } from "../card/go-on.ts";
import { startIssueCard } from "../card/issue-start.ts";
import type { IssueStart } from "../card/issue-start.ts";
import { wrongWith } from "../git/worktree.ts";
import { issueLabels } from "../space/space.ts";
import { noteCard } from "./ended.ts";
import { runRoutine } from "./routine.ts";

/** Does the routine called `name`, in `folder`, on the checkout `from`, prints its report, and sees to its card. Gives back whether the routine was cut short before its report. */
export async function runToReport(folder: string, name: string, from: string, tell: Tell): Promise<boolean> {
  let left = "";
  try {
    const report = await runRoutine(folder, from, {
      start: ({ step, agent }) => tell.say(`Running ${step.name}, with ${agent.name}. This can take a while, since the agent may run the tests many times.`),
      started: () => routineUnderWay(from, name),
      doing: tell.doing,
      left: (own, why) => (left = `The routine's own checkout is still there, since it can't be removed: ${why}\nTo remove it:\n  git worktree remove --force --force "${own}"`),
    });
    if (report === null) return true;
    tell.say(`\n${report.text}\nThe report is kept in ${report.file}${report.runs === 0 ? "" : "\nThe output of each run is beside it."}`);
    const { card } = report;
    if (card === null) tell.say("\nThere is no card to make.");
    else if (card !== undefined) await giveCard(card, report.file, from, tell);
    if (report.problem !== null) tell.fail(report.problem);
    return false;
  } finally {
    if (left !== "") tell.complain(left);
  }
}

/** Puts a routine's card in an issue where the repo says to: a new one, with the label of the repo's space where there is one, and the repo's own where that has several, which hive then starts, or a comment on the routine's open one, which it doesn't. Where the repo says nothing, or that can't be done, the card is printed, for the human to make. What became of it is noted for the Dashboard, with the routine whose report is in `file`. */
async function giveCard({ place, ...card }: ReportCard, file: string, from: string, tell: Tell): Promise<void> {
  const printed = `\nThe card to make, with the label ${card.label}:\n\n${card.title}\n\n${card.text}`;
  if (place === null) {
    noteCard(file, { what: "printed" });
    return tell.say(printed);
  }
  let labels: string[];
  try {
    labels = issueLabels(from);
  } catch {
    labels = []; // The repo is in no space, or in more than one, which startMade says once the issue is made.
  }
  let put: Awaited<ReturnType<typeof putInIssue>>;
  try {
    put = await putInIssue(place, card, labels);
  } catch (error) {
    noteCard(file, { what: "failed", why: wrongWith(error) });
    tell.say(printed);
    return tell.fail(`hive couldn't put the card in an issue, so do that yourself, as a comment if this routine has an open one. ${wrongWith(error)}`);
  }
  const { issue } = put;
  const { name, title, link } = issue;
  const became = { what: put.isNew ? "made" : "added", issue: { name, title, link } } as const;
  noteCard(file, became); // Before it starts, so that the issue is known also when hive is killed meanwhile.
  if (!put.isNew) return tell.say(`\nhive added what it found to the routine's open issue, as a comment: ${linked(issue)}`);
  const missing = put.labelled ? "" : `\nIt has no label, since there is no label ${card.label} there, and hive makes none.`;
  tell.say(`\nhive made the card an issue: ${linked(issue)}${missing}`);
  const why = startMade(from, put, card.label, await startIssueCard(from, put, card.label), tell);
  if (why !== null) noteCard(file, { ...became, why });
}

/** Says what came of the start of the card of an issue that hive do has just made in the repo that `from` is of, as `started` has it. When it couldn't be started, it says how to start it, and gives back why, or else null. */
function startMade(from: string, { issue, labelled, readsLabels }: NewIssue, label: string, started: IssueStart, tell: Tell): string | null {
  for (const line of started.said) tell.say(line);
  if (started.became === "elsewhere") {
    tell.say("Something else, such as hive watch, has started the card already, so hive do leaves it to that.");
    return null;
  }
  const code = started.apart === undefined ? undefined : tell.apart(started.apart); // It prints why, when that isn't 0.
  if (started.became === "started") return null;
  const { why, folder } = started;
  if (folder === undefined) {
    tell.fail(`hive couldn't start the card. ${why}\nTo start it${startHint({ labelled, readsLabels }, label)}:\n${tell.commands(from, `run ${issue.link}`)}`);
    return why;
  }
  tell.fail(`The card has its worktree, but hive couldn't run it there.${code === undefined ? ` ${why}` : ""} Its issue is ${linked(issue)}\nOnce that is put right, go on with it:\n${tell.commands(folder, "resume")}`);
  return why;
}
