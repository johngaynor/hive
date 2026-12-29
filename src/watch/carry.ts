// How the watch runs a card on. The steps of a card run in a hive of the card's
// own, which the watch starts and follows, and whose hand-offs it tells of. A
// card that ends in a breakdown has its sub-issues made by the watch, which
// starts those that nothing blocks, and clears the card away. Starting the card
// of an issue is here too, for starts.ts, since it carries the card on.

import { setTimeout } from "node:timers/promises";
import { cardsFrom, hasCard, howStand, makeSlices, startFree } from "../card/breakdown.ts";
import { startCarrying } from "../card/detach.ts";
import { END } from "../factory/factory.ts";
import type { Factory } from "../factory/factory.ts";
import { noteDid } from "../card/log.ts";
import { isFinished, position, waitsFor } from "../card/position.ts";
import { factoryFor } from "../card/run-factory.ts";
import { carriedIn, handRun, holdOf, lockRun, readRun } from "../card/run-file.ts";
import type { Run, Slice } from "../card/run-types.ts";
import { isSeenTo } from "../card/step.ts";
import type { Watch } from "./types.ts";
import { firstLine, isStopped, issueOf, nameOf, orFree } from "./common.ts";
import { readSeen } from "./file.ts";
import { NotACard, readCard, whoPutThere } from "../card/card.ts";
import { isStartedElsewhere, startCard } from "../card/start.ts";
import { repoInSpace, repoOfIssue, whoseFactory, whyNotHere } from "../space/space.ts";
import type { IssueName, PutThere } from "../trackers/tracker.ts";
import { dropWorktree, isWorktree, wrongWith } from "../git/worktree.ts";

export { carryOn, leaveIssue, pickUp, startIssue, stillBlocks, tell };
export type { Cause };

/** A card's hold, which has to be asked for while its worktree is there. */
type Hold = ReturnType<typeof holdOf>;

/** Has `go` done as work on the card in `folder`, and doesn't wait for it. `after` comes once it has ended, however it did. */
function workOn(watch: Watch, folder: string, hold: Hold, go: () => Promise<void>, after = () => {}): void {
  const work = go()
    .catch((error: unknown) => {
      if (!hold.isOn()) watch.stuck.set(folder, wrongWith(error)); // One that the human stopped isn't stuck once they go on with it.
    })
    .finally(() => {
      watch.working.delete(folder); // First, since keepWatch waits until none is left, also when the lock can't be let go of.
      watch.apart.delete(folder);
      after();
    });
  watch.working.set(folder, work);
}

/**
 * Runs the card on as one that this watch works on, in a hive of its own, and
 * doesn't wait for it. `first` comes before its steps, and says whether they are
 * to run. `free` lets go of the run, and is called unless that hive has been
 * handed it, also when this throws. A card that is at its breakdown has no steps left, so the watch
 * makes its sub-issues itself.
 */
function carryOn(watch: Watch, run: Run, free: () => void, stop?: AbortSignal, first = async () => true): void {
  const { folder } = run;
  const hold = orFree(free, () => holdOf(folder)); // Asked for now, since git can't say once the card's worktree has gone.
  watch.stuck.delete(folder);
  let isHanded = false;
  const go = async () => {
    if (!(await first()) || stop?.aborted || watch.ending || hold.isOn()) return;
    if (isSliced(run)) return makeSubIssues(watch, run, hold, stop);
    const carried = carriedIn(folder);
    const hive = await startCarrying(folder);
    try {
      carried.begin({ pid: hive.pid, told: run.handoffs.length });
      handRun(folder, hive.pid);
    } catch (error) {
      hive.drop();
      carried.drop();
      throw error;
    }
    isHanded = true;
    await follow(watch, folder, hold, carried, hive.pid, stop, hive.ended);
  };
  workOn(watch, folder, hold, go, () => {
    if (!isHanded) free();
  });
}

/** Goes on with the card in `folder` when a watch before this one has started a hive for it. While that still runs, this watch follows it. Otherwise it only tells what that one did which nobody has told of. */
function pickUp(watch: Watch, folder: string, stop?: AbortSignal): void {
  const carried = carriedIn(folder);
  const note = carried.note();
  if (note === null) return;
  if (mayBeGoing(carried, note.pid)) {
    const hold = holdOf(folder);
    workOn(watch, folder, hold, () => follow(watch, folder, hold, carried, note.pid, stop));
  } else {
    tellHandoffs(watch, carried);
    carried.drop();
  }
}

/** Whether the hive `pid` still has the card, which it is taken to when ps can't say, so that it is asked again. */
function mayBeGoing(carried: ReturnType<typeof carriedIn>, pid: number): boolean {
  try {
    return carried.isGoing(pid);
  } catch {
    return true;
  }
}

const SECOND = 1000;

/**
 * Follows the card's own hive, whose process is `pid`, until it has ended, and
 * tells each hand-off. Once `stop` has come, it interrupts that hive. A card that
 * ended in a breakdown is broken down, unless `stop` or the human's own stop has
 * come by then, or this watch is about to end. `ended` aborts when the hive ends,
 * if this process is the one that started it.
 */
async function follow(watch: Watch, folder: string, hold: Hold, carried: ReturnType<typeof carriedIn>, pid: number, stop?: AbortSignal, ended?: AbortSignal): Promise<void> {
  watch.apart.add(folder);
  const wake = AbortSignal.any([stop, ended].filter((signal) => signal !== undefined));
  let isInterrupted = false;
  let isTold = false;
  for (;;) {
    const going = mayBeGoing(carried, pid); // Asked first, since a hive saves its run before it lets go of it.
    try {
      tellHandoffs(watch, carried, going);
      isTold = true;
    } catch {
      isTold = false; // Such as a factory that can't be read. How the card stands says why.
    }
    if (!going) break;
    if (stop?.aborted && !isInterrupted) {
      isInterrupted = true;
      try {
        process.kill(-pid, "SIGINT"); // The group that it was started with, which has its agent too, also when only that is left.
      } catch {} // They ended by themselves just now.
    }
    await (wake.aborted ? setTimeout(100) : setTimeout(SECOND, undefined, { signal: wake }).catch(() => {}));
  }
  // With its note kept, the next look tries to tell the rest. With none, another hive has gone on with the card.
  if (!isTold || carried.note()?.pid !== pid) return;
  carried.drop();
  const why = carried.ending();
  if ((stop !== undefined && (await isStopped(stop))) || watch.ending || hold.isOn()) return;
  if (why !== "") return void watch.stuck.set(folder, why ?? "its hive ended without saying why, such as when it is killed");

  const free = lockRun(folder);
  if (free === null) return;
  try {
    const run = readRun(folder)!;
    if (!isSliced(run)) return;
    watch.apart.delete(folder); // The watch is at work on it itself from here.
    await makeSubIssues(watch, run, hold, stop);
  } finally {
    free();
  }
}

/** Tells each hand-off of the card that no watch has told of yet. While the card's hive may still be `going`, that leaves out a last one whose cards it hasn't put in issues yet, or started the cards of, so that it is told of with their links and what came of the starts. */
function tellHandoffs(watch: Watch, carried: ReturnType<typeof carriedIn>, going = false): void {
  const [note, run] = [carried.note(), carried.run()];
  if (note === null || run === null) return;
  const unput = going && (run.handoffs.at(-1)?.cards ?? []).some((card) => !isSeenTo(card));
  const upTo = run.handoffs.length - (unput ? 1 : 0);
  if (upTo <= note.told) return;
  const factory = factoryFor(run);
  for (let told = note.told + 1; told <= upTo; told++) {
    const handoffs = run.handoffs.slice(0, told);
    const text = howEnded(factory, { ...run, handoffs });
    carried.tell({ ...note, told }); // First, so that nothing is told twice.
    watch.on.handoff?.(nameOf(run), handoffs.at(-1)!);
    noteDid(watch.repo, { name: issueOf(run), text });
  }
}

/** Whether the card has been through its steps, and is to be broken down. */
function isSliced(run: Run): boolean {
  const { gate, slices } = position(factoryFor(run), run);
  return gate === undefined && slices !== undefined;
}

/**
 * Breaks the run's card down into the slices its last step gave, and starts
 * each that nothing blocks, in the same factory. Then removes the card's
 * worktree, since the card itself is never built. That goes last, and each
 * slice keeps that its start was tried, so that the next watch does the rest
 * when this one is stopped meanwhile. Nor does it go on once the human's own
 * stop, `hold`, is on. What goes wrong with the breakdown is told of, unless the
 * watch was stopped, which may be why.
 */
async function makeSubIssues(watch: Watch, run: Run, hold: Hold, stop?: AbortSignal): Promise<void> {
  const name = issueOf(run);
  const { slices } = run.handoffs.at(-1)! as { slices: Slice[] };
  let made: Awaited<ReturnType<typeof makeSlices>>;
  try {
    made = await makeSlices(run);
  } catch (error) {
    const what = isFinished(slices) ? "Its sub-issues couldn't be read, so no more of them were started" : "Couldn't be broken down";
    if (stop === undefined || !(await isStopped(stop))) noteDid(watch.repo, { name, text: `${what}: ${firstLine(wrongWith(error))}` });
    throw error;
  }
  if (made !== null) {
    const cause = { since: `${name} was broken down`, after: `after ${name} was broken down`, free: "nothing blocks it" };
    const halted = async () => (stop !== undefined && (await isStopped(stop))) || hold.isOn();
    if (!(await startFree(run, made, (issue) => startIssue(watch, run, issue, cause, halted, stop)))) return;
  }
  const { stands, yours } = howStand(run, made);
  const kept = dropWorktree(run.folder);
  if (kept !== null) watch.stuck.set(run.folder, kept);
  const { length } = slices;
  const text = `Broken down into ${length} sub-issue${length === 1 ? "" : "s"}${kept === null ? ". Its worktree and branch are gone." : `, but its worktree is still there, since ${firstLine(kept)}`}`;
  noteDid(watch.repo, { name, text });
  watch.on.sliced?.(run, stands, kept, yours);
}

/** How the run's last step ended, and where the card goes from there. */
function howEnded(factory: Factory, run: Run): string {
  const { step, text, next: to, needsHuman } = run.handoffs.at(-1)!;
  const waits = waitsFor(run);
  if (waits !== null) return `${step} waits for ${waits.map(({ name }) => name).join(" and ")}`;
  if (needsHuman) return `${step} asks you`;
  if (to === null) return `${step} failed: ${firstLine(text)}`;
  const { next, gate, slices } = position(factory, run);
  const then = gate !== undefined ? ", and waits for your answer" : slices !== undefined ? ", and breaks the card down" : next === END ? "" : `, on to ${next}`;
  return `${step} is done${then}`;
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
 * has stopped yet. One that the human or an app stopped doesn't count. Nor does one that
 * has merged, whose worktree is still there while what it blocked is started.
 * One that can't be read does, for as long as its worktree is there.
 */
function stillBlocks({ repo }: Watch, name: string): boolean {
  return cardsFrom(repo, name).some((folder) => {
    try {
      return [null, "Linear"].includes(holdOf(folder).by()) && readSeen(folder)?.pull !== "merged";
    } catch {
      return isWorktree(folder);
    }
  });
}

/**
 * Starts the card of an issue that nothing should block any more, in the
 * factory in the folder `factory`, whose own folder is `from` when it was
 * expanded already, with the SHAs of its import files in `imports`, and doesn't
 * wait for it. Says what became of it, also when it can't be started. Gives back
 * whether it has a card then, or "halted" when `halted` said that the watch is to start none now, which may
 * also be why something went wrong. Nothing is said or done then. One that a
 * merge freed, which is one with `readsLabels`, is left alone when its labels
 * say that it is for no one repo or not for this one, as repoOfIssue has it.
 * startTodo has checked that of its own already. One whose
 * status `parked` names is left alone once it is read in full, so that one that
 * is still blocked, say, gives that reason. One that turns out to be in no status
 * that the watch starts an issue in is left alone with that reason, or with none
 * when it came from Todo. Any other starts only when the owner
 * of hive's key put it in its status, by a move or by making it there, and no one
 * else changed its title or description since, put it under the issue that it is
 * part of, or made that one or changed its title or description, or on
 * GitHub, when the account that gh is signed in as wrote it and no other was the
 * last to edit its text or to change its title, nor changed or wrote the issue that
 * it is part of since it was made. In either, that has to be still the one whose
 * text is in the card. Why one
 * isn't started for that is said once, whatever led to it, and one that someone
 * else put there or changed, or whose parent they did, is noted, by when it was last changed, `updatedAt`, so that
 * startTodo doesn't read it again until it changes. It is here with carryOn,
 * since each calls the other.
 */
async function startIssue(watch: Watch, { factory, from, imports }: Pick<Run, "factory" | "from" | "imports">, issue: IssueName & { parked?: string | null; readsLabels?: boolean; updatedAt?: string }, cause: Cause, halted: () => Promise<boolean>, stop?: AbortSignal): Promise<"started" | "left" | "halted"> {
  const { since, after, free, once } = cause;
  try {
    const card = await readCard(issue.link, ({ name }) => stillBlocks(watch, name));
    const had = hasCard(watch.repo, issue.name); // One that had a card skips the checks below, so it isn't started, also when that card has gone by then.
    if (issue.readsLabels && !had) {
      const repo = repoInSpace(watch.repo);
      const reason = whyNotHere(repoOfIssue(card.labels, repo), repo);
      if (reason !== null) {
        if (await halted()) return "halted";
        leaveIssue(watch, issue, cause, reason);
        return "left";
      }
    }
    let put: PutThere | null = null; // With null, none starts, so one that isn't asked about doesn't.
    // The tracker is asked only once what needs no request leaves the issue to start, and after the card's text was read, so that an edit of that text by then counts.
    if ((issue.parked ?? null) === null && !had) {
      const asked = whoPutThere(issue.link);
      try {
        put = await asked.put;
      } catch (error) {
        if (await halted()) return "halted";
        const why = wrongWith(error);
        const byText = asked.goesBy === "text";
        const did = (it: string) => (byText ? `wrote and last changed ${it} and any issue that it is part of` : `moved ${it} to its status or made it there, and who changed its text or any issue that it is part of since`);
        const text = `Who ${did("it")} couldn't be read, so it wasn't started: ${firstLine(why)}`;
        // Only Todo finds an issue again, on a later pass when the next one starts its most before it. What else leads to one tries once.
        const then = once ? ", and tries again on a later pass:" : `. Once you have checked who did, start it with${byText ? ": hive run" : " hive run:"} ${issue.link}`;
        tell(watch, issue.name, text, `hive couldn't read who ${did(issue.name)}, so it didn't start it${then}\n${why}`, true);
        return "left";
      }
    }
    if (await halted()) return "halted";
    // Nothing may be waited for from here until the card has its run. Another card that merged may have blocked the issue too, and start it meanwhile.
    if (hasCard(watch.repo, issue.name)) {
      if (!once) leaveIssue(watch, issue, cause, "it has a card already");
      return "started";
    }
    if (had) {
      if (!once) leaveIssue(watch, issue, cause, "the card that it had went just now, so start it with hive run"); // From Todo, a later pass looks at it anew.
      return "left";
    }
    if ((issue.parked ?? null) !== null) {
      leaveIssue(watch, issue, cause, `it is in ${issue.parked}: ${free}, and a move to Todo starts it`);
      return "left";
    }
    if (put === null) {
      // One from Todo has left it meanwhile, and what it went to says what becomes of it. A sub-issue may have been made in such a status, in a team that has none of the type unstarted.
      if (!once) leaveIssue(watch, issue, cause, "it is in no status that the watch starts an issue in, so start it with hive run");
      return "left";
    }
    if (put.by !== "owner") {
      notOwners(watch, issue, put);
      return "left";
    }
    // The parent that was looked at may not be the one whose text is in the card, when the issue was moved in between.
    if (put.parent === undefined && put.partOf !== card.partOf) {
      if (!once) leaveIssue(watch, issue, cause, "what it is part of changed just now, so start it with hive run once you trust the text of any issue that it is part of"); // From Todo, a later pass looks at it anew.
      return "left";
    }
    const started = startCard(watch.repo, factory, card, true, from, imports);
    const { folder } = started.run;
    watch.todoSaid.delete(issue.name);
    watch.othersPut.delete(issue.name);
    tell(watch, issue.name, `Started, since ${since}`, `${issue.name} has started, since ${since} and ${free}. It runs in ${folder}, on the branch ${started.branch}, through ${whoseFactory(started.run.from ?? started.run.factory)}.`);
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
 * hive's key put it in its status, or changed its title or description after the
 * owner did, or then put it under the issue that it is part of, or made that one
 * or changed its title or description, or Linear doesn't say who did, and how to
 * start it. On GitHub, that is since another account than gh's wrote it, or was
 * the last to edit its text or to change its title, or changed or wrote the issue
 * that it is part of since it was made, or GitHub doesn't say which did. The line is the same
 * whatever led to the issue, so that a merge and Todo don't both say it. One that
 * isn't started for what someone else did in Linear is noted, as startIssue says.
 */
function notOwners(watch: Watch, { name, link, updatedAt }: IssueName & { updatedAt?: string }, put: PutThere): void {
  const { by } = put;
  if ("did" in put) {
    const { parent } = put;
    const did = parent === undefined ? { wrote: "wrote it", edited: "was the last to edit its text", renamed: "was the last to change its title" }[put.did] : `${put.did} ${parent}, which it is part of, after ${name} was made`;
    const why = by === "other" ? `someone other than the account that gh is signed in as ${did}` : `GitHub doesn't say who ${did}`;
    tell(watch, name, `Not started, since ${why}`, `hive didn't start ${name}, since ${why}. Once you trust ${parent === undefined ? "its text" : `the text of ${parent}`}, start it with: hive run ${link}`, true);
    return;
  }
  const { status, changed, parent } = put;
  const who = by === "other" ? "someone other than the owner of hive's Linear key" : "Linear doesn't say who";
  const didToParent = changed ? "changed the title or description of" : "wrote" in put ? "wrote" : null;
  const ofParent = didToParent === null ? `put it under ${parent} after it was moved to ${status} or made there` : `${didToParent} ${parent}, which it is part of, after ${name} was moved to ${status} or made there`;
  const ofIssue = changed ? `changed its title or description after it was moved to ${status} or made there` : `moved it to ${status} or made it there`;
  const why = `${who} ${parent === undefined ? ofIssue : ofParent}`;
  const then =
    parent !== undefined ? `Once you trust the text of ${parent}, move ${name} to Todo anew` : changed ? "Once you trust its text, move it to Todo anew" : "Only that owner starts it: move it to Todo";
  tell(watch, name, `Not started, since ${why}`, `hive didn't start ${name}, since ${why}. ${then} with that account, or start it with hive run: ${link}`, true);
  if (by === "other" && updatedAt !== undefined) watch.othersPut.set(name, updatedAt);
}

/** Says why the watch doesn't start an issue. */
function leaveIssue(watch: Watch, { name, link }: IssueName, { after, once }: Cause, reason: string): void {
  tell(watch, name, `Not started ${after}, since ${reason}`, `hive didn't start ${name} ${after}, since ${reason}: ${link}`, once);
}

/** Says what became of the issue called `name`: `line` in the terminal, and `did` in the Services tile of hive-v3 in Herdr. With `once`, it says nothing when that is what it said last of `name`. */
function tell(watch: Watch, name: string, did: string, line: string, once?: true): void {
  if (once) {
    if (watch.todoSaid.get(name) === line) return;
    watch.todoSaid.set(name, line);
  }
  watch.on.chained?.(line);
  noteDid(watch.repo, { name, text: did });
}
