// Starts a benchmark's trial: a past card that goes through a factory again, in
// a repo that src/bench/trial-repo.ts made for it. Its steps are the caller's to
// run, with runCard, which ends it where its list says.

import path from "node:path";
import { startCard } from "./start.ts";

/** What a trial is started with. */
export interface TrialStart {
  /** The checkout that the trial works in, which is the `repo` that makeTrialRepo gives. */
  repo: string;
  /** The factory's folder. */
  factory: string;
  /** What the past card said, with its title on the first line. */
  prompt: string;
  /** The labels that the past card had, each as `Group/name`. */
  labels: string[];
  /** The steps to end before, by name, as in the `stopBefore` of a Trial. */
  stopBefore: string[];
  /** The main folder of the real repo, which the trial's repo was made from. */
  real: string;
}

/**
 * Starts the card of a trial as startCard does, and gives back the same. The
 * trial's repo needs no space, and a `Repo/` label keeps no trial from starting,
 * but the factory has to be for the real repo. The card's text is the prompt
 * with no line that starts with `Link:`, so that it leads to no issue.
 */
export function startTrial({ repo, factory, prompt, labels, stopBefore, real }: TrialStart): ReturnType<typeof startCard> {
  const card = prompt.split("\n").filter((line) => !line.startsWith("Link:")).join("\n");
  return startCard(repo, factory, { card, labels }, false, undefined, undefined, { stopBefore, repo: path.resolve(real) });
}
