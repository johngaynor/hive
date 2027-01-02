// Prints the cards that merged in the last 24 hours, as JSON, for the comb of the tile Needs
// you and the strip of hours under it: for each its repo, when hive saw that it had merged,
// and the card's worktree, which an event may lack. merge-reads.js reads it.
//
// It is given the main folders of the repos. It takes the merges from the events file, which
// keeps about a week, each once, as of its first line there, so a later line on a merge
// of more than 24 hours ago doesn't bring that back. It fails when the events file is there
// and can't be read, and changes nothing.

import path from "node:path";
import { EVENTS } from "../../../src/card/events.ts";
import type { Event } from "../../../src/card/events.ts";
import { linesIn } from "../../../src/card/log.ts";
import { hiveFolder, read } from "../../../src/files.ts";

const DAY = 24 * 60 * 60 * 1000;

/** A card that merged. */
interface Merge {
  repo: string;
  time: string;
  /** The card's worktree. */
  worktree?: string;
}

/** Each merge of the repos in `folders` that the events file has, once, as of its first line there. */
function mergesOf(folders: string[]): Merge[] {
  const merges = new Map<string, Merge>();
  for (const line of linesIn<unknown>(read(path.join(hiveFolder(), EVENTS)) ?? "")) {
    for (const [key, merge] of mergeIn(line, folders)) if (!merges.has(key)) merges.set(key, merge);
  }
  return [...merges.values()];
}

/**
 * The card that merged of a line of the events file, after what tells its merge from others, or
 * nothing when the line is of anything else, is of no repo in `folders`, or lacks what is needed
 * here. The watch can write another line on the same merge while the card's worktree is kept,
 * after a pass on which it couldn't ask GitHub. A card that is started again has another pull request.
 */
function mergeIn(line: unknown, folders: string[]): [key: string, merge: Merge][] {
  if (typeof line !== "object" || line === null) return [];
  const { time, event, repo, card, pull, worktree } = line as Partial<Event>;
  if (event !== "merged" || !isTime(time) || typeof card !== "string" || repo === undefined || !folders.includes(repo)) return [];
  return [[JSON.stringify([repo, card, pull]), { repo, time, ...(typeof worktree === "string" && { worktree }) }]];
}

const isTime = (time: unknown): time is string => typeof time === "string" && !Number.isNaN(Date.parse(time));

if (import.meta.main) {
  const since = Date.now() - DAY;
  console.log(JSON.stringify(mergesOf(process.argv.slice(2)).filter(({ time }) => Date.parse(time) > since)));
}
