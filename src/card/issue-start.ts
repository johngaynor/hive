// Starts a card for `hive run` and the like, and the card of an issue that hive
// has just made, such as one that a step's hand-off or a routine's report gave.
// It prints nothing itself: what a start has to say goes to its caller.

import { readCard } from "./card.ts";
import type { Card, NewIssue } from "./card.ts";
import { startApart } from "./detach.ts";
import type { Apart } from "./detach.ts";
import type { CardStart, Run } from "./run-types.ts";
import { isStartedElsewhere, startCard } from "./start.ts";
import { worktreesOf, wrongWith } from "../git/worktree.ts";
import { factoryOf, whoseFactory } from "../space/space.ts";

/** Starts the card in the repo that `from` is of, says where it runs and through whose factory with `tell`, moves its issue, and does `work` on its run while that is kept to this hive. `own` is the factory's own folder when `factory` is what that was expanded into, and `imports` then has the SHAs that its import files named. */
export async function begin(from: string, factory: string, card: Card, work: (run: Run) => Promise<void>, tell: (line: string) => void, own?: string, imports?: Run["imports"]): Promise<void> {
  const { run, branch, free } = startCard(from, factory, card, false, own, imports);
  try {
    tell(`The card runs in ${run.folder}, on the branch ${branch}, through ${whoseFactory(run.from ?? run.factory)}.`);
    if (card.begin !== undefined) tell(await card.begin()); // Only now, so that a card that doesn't start moves nothing.
    await work(run);
  } finally {
    free();
  }
}

/**
 * What came of the start of the card of an issue that hive made: it started, with
 * the step that it starts at, something else such as a watch started it first, or
 * it couldn't be started, with why, and its worktree when it got one. `said` is
 * what the start had to say until then, and `apart` what the hive that runs the
 * card said, when one was started.
 */
export type IssueStart =
  | { became: "started"; step: string; said: string[]; apart: Apart }
  | { became: "elsewhere"; said: string[] }
  | { became: "failed"; why: string; folder?: string; said: string[]; apart?: Apart };

/**
 * Starts the card of an issue that hive has just made, in the repo that `from` is
 * of, in the factory that the repo's space names, at the step that `label` leads
 * to, whether or not the issue has it. Another hive runs it, which goes on once
 * this one has ended. When something else started it first, such as a watch that
 * found the issue in Todo, it leaves the card to that. It prints nothing, and
 * gives back what came of it.
 */
export async function startIssueCard(from: string, { issue }: Pick<NewIssue, "issue">, label: string): Promise<IssueStart> {
  const said: string[] = [];
  let folder = "";
  let start = "";
  try {
    const factory = factoryOf(from);
    const card = await readCard(issue.link);
    const work = async (run: Run) => {
      folder = run.folder;
      start = run.start ?? "";
    };
    await begin(from, factory, { ...card, labels: [...card.labels, label] }, work, (line) => said.push(line));
  } catch (error) {
    if (isStartedElsewhere(error, from, issue.name)) return { became: "elsewhere", said };
    return { became: "failed", why: wrongWith(error), said };
  }
  try {
    const apart = await startApart(folder, ["resume"]);
    if ("kept" in apart || apart.code === 0) return { became: "started", step: start, said, apart };
    return { became: "failed", why: apart.said.trim() || `hive resume ended with ${apart.code}`, folder, said, apart };
  } catch (error) {
    return { became: "failed", why: wrongWith(error), folder, said };
  }
}

/** Starts the card of an issue that hive made of the card that a step of the run in `folder` gave, as startIssueCard does, and gives back what came of it for the step's hand-off. It never throws. */
export async function startStepsCard(folder: string, made: Pick<NewIssue, "issue">, label: string): Promise<CardStart> {
  try {
    const started = await startIssueCard(worktreesOf(folder).repo, made, label);
    if (started.became === "started") return { started: started.step, runs: started.said[0] }; // The first that begin says is where the card runs.
    if (started.became === "elsewhere") return { elsewhere: true };
    return { why: started.why, ...(started.folder === undefined ? {} : { folder: started.folder }) };
  } catch (error) {
    return { why: wrongWith(error) };
  }
}
