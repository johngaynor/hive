// The types of a card's saved run. Only types are here, so that what imports
// them gets nothing of card.ts and step.ts when it runs.

import type { Closing } from "./card.ts";
import type { Handoff } from "./step.ts";

/** A card on its way through a factory. Where it has got to follows from its hand-offs. */
export interface Run {
  /** The factory's folder, as an absolute path. */
  factory: string;
  /** What the human wants done. */
  card: string;
  /** The link to the issue it came from, when that can be broken down into sub-issues. */
  issue?: string | undefined;
  /** The checkout it works in. */
  folder: string;
  /** When it began, in UTC. A run saved before hive kept this has none. */
  started?: string;
  /** The step it starts at, which its card's labels settled as it began. A run saved before hive kept this has none, and starts at the factory's `first`. */
  start?: string;
  /** Whether a watch started it, so that when that watch is stopped, the next one carries it on. One that the human started is theirs to go on with. */
  byWatch?: boolean;
  /** What became of its issue when it merged. It is kept only when the worktree couldn't be removed, so that the issue isn't seen to again. */
  closing?: Closing;
  handoffs: Handoff[];
  /** What the human said to do differently each time it was stuck. It isn't kept with a hand-off, since a step that crashed has none. */
  told?: Told[];
  /** The last time that a watch had GitHub bring the branch of its pull request up to date. */
  updated?: Updated;
  /** Whether hive has said that the team of its issue has no status called Needs Human, which it says only once. */
  toldNoNeedsHuman?: boolean;
}

/** An update of a pull request's branch for a failed check, or for being behind, with its base merged in. It is saved before GitHub is asked, so that no commit gets a second one. */
export interface Updated {
  /** The pull request's newest commit when the check failed, or when it was behind. */
  commit: string;
  /** The names of the checks that failed, none when it was behind. */
  failed: string[];
  /** Whether it was for a pull request whose checks passed, which GitHub held back only for being behind its base. */
  behind?: true;
  /** How many hand-offs there were then. With more, a new commit may be a step's. */
  after: number;
  /** The commit that came of it, once a watch has seen that. */
  became?: string;
  /** Why it failed, if it did. */
  why?: string;
}

/** What the human said to do differently to a step that the card was stuck at. */
export interface Told {
  text: string;
  /** How many hand-offs there were then. The next one is of the step that it was said to. */
  after: number;
}

/** A card that merged and was cleared away by a watch of an older hive, which left what its issue blocked to be started by the next one. No watch saves these any more. */
export interface Merged extends Pick<Run, "factory" | "card"> {
  /** The issues above its own that were closed too, so that what they blocked is to be started as well. */
  parents: Pick<Closing, "name" | "link">[];
}
