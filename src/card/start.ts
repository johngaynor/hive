// Starts a card, for `hive run`, for the watch and for a routine that ends in
// one: gives it a worktree and saves its run. Its steps, and the status of its
// issue, are the caller's to see to.

import path from "node:path";
import { hasCard } from "./breakdown.ts";
import { headOf } from "./card.ts";
import type { Card } from "./card.ts";
import { HiveError } from "../error.ts";
import { noteCardEvent } from "./events.ts";
import { designsOf } from "../repo/designs-of.ts";
import { readForCards } from "../factory/expand.ts";
import { firstStep, keptLabels } from "../factory/factory.ts";
import { repoInSpace, repoOfIssue, whyNotFor } from "../space/space.ts";
import type { RepoInSpace } from "../space/space.ts";
import { agentLeft } from "./stop.ts";
import { agentLeftIn, lockRun, lockStart, readRun, saveRun } from "./run-file.ts";
import type { Run, Trial } from "./run-types.ts";
import { cardName, dropWorktree, makeWorktree } from "../git/worktree.ts";

/** A card that was started, with none of its steps run yet. */
interface Started {
  run: Run;
  branch: string;
  /** Lets go of the run, which is locked until then. */
  free: () => void;
}

/** Another hive is starting the card. */
class BeingStarted extends HiveError {}

/** What a BeingStarted says, which the notifier finds in what hive run prints. */
export const BEING_STARTED = "This card is being started already, in another terminal.";

/** Whether `error`, which kept the card of the issue called `name` from being started in `repo`, came only since another hive started it first, or is starting it. */
export function isStartedElsewhere(error: unknown, repo: string, name: string): boolean {
  if (error instanceof BeingStarted) return true;
  try {
    return hasCard(repo, name); // That start may have ended since the caller looked.
  } catch {
    return false; // Such as a git that can't be run. The first error is what there is to say.
  }
}

/**
 * Starts the card in the repo that `checkout` is of, to go through the factory
 * in the folder `factory`. The repo has to be in a space, whichever factory that
 * names, the card's issue may have no `Repo/` label that names another repo, or
 * none of the space, and the factory has to be for the repo, as whyNotFor says.
 * When the card can't start, it throws a HiveError and leaves nothing behind.
 * Nothing else runs in this process meanwhile, so that two that start the same
 * card can't get in each other's way. `byWatch` is whether a watch starts it, which the run keeps from the first, so that the
 * next watch carries it on whenever its watch is stopped. A factory that imports,
 * or has a skill, is expanded first, and the card stays with the folder that this gives. `from`
 * is the factory's own folder when `factory` is such a folder already, as it is
 * for a sub-issue. The run keeps the SHAs that the import files name now, or with
 * `from`, those in `imports`, of the card that led to this one, since the folder
 * that both go through can't tell them. A card with a `start` of its own begins at
 * that step, which the factory has to have still. With `trial`, which only
 * startTrial gives, the card is a benchmark's trial, and its run keeps that. Its
 * repo can be in no space, its labels say nothing of its repo, and the factory has
 * to be for the real repo.
 */
export function startCard(checkout: string, factory: string, { card, labels, issue, start: named }: Card, byWatch = false, from?: string, imports?: Run["imports"], trial?: Trial): Started {
  if (trial === undefined) refuseOthers(repoInSpace(checkout), card, labels); // Every start comes through here, so this is what keeps a repo with no space, and one that the issue isn't for, from getting a card. A trial's repo was made for it, and is in no space.
  const { plain, factory: read, imports: files } = readForCards(factory); // When the factory can't be used, nothing is made.
  const why = whyNotFor(from ?? factory, read.repos, trial?.repo ?? checkout);
  if (why !== null) throw new HiveError(why);
  const pins = from === undefined ? Object.fromEntries(files.map(({ alias, commit }) => [alias, commit])) : (imports ?? {});
  const own = from ?? (plain === factory ? undefined : factory);
  if (named !== undefined && !Object.hasOwn(read.steps, named)) throw new HiveError(`${path.resolve(from ?? factory)} has no step ${named} for the card to start at.`);
  const start = named ?? firstStep(read, labels);
  // The labels that its gates and the starts inside its steps ask for are settled now too, as the start is, so that a later change of label moves nothing.
  const kept = keptLabels(read, labels);
  // Until the run is saved, the watch and Herdr would take the worktree for one whose start was cut off.
  const started = lockStart(checkout, cardName(card));
  if (started === null) throw new BeingStarted(BEING_STARTED);
  try {
    const { folder, branch } = makeWorktree(checkout, card, (latest) => designsOf(checkout, latest)); // The space's designs too, which git/worktree.ts can't read itself.
    const run: Run = { factory: path.resolve(plain), ...(own === undefined ? {} : { from: path.resolve(own) }), ...(Object.keys(pins).length === 0 ? {} : { imports: pins }), card, issue, folder, started: new Date().toISOString(), start, ...(kept.length > 0 ? { labels: kept } : {}), ...(byWatch ? { byWatch } : {}), ...(trial === undefined ? {} : { trial }), handoffs: [] };
    let free: (() => void) | undefined;
    try {
      free = holdRun(folder);
      saveRun(run);
      noteCardEvent("started", run, () => ({ summary: `Started, at ${start}` }));
      return { run, branch, free };
    } catch (error) {
      free?.();
      dropUnstarted(folder);
      throw error;
    }
  } finally {
    started();
  }
}

/** What `hive run` is given after the factory and the card to start one that `run` led to: the factory's own folder, when that was expanded, and the SHAs of its import files, when the run has them, as `base=<sha>&more=<sha>`. */
export function startedFrom({ from, imports }: Pick<Run, "from" | "imports">): string[] {
  if (from === undefined) return [];
  return ["--from", from, ...(imports === undefined ? [] : ["--imports", new URLSearchParams(imports).toString()])];
}

/** The SHAs in `written`, as startedFrom writes them. Throws a HiveError when it is anything else. */
export function importsIn(written: string): NonNullable<Run["imports"]> {
  const pairs = [...new URLSearchParams(written)];
  if (pairs.length === 0 || pairs.some(([alias, sha]) => alias === "" || !/^[0-9a-f]{40}$/.test(sha))) throw new HiveError(`--imports takes the name of each import file with the full SHA that it names, as in "base=<sha>&more=<sha>", and not ${JSON.stringify(written)}.`);
  return Object.fromEntries(pairs);
}

/** Throws a HiveError when the `Repo/` label among `labels`, those of the issue that `card` came from, names another repo than `repo`, or none of its space. An issue with no such label is for the repo that it is started in. */
export function refuseOthers(repo: RepoInSpace, card: string, labels: string[]): void {
  const whose = repoOfIssue(labels, repo);
  if (whose.is === "own" || whose.is === "unlabelled") return;
  const has = `${headOf(card).id ?? "The card"} has the label ${whose.label}`;
  if (whose.is === "unknown" && whose.why !== null) throw new HiveError(`${has}, whose repo hive can't use: ${whose.why}`);
  if (whose.is === "unknown") throw new HiveError(`${has}, and the space ${repo.space} has no repo of that name.`);
  throw new HiveError(`${has}, so it is for the repo ${whose.repo.name} of the space ${repo.space}, and not for this one. Run this from ${whose.repo.folder}.`);
}

/** Keeps the run in `folder` to this process, as lockRun does, but when another has it, it throws a HiveError that says so. */
export function holdRun(folder: string): () => void {
  const free = lockRun(folder);
  if (free !== null) return free;
  const agent = agentLeftIn(folder);
  if (agent === null) throw new HiveError("This card is running already, in another terminal or in hive watch. Wait until it stops.");
  throw agentLeft(agent);
}

/** Removes the worktree of a card that didn't get as far as a run, since it would keep the same card from being started again. */
function dropUnstarted(folder: string): void {
  try {
    if (readRun(folder) === null) dropWorktree(folder);
  } catch {
    // Such as a git that can't be started either. Why the card didn't start is what there is to say.
  }
}
