// What the watch starts. Once a card has merged, it starts the issues that its
// issue, or any closed above it, was the last blocker of. It starts each issue
// in Todo of the Linear team that the repo's hive.yaml names, when nothing
// blocks it. And it starts the sub-issues that nothing blocks of a card that
// was broken down. Each is started only when the owner of hive's key put it
// where it is, and what became of it is said.

import { cardsFrom, hasCard } from "../card/breakdown.ts";
import { NotACard, readCard, whoPutThere } from "../card/card.ts";
import type { Closed, Dependent } from "../card/card.ts";
import { noteDid } from "../card/log.ts";
import { holdOf } from "../card/run-file.ts";
import type { Merged } from "../card/run-types.ts";
import { factoryOf, spaceLabel, whoseFactory } from "../spec/space.ts";
import { isStartedElsewhere, startCard } from "../card/start.ts";
import type { IssueName, PutThere, Todo } from "../trackers/tracker.ts";
import type { Watch } from "./watch.ts";
import { carryOn } from "./watch-carry.ts";
import { firstLine, isStopped, placeOf } from "./watch-common.ts";
import type { Asks } from "./watch-common.ts";
import { readSeen } from "./watch-file.ts";
import { isWorktree, wrongWith } from "../git/worktree.ts";

export { asMerged, asParent, startIssue, startNext, startTodo };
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
 * it. One that its status parks, such as in the backlog, is left there: a move
 * to Todo starts it. One that someone other than the owner of hive's key put in
 * its status is left too, as startIssue says. One that can't be
 * started doesn't keep the others from it. Gives back
 * false when the watch was stopped meanwhile, so that the next watch does the
 * rest: it goes on from what has a card by then.
 */
async function startNext(watch: Watch, merged: Pick<Merged, "factory">, issue: Closed, parents: Closed[], stop?: AbortSignal): Promise<boolean> {
  const seen = new Set<string>();
  if (!(await startAfter(watch, merged, issue, asMerged(issue), seen, stop))) return false;
  for (const parent of parents) if (!(await startAfter(watch, merged, parent, asParent(parent), seen, stop))) return false;
  return true;
}

/** Does what startNext says for what one issue blocked, other than the issues whose ids are in `seen`, and puts the rest there. `part` is how its lines name that one. */
async function startAfter(watch: Watch, merged: Pick<Merged, "factory">, { closing, dependents }: Closed, part: Part, seen: Set<string>, stop?: AbortSignal): Promise<boolean> {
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
    else if ((await startIssue(watch, merged.factory, issue, cause, stopped, stop)) === "halted") return false;
  }
  return true;
}

/** What has an issue started, or left alone, as the watch's lines say it: `since` and `free` come after "has started, since", and `after` after "didn't start" and "couldn't start". */
interface Cause {
  since: string;
  after: string;
  free: string;
  /** Whether every pass finds the issue again. Why it is left alone is then said only when that has changed since the last time, and not at all when something else started it first, such as a routine that made it. */
  once?: true;
}

/**
 * Whether the cancelled issue called `name` still blocks what waits for it,
 * since the repo has a card of it that was stopped from Linear, or that no pass
 * has stopped yet. One that the human stopped doesn't count. Nor does one that
 * has merged, whose worktree is still there while what it blocked is started.
 * One that can't be read does, for as long as its worktree is there.
 */
function stillBlocks({ repo }: Watch, name: string): boolean {
  return cardsFrom(repo, name).some((folder) => {
    try {
      return holdOf(folder).by() !== "you" && readSeen(folder)?.pull !== "merged";
    } catch {
      return isWorktree(folder);
    }
  });
}

/**
 * Starts the card of an issue that nothing should block any more, in the
 * factory in the folder `factory`, and doesn't wait for it. Says what became of
 * it, also when it can't be started. Gives back whether it has a card then, or
 * "halted" when `halted` said that the watch is to start none now, which may
 * also be why something went wrong. Nothing is said or done then. One whose
 * status `parked` names is left alone once it is read in full, so that one that
 * is still blocked, say, gives that reason. Any other starts only when the owner
 * of hive's key put it in its status, by a move or by making it there. Why one
 * isn't started for that is said once, whatever led to it, and one that someone
 * else put there is noted, by when it was last changed, `updatedAt`, so that
 * startTodo doesn't read it again until it changes.
 */
async function startIssue(watch: Watch, factory: string, issue: IssueName & { parked?: string | null; updatedAt?: string }, cause: Cause, halted: () => Promise<boolean>, stop?: AbortSignal): Promise<"started" | "left" | "halted"> {
  const { since, after, free, once } = cause;
  try {
    const card = await readCard(issue.link, ({ name }) => stillBlocks(watch, name));
    let put: Awaited<ReturnType<typeof whoPutThere>> = "unchecked";
    // Linear is asked only once what needs no request leaves the issue to start.
    if ((issue.parked ?? null) === null && !hasCard(watch.repo, issue.name)) {
      try {
        put = await whoPutThere(issue.link);
      } catch (error) {
        if (await halted()) return "halted";
        const why = wrongWith(error);
        const text = `Who moved it to its status or made it there couldn't be read, so it wasn't started: ${firstLine(why)}`;
        // Only Todo finds an issue again on the next pass. What else leads to one tries once.
        const then = once ? ", and tries again on the next pass:" : `. Once you have checked who did, start it with hive run: ${issue.link}`;
        tell(watch, issue.name, text, `hive couldn't read who moved ${issue.name} to its status or made it there, so it didn't start it${then}\n${why}`, true);
        return "left";
      }
    }
    if (await halted()) return "halted";
    // Nothing may be waited for from here until the card has its run. Another card that merged may have blocked the issue too, and start it meanwhile.
    if (hasCard(watch.repo, issue.name)) {
      if (!once) leaveIssue(watch, issue, cause, "it has a card already");
      return "started";
    }
    if ((issue.parked ?? null) !== null) {
      leaveIssue(watch, issue, cause, `it is in ${issue.parked}: ${free}, and a move to Todo starts it`);
      return "left";
    }
    if (put === null) return "left"; // It has left its status meanwhile, and what it went to says what becomes of it.
    if (put !== "unchecked" && put.by !== "owner") {
      notOwners(watch, issue, put);
      return "left";
    }
    const started = startCard(watch.repo, factory, card, true);
    const { folder } = started.run;
    watch.todoSaid.delete(issue.name);
    watch.othersPut.delete(issue.name);
    tell(watch, issue.name, `Started, since ${since}`, `${issue.name} has started, since ${since} and ${free}. It runs in ${folder}, on the branch ${started.branch}, through ${whoseFactory(started.run.factory)}.`);
    carryOn(watch, started.run, started.free, stop, async () => {
      if (card.begin !== undefined) watch.on.chained?.(await card.begin());
      return stop === undefined || !(await isStopped(stop));
    });
    return "started";
  } catch (error) {
    if (await halted()) return "halted";
    if (error instanceof NotACard) {
      leaveIssue(watch, issue, cause, error.reason);
      return "left";
    }
    if (once && isStartedElsewhere(error, watch.repo, issue.name)) return "left";
    const why = wrongWith(error);
    tell(watch, issue.name, `Couldn't be started ${after}: ${firstLine(why)}`, `hive couldn't start ${issue.name} ${after}: ${issue.link}\n${why}`, once);
    return "left";
  }
}

/**
 * Says once that an issue isn't started, since someone other than the owner of
 * hive's key put it in its status, or Linear doesn't say who did, and how to
 * start it. The line is the same whatever led to the issue, so that a merge and
 * Todo don't both say it. One that someone else put there is noted, as
 * startIssue says.
 */
function notOwners(watch: Watch, { name, link, updatedAt }: IssueName & { updatedAt?: string }, { by, status }: PutThere): void {
  const who = by === "other" ? "someone other than the owner of hive's Linear key moved it" : "Linear doesn't say who moved it";
  const why = `${who} to ${status} or made it there`;
  tell(watch, name, `Not started, since ${why}`, `hive didn't start ${name}, since ${why}. Only that owner starts it: move it to Todo with that account, or start it with hive run: ${link}`, true);
  if (by === "other" && updatedAt !== undefined) watch.othersPut.set(name, updatedAt);
}

/** Says why the watch doesn't start an issue. */
function leaveIssue(watch: Watch, { name, link }: IssueName, { after, once }: Cause, reason: string): void {
  tell(watch, name, `Not started ${after}, since ${reason}`, `hive didn't start ${name} ${after}, since ${reason}: ${link}`, once);
}

/** Says what became of the issue called `name`: `line` in the terminal, and `did` in Herdr's Watch tab. With `once`, it says nothing when that is what it said last of `name`. */
function tell(watch: Watch, name: string, did: string, line: string, once?: true): void {
  if (once) {
    if (watch.todoSaid.get(name) === line) return;
    watch.todoSaid.set(name, line);
  }
  watch.on.chained?.(line);
  noteDid(watch.repo, { name, text: did });
}

/** What an issue that the watch starts from Todo is started by, as its lines say it. */
const FROM_TODO: Cause = { since: "it is in Todo", after: "from Todo", free: "nothing blocks it", once: true };

/**
 * Starts each issue that is in Todo in the place that the repo's hive.yaml names
 * in `issues`, when its tracker has a Todo, and nothing blocks it, its parent,
 * or a card in the repo. A cancelled blocker blocks as stillBlocks says. Of those,
 * it starts only the ones with the label of the repo's space, as spaceLabel gives
 * it. It says nothing of one with another space's label, and says once why it
 * doesn't start one with no Space label at all. Of those it starts only one that
 * the owner of hive's key put in Todo, as startIssue says. One that someone else
 * put there isn't read again until it changes. Each is
 * started in the factory that the repo's space names by then, and none is when
 * that can't be told. Before it reads the list, it has the tracker make the
 * space's label, and its group, where the team has neither, as makeLabel does,
 * and says once what it made. When that fails, it reads no list and starts none.
 * It goes by what a list of them says first, and says
 * nothing of one that it leaves alone by that, since every pass finds it again.
 * What it says of one that can't be started, of a factory that can't be told, of
 * a label that can't be made and of a list that can't be read, it says once,
 * until that changes. An issue may
 * have been made just now, by something that is starting it itself, such as a
 * routine: the one that comes first starts it, and the watch says nothing when
 * that is the other. It comes after the cards are looked at, so that what a
 * merge started has a card by then.
 */
async function startTodo(watch: Watch, asks: () => Asks, stop?: AbortSignal): Promise<void> {
  const halted = async () => watch.ending || (stop !== undefined && (await isStopped(stop)));
  if (watch.ending || stop?.aborted) return;
  const named = placeOf(watch, asks, "todo");
  if (named === null) return;
  const { place, tracker } = named;

  let factory: string;
  let label: string;
  try {
    factory = factoryOf(watch.repo);
    label = spaceLabel(watch.repo); // It can't throw once factoryOf hasn't, since both go by spaceOf.
  } catch (error) {
    if (await halted()) return;
    const why = wrongWith(error);
    tell(watch, place, `None of its issues in Todo is started: ${firstLine(why)}`, `hive starts none of the issues in Todo of the team ${place}:\n${why}`, true);
    return;
  }
  if (tracker.makeLabel !== undefined) {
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
      !watch.othersPut.has(issue.name), // Someone else put it there, and it hasn't changed since.
  );
  for (const issue of free) {
    if (!issue.labels.includes(label)) {
      // One with the label of another space is that space's, as its own watch starts it, so this says nothing of it.
      if (!issue.labels.some((one) => one.startsWith("Space/"))) leaveIssue(watch, issue, FROM_TODO, `it has no Space label: give it ${label} to start it`);
      continue;
    }
    if ((await startIssue(watch, factory, issue, FROM_TODO, halted, stop)) === "halted") return;
  }
}
