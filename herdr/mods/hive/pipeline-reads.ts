// Prints what the tile Pipeline of the layout hive-v3 has beside the cards under way, as
// JSON: as `merged` the cards that merged, from the events file, which keeps about a week, with
// each merge once, as of its first line there, as `lines` those on steps that ended in the last 7 days, from the repos' logs, and as
// `unread` the repos whose log can't be read, each with why. pipeline.js works out the
// medians and which of the cards merged today, by the factory and the repo that are picked.
//
// It is given the main folders of the repos, and `repo` is one of those everywhere. It
// fails when the events file is there and can't be read, since an empty list would look as
// if nothing had merged. It changes nothing. What it prints is as others wrote it, so the tile
// draws it with signs for the control characters.

import path from "node:path";
import { EVENTS } from "../../../src/card/events.ts";
import type { Event } from "../../../src/card/events.ts";
import { linesIn, logOf } from "../../../src/card/log.ts";
import type { Entry } from "../../../src/card/log.ts";
import { saidBy } from "../../../src/error.ts";
import { hiveFolder, read } from "../../../src/files.ts";

/** How old a line of a log may be, which is as old as pipeline.js counts it. */
const KEPT_MS = 7 * 24 * 60 * 60 * 1000;

/** A card that merged. */
export interface Merge {
  repo: string;
  time: string;
  /** The name of its issue, such as LAB-119 or #12, or its own when it came from none. */
  name: string;
  title: string;
  /** The folder of its factory. A line from before hive kept it has none. */
  factory?: string;
  /** The card's worktree, which merges.ts prints and the tile Pipeline has no use for. */
  worktree?: string;
}

/** A line on a step that ended, however it did. */
export interface Line {
  repo: string;
  time: string;
  step: string;
  event: string;
  seconds: number;
}

/** Each merge of the repos in `folders` that the events file has, once, as of its first line there. merges.ts has it too. */
export function mergesOf(folders: string[]): Merge[] {
  const merges = new Map<string, Merge>();
  for (const line of linesIn<unknown>(read(path.join(hiveFolder(), EVENTS)) ?? "")) {
    for (const [key, merge] of mergeIn(line, folders)) if (!merges.has(key)) merges.set(key, merge);
  }
  return [...merges.values()];
}

/** What is printed, for the repos in `folders`, up to `now`. */
export function readPipeline(folders: string[], now: number): { merged: Merge[]; lines: Line[]; unread: { repo: string; why: string }[] } {
  const merged = mergesOf(folders);
  const lines: Line[] = [];
  const unread: { repo: string; why: string }[] = [];
  for (const repo of folders) {
    try {
      const all = linesIn<unknown>(read(logOf(repo)) ?? "");
      lines.push(...all.flatMap((line) => stepIn(line, repo)).filter(({ time }) => Date.parse(time) > now - KEPT_MS));
    } catch (error) {
      unread.push({ repo, why: saidBy(error) }); // Any error, as one from git, which isn't a HiveError.
    }
  }
  return { merged, lines, unread };
}

/**
 * The card that merged of a line of the events file, after what tells its merge from others, or
 * nothing when the line is of anything else, is of no repo in `folders`, or lacks what the tile
 * goes by. The watch can write another line on the same merge while the card's worktree is kept,
 * after a pass on which it couldn't ask GitHub. A card that is started again has another pull request.
 */
function mergeIn(line: unknown, folders: string[]): [key: string, merge: Merge][] {
  if (typeof line !== "object" || line === null) return [];
  const { time, event, repo, card, title, issue, pull, factory, worktree } = line as Partial<Event>;
  if (event !== "merged" || !isTime(time) || typeof card !== "string" || repo === undefined || !folders.includes(repo)) return [];
  return [[JSON.stringify([repo, card, pull]), { repo, time, name: nameIn(issue) ?? card, title: typeof title === "string" ? title : card, ...(typeof factory === "string" && { factory }), ...(typeof worktree === "string" && { worktree }) }]];
}

/** The step that ended of a line of the log of `repo`, or nothing when the line is of anything else, such as the tests that a step ran, or lacks what the tile goes by. */
function stepIn(line: unknown, repo: string): Line[] {
  if (typeof line !== "object" || line === null) return [];
  const { time, step, event, seconds } = line as Partial<Entry>;
  if (!isTime(time) || typeof step !== "string" || step.includes("/") || typeof event !== "string" || typeof seconds !== "number") return [];
  return [{ repo, time, step, event, seconds }];
}

const isTime = (time: unknown): time is string => typeof time === "string" && !Number.isNaN(Date.parse(time));

/** The name of the issue that `link` leads to, on Linear or on GitHub, or null when it is no such link. */
function nameIn(link: unknown): string | null {
  if (typeof link !== "string") return null;
  const linear = /^https?:\/\/[^/]+\/[^/]+\/issue\/([^/?#]+)/.exec(link)?.[1];
  const github = /^https?:\/\/[^/]+\/[^/]+\/[^/]+\/issues\/(\d+)/.exec(link)?.[1];
  return linear ?? (github === undefined ? null : `#${github}`);
}

if (import.meta.main) console.log(JSON.stringify(readPipeline(process.argv.slice(2), Date.now())));
