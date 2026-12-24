// Gives a factory a scorer for the tests of the judges, and what a judge prints.
// It calls no test(), since test/count.ts loads it only once.

import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { answered } from "./fake-claude.ts";

/** The target of a scorer that grades a whole card. */
export const TASK = "scopeMode: task";

/** Gives the factory in `folder` a scorer of `target`, the setting that says what it grades, that says good or fair, which pass, or bad, and gives back `folder`. `more` is further settings of it, each on a line. */
export function withTarget(folder: string, slug: string, target: string, ...more: string[]): string {
  const scorer = path.join(folder, "scorers", slug);
  mkdirSync(scorer, { recursive: true });
  const labels = "labels:\n  - { value: good, score: 1, description: It says who it is for. }\n  - { value: fair, score: 0.8 }\n  - { value: bad, score: 0.5 }\npassingScore: 0.8";
  writeFileSync(path.join(scorer, "scorer.md"), `---\nname: The ${slug}\n${target}\n${[labels, ...more].join("\n")}\n---\nIs the ${slug} right?\n`);
  return folder;
}

/** What claude prints as a judge that gives `label`. */
export const judged = (label: string, cost = 0.09) => answered("judge", { label, why: "It says so." }, cost);
