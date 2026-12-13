#!/usr/bin/env node
// The command line: reads the command, calls the engine and prints what it
// gives back. It decides nothing itself.

import { SessionError } from "./claude.ts";
import { END, FactoryError, readFactory } from "./factory.ts";
import type { Factory } from "./factory.ts";
import { MOST_TIMES, runCard } from "./run.ts";
import type { Handoff } from "./step.ts";

const USAGE = `Usage:
  hive show <factory>         Check a factory and print its steps
  hive run <factory> <card>   Run a card through a factory, in the folder you are in`;

const [command, folder = "", ...rest] = process.argv.slice(2);
try {
  if (command === "show" && folder !== "" && rest.length === 0) console.log(show(readFactory(folder)));
  else if (command === "run" && folder !== "" && rest.length === 1) await run(readFactory(folder), rest[0]!);
  else fail(USAGE, 2);
} catch (error) {
  if (error instanceof FactoryError) fail(`${folder} can't be used:\n${error.problems.map((problem) => `- ${problem}`).join("\n")}`);
  else if (error instanceof SessionError) fail(error.message);
  else throw error;
}

function fail(message: string, code = 1): void {
  console.error(message);
  process.exitCode = code;
}

function show(factory: Factory): string {
  const lines = [`${factory.name}, for ${factory.repos.join(", ") || "no repo"}`, `Starts at ${factory.first}`];
  for (const step of Object.values(factory.steps)) {
    const own = step.agent === factory.mainAgent ? "the main agent" : "a fresh session";
    lines.push("", `${step.name} (${step.agent}, ${own})`);
    for (const gate of step.gates) lines.push(`  asks you: ${gate.prompt}${gate.when === undefined ? "" : ` When: ${gate.when}`}`);
    for (const { step: name, when } of step.next) lines.push(`  then ${name}${when === undefined ? "" : `: ${when}`}`);
  }
  return lines.join("\n");
}

async function run(factory: Factory, card: string): Promise<void> {
  const at = (name: string) => (name === END ? "the end" : `${name}, with ${factory.steps[name]!.agent}`);
  console.log(`Running ${at(factory.first)}, in ${process.cwd()}. Each step can take a few minutes.`);

  let last: Handoff | undefined;
  const stop = await runCard(factory, card, process.cwd(), (handoff) => {
    last = handoff;
    console.log(`\n## ${handoff.step}\n\n${handoff.text}\n`);
    console.log(`${handoff.step} ${handoff.next === null ? "failed" : "is done"}. To see how it went: claude --resume ${handoff.session}`);
    if (handoff.next !== null && factory.steps[handoff.step]!.gates.length === 0) console.log(`Next is ${at(handoff.next)}.`);
  });

  if (stop === "end") return;
  if (stop === "gate") {
    for (const gate of factory.steps[last!.step]!.gates) console.log(`\n${gate.prompt}`);
    console.log("hive can't take an answer yet, so the run stops here.");
  } else if (stop === "looping") fail(`\n${last!.next} has run ${MOST_TIMES} times already, so the run stops here.`);
  else fail("\nThe run stops here.");
}
