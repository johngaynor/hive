// How the watch runs a card on. The steps of a card run in a hive of the card's
// own, which the watch starts and follows, and whose hand-offs it tells of. A
// card that ends in a breakdown has its sub-issues made by the watch, which
// starts those that nothing blocks, and clears the card away.

import { setTimeout } from "node:timers/promises";
import { howStand, makeSlices, startFree } from "../card/breakdown.ts";
import type { Slice } from "../card/card.ts";
import { startCarrying } from "../card/detach.ts";
import { END, readFactory } from "../spec/factory.ts";
import type { Factory } from "../spec/factory.ts";
import { noteDid } from "../card/log.ts";
import { isFinished, position, waitsFor } from "../card/run.ts";
import { carriedIn, handRun, holdOf, lockRun, readRun } from "../card/run-file.ts";
import type { Run } from "../card/run-types.ts";
import { isSeenTo } from "../card/step.ts";
import type { Watch } from "./watch.ts";
import { firstLine, isStopped, issueOf, nameOf } from "./watch-common.ts";
import { startIssue } from "./watch-starts.ts";
import { dropWorktree, wrongWith } from "../git/worktree.ts";

export { carryOn, pickUp };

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
 * handed it. A card that is at its breakdown has no steps left, so the watch
 * makes its sub-issues itself.
 */
function carryOn(watch: Watch, run: Run, free: () => void, stop?: AbortSignal, first = async () => true): void {
  const { folder } = run;
  const hold = holdOf(folder); // Asked for now, since git can't say once the card's worktree has gone.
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
  const factory = readFactory(run.factory);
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
  const { gate, slices } = position(readFactory(run.factory), run);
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
    if (!(await startFree(run, made, (issue) => startIssue(watch, run.factory, issue, cause, halted, stop)))) return;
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
