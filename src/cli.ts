#!/usr/bin/env node
// The command line: reads the command, calls the engine and prints what it
// gives back. It decides nothing itself.

import { FactoryError, readFactory } from "./factory.ts";
import type { Factory } from "./factory.ts";

const USAGE = `Usage:
  hive show <factory>   Check a factory and print its steps`;

const [command, folder, ...rest] = process.argv.slice(2);
if (command === "show" && folder !== undefined && rest.length === 0) {
  try {
    console.log(show(readFactory(folder)));
  } catch (error) {
    if (!(error instanceof FactoryError)) throw error;
    console.error(`${folder} can't be used:\n${error.problems.map((problem) => `- ${problem}`).join("\n")}`);
    process.exitCode = 1;
  }
} else {
  console.error(USAGE);
  process.exitCode = 2;
}

function show(factory: Factory): string {
  const steps = Object.values(factory.steps);
  const lines = [`${factory.name}, for ${factory.repos.join(", ") || "no repo"}`, `Starts at ${factory.first}`];
  for (const step of steps) {
    const own = step.agent === factory.mainAgent ? "the main agent" : "a fresh session";
    lines.push("", `${step.name} (${step.agent}, ${own})`);
    for (const gate of step.gates) lines.push(`  asks you: ${gate.prompt}${gate.when === undefined ? "" : ` When: ${gate.when}`}`);
    for (const { step: name, when } of step.next) lines.push(`  then ${name}${when === undefined ? "" : `: ${when}`}`);
  }
  return lines.join("\n");
}
