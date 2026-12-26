// The types of a card's saved run, with its hand-offs, and what they hold. Only
// types are here, and they import only those of trackers/tracker.ts, so that
// any module can import them without importing anything that imports it back.

import type { IssueName } from "../trackers/tracker.ts";

/** A card on its way through a factory. Where it has got to follows from its hand-offs. */
export interface Run {
  /** The factory's folder, as an absolute path. */
  factory: string;
  /** The factory's own folder, as an absolute path, when it imports what it is made of or has skills, so that `factory` is the folder that it was expanded into. hive says whose factory it is by this. A run through a factory that extends nothing and has no skill has none. */
  from?: string;
  /** The full SHA that each import file of the factory's own folder named as the card started, by the file's alias, so that its scores say which version it went through. A sub-issue, and what a merge starts, has those of the card that led to it. Not there when the factory had no import file, or for a run saved before hive kept them. */
  imports?: Record<string, string>;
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
  /** Those of its card's labels, as it began, that a gate of its factory or the start inside a step asks for, so that a later change of label moves nothing. It has none when the card had none of them, or was saved before hive kept them, and then no gate with a label asks, and each start inside a step goes by its edge with no label. */
  labels?: string[];
  /** Whether a watch started it, so that when that watch is stopped, the next one carries it on. One that the human started is theirs to go on with. */
  byWatch?: boolean;
  /** What became of its issue when it merged. It is kept only when the worktree couldn't be removed, so that the issue isn't seen to again. */
  closing?: Closing;
  handoffs: Handoff[];
  /** What the human said to do differently each time it was stuck. It isn't kept with a hand-off, since a step that crashed has none. */
  told?: Told[];
  /** The last session that hive began for a step, new or carried on. It says so before Claude Code is there, so a hive that was stopped in between leaves one that never was. Not there until the first. */
  began?: Began;
  /** Each time that the human took a step over with hive take and its session opened, in turn. Not there until then. */
  taken?: Taken[];
  /** The last time that a watch had GitHub bring the branch of its pull request up to date. */
  updated?: Updated;
  /** Whether hive has said that the team of its issue has no status called Needs Human, which it says only once. */
  toldNoNeedsHuman?: boolean;
  /** What makes it a benchmark's trial. A card that the human or a watch started has none. */
  trial?: Trial;
}

/** What the run of a benchmark's trial has beside a card's: where it ends, which repo it stands for, and what hive answered in it. It goes through the factory's steps as a card does, but no one outside is told of it. */
export interface Trial {
  /** The steps that it ends before, by name. With one that has steps inside it, it ends before the first of those. With none, it goes on to the factory's end. */
  stopBefore: string[];
  /** The main folder of the real repo, as an absolute path. The trial's own worktree is of another repo, which was made for it. */
  repo: string;
  /** The answers that hive gave in the human's place, in turn. The answer itself is in its hand-off, as one of the human's is. Not there until hive gave one. */
  answered?: Answered[];
  /** How it ended, after which none of its steps runs again: with `asked`, at a question or a gate that hive gave no answer to. Not there until then. */
  ended?: "done" | "failed" | "asked";
}

/** An answer that hive gave in a benchmark's trial. */
export interface Answered {
  /** How many hand-offs there were then. The last of them has the answer. */
  after: number;
  /** The name of the gate that it was given at, which is that of `QUESTION` for what a step asked. */
  gate: string;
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

/** A session that hive began for a step. */
export interface Began {
  step: string;
  /** The Claude Code session, whose id hive gave it when it is a new one. */
  session: string;
  /** When, in UTC. */
  at: string;
  /** How many hand-offs there were then. With more, the step has handed off since, or another one has. */
  after: number;
  /** That the step was to have the web or an MCP server in it, or that it had had either before. */
  heard?: true;
}

/** A step that the human took over with hive take. */
export interface Taken {
  step: string;
  /** The Claude Code session that they had open. */
  session: string;
  /** When that session opened, in UTC. */
  from: string;
  /** When it ended, in UTC. Not there while it is open, nor when hive take couldn't save it, as when it was killed with no chance to, or something else had changed the run. */
  to?: string;
  /** How many hand-offs there were then. Until there are more, the step is told that they had it, and carries on the session of the last such take-over. */
  after: number;
  /** Whether that session has had the web or an MCP server, as `heard` of a hand-off says it: the step's name when it has, and otherwise null. A run of the step that is to have either in it puts the name here as it starts, when no hand-off is of the session. Not there in one that an older hive saved, whose step counts by the factory as it is now. */
  heard?: string | null;
}

/** A card that merged and was cleared away by a watch of an older hive, which left what its issue blocked to be started by the next one. No watch saves these any more. */
export interface Merged extends Pick<Run, "factory" | "card"> {
  /** The issues above its own that were closed too, so that what they blocked is to be started as well. */
  parents: Pick<Closing, "name" | "link">[];
}

/** How a step ended. */
export interface Handoff {
  step: string;
  /** What the step hands on, what it asks the human, or why it failed. */
  text: string;
  /** What the human needs to know at a glance, in at most five lines that aren't empty: what the card set out to do, what has happened so far, and what it needs from them. Only a step that stopped for the human, or that was done at a step with a gate, has one, and only when it gave one. */
  brief?: string;
  /** Where the card goes next, or null when the step isn't done. */
  next: string | null;
  /** Whether it stopped to ask the human something. It runs again with their answer. */
  needsHuman?: boolean;
  /** What it breaks the card down into, to be made sub-issues. The card then ends there. */
  slices?: Slice[];
  /** The cards that it gave beside what it asks the human. The end of `text` shows them, as cardsShown has them. */
  cards?: CaseCard[];
  /** The grade and class of each finding that it gave, and who found it first when it said so, in their order, at a step with `x-findings`. Its end line in the log keeps them. Not there when it gave none. */
  findings?: Finding[];
  /** That an older hive skipped the step, by its `x-without-app`, so that its runs are still read. This one skips none. No agent ran, so it has no session, no cost and no commit, and it doesn't count where hive looks for a step that ran. Not there for a step that ran. */
  skipped?: true;
  /** That it hands on to the end, and the factory's scorers of a whole card haven't been run for that yet. It goes as they start, so that going on with a card that is at its end scores nothing again. */
  unscored?: true;
  /** The Claude Code session that ran it. Only a step that an older hive skipped has none. */
  session?: string;
  /** What that session had cost by then, in US dollars, with the steps it ran before. */
  sessionCost?: number;
  /** The name of the step that has had the web or an MCP server in that session, which only that step carries on, also once the factory no longer gives it either. Null when none had by the end of this step, also once the factory gives one of them either. A later step that is to have either in the session puts its name here as it starts, over what was here, and that stays. So a name in any hand-off of the session counts, whatever the others say. Not there in one that an older hive saved, whose step counts by the factory as it is now, unless a later hand-off of the session has a name or null. */
  heard?: string | null;
  /** The newest commit in the worktree as the step began, when its agent isn't the factory's main one. The watch takes that as what was reviewed. A hand-off saved before hive kept this has none. */
  commit?: string;
  /** What the human said to what it asked, or at each of the step's gates, in turn. */
  answers: string[];
  /** What the watch saw go wrong since, which sends the card back to this step. */
  note?: Note;
  /** Whether the watch has seen since that what the card was sent back for is put right. */
  settled?: boolean;
  /** Whether the human had the run go on from here after it stopped. */
  resumed?: boolean;
  /** The question that hive posted on the card's issue as it stopped here, the last one when it stopped more than once. */
  question?: Question;
  /** That hive has tried to mark the card's issue as blocked by the issues that its cards are in, as it waits for them, with why that failed, if it did. Not there until it was tried, and it is tried only once. */
  blocking?: { why?: string };
  /** That the watch has ended the wait for the issues that its cards are in, with those that were closed by then. With `fixed`, each was closed as done, so the card goes on by itself. Without it, the card asks the human. */
  waited?: { closed: IssueName[]; fixed?: true };
  /** Whether the step, which asked the human, said that a plain yes takes the answer it recommends. A hand-off that doesn't say so has none. */
  recommends?: true;
  /** How many answers there were when hive last wrote in the events file that the run waits for the human here, so that the same stop isn't written twice. */
  noted?: number;
}

/** What kind of finding a step with `x-findings` gave, in its stage prompt's words, such as a grade `Important` and a class `missing error check`. */
export interface Finding {
  grade: string;
  class: string;
  /** Who found it first, in the stage prompt's words too. Not there when the step didn't say. */
  by?: string;
}

/** A card that a step's agent wrote for a case that failed, which hive puts in an issue where the repo says to, or else leaves for the human to make. */
export interface CaseCard {
  title: string;
  text: string;
  /** The test's file from the repo's root and its full name, just as the log prints it. */
  case: string;
  /** What became of it, once hive has seen to it. Not there until then, as when hive was stopped first. */
  put?: CardPut;
}

/**
 * What became of a card that a step gave: hive made an issue of it, added it to
 * the open issue for its case as a comment, or found that this run had put it in
 * an issue already. Or it is only in the hand-off, since the repo names no place
 * for it, or with why it couldn't be put in one.
 */
export type CardPut =
  | { issue: IssueName; how: "made"; labelled: boolean; readsLabels: boolean; start?: CardStart }
  | { issue: IssueName; how: "added" | "before" }
  | { printed: true }
  | { why: string };

/**
 * What came of the start of the card of an issue that hive made: it started at
 * the step `started`, with the line `runs` that says where it runs and through
 * whose factory, something else such as a watch started it first, or it
 * couldn't be started, with why, and its worktree when it got one. Not there
 * until the start was tried. Once it is there, the start isn't tried again. One
 * saved before hive kept `runs` has none.
 */
export type CardStart = { started: string; runs?: string | undefined } | { elsewhere: true } | { why: string; folder?: string };

/** What a step asked, or a gate after it, as a comment on the card's issue. */
interface Question {
  /** The comment's id, in the issue's tracker. */
  comment: string;
  /** How many answers the hand-off had when it was asked, so that a gate after one that was answered is a question of its own. */
  answers: number;
  /** Whether its thread has been seen to since it was answered. */
  settled?: boolean;
}

/** Something wrong with a card's pull request, or a review of it by the human that asks for changes. */
export interface Note {
  /** What it is, in a word or two. Together with the commit, it says whether the card was sent back for it before. */
  problem: string;
  /** The pull request's newest commit when it was seen. */
  commit: string;
  /** What the step's agent is told. */
  text: string;
  /** GitHub's id of the human's review, when that is what it is, so that no review sends the card back twice. */
  review?: string;
}

/** A part of a card that is broken down, to be made a sub-issue and then a card of its own. */
export interface Slice {
  title: string;
  text: string;
  /** The slices that have to be merged before it, by their numbers, where the first is 1. */
  needs: number[];
  /** The sub-issue it was made, once it is. */
  made?: IssueName;
  /** Whether that is marked as blocked by those it needs too, so that nothing is left to do. */
  linked?: boolean;
  /** What came of its start, once the breakdown has seen to that: it has a card, or it was left, to the human or to a merge. Neither is tried again. */
  start?: "started" | "left";
}

/** What became of the issue that a card came from, or of one above that, once the card had merged. */
export interface Closing {
  /** What its tracker calls it, such as `#12`. */
  name: string;
  link: string;
  /** Whether hive closed it just then, or it was closed before that. Null when it is still open. */
  closed: "now" | "before" | null;
  /** Why hive couldn't close it, when it couldn't. */
  why?: string;
}
