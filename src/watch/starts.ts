// What the watch starts. Once a card has merged, it starts the issues that its
// issue, or any closed above it, was the last blocker of, and that are for this
// repo of its space. It starts each issue in Todo of the Linear team that the
// repo's hive.yaml names, when nothing blocks it and claude can be started, a few in each pass. And it starts the sub-issues that nothing blocks of a card that
// was broken down. Each is started only when the owner of hive's key put it
// where it is, and what became of it is said.

import { hasCard } from "../card/breakdown.ts";
import { claudeStarts } from "../agent/claude.ts";
import type { Closed, Dependent } from "../card/card.ts";
import { noteEvent } from "../card/events.ts";
import { noteDid } from "../card/log.ts";
import type { Run } from "../card/run-types.ts";
import { factoryOf, repoInSpace, repoOfIssue, spaceLabel, whyNotHere } from "../space/space.ts";
import type { RepoInSpace } from "../space/space.ts";
import type { Todo } from "../trackers/tracker.ts";
import type { Watch } from "./types.ts";
import { leaveIssue, startIssue, stillBlocks, tell } from "./carry.ts";
import type { Cause } from "./carry.ts";
import { firstLine, isStopped, placeOf } from "./common.ts";
import type { Asks } from "./common.ts";
import { wrongWith } from "../git/worktree.ts";

export { asMerged, asParent, startNext, startTodo };
export type { Part };

/** An issue that a merge closed, by its name, and what the watch's lines say became of it, after `since` and after `after`. */
interface Part {
  name: string;
  since: string;
  after: string;
}

/** The issue of a merged card, and one above that, as a Part. */
const asMerged = ({ closing: { name } }: Closed): Part => ({ name, since: "has merged", after: "merged" });
const asParent = ({ closing: { name } }: Closed): Part => ({ name, since: "is closed", after: "was closed" });

/**
 * Starts each issue that the issue of `merged` blocked, or one of `parents`, the
 * ones above it that are closed too, and that nothing blocks any more, in the
 * same factory. Says what became of every one, once also when several blocked
 * it. One that its labels don't give to this repo of the space is left, as
 * startIssue says, where its tracker reads labels. One that its status parks,
 * such as in the backlog, is left there: a move to Todo starts it. One that
 * someone other than the owner of hive's key put in its status, or changed the
 * text of since, is left too, as startIssue says. One that can't be started doesn't keep the others from it.
 * Gives back
 * false when the watch was stopped meanwhile, so that the next watch does the
 * rest: it goes on from what has a card by then.
 */
async function startNext(watch: Watch, merged: Pick<Run, "factory" | "from" | "imports">, issue: Closed, parents: Closed[], stop?: AbortSignal): Promise<boolean> {
  const seen = new Set<string>();
  if (!(await startAfter(watch, merged, issue, asMerged(issue), seen, stop))) return false;
  for (const parent of parents) if (!(await startAfter(watch, merged, parent, asParent(parent), seen, stop))) return false;
  return true;
}

/** Does what startNext says for what one issue blocked, other than the issues whose ids are in `seen`, and puts the rest there. `part` is how its lines name that one. */
async function startAfter(watch: Watch, merged: Pick<Run, "factory" | "from" | "imports">, { closing, dependents }: Closed, part: Part, seen: Set<string>, stop?: AbortSignal): Promise<boolean> {
  const { name } = part;
  const cause = { since: `${name} ${part.since}`, after: `after ${name} ${part.after}`, free: "nothing blocks it any more" };
  const stopped = async () => stop !== undefined && (await isStopped(stop));

  if (await stopped()) return false; // It may be why the issue couldn't be closed.
  if (closing.closed === null) {
    noteDid(watch.repo, { name, text: "Couldn't be closed, so nothing that it blocks was started" }); // The terminal has it from leftOpen.
    return true;
  }
  let issues: Dependent[];
  try {
    issues = (await dependents?.()) ?? [];
  } catch (error) {
    if (await stopped()) return false;
    const why = wrongWith(error);
    tell(watch, name, `Couldn't read what it blocks, so nothing was started: ${firstLine(why)}`, `hive couldn't read what ${name} blocks, so it started none of that. Start it yourself with hive run: ${closing.link}\n${why}`);
    return true;
  }

  for (const issue of issues) {
    if (seen.has(issue.id)) continue;
    seen.add(issue.id);
    if (issue.elsewhere !== null) leaveIssue(watch, issue, cause, `it is in another ${issue.elsewhere}`);
    else if ((await startIssue(watch, merged, issue, cause, stopped, stop)) === "halted") return false;
  }
  return true;
}

/** What an issue that the watch starts from Todo is started by, as its lines say it. */
const FROM_TODO: Cause = { since: "it is in Todo", after: "from Todo", free: "nothing blocks it", once: true };

/** How many issues in Todo one pass starts at most, so that a pile of new ones doesn't start dozens of agents in one go on one computer. */
const MOST_STARTS = 5;

/**
 * Starts each issue that is in Todo in the place that the repo's hive.yaml names
 * in `issues`, when its tracker has a Todo, and nothing blocks it, its parent,
 * or a card in the repo. A cancelled blocker blocks as stillBlocks says. Of those,
 * it starts only the ones with the label of the repo's space, as spaceLabel gives
 * it. It says nothing of one with another space's label, and says once why it
 * doesn't start one with no Space label at all. Of those it starts only the ones
 * that are for this repo of the space, as repoOfIssue says. It says nothing of
 * one for another repo, and says once why it doesn't start one that is for none
 * of them, or that has no Repo label where the space has several repos. Of those
 * it starts only one that
 * the owner of hive's key put in Todo, and that no one else changed the text of
 * since, as startIssue says. One that someone else put there or changed isn't
 * read again until it changes. Each is
 * started in the factory that the repo's space names by then, and none is when
 * that can't be told or isn't for the repo. Before it reads the list, it has
 * the tracker make the space's label, and the repo's where the space has several,
 * each with its group, where the team has neither, as makeLabel does, and says
 * once what it made. When either fails, it reads no list and starts none.
 * It goes by what a list of them says first, and says
 * nothing of one that it leaves alone by that, since every pass finds it again.
 * What it says of one that can't be started, of a factory that can't be told or
 * isn't for the repo, of a label that can't be made and of a list that can't be
 * read, it says once, until that changes. An issue may have been made just now,
 * by something that is starting it itself, such as a routine: the one that comes
 * first starts it, and the watch says nothing when that is the other.
 * Before it reads each in full to start it, it asks whether claude can be started, as claudeStarts
 * does. When it can't, this pass starts none any more, and cantStart says why.
 * Once MOST_STARTS have started, it looks at no more of the list and says nothing
 * of the rest, which the next passes come to. What counts is
 * what startIssue gives back as started, so one that it leaves alone doesn't, but
 * one that it finds a card of by then, which something else started, does.
 * It comes after the cards are looked at, so that what a merge started has a card
 * by then.
 */
async function startTodo(watch: Watch, asks: () => Asks, stop?: AbortSignal): Promise<void> {
  const halted = async () => watch.ending || (stop !== undefined && (await isStopped(stop)));
  if (watch.ending || stop?.aborted) return;
  const named = placeOf(watch, asks, "todo");
  if (named === null) return;
  const { place, tracker } = named;

  let factory: string;
  let spaces: string;
  let repo: RepoInSpace;
  try {
    factory = factoryOf(watch.repo);
    spaces = spaceLabel(watch.repo);
    repo = repoInSpace(watch.repo);
  } catch (error) {
    if (await halted()) return;
    const why = wrongWith(error);
    tell(watch, place, `None of its issues in Todo is started: ${firstLine(why)}`, `hive starts none of the issues in Todo of the team ${place}:\n${why}`, true);
    return;
  }
  for (const label of repo.label === null ? [spaces] : [spaces, repo.label]) {
    if (tracker.makeLabel === undefined) break;
    let made: "there" | "made" | "made-group";
    try {
      made = await tracker.makeLabel(place, label);
    } catch (error) {
      if (await halted()) return;
      const why = wrongWith(error);
      tell(watch, place, `None of its issues in Todo is started, since the label ${label} couldn't be made: ${firstLine(why)}`, `hive starts none of the issues in Todo of the team ${place}, since it couldn't make the label ${label} there:\n${why}`, true);
      return;
    }
    // Once it is made, the next pass finds it there, so this is said once.
    const group = label.slice(0, label.indexOf("/"));
    if (made === "made") tell(watch, place, `Made the label ${label}`, `hive made the label ${label} in the team ${place}, since an issue in Todo needs it to start.`);
    if (made === "made-group") tell(watch, place, `Made the label ${label} and its group ${group}`, `hive made the label ${label} in the team ${place}, and its group ${group}, since an issue in Todo needs it to start.`);
  }
  let todo: Todo[];
  try {
    todo = await tracker.todo!(place);
  } catch (error) {
    if (await halted()) return;
    const why = wrongWith(error);
    tell(watch, place, `Its issues in Todo couldn't be read, so none was started: ${firstLine(why)}`, `hive couldn't read the issues in Todo of the team ${place}, so it started none of them:\n${why}`, true);
    return;
  }
  // Only now, so that what was said of each issue in Todo holds until its team can be read again.
  for (const name of watch.todoSaid.keys()) if (!todo.some((issue) => issue.name === name)) watch.todoSaid.delete(name);
  for (const [name, updatedAt] of watch.othersPut) if (!todo.some((issue) => issue.name === name && issue.updatedAt === updatedAt)) watch.othersPut.delete(name);
  const isBlocked = ({ blocked, canceled }: Pick<Todo, "blocked" | "canceled">) => blocked || canceled.some((name) => stillBlocks(watch, name));
  const free = todo.filter(
    (issue) =>
      !issue.subIssues &&
      !isBlocked(issue) &&
      !hasCard(watch.repo, issue.name) &&
      (issue.parent === null || (!isBlocked(issue.parent) && !hasCard(watch.repo, issue.parent.name))) &&
      !watch.othersPut.has(issue.name), // Someone else put it there, changed its text, wrote or changed its parent's, or put it under that parent, and it hasn't changed since the watch saw that.
  );
  let count = 0;
  let isSlow = false; // Whether claude started but was slow to say its version, so that this pass doesn't wait for that again.
  for (const issue of free) {
    if (!issue.labels.includes(spaces)) {
      // One with the label of another space is that space's, as its own watch starts it, so this says nothing of it.
      if (!issue.labels.some((one) => one.startsWith("Space/"))) leaveIssue(watch, issue, FROM_TODO, `it has no Space label: give it ${spaces} to start it`);
      continue;
    }
    const whose = repoOfIssue(issue.labels, repo);
    if (whose.is === "other") continue; // That one's watch starts it, so this says nothing of it.
    const reason = whyNotHere(whose, repo);
    if (reason !== null) {
      leaveIssue(watch, issue, FROM_TODO, reason);
      continue;
    }
    if (!isSlow) {
      const { why, slow } = await claudeStarts(watch.repo, stop);
      if (why !== null) {
        if (!(await halted())) cantStart(watch, place, why);
        return;
      }
      watch.claudeSaid = null;
      isSlow = slow;
    }
    const became = await startIssue(watch, { factory }, issue, FROM_TODO, halted, stop);
    if (became === "halted") return;
    if (became === "started" && ++count === MOST_STARTS) return;
  }
}

/** Says why claude can't be started, so that no issue in Todo of the team `place` is, unless that is what it said last. It writes the event only when claude could be started before that. */
function cantStart(watch: Watch, place: string, why: string): void {
  if (watch.claudeSaid === why) return;
  const isNew = watch.claudeSaid === null;
  watch.claudeSaid = why;
  tell(watch, place, `None of its issues in Todo is started: ${why}`, `hive starts none of the issues in Todo of the team ${place}, since ${why}. It starts them once claude can be started.`);
  if (isNew) noteEvent("cant-start", () => ({ repo: watch.repo, summary: `No issue in Todo is started: ${why}` }));
}
