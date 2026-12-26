// Stops what a hive runs from another process, by interrupting it as Ctrl-C does
// in its terminal. A card that is stopped so is held until the human goes on
// with it, so that no watch runs it again. It also lets this hive do a last thing
// when it is killed itself.

import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { setImmediate, setTimeout } from "node:timers/promises";
import { trialAt } from "../bench/folder.ts";
import { HiveError } from "../error.ts";
import { agentIn, agentLeftIn, holdOf, readRun, runnerOf } from "./run-file.ts";
import type { StoppedBy } from "./run-file.ts";
import { watchOf } from "../watch/file.ts";

/** How long a hive and its agent get to end. Herdr's panel gives the watches of a space with several repos as long, and hive follow an agent that is left. */
export const MOST_SECONDS = 20;

/** That the human has a step of the card, which is why nothing of it is stopped. hive take holds such a card. */
export class IsTheirs extends HiveError {}

/**
 * Sends SIGINT to the process group of `pid`, the hive that runs the card in
 * `checkout`, so that the sessions it runs hear it too. It looks right before
 * whether that is still to be done, and throws a HiveError when it isn't. That
 * hive may have let go of the card. Or it is a hive bench whose trial has ended:
 * it has that for a while yet, and goes on with the others. Or it is one that
 * `refuse` throws for. It throws another error when there is no such process, or
 * when the worktree has gone.
 */
function interrupt(checkout: string, pid: number, refuse: () => void): void {
  const group = groupOf(pid);
  if (runnerOf(checkout) !== pid) throw notRunning(checkout);
  if (trialAt(checkout) !== null && hasEnded(checkout)) throw trialOver(); // After that, since a trial's end is saved before it is let go of.
  refuse();
  process.kill(-group, "SIGINT");
}

/** Whether the run in `checkout` is of a benchmark's trial that has ended. One that can't be read, or that something other than hive changed, isn't known to have, so what runs it is stopped all the same. */
function hasEnded(checkout: string): boolean {
  try {
    return readRun(checkout)?.trial?.ended !== undefined;
  } catch (error) {
    if (error instanceof HiveError) return false;
    throw error;
  }
}

/** Says that a benchmark's trial has ended, so that nothing of it is stopped. */
export function trialOver(): HiveError {
  return new HiveError("This trial has ended, so there is nothing to stop.");
}

/** Interrupts each of `pids`, with the sessions that it runs, but a process group that several of them are in only once, since a second interrupt ends a watch without waiting for its sessions. Gives why, in one line, for each that it couldn't. */
export function interruptEach(pids: number[]): Map<number, string> {
  const groups = new Map<number, number[]>();
  const failed = new Map<number, string>();
  const attempt = (these: number[], work: () => void) => {
    try {
      work();
    } catch (error) {
      for (const pid of these) failed.set(pid, (error as Error).message.split("\n")[0]!);
    }
  };
  for (const pid of new Set(pids)) {
    attempt([pid], () => {
      const group = groupOf(pid);
      groups.set(group, [...(groups.get(group) ?? []), pid]);
    });
  }
  for (const [group, these] of groups) attempt(these, () => process.kill(-group, "SIGINT"));
  return failed;
}

/** The process group that `pid` is in. It throws when there is no such process. */
function groupOf(pid: number): number {
  return parseInt(execFileSync("ps", ["-o", "pgid=", "-p", String(pid)], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }));
}

/**
 * Waits long enough for this process to hear an interrupt that has come. One
 * that comes while hive waits for a git is heard only after that, and the git
 * gets it too, so what goes wrong by it is seen first. Nothing that an interrupt
 * should keep from happening may come between such a git and this.
 */
export async function hearInterrupt(): Promise<void> {
  await setTimeout(100);
}

/** Has this process hear an interrupt that it has got already, and waits for nothing more, so that what was found out right before still holds. One that ended a git may reach this process only a moment later, which is for hearInterrupt. */
export async function hearNow(): Promise<void> {
  for (let turn = 0; turn < 2; turn++) await setImmediate(); // The event loop may look for signals only after the first.
}

/** The signals that kill hive and that it hears first, as from kill, or when its terminal is closed. */
const KILLS = ["SIGTERM", "SIGHUP"] as const;

/** What is left to do when hive is killed, in the order it was asked for. */
const lastThings = new Set<(signal: NodeJS.Signals) => void>();
let listening = false;

/**
 * Has `work` done when this hive is killed by a signal that it hears, until the
 * function it gives back is called. Nothing is waited for: hive ends by that
 * signal right after. Once begun, it listens until hive ends, also with nothing
 * left to do. A signal that comes while hive waits for a git is heard only after
 * that, and would be lost if it had stopped listening by then.
 */
export function whenKilled(work: (signal: NodeJS.Signals) => void): () => void {
  lastThings.add(work);
  if (!listening) for (const signal of KILLS) process.on(signal, endBy);
  listening = true;
  return () => lastThings.delete(work);
}

function endBy(signal: NodeJS.Signals): void {
  for (const work of lastThings) work(signal);
  for (const signal of KILLS) process.off(signal, endBy);
  process.kill(process.pid, signal);
}

/**
 * Holds the card in `checkout`, interrupts what runs it, and waits until that
 * has ended. That is its own hive with its agent, also for a card of the watch.
 * The watch itself has a card only for a moment, such as before it hands it to
 * that hive, and is never interrupted, since it and its other cards go on. A
 * watch of an older hive ran the steps itself, so there it is only the agent.
 * `by` is where the stop came from. `refuse` is called right before the card's own
 * hive is interrupted, and throws an IsTheirs when it isn't to be, which leaves
 * the card held. Gives back whether the worktree has gone from
 * its place with the stop, as that of a benchmark's trial does, since the hive
 * bench that runs it stops the whole benchmark then. That hive bench may still be
 * at work on removing the trial's repo. Throws a HiveError with the reason when it
 * can't.
 */
export async function stopRun(checkout: string, by: StoppedBy = "you", refuse: () => void = () => {}): Promise<boolean> {
  const pid = runnerOf(checkout);
  if (pid === null) throw notRunning(checkout);
  const byWatch = pid === watchOf(checkout)?.pid;
  const hold = holdOf(checkout);
  const wasOn = hold.isOn();
  const stopAgent = agentStopper(checkout);
  try {
    hold.put(by); // First, so that the watch neither goes on to the next step nor sends the card back meanwhile.
    if (byWatch) stopAgent();
    else interrupt(checkout, pid, refuse);
  } catch (error) {
    if (error instanceof IsTheirs) throw error; // The hold stays on, since hive take may have put it on meanwhile.
    if (!wasOn) hold.lift();
    const gone = await goneMeanwhile(checkout); // Before any git, which can't run in a worktree that has gone.
    if (gone !== null) throw gone;
    if (error instanceof HiveError) throw error;
    if (runnerOf(checkout) !== pid) throw notRunning(checkout); // It ended by itself just now.
    throw new HiveError(`This card couldn't be stopped: ${(error as Error).message.split("\n")[0]}`);
  }

  try {
    const end = Date.now() + MOST_SECONDS * 1000;
    // Another hive may take the card up as soon as this one has let go of it, and that one isn't to be waited for.
    const isGoing = () => {
      const now = runnerOf(checkout);
      // The watch may have been just about to hand the card to its own hive, which ends by itself as it sees the hold.
      return now === pid || (byWatch && now !== null && hold.isOn()) || agentLeftIn(checkout) !== null;
    };
    while (isGoing()) {
      if (Date.now() > end) throw stillGoing(checkout, pid, byWatch);
      if (byWatch) stopAgent(); // The watch may have been just about to start one.
      await setTimeout(100);
    }
    return false;
  } catch (error) {
    const gone = await goneMeanwhile(checkout);
    if (gone !== null && trialAt(checkout) !== null) return true;
    throw gone ?? error;
  }
}

/** Says that the worktree `checkout` has gone, as when the watch cleared the card away while it was being stopped, or a hive bench its trial, or gives null when it is still there. */
async function goneMeanwhile(checkout: string): Promise<HiveError | null> {
  await setTimeout(100); // Git may be only partway through removing the worktree.
  if (existsSync(checkout)) return null;
  const how = trialAt(checkout) === null ? "This card's worktree has gone meanwhile, as when its pull request has merged" : "This trial's worktree has gone meanwhile, since the trial has ended or its whole benchmark was stopped";
  return new HiveError(`${how}, so there is nothing left to stop.`);
}

/** Gives a function that interrupts the agent at work in `checkout`, if there is one, and each agent only once. It leaves the agent's process group alone, which is that of the hive that runs it. */
function agentStopper(checkout: string): () => void {
  const told = new Set<number>();
  return () => {
    const agent = agentIn(checkout);
    if (agent === null || told.has(agent)) return;
    told.add(agent);
    try {
      process.kill(agent, "SIGINT");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error; // With that one, it ended by itself just now.
    }
  };
}

/** Says what hasn't ended in time, and how to stop it. Under the watch that is never the watch itself, `pid`, which has other cards. */
function stillGoing(checkout: string, pid: number, byWatch: boolean): HiveError {
  const left = agentLeftIn(checkout);
  if (left !== null) return agentLeft(left);
  if (!byWatch) return new HiveError(`The hive that runs this card was interrupted, but it hasn't ended. Wait until it does, or stop it with:\n  kill ${pid}`);
  const agent = agentIn(checkout);
  if (agent === null) return new HiveError("hive watch hasn't let go of this card yet. Wait until it does. It runs no more steps of it.");
  return new HiveError(`This card's agent was interrupted, but it hasn't ended. hive watch runs no more steps of the card. Wait until the agent ends, or stop it with:\n  kill ${agent}`);
}

/** Why nothing can be stopped in `checkout`, where no hive runs the card. */
function notRunning(checkout: string): HiveError {
  const agent = agentLeftIn(checkout);
  return agent === null ? new HiveError("This card isn't running, so there is nothing to stop.") : agentLeft(agent);
}

/** Says that `agent`, a process, is still at work though its hive is gone. */
export function agentLeft(agent: number): HiveError {
  return new HiveError(`The hive that ran this card was stopped, but its agent is still at work. Wait until it ends, or stop it with:\n  kill ${agent}`);
}
