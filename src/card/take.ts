// Has the human take over the step that a card is stuck at, for hive take: opens
// the step's own session in this terminal, with the step's limits, and holds the
// card from then until the human hands it back.

import { NotBegun, openSession, readyToOpen } from "../agent/claude.ts";
import { HiveError } from "../error.ts";
import { END } from "../factory/factory.ts";
import type { Factory, Step } from "../factory/factory.ts";
import { hasOrigin } from "../git/origin.ts";
import { wrongWith } from "../git/worktree.ts";
import { STUCK, TO_ANSWER, repliesTo } from "./go-on.ts";
import type { Tell } from "./go-on.ts";
import { findAndKeep } from "./hold.ts";
import { linesOf, logOf, logTaken, readLogOrThrow, stepsIn } from "./log.ts";
import type { Entry } from "./log.ts";
import { isFinished, issuesShown, position, waitsFor } from "./position.ts";
import { carriedIn, holdOf, isTrialByRecord, readRun, resaveRun } from "./run-file.ts";
import type { Run, Taken } from "./run-types.ts";
import { sessionFor } from "./step.ts";
import { whenKilled } from "./stop.ts";
import { hears, sessionToTake, timeOf } from "./taken.ts";
import type { ToTake } from "./taken.ts";

/**
 * Opens the session that sessionToTake gives for the card's step, and waits until
 * it has ended. This process has to have the run locked. The hold stays on after that,
 * also when this hive is killed meanwhile, and auto-merge stays off. Throws a
 * HiveError when the step can't be taken over, and changes nothing then. When
 * the session fails only as it starts, the hold and the watch's note are as they
 * were too, and only auto-merge stays off. But the card stays held when it was
 * interrupted then, since hive stop may have done that.
 */
export async function takeStep(factory: Factory, run: Run, tell: Pick<Tell, "say" | "fail" | "commands">): Promise<void> {
  const { folder } = run;
  const { step: inSpec, ...toTake } = stepToTake(factory, run, tell);
  const step = inSpec.name;
  const { spec, hadHeard, noteHeard } = await sessionFor(factory, inSpec, run, toTake);
  const ready = await readyToOpen(spec);
  const mayMerge = hasOrigin(folder) ? await findAndKeep(folder, () => run.started) : null;
  if (mayMerge !== null) throw new HiveError(`GitHub may still merge its pull request by itself, since ${mayMerge.replace(/\.$/, "")}. Once that is put right, run this again:\n${tell.commands(folder, "take")}`);
  const [hold, carried] = [holdOf(folder), carriedIn(folder)];
  const [heldBy, note] = [hold.by(), carried.note()]; // Only now, since a watch may have told of the last hand-offs, or stopped the card from Linear, while GitHub was asked.

  let from = new Date();
  /** Notes that the session has ended, once it is there, as noteTaken gives it. */
  let over: () => string | null = () => null;
  const started = () => {
    from = new Date();
    const before = readRun(folder)!;
    try {
      noteHeard(); // As runStep does, so that what a web page or an MCP server says here stays out of the next step's session. Only now, so that a session that can't begin leaves the run as it was.
      over = noteTaken(run, { step, session: toTake.session, from: from.toISOString(), after: run.handoffs.length, heard: hears(inSpec) || hadHeard ? step : null });
    } catch (error) {
      putBack(before); // The session is ended before the human sees anything of it.
      throw error;
    }
    tell.say(`Opening the session of ${step}. The card is held, and the step's limits hold in it, but not for a line that you start with !. Leave it with /exit.`);
  };
  let ended: Awaited<ReturnType<typeof openSession>>;
  try {
    hold.put();
    carried.drop();
    ended = await openSession({ ...spec, started }, ready);
  } catch (error) {
    if (error instanceof NotBegun) {
      const wrong = wrongIn(() => runNow(folder));
      throw new HiveError(`${error.message}. The card is held, and ${wrong === null ? `no hive watch runs it until you go on with it, as it was or with what to do differently:\n${tell.commands(folder, ...STUCK)}` : `this is wrong with its run: ${wrong}`}`);
    }
    // Nothing has run, so the card is as it was before.
    if (heldBy !== "you") hold.lift();
    if (heldBy === "Linear") hold.put("Linear");
    if (note !== null) carried.tell(note);
    throw error;
  }

  const wrong = over();
  const { code, signal } = ended;
  if (signal !== null) tell.fail(`Claude Code was ended by ${signal}.`);
  else if (code !== 0) tell.fail(`Claude Code ended with ${code}. When it said that it has no such session, it has cleared that away, it is one of another account than hive's agents are on now, or the step was stopped before Claude Code had saved any of it.`);
  const had = `You had ${step} from ${timeOf(from)} to ${timeOf(new Date())}, and its session has ended. The card is held, and`;
  if (wrong !== null) return tell.fail(`${had} this is wrong with its run: ${wrong}`); // hive resume and hive answer would refuse the card for that.
  tell.say(`${had} no hive watch runs it until you hand it back. The step then runs once more, as it was or with what to do differently:\n${tell.commands(folder, ...STUCK)}`);
}

/** Saves in `run` that the human has a step, as `own` says, which haveIt goes by from then on, and logs it. Gives back what logs and saves that their session has ended, and gives what is wrong with the run when that can't be saved, or null. It is done too when this hive is killed by a signal that it hears, which says nothing. */
function noteTaken(run: Run, own: Taken): () => string | null {
  run.taken = [...(run.taken ?? []), own];
  resaveRun(run); // The card hasn't got any further, so savedAt stays as it was.
  const log = logTaken(run, own.step, own.session);
  const end = (write: () => void) => {
    write(); // First, since it never fails.
    return wrongIn(() => saveEnd(run.folder, own));
  };
  const over = whenKilled(() => end(log.killed));
  return () => {
    over();
    return end(log.ended);
  };
}

/**
 * Saves in the run in `folder` that the take-over `own` has just ended. The run
 * may have changed while the human had the step, so this goes by how it is now.
 * It throws for one that no hive can go on with, and leaves that as it is. No
 * hive has the run from here on, so a take-over counts for nothing without its
 * end too.
 */
function saveEnd(folder: string, own: Taken): void {
  const run = runNow(folder);
  const last = run.taken?.at(-1);
  if (last?.from !== own.from) return; // The human has put another run there, and dropped hive's record of the one before.
  last.to = new Date().toISOString();
  resaveRun(run);
}

/** The run in `folder` as it is now, which may have changed since hive take read it. Throws a HiveError that says what is wrong with it when no hive can go on with it. */
function runNow(folder: string): Run {
  const run = readRun(folder);
  if (run === null) throw new HiveError("It is gone, so this card can't go on. Look at what its worktree and branch hold, and start the card again once they are gone.");
  return run;
}

/** What is wrong with the run when `work` on it throws, or null when it doesn't. */
function wrongIn(work: () => void): string | null {
  try {
    work();
    return null;
  } catch (error) {
    return wrongWith(error);
  }
}

/** Saves the run as it was `before`, when that can be done, and nothing but hive has changed it since. Otherwise, what the run has too much counts for nothing once no hive has it, and what failed first is what there is to say. */
function putBack(before: Run): void {
  try {
    runNow(before.folder); // It throws for a run that something else has changed or removed.
    resaveRun(before);
  } catch {}
}

/** The step that the card is stuck at, with the session of it to open. Throws a HiveError that says why when there is none. */
function stepToTake(factory: Factory, run: Run, { commands }: Pick<Tell, "commands">): ToTake & { step: Step } {
  const { folder } = run;
  if (run.trial !== undefined || isTrialByRecord(folder)) throw new HiveError("This is a benchmark's trial, and no one takes a step of it over.");
  const { next, gate, slices } = position(factory, run);
  if (gate !== undefined) throw new HiveError(`This card waits for your answer, so no step of it is stuck. ${TO_ANSWER}:\n${commands(folder, "resume", ...repliesTo(run))}`);
  if (slices !== undefined && !isFinished(slices)) {
    throw new HiveError(`This card's breakdown into sub-issues isn't finished, so no step of it is stuck. To make the rest, or to say what ${run.handoffs.at(-1)!.step} is to do instead:\n${commands(folder, "resume", 'answer "<what to do instead>"')}`);
  }
  if (slices !== undefined) throw new HiveError("This card was broken down into sub-issues, so it has no step left to take over.");
  const issues = waitsFor(run);
  if (issues !== null) throw new HiveError(`This card waits for ${issuesShown(issues)}, so no step of it is stuck.`);
  if (next === END) throw new HiveError("This card has been through all its steps, so it has none left to take over.");
  const toTake = sessionToTake(factory, run, stepsIn(linesOf(run, logToGoBy(folder, commands))));
  if (toTake === null) throw new HiveError(`${next} would start a new session on this card, so there is none to open. To run the step, as it was or with what to do differently:\n${commands(folder, ...STUCK)}`);
  return { ...toTake, step: factory.steps[next]! };
}

/** The lines of the log of the repo that `folder` is of. Throws a HiveError when it can't be read, since taking it for one with no lines could open an older session than the step's last. */
function logToGoBy(folder: string, commands: Tell["commands"]): Entry[] {
  const file = logOf(folder);
  try {
    return readLogOrThrow(file);
  } catch (error) {
    throw new HiveError(`hive can't tell which session to open, since the log in ${file}, which says in which one a step crashed, can't be read: ${(error as Error).message}. Once that is put right, run this again:\n${commands(folder, "take")}`);
  }
}
