#!/usr/bin/env node
// The command line: reads the command, calls the engine and prints what it
// gives back. It decides nothing itself.

import path from "node:path";
import { SessionError } from "./claude.ts";
import { HiveError } from "./error.ts";
import { readFactory } from "./factory.ts";
import type { Factory } from "./factory.ts";
import { MOST_TIMES, answerGate, position, runCard } from "./run.ts";
import { checkoutOf, readRun, saveRun } from "./store.ts";
import type { Run } from "./store.ts";

/** How to call this hive, for commands the person can copy. */
const HIVE = path.basename(process.argv[1]!) === "hive" ? "hive" : `node ${process.argv[1]}`;

const USAGE = `Usage:
  hive show <factory>         Check a factory and print its steps
  hive run <factory> <card>   Run a card through a factory, in the checkout you are in
  hive answer <text>          Answer what the run asks you: approve, or what to change
  hive resume                 Pick up a run that stopped, such as at a step that failed`;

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
  if (error instanceof SessionError) console.error(`Once that is put right, go on with: ${HIVE} resume`);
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

async function start(folder: string, card: string): Promise<void> {
  const factory = readFactory(folder);
  const run: Run = { factory: path.resolve(folder), card, folder: checkout(), handoffs: [] };
  saveRun(run);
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
  if (folder === null) throw new HiveError("A card runs in a checkout of its repo, and this folder isn't in one.");
  return folder;
}

function keptRun(): Run {
  const run = readRun(checkout());
  if (run === null) throw new HiveError(`No run was started in this checkout. Start one with: ${HIVE} run <factory> <card>`);
  return run;
}

/** Runs the card on from where it is, printing each hand-off, and says why it stopped. */
async function goOn(factory: Factory, run: Run): Promise<void> {
  const stop = await runCard(factory, run, {
    start: ({ name, agent }) => console.log(`Running ${name}, with ${agent}. This can take a few minutes.`),
    handoff: ({ step, text, next, session }) => {
      console.log(`\n## ${step}\n\n${text}\n`);
      console.log(`${step} ${next === null ? "failed" : "is done"}. To see how it went: claude --resume ${session}`);
    },
  });

  const { next, gate } = position(factory, run);
  if (stop === "gate") {
    console.log(`\n${gate!.prompt}${gate!.when === undefined ? "" : `\nThis is asked when: ${gate!.when}`}`);
    console.log(`  ${HIVE} answer approve\n  ${HIVE} answer "<what to change>"`);
  } else if (stop === "end") console.log(`The run ended after ${run.handoffs.at(-1)!.step}.`);
  else if (stop === "looping") fail(`The run stops here, since ${next} has run ${MOST_TIMES} times with no answer from you in between.`);
  else fail(`\nThe run stops here. To run ${next} again: ${HIVE} resume`);
}
