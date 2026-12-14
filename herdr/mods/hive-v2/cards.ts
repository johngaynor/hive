// Prints how each card of a repo stands, as JSON, for the panel to draw. It
// is given folders, and the repo is that of the first one in a checkout. It
// only reads, and asks GitHub nothing, so the panel can run it all the time.

import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { END, readFactory } from "../../../src/factory.ts";
import type { Entry } from "../../../src/log.ts";
import { MOST_TIMES, isFinished, position, ranTooOften } from "../../../src/run.ts";
import { checkoutOf, git, isLocked, readRun, savedAt, testsSince } from "../../../src/store.ts";
import type { Run } from "../../../src/store.ts";
import { worktreesOf } from "../../../src/worktree.ts";

/** What a card waits for: the human, its own steps, or only its pull request. */
const STATES = ["needs you", "running", "finished"] as const;

export interface Card {
  name: string;
  folder: string;
  state: (typeof STATES)[number];
  text: string;
  /** Since when, in milliseconds since 1970. */
  since: number;
}

/** The repo's main folder, or null when none of the folders is in a checkout, and its cards, those that need the human first. */
export function cardsOf(folders: string[]): { repo: string | null; cards: Card[] } {
  const checkout = folders.find((folder) => checkoutOf(folder) !== null);
  if (checkout === undefined) return { repo: null, cards: [] };
  const { repo, worktrees } = worktreesOf(checkout);
  const log = readLog(repo);
  const cards = worktrees.flatMap(({ folder }) => look(folder, log) ?? []);
  return { repo, cards: cards.sort((a, b) => STATES.indexOf(a.state) - STATES.indexOf(b.state) || b.since - a.since) };
}

/** How the card in `folder` stands, or null when there is none, or its worktree is being removed. */
function look(folder: string, log: Entry[]): Card | null {
  const card = (state: Card["state"], text: string, since = Date.now()): Card => ({ name: path.basename(folder), folder, state, text, since });
  try {
    const running = isLocked(folder); // Asked first, since a hive saves its run before it lets go of it.
    const run = readRun(folder);
    if (run === null) return null;
    const entry = log.findLast((line) => line.card === path.basename(folder) && line.run === run.started);
    const since = entry === undefined ? savedAt(folder).getTime() : Date.parse(entry.time);
    if (running) {
      const tests = testsSince(folder);
      const { next, slices } = position(readFactory(run.factory), run);
      if (slices !== undefined) return card("running", "its sub-issues are being made", since);
      return card("running", tests === null ? next : `${next}, running the tests`, since);
    }
    const why = whyStopped(run, entry);
    return card(why === null ? "finished" : "needs you", why ?? `ended after ${run.handoffs.at(-1)!.step}`, since);
  } catch (error) {
    return !existsSync(path.join(folder, ".git")) ? null : card("needs you", firstLine((error as Error).message));
  }
}

/** Why a card that isn't running waits for the human, or null when it has reached the end. */
function whyStopped(run: Run, entry: Entry | undefined): string | null {
  const { next, gate, slices } = position(readFactory(run.factory), run);
  const last = run.handoffs.at(-1);
  if (gate !== undefined) return last!.needsHuman ? `${last!.step} asks: ${firstLine(last!.text)}` : `after ${last!.step}: ${gate.prompt}`;
  if (slices !== undefined) return isFinished(slices) ? "broken down, but its worktree is still there" : "its breakdown into sub-issues isn't finished";
  if (next === END) return null;
  if (ranTooOften(run, next)) return `stopped, since ${next} has run ${MOST_TIMES} times with no answer from you in between`;
  if (entry?.event === "crashed") return `${next} stopped: ${firstLine(entry.why!)}`;
  if (last?.next === null && !last.needsHuman && last.note === undefined) return `${last.step} failed: ${firstLine(last.text)}`;
  return `stopped before ${next} was done`;
}

/** The log's lines on steps, without those on the tests a step ran. */
function readLog(repo: string): Entry[] {
  const file = path.join(git(repo, "rev-parse", "--path-format=absolute", "--git-common-dir"), "hive-log.jsonl");
  if (!existsSync(file)) return [];
  const lines = readFileSync(file, "utf8").split("\n").slice(0, -1); // What comes after the last line break is still being written.
  return lines.map((line) => JSON.parse(line) as Entry).filter(({ step }) => !step.includes("/"));
}

function firstLine(text: string): string {
  return text.split("\n")[0]!;
}

if (import.meta.main) console.log(JSON.stringify(cardsOf(process.argv.slice(2))));
