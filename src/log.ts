// Keeps a log of the steps that the repo's cards run, and of each time a step
// runs the tests, with a line as each one starts and as it ends. It is one file
// for the whole repo, inside git's own folder, so it stays when a card's
// worktree goes. hive decides nothing by it.

import { appendFileSync, readFileSync } from "node:fs";
import path from "node:path";
import type { SessionError } from "./claude.ts";
import type { Handoff } from "./step.ts";
import { git } from "./store.ts";
import type { Run } from "./store.ts";

/** One line of the log. */
export interface Entry {
  /** When it was written, in UTC. */
  time: string;
  /** The card's name. */
  card: string;
  /** When the card's run began, which tells it from another card of the same name. */
  run?: string | undefined;
  /** The step's name, with /tests after it when the line is about the tests it ran. No step has a / in its own name. */
  step: string;
  /** A step crashed when its session gave no answer. One that only started was stopped, or is still running. Tests pass or fail. */
  event: "started" | "done" | "needs-human" | "failed" | "crashed" | "passed";
  /** Where the card goes next, when the step is done. */
  next?: string | undefined;
  /** How long it took. */
  seconds?: number;
  /** What the step cost, in US dollars, as Claude Code works it out. */
  cost?: number | undefined;
  /** The Claude Code session that ran it. */
  session?: string | undefined;
  /** Why it crashed. */
  why?: string;
  /** The other machine that the tests ran on. With none, they ran here. */
  on?: string | undefined;
}

/** Does `work`, which runs `step` next in `run`, and logs when it starts and how it ends. */
export async function logStep(run: Run, step: string, work: () => Promise<Handoff>): Promise<Handoff> {
  const { file, write, seconds } = begin(run, step);
  try {
    const handoff = await work();
    const { next, needsHuman, session, sessionCost } = handoff;
    const event = needsHuman ? "needs-human" : next === null ? "failed" : "done";
    write({ event, next: next ?? undefined, seconds: seconds(), cost: stepCost(file, session, sessionCost), session });
    return handoff;
  } catch (error) {
    const { message, session } = error as SessionError;
    write({ event: "crashed", seconds: seconds(), cost: stepCost(file, session?.id, session?.cost), session: session?.id, why: message });
    throw error;
  }
}

/** How a run of the tests ended. */
export interface Tested {
  /** Its exit code, which is 0 when they passed. */
  code: number;
  /** Whether it was stopped before it ended, so that it says nothing about the tests. */
  stopped: boolean;
  /** The machine they ran on, when it wasn't this one. */
  on?: string;
}

/** Does `work`, which runs the tests for `step` of `run`, and logs when it starts and how it ends. */
export async function logTests(run: Run, step: string, work: () => Promise<Tested>): Promise<Tested> {
  const { write, seconds } = begin(run, `${step}/tests`);
  const tested = await work();
  if (!tested.stopped) write({ event: tested.code === 0 ? "passed" : "failed", seconds: seconds(), on: tested.on });
  return tested;
}

/** Logs that `step` of `run` starts, and gives back what it takes to log how it ends. */
function begin(run: Run, step: string) {
  const file = path.join(git(run.folder, "rev-parse", "--path-format=absolute", "--git-common-dir"), "hive-log.jsonl");
  const began = Date.now();
  const write = (entry: Pick<Entry, "event"> & Partial<Entry>) => {
    const line: Entry = { time: new Date().toISOString(), card: path.basename(run.folder), run: run.started, step, ...entry };
    try {
      appendFileSync(file, `${JSON.stringify(line)}\n`); // In one write, since several cards may be at it at once.
    } catch {
      // Such as a disk that is full. What the step did counts for more than its line here.
    }
  };
  write({ event: "started" });
  return { file, write, seconds: () => Math.round((Date.now() - began) / 1000) };
}

/**
 * The step's own part of what its session has cost: whatever the session's
 * lines don't have yet. Claude Code forgets what a session cost when it was
 * stopped partway, so the step after that can come out too low, but not below 0.
 */
function stepCost(file: string, session: string | undefined, sessionCost: number | undefined): number | undefined {
  if (session === undefined || sessionCost === undefined) return undefined;
  const before = linesOf(file).filter((line) => line.includes(`"session":"${session}"`)).reduce((sum, line) => sum + costIn(line), 0);
  return Math.max(0, Number((sessionCost - before).toFixed(4)));
}

/** None when the log is gone or can't be read. */
function linesOf(file: string): string[] {
  try {
    return readFileSync(file, "utf8").split("\n");
  } catch {
    return [];
  }
}

/** Nothing when the line is damaged, such as one that was cut off when the power went. */
function costIn(line: string): number {
  try {
    return (JSON.parse(line) as Entry).cost ?? 0;
  } catch {
    return 0;
  }
}
