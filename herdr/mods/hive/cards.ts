// Prints how each card of a repo stands, and whether the repo has a watch, as
// JSON, for the panel to draw. It is given folders, and the repo is that of
// the first one in a checkout. It changes no card, and asks GitHub nothing, so
// the panel can run it all the time. That is also how a new version of the
// panel gets into Herdr.

import { existsSync, lstatSync, lutimesSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { END, readFactory } from "../../../src/factory.ts";
import { readLog } from "../../../src/log.ts";
import type { Entry } from "../../../src/log.ts";
import { progressOf } from "../../../src/progress.ts";
import { MOST_TIMES, isFinished, position, ranTooOften } from "../../../src/run.ts";
import { checkoutOf, git, isLocked, readRun, readTests, savedAt, watchOf } from "../../../src/store.ts";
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

export interface Watch {
  /** The process that watches the repo, and since when, in milliseconds since 1970, or null when none does. */
  running: { pid: number; since: number } | null;
  /** The command that starts one, in the repo's main folder. It is of the hive that the panel is linked from. */
  start: string[];
}

/** The repo's main folder, its cards, those that need the human first, and its watch. With no repo, since none of the folders is in a checkout, there is neither. */
export function cardsOf(folders: string[]): { repo: string | null; cards: Card[]; watch: Watch | null } {
  const checkout = folders.find((folder) => checkoutOf(folder) !== null);
  if (checkout === undefined) return { repo: null, cards: [], watch: null };
  const { repo, worktrees } = worktreesOf(checkout);
  const log = stepsLogged(repo);
  const cards = worktrees.flatMap(({ folder }) => look(folder, log) ?? []);
  return { repo, cards: cards.sort((a, b) => STATES.indexOf(a.state) - STATES.indexOf(b.state) || b.since - a.since), watch: readWatch(repo) };
}

function readWatch(repo: string): Watch {
  const running = watchOf(repo);
  return {
    running: running && { pid: running.pid, since: running.since.getTime() },
    start: ["node", path.join(import.meta.dirname, "../../../src/cli.ts"), "watch"],
  };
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
      const tests = readTests(folder);
      const { next, slices } = position(readFactory(run.factory), run);
      if (slices !== undefined) return card("running", "its sub-issues are being made", since);
      if (tests === null) return card("running", next, since);
      const progress = progressOf(folder);
      return card("running", `${next}, ${tests.doing}${progress === null ? "" : `: ${progress}`}`, since);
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
  if (ranTooOften(run, next)) return `stopped, since ${next} has run ${MOST_TIMES} times with no word from you in between`;
  if (entry?.event === "crashed") return `${next} stopped: ${firstLine(entry.why!)}`;
  if (last?.next === null && !last.needsHuman && last.note === undefined) return `${last.step} failed: ${firstLine(last.text)}`;
  return `stopped before ${next} was done`;
}

/** The log's lines on steps, without those on the tests a step ran. */
function stepsLogged(repo: string): Entry[] {
  const file = path.join(git(repo, "rev-parse", "--path-format=absolute", "--git-common-dir"), "hive-log.jsonl");
  return readLog(file).filter(({ step }) => !step.includes("/"));
}

function firstLine(text: string): string {
  return text.split("\n")[0]!;
}

/**
 * Has Herdr load the panel again when it has changed, such as by a pull. Herdr
 * does so itself for a folder of its own, but `just herdr` links ours, and it
 * sees only a change to the link, not to the files behind it. So this gives
 * the link the time of the newest of them.
 */
function showNewest(panel: string): void {
  const link = lstatSync(panel);
  if (!link.isSymbolicLink()) return;
  const scripts = readdirSync(panel).filter((name) => name.endsWith(".js"));
  const changed = Math.max(...scripts.map((name) => statSync(path.join(panel, name)).mtimeMs));
  if (link.mtimeMs >= changed) return;
  const time = Math.ceil(changed / 1000); // Rounded up, or the link could stay a little older, and Herdr would load it every time.
  lutimesSync(panel, time, time);
}

if (import.meta.main) {
  showNewest(path.dirname(process.argv[1]!)); // By the path it was run with, which goes through the link.
  console.log(JSON.stringify(cardsOf(process.argv.slice(2))));
}
