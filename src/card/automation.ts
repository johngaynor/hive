// Starts a card from an automation of the factory that a repo's cards go
// through, for hive do. The automation's text is the card, and the stage that it
// names is where the card starts. It makes no issue, and prints nothing itself.

import path from "node:path";
import { HiveError } from "../error.ts";
import { readForCards } from "../factory/expand.ts";
import type { Automation } from "../factory/expand.ts";
import { factoryOf } from "../space/space.ts";
import { begin } from "./issue-start.ts";
import type { Run } from "./run-types.ts";

/** A factory that a repo's cards go through, with its automations. */
export interface WithAutomations {
  /** Its own folder. */
  folder: string;
  /** The name of that folder. */
  name: string;
  /** Its own and those that it takes from its imports, by name, also each that is off. */
  automations: Automation[];
}

/** The factory that the cards of the repo that `checkout` is of go through, with its automations. It throws as factoryOf does. */
export function automationsOf(checkout: string): WithAutomations {
  const folder = factoryOf(checkout);
  return { folder, name: path.basename(folder), automations: readForCards(folder).automations };
}

/** The card that the automation called `name` of `factory` starts, or null when it has none of that name. It throws a HiveError when that one is off, or has no text to be a card. */
export function cardOfAutomation({ automations }: WithAutomations, name: string): { card: string; labels: string[]; start: string } | null {
  const found = automations.find((one) => one.name === name);
  if (found === undefined) return null;
  const { isOn, step, text } = found;
  if (!isOn || step === null) throw new HiveError(`The automation ${name} is off: its automation.md has enabled: false.`); // Only one that is off has no step.
  if (text.trim() === "") throw new HiveError(`The automation ${name} has no text below its settings, so there is nothing to do.`);
  return { card: text, labels: [], start: step };
}

/** Starts the card of the automation called `name` in the repo that `from` is of, as `begin` does, with the factory as it is now. */
export async function startAutomation(from: string, name: string, work: (run: Run) => Promise<void>, tell: (line: string) => void): Promise<void> {
  const factory = automationsOf(from);
  const card = cardOfAutomation(factory, name);
  if (card === null) throw new HiveError(`The factory ${factory.name} has no automation ${name} any more.`); // It went since hive do looked.
  await begin(from, factory.folder, card, work, tell);
}
