// The types of a watch and of how it says a card stands. Only types are here, so
// that the modules of the watch can share them without importing watch.ts,
// which imports each of them.

import type { Code } from "../git/code.ts";
import type { Pull } from "../git/pulls.ts";
import type { Closing, Handoff, Run } from "../card/run-types.ts";

/** How a card stands, or the repo's main folder when its default branch can't be kept up to date, or a machine that can't run the tests, or the dispatcher when it can't say which do. */
export interface Status {
  /** The card's name, or the repo's, or the machine's, or `hive dispatcher`. */
  card: string;
  folder: string;
  text: string;
  /** Whether it waits for the human. Otherwise hive or GitHub is at work on it. */
  needsYou: boolean;
  /** Whether `hive resume` in its folder is how to go on. */
  resume: boolean;
  /** Whether `hive answer` there can say what its step is to do differently. */
  answer: boolean;
  /** The commands that clear it away, when its start was cut off. */
  clear?: string[];
}

export interface Watch {
  /** The repo's main folder. */
  repo: string;
  /** The hive that runs the watch, and the commit its code is from, whichever repo it watches. It is null when hive runs no git there or git can't say which commit that is, and then the watch never counts as out of date. */
  code: Code | null;
  /** The cards this watch has started or sent back to a step, or that one before it had, by folder, until each stops again. It never fails. */
  working: Map<string, Promise<void>>;
  /** Those of them whose steps run in a hive of their own, so that the watch can end meanwhile. It is at work on the others itself. */
  apart: Set<string>;
  /** The cards whose session ended with no answer, or whose breakdown couldn't be finished or cleared away, by folder, with why. They aren't tried again each minute. */
  stuck: Map<string, string>;
  /** Whether it is about to end, so that it begins nothing more, and leaves that to the next watch. Once on, it stays on. */
  ending: boolean;
  /** Ends once all that is above each card that a pass has come to so far is seen to. That is done for one card at a time, all the way up, since two that merge by the same look may be the last open parts of one parent. It never fails. */
  parents: Promise<unknown>;
  /** What this pass has found became of each parent, by its link, so that nothing of it is said twice, and what it blocked is seen to once. */
  foundParents: Map<string, Closing["closed"]>;
  /** What was said last of each issue in Todo that couldn't be started, and of the team when its issues there couldn't be read or the factory for them couldn't be told, by its name, so that it isn't said again on every pass. */
  todoSaid: Map<string, string>;
  /** Why claude couldn't be started last, for an issue in Todo, so that it isn't said again on every pass, or null once it can be. */
  claudeSaid: string | null;
  /** When it last tried to archive the team's closed issues, in milliseconds, or null when it hasn't yet. */
  archiveTried: number | null;
  /** Why they couldn't all be archived last, so that it isn't said again on every try, or null once they can be. */
  archiveSaid: string | null;
  /** Why the replies to the question of each card that waits at one couldn't be read last, by its folder, so that it isn't said again on every pass. It goes once they can be. */
  repliesSaid: Map<string, string>;
  /** Why the statuses of the cards' issues couldn't be read last, so that it isn't said again on every pass, or null once they can be. */
  statusesSaid: string | null;
  /** Why it couldn't tell last whether the issues that each card waits for are closed, by its folder, so that it isn't said again on every pass. It goes once they can be read. */
  waitsSaid: Map<string, string>;
  /** Why GitHub couldn't say last whether the default branch requires a check, so that it isn't said again on every pass, or null once it can. */
  requiredSaid: string | null;
  /** The cards whose pull request the watch would merge itself but for having no check, by folder, once that is said, so that it isn't said again on every pass. Each goes once its pull request has checks. */
  uncheckedSaid: Set<string>;
  /** Why each card whose issue is cancelled couldn't be held last, by its folder, so that it isn't said again on every pass. */
  stopsSaid: Map<string, string>;
  /** Why each card that Linear stopped stays so though its issue is in Todo, by its folder, so that it isn't said again on every pass. */
  movesSaid: Map<string, string>;
  /** Each issue in Todo that someone other than the owner of hive's key put there, or, after that owner did, changed the title or description of or of its parent, put under that parent, or made that parent, by its name, with when it was last changed as the list of them says, so that it isn't read again until it changes. */
  othersPut: Map<string, string>;
  /** Whether it has said that hive has changed and that it can't start itself again, so that it isn't said again on every pass. */
  staysSaid: boolean;
  /** The login of the account that gh is signed in as, once GitHub has said it, since only a review by that account sends a card back. */
  login: string | null;
  /** Each review that asks for changes by another account, by GitHub's id of it, once it is said that it sends nothing back, so that it isn't said again on every pass. */
  reviewsSaid: Set<string>;
  /** Why a review on the pull request of each card couldn't be read last, by its folder, so that it isn't said again on every pass. It goes once it can be. */
  reviewReadSaid: Map<string, string>;
  on: {
    handoff?: (card: string, handoff: Handoff) => void;
    /** `closing` is what became of the card's issue, or null when it came from none, or when how the card stood has said already that the issue couldn't be closed. */
    merged?: (card: string, pull: Pull, closing: Closing | null) => void;
    /** What became of the issues that a merged card's issue blocked, or one above that once it is closed, and of the sub-issues that nothing blocks of a card that was broken down: a line or more for each, as it was started, moved or left alone. */
    chained?: (text: string) => void;
    /** A card was broken down, and what could be started of it was. `stands` says how its sub-issues stand, `kept` why its worktree is still there, or null when that is gone, and `yours` whether any sub-issue is the human's to start. */
    sliced?: (run: Run, stands: string, kept: string | null, yours: boolean) => void;
    /** What became of an issue above a merged card's, when its last open sub-issue was closed, or when it couldn't be read. */
    parent?: (text: string) => void;
    /** The default branch in the repo's main folder has moved on to origin's latest. */
    updated?: (branch: string) => void;
    /** The watch's own code has changed, so it starts again. */
    outOfDate?: () => void;
  };
}
