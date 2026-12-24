// Runs a card's steps on from where it is, for `hive run`, answer, resume and
// carry-on, says why they stopped, and breaks the card down into sub-issues and
// starts them when its last step gave slices. It prints only through the Tell
// that its caller gives it.

import { SessionError } from "../agent/claude.ts";
import { HiveError } from "../error.ts";
import { dropWorktree, worktreesOf, wrongWith } from "../git/worktree.ts";
import { END } from "../factory/factory.ts";
import type { Factory } from "../factory/factory.ts";
import { servicesDown } from "../services/services.ts";
import type { IssueName } from "../trackers/tracker.ts";
import { hasCard, howStand, madeSoFar, makeSlices, startFree } from "./breakdown.ts";
import { headOf } from "./card.ts";
import { keepOutput, startApart, underWay } from "./detach.ts";
import type { Apart, Kept } from "./detach.ts";
import { startStepsCard } from "./issue-start.ts";
import { MOST_TIMES, endsTrial, isFinished, issuesShown, position, waitsFor } from "./position.ts";
import { runCard } from "./run.ts";
import type { Stop } from "./run.ts";
import type { Handoff, Run, Trial } from "./run-types.ts";
import { startedFrom } from "./start.ts";
import { hearInterrupt } from "./stop.ts";

/** How what runs a card's steps prints, as the command line has it: each line made safe for the terminal, and the commands to copy as it writes them. */
export type Tell = {
  /** Prints it on stdout. */
  say: (text: string) => void;
  /** Prints it on stderr. */
  complain: (text: string) => void;
  /** Prints it on stderr, and has hive end with `code`, or 1. */
  fail: (message: string, code?: number) => void;
  /** The commands that carry on the run in `folder`, to copy. */
  commands: (folder: string, ...own: string[]) => string;
  /** Prints what an agent does. */
  doing: (text: string) => void;
  /** Prints a step's hand-off, which is of a benchmark's trial when `isTrial`. */
  handoff: (handoff: Handoff, isTrial: boolean) => void;
  /** Prints what a hive that was started apart has said, as it said it, on stdout or stderr, and gives back the exit code for this one. */
  apart: (apart: Apart) => number;
  /** How hive is run, to start a command to copy with. */
  hive: string;
};

/** What carries on a run that is stuck at a step: as it was, or with what to do differently. */
export const STUCK = ["resume", 'answer "<what to change>"'];

/** What answers `run`, which waits for the human: at a step's question, or at a gate. */
export const repliesTo = ({ handoffs }: Run): string[] => (handoffs.at(-1)!.needsHuman ? ["answer yes", 'answer "<your answer>"'] : ["answer approve", 'answer "<what to change>"']);

/** What the commands are for that go with a card that was stopped as it was to ask the human. Its resume only shows the question. */
export const TO_ANSWER = "To see what it asks, or to answer it";

/** Says that a benchmark's trial has ended as `ended`, which nothing takes further then. */
export const trialEnded = (ended: NonNullable<Trial["ended"]>): string => `This trial has ended${ended === "done" ? "" : ` as ${ended}`}, so none of its steps runs again.`;

/** Says that a card or a routine that was started apart goes on, and where to read how. */
export function runsOn({ file, after, routine }: Kept): string {
  if (routine !== undefined) return `The routine runs on by itself from here, also once this chat is closed. What it prints is kept in ${file}\nIt isn't done yet. To stop it before it is:\n  kill ${routine}`;
  const moves = after === undefined ? "" : `\nIf the card is broken down, its worktree goes, and the file is then ${after}`;
  return `The card runs on by itself from here, also once this chat or terminal is closed. What it prints is kept in ${file}${moves}`;
}

/** Runs the card's steps on from where it is, printing each hand-off, and gives back why they stopped. */
export async function runSteps(factory: Factory, run: Run, tell: Tell): Promise<Stop> {
  // Ctrl-C and hive stop reach the agent too, which ends by itself. The run is left as it was when its step began.
  let startedAfter = -1; // How many hand-offs there were as the last step started, or -1 when none has here.
  const interrupted = () => {
    const { next, gate, slices } = position(factory, run);
    const last = run.handoffs.at(-1);
    // Between two steps, as while a judge grades the one that is done, the next hasn't started.
    const between = last !== undefined && last.note === undefined && last.next === next && startedAfter !== run.handoffs.length;
    if (gate !== undefined && run.trial === undefined) tell.complain(`\nStopped after ${last!.step} handed off, and the card waits for your answer. ${TO_ANSWER}:\n${tell.commands(run.folder, "resume", ...repliesTo(run))}`);
    else if (slices !== undefined && run.trial === undefined) tell.complain(`\nStopped before its sub-issues were made. To go on with it, as it was or with what to do differently:\n${tell.commands(run.folder, ...STUCK)}`);
    // At its end, or before a step that its trial ends before, it has no step left to take an answer. A trial makes no sub-issues, and at a gate it waits for no answer, since hive answers there or ends it.
    else if (gate !== undefined || next === END || endsTrial(factory, run, next)) tell.complain(`\nStopped after ${last!.step} was done. To go on with it:\n${tell.commands(run.folder, "resume")}`);
    else if (between) tell.complain(`\nStopped after ${last.step} was done, before the next step, ${next}, started. To go on with ${next}, as it is or with what to do differently:\n${tell.commands(run.folder, ...STUCK)}`);
    else tell.complain(`\nStopped before ${next} was done. To run it again, as it was or with what to do differently:\n${tell.commands(run.folder, ...STUCK)}`);
    servicesDown(run.folder); // runCard's own finally doesn't run, since hive ends here.
    process.exit(130);
  };
  process.once("SIGINT", interrupted);
  try {
    const stop = await runCard(factory, run, {
      start: ({ name, agent }) => {
        startedAfter = run.handoffs.length;
        tell.say(`Running ${name}, with ${agent}. This can take a few minutes.`);
        underWay(run);
      },
      doing: tell.doing,
      handoff: (handoff) => tell.handoff(handoff, run.trial !== undefined),
      asked: (line) => tell.say(`\n${line}`),
      startCard: (made, label) => startStepsCard(run.folder, made, label),
    });
    if (stop === "sliced" || stop === "stopped") await hearInterrupt(); // No sub-issue is to be made after it, and one that was stopped is about to hear it. Any other run ends here by itself.
    return stop;
  } catch (error) {
    await hearInterrupt(); // It may be why this failed.
    throw error;
  } finally {
    process.off("SIGINT", interrupted);
  }
}

/** Runs the card on from where it is, as runSteps does, and says why it stopped. */
export async function goOn(factory: Factory, run: Run, tell: Tell): Promise<void> {
  let stop: Stop;
  try {
    stop = await runSteps(factory, run, tell);
  } catch (error) {
    if (!(error instanceof SessionError)) throw error;
    return tell.fail(`${error.message}\nOnce that is put right, go on with resume. An answer also says what to do differently:\n${tell.commands(run.folder, ...STUCK)}`);
  }

  // Nothing takes a trial further once it has ended, so what is said of a card below isn't so of it.
  const ended = run.trial?.ended;
  if (ended !== undefined) return tell[ended === "done" ? "say" : "fail"](`\n${trialEnded(ended)}`);
  const { next, gate } = position(factory, run);
  if (stop === "gate") {
    tell.say(`\n${gate!.prompt}${gate!.when === undefined ? "" : `\nThis is asked when: ${gate!.when}`}`);
    tell.say(tell.commands(run.folder, ...repliesTo(run)));
  } else if (stop === "end") {
    const waits = waitsFor(run);
    tell.say(
      waits === null
        ? `The run ended after ${run.handoffs.at(-1)!.step}. If it has a pull request, hive watch sees to it from here.`
        : `The run ended after ${run.handoffs.at(-1)!.step}. It waits for ${issuesShown(waits)}, and hive watch goes on with it once ${waits.length === 1 ? "that is" : "those are"} closed as done, and asks you if ${waits.length === 1 ? "it" : "one"} is closed with nothing merged.`,
    );
  }
  else if (stop === "sliced") await makeSubIssues(run, tell);
  else if (stop === "looping") tell.fail(`The run stops here, since ${next} has run ${MOST_TIMES} times with no word from you in between. To have it go on all the same, or with what to do differently:\n${tell.commands(run.folder, ...STUCK)}`);
  else if (next === END) tell.fail(`\nThe run stops here. To go on with it:\n${tell.commands(run.folder, "resume")}`); // A trial that was held before its whole card was scored.
  else tell.fail(`\nThe run stops here. To run ${next} again, as it was or with what to do differently:\n${tell.commands(run.folder, ...STUCK)}`);
}

/** Breaks the run's card down into the slices its last step gave, and starts each that nothing blocks. The card itself is then never built, so its worktree goes. That goes last, so that resume there does the rest when hive is stopped meanwhile. */
async function makeSubIssues(run: Run, tell: Tell): Promise<void> {
  const { folder } = run;
  let sliced: Awaited<ReturnType<typeof makeSlices>>;
  try {
    sliced = await makeSlices(run);
  } catch (error) {
    if (!(error instanceof HiveError)) throw error;
    const made = madeSoFar(run);
    if (isFinished(run.handoffs.at(-1)!.slices!)) {
      return tell.fail(`${error.message}\n\nThe sub-issues are made, but couldn't be read, so no more of them were started:${made}\n\nOnce that is put right, resume starts the rest:\n${tell.commands(folder, "resume")}`);
    }
    return tell.fail(`${error.message}

The breakdown isn't finished.${made === "" ? "" : ` Made so far:${made}\n`}
Once that is put right, resume makes the rest. An answer sends the card back to ${run.handoffs.at(-1)!.step} instead, and leaves what was made for you to close:
${tell.commands(folder, "resume", 'answer "<what to do instead>"')}`);
  }
  const { repo } = worktreesOf(folder);
  process.chdir(repo); // This may be in the folder that goes.
  if (sliced !== null) await startFree(run, sliced, (issue) => startSubIssue(repo, run, issue, tell));
  const { stands, yours } = howStand(run, sliced);
  tell.say(`\n${stands}\n`);
  keepOutput(folder);
  tell.say(afterwards(run, repo, dropWorktree(folder), yours ? "what is yours" : null, tell.hive));
}

/** Starts a sub-issue of the run's card, in the same factory, with a hive of its own that goes on once this one has ended. Says what became of it, also when it can't be started, and gives back whether it has a card then. */
async function startSubIssue(repo: string, run: Run, { name, link }: IssueName, tell: Tell): Promise<"started" | "left"> {
  const parent = headOf(run.card).id;
  const hadCard = `\nhive didn't start ${name} after ${parent} was broken down, since it has a card already: ${link}`;
  let why: string;
  try {
    if (hasCard(repo, name)) {
      tell.say(hadCard);
      return "started";
    }
    const apart = await startApart(repo, ["run", run.factory, link, ...startedFrom(run)]);
    if ("kept" in apart) {
      tell.say(`\n${name} has started, since ${parent} was broken down and nothing blocks it.\n${apart.said}\n${runsOn(apart.kept)}`);
      return "started";
    }
    why = apart.said.trimEnd();
    if (hasCard(repo, name)) {
      tell.say(`${hadCard}\n${why}`); // Such as by a hive that one started which was stopped since.
      return "started";
    }
  } catch (error) {
    why = wrongWith(error);
  }
  tell.say(`\nhive couldn't start ${name} after ${parent} was broken down: ${link}\n${why}`);
  return "left";
}

/** What became of the worktree of a card that was broken down, which is gone unless `kept` says why not, and how to start those of its sub-issues that `yours` says, or null when none is the human's to start, with `hive` as hive is run. */
export function afterwards(run: Run, repo: string, kept: string | null, yours: string | null, hive: string): string {
  const own = `This card's own ${kept === null ? "worktree and branch are gone" : `worktree is still there, since ${kept}. Once that is settled, hive resume there clears it away`}.`;
  return yours === null ? own : `${own} Start ${yours} from the repo:\n  cd "${repo}"\n  ${hive} run "${run.factory}" <link>${startedFrom(run).map((arg, i) => (i % 2 === 0 ? ` ${arg}` : ` "${arg}"`)).join("")}`; // Each flag has its value after it, which may start with -- too.
}
