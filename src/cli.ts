#!/usr/bin/env node
// The command line: reads the command, calls the engine and prints what it
// gives back. It decides nothing itself.

import { SessionError } from "./claude.ts";
import { FactoryError, readFactory } from "./factory.ts";
import type { Factory } from "./factory.ts";
import { runStep } from "./step.ts";

const USAGE = `Usage:
  hive show <factory>                 Check a factory and print its steps
  hive step <factory> <step> <card>   Run one step on a card, in the folder you are in`;

const [command, folder = "", ...rest] = process.argv.slice(2);
try {
  if (command === "show" && folder !== "" && rest.length === 0) console.log(show(readFactory(folder)));
  else if (command === "step" && folder !== "" && rest.length === 2) await step(readFactory(folder), rest[0]!, rest[1]!);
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

async function step(factory: Factory, name: string, card: string): Promise<void> {
  const step = Object.hasOwn(factory.steps, name) ? factory.steps[name]! : undefined;
  if (step === undefined) return fail(`${factory.name} has no step ${name}. Its steps are ${Object.keys(factory.steps).join(", ")}.`);

  console.error(`Running ${name} with ${step.agent} in ${process.cwd()}. This can take a few minutes.\n`);
  const { status, handoff, next, session } = await runStep(factory, step, card, process.cwd());
  console.log(handoff);
  const ended = status === "failed" ? "failed." : `is done. Next is ${next}${step.gates.length > 0 ? ", once you approve" : ""}.`;
  console.error(`\n${name} ${ended} To see how it went: claude --resume ${session}`);
  if (status === "failed") process.exitCode = 1;
}
