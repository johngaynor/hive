#!/usr/bin/env node
// The command line: reads the command, calls the engine and prints what it
// gives back. It decides nothing itself.

import path from "node:path";
import { readCard } from "./card.ts";
import { SessionError } from "./claude.ts";
import { HiveError } from "./error.ts";
import { readFactory } from "./factory.ts";
import type { Factory } from "./factory.ts";
import { MOST_TIMES, answerGate, position, runCard } from "./run.ts";
import type { Stop } from "./run.ts";
import { checkoutOf, readRun, saveRun } from "./store.ts";
import type { Run } from "./store.ts";
import { makeWorktree } from "./worktree.ts";

/** How to call this hive, for commands the person can copy. */
const HIVE = path.basename(process.argv[1]!) === "hive" ? "hive" : `node ${process.argv[1]}`;

const USAGE = `Usage:
  hive show <factory>         Check a factory and print its steps
  hive run <factory> <card>   Run a card of the repo you are in through a factory, in a new worktree.
                              The card is its text, or a link to the issue that holds it
  hive answer <text>          In a card's worktree, answer what its run asks you
  hive resume                 In a card's worktree, pick up its run, such as at a step that failed`;

const [command, ...args] = process.argv.slice(2);
try {
  if (args.some((arg) => arg.trim() === "")) fail(USAGE, 2);
  else if (command === "show" && args.length === 1) console.log(show(readFactory(args[0]!)));
  else if (command === "run" && args.length === 2) await start(args[0]!, args[1]!);
  else if (command === "answer" && args.length > 0) await answer(args.join(" "));
  else if (command === "resume" && args.length === 0) await resume();
  else fail(USAGE, 2);
} catch (error) {
  if (!(error instanceof HiveError)) throw error;
  fail(error.message);
}

function fail(message: string, code = 1): void {
  console.error(message);
  process.exitCode = code;
}

function show(factory: Factory): string {
  const lines = [`${factory.name}, for ${factory.repos.join(", ") || "any repo"}`, `Starts at ${factory.first}`];
  for (const step of Object.values(factory.steps)) {
    const own = step.agent === factory.mainAgent ? "the main agent" : "a fresh session";
    lines.push("", `${step.name} (${step.agent}, ${own})`);
    for (const gate of step.gates) lines.push(`  asks you: ${gate.prompt}${gate.when === undefined ? "" : ` When: ${gate.when}`}`);
    for (const { step: name, when } of step.next) lines.push(`  then ${name}${when === undefined ? "" : `: ${when}`}`);
  }
  return lines.join("\n");
}

async function start(folder: string, text: string): Promise<void> {
  const factory = readFactory(folder);
  const from = checkout();
  const card = await readCard(text);
  const worktree = makeWorktree(from, card);
  const run: Run = { factory: path.resolve(folder), card, folder: worktree.folder, handoffs: [] };
  saveRun(run);
  console.log(`The card runs in ${worktree.folder}, on the branch ${worktree.branch}.`);
  await goOn(factory, run);
}

async function answer(text: string): Promise<void> {
  const run = keptRun();
  const factory = readFactory(run.factory);
  answerGate(factory, run, text);
  await goOn(factory, run);
}

async function resume(): Promise<void> {
  const run = keptRun();
  const factory = readFactory(run.factory);
  if (position(factory, run).gate !== undefined) console.log(run.handoffs.at(-1)!.text);
  await goOn(factory, run);
}

function checkout(): string {
  const folder = checkoutOf(process.cwd());
  if (folder === null) throw new HiveError("Run this from a checkout of the card's repo. This folder isn't in one.");
  return folder;
}

function keptRun(): Run {
  const run = readRun(checkout());
  if (run === null) throw new HiveError(`This checkout has no run. Go to the card's own worktree first, or start a card with: ${HIVE} run <factory> <card>`);
  return run;
}

/** The commands that carry a run on, to copy. They work only in the card's worktree, so from elsewhere they start by going there. */
function commands(run: Run, ...own: string[]): string {
  const there = checkoutOf(process.cwd()) === run.folder ? [] : [`cd "${run.folder}"`];
  return [...there, ...own.map((command) => `${HIVE} ${command}`)].map((line) => `  ${line}`).join("\n");
}

/** Runs the card on from where it is, printing each hand-off, and says why it stopped. */
async function goOn(factory: Factory, run: Run): Promise<void> {
  let stop: Stop;
  try {
    stop = await runCard(factory, run, {
      start: ({ name, agent }) => console.log(`Running ${name}, with ${agent}. This can take a few minutes.`),
      handoff: ({ step, text, next, needsHuman, session }) => {
        console.log(`\n## ${step}\n\n${text}\n`);
        console.log(`${step} ${needsHuman ? "needs you" : next === null ? "failed" : "is done"}. To see how it went: claude --resume ${session}`);
      },
    });
  } catch (error) {
    if (!(error instanceof SessionError)) throw error;
    return fail(`${error.message}\nOnce that is put right, go on with:\n${commands(run, "resume")}`);
  }

  const { next, gate } = position(factory, run);
  if (stop === "gate") {
    console.log(`\n${gate!.prompt}${gate!.when === undefined ? "" : `\nThis is asked when: ${gate!.when}`}`);
    const replies = run.handoffs.at(-1)!.needsHuman ? ["answer yes", 'answer "<your answer>"'] : ["answer approve", 'answer "<what to change>"'];
    console.log(commands(run, ...replies));
  } else if (stop === "end") console.log(`The run ended after ${run.handoffs.at(-1)!.step}.`);
  else if (stop === "looping") fail(`The run stops here, since ${next} has run ${MOST_TIMES} times with no answer from you in between.`);
  else fail(`\nThe run stops here. To run ${next} again:\n${commands(run, "resume")}`);
}
