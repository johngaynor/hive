// Reads what hive bench is to run: a benchmark suite, the factory that the cards
// of the repo go through as it is, and the candidate for its place, if there is
// one. It makes every check here, before anything is made, so that a refusal
// starts no trial and leaves nothing.

import path from "node:path";
import { HiveError, saidBy } from "../error.ts";
import { readForCards } from "../factory/expand.ts";
import type { Factory, Task } from "../factory/factory.ts";
import { listed } from "../factory/imports.ts";
import { originRepoOf } from "../git/github-repo.ts";
import { works } from "../git/git.ts";
import { bringIn, hasOrigin, isHere, latestOf } from "../git/origin.ts";
import type { Latest } from "../git/origin.ts";
import { inOneLine } from "../plain.ts";
import { factoryOf, whyNotFor } from "../space/space.ts";
import type { Benchmark } from "./record.ts";

/** A suite that can be run, with the factories to run it through. */
export interface Ready {
  /** The name of the suite's folder. */
  slug: string;
  /** The suite's folder, as an absolute path. */
  folder: string;
  /** The tasks to run, in the order that the suite has them. */
  tasks: Task[];
  /** The steps that each trial ends before. */
  stopBefore: string[];
  factories: Benchmark["factories"];
}

const ON_PULL = "a trial has to stop before the step that opens the pull request";

/**
 * Reads the suite in `folder`, with only the tasks that `only` names, or all
 * when it names none, to run in the real repo whose main folder is `real`, as it
 * is and with the factory in `candidate`, if any. Both folders are taken from
 * where hive is run. It throws a HiveError that says why when it can't be run.
 * It changes nothing in the real repo, but that it fetches the newest commit of
 * origin's default branch and those that the tasks start from, when the repo
 * doesn't have them, to no branch.
 */
export function readyToRun(real: string, folder: string, only: string[], candidate?: string): Ready {
  const own = path.resolve(folder);
  const [slug, benchmarks] = [path.basename(own), path.dirname(own)];
  const suite = path.basename(benchmarks) === "benchmarks" ? readForCards(path.dirname(benchmarks)).factory.suites.find((one) => one.slug === slug) : undefined;
  if (suite === undefined) throw new HiveError(`${own} is no suite. hive bench takes the folder of a suite in the benchmarks/ of a factory.`);
  if (!("scopeMode" in suite.target) || suite.configurations.length > 0) throw new HiveError("hive bench runs only a suite with scopeMode: task and no configurations yet");
  const stopBefore = suite.stopBefore ?? [];
  if (stopBefore.length === 0) throw new HiveError(`the suite has no x-hive.stop-before, and ${ON_PULL}`);

  if (suite.tasks.length === 0) throw new HiveError(`The suite ${slug} has no tasks.`);
  const unknown = only.find((task) => !suite.tasks.some((one) => one.slug === task));
  if (unknown !== undefined) throw new HiveError(`The suite ${slug} has no task ${unknown}. It has ${listed(suite.tasks.map((task) => inOneLine(task.slug)))}.`);
  const tasks = suite.tasks.filter((task) => only.length === 0 || only.includes(task.slug));
  for (const task of tasks) refuseOther(real, task);

  const asIs = path.resolve(factoryOf(real));
  refuseEndless(asIs, readForCards(asIs).factory, stopBefore);
  const other = candidate === undefined ? undefined : path.resolve(candidate);
  if (other !== undefined) {
    const { factory } = readForCards(other);
    const why = whyNotFor(other, factory.repos, real);
    if (why !== null) throw new HiveError(why);
    refuseEndless(other, factory, stopBefore);
  }
  const latest = latestOf(real); // Last, with what follows, since these ask GitHub.
  for (const task of tasks) fetchStart(real, task, latest);
  return { slug, folder: own, tasks, stopBefore, factories: { "as-is": asIs, ...(other !== undefined && { candidate: other }) } };
}

/** Throws a HiveError when the task is of another repo than the one that origin of the real repo leads to. GitHub takes a name in other capitals as the same repo, and so does this. */
function refuseOther(real: string, { slug, repo: { owner, repo } }: Task): void {
  const own = originRepoOf(real);
  const wanted = `${owner}/${repo}`;
  if (own?.toLowerCase() === wanted.toLowerCase()) return;
  const has = own !== null ? `this repo's origin leads to ${own}` : hasOrigin(real) ? "this repo's origin isn't on github.com" : "this repo has no remote called origin";
  throw new HiveError(`The task ${inOneLine(slug)} is of ${wanted}, and ${has}.`);
}

/** Throws a HiveError when the factory in `folder` has none of the steps in `stopBefore`, also not as one that has others inside it, since a trial would then go on to its end. */
function refuseEndless(folder: string, { steps }: Factory, stopBefore: string[]): void {
  const has = Object.values(steps).flatMap(({ name, within }) => [name, ...within.map((outer) => outer.name)]);
  if (stopBefore.some((step) => has.includes(step))) return;
  throw new HiveError(`${folder} has none of the steps that the suite's x-hive.stop-before names, ${listed(stopBefore.map(inOneLine))}, and ${ON_PULL}.`);
}

/**
 * Has the commit that the task starts from in the real repo, or throws a
 * HiveError. It also throws one when that commit isn't part of `latest`, the
 * newest of origin's default branch. In a trial's repo the task's commit is the
 * default branch, which hive takes the repo's hooks and the commands of its
 * hive.yaml from, and nobody may have looked at those of a commit that isn't merged.
 */
function fetchStart(real: string, { slug, repo: { commit } }: Task, latest: Latest): void {
  const starts = `The task ${inOneLine(slug)} starts from ${commit}, which`;
  let why: string | null = null;
  try {
    bringIn(real, { commit }, "it");
    if (!isHere(real, commit)) why = "git brought in no such commit";
  } catch (error) {
    why = saidBy(error);
  }
  if (why !== null) throw new HiveError(`${starts} this repo doesn't have, also not after a fetch: ${why}`);
  if (works(real, "merge-base", "--is-ancestor", commit, latest.commit)) return;
  throw new HiveError(`${starts} isn't on origin's default branch, ${inOneLine(latest.branch)}, as far as this repo's history goes. A trial takes the repo's hooks and commands from that commit, so it has to be merged.`);
}
