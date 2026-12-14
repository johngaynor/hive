// Prints how each card of a repo stands, and whether the repo has a watch, as
// JSON, for the panel to draw. It is given folders, and the repo is that of
// the first one in a checkout. It changes no card, and asks GitHub nothing, so
// the panel can run it all the time. That is also how a new version of the
// panel gets into Herdr.

import { lstatSync, lutimesSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { END, readFactory } from "../../../src/factory.ts";
import { readLog } from "../../../src/log.ts";
import type { Entry } from "../../../src/log.ts";
import { progressOf } from "../../../src/progress.ts";
import { MOST_TIMES, isFinished, position, ranTooOften } from "../../../src/run.ts";
import { checkoutOf, git, isLocked, readRun, readTests, runnerOf, savedAt, watchOf } from "../../../src/store.ts";
import type { Run } from "../../../src/store.ts";
import { worktreesOf } from "../../../src/worktree.ts";

/** How a card stands, those that need the human first. A finished one waits for its pull request. */
const STATUSES = ["Stuck", "Approve?", "Asking", "Working", "Finished"] as const;

/** The hive that the panel is linked from, for the commands that the panel runs in a tab. */
const HIVE = ["node", path.join(import.meta.dirname, "../../../src/cli.ts")];

/** A status, and what there is to say about it. */
interface Stand {
  status: (typeof STATUSES)[number];
  text: string;
  /** What it asks the human, when it waits for an answer. */
  asks?: Asks | null;
}

export interface Card extends Stand {
  /** The name of the issue it came from, such as LAB-123 or #12, or null when the human wrote it. */
  id: string | null;
  /** Its first line, without that name. */
  title: string;
  /** Its worktree's name, and the worktree. */
  name: string;
  folder: string;
  /** Since when, in milliseconds since 1970. */
  since: number;
  /** Its factory's steps, in order, and how many of them are behind it. It stands on the one after those. */
  steps: string[];
  at: number;
  /** What its steps have cost so far, in US dollars, as Claude Code works it out, or null when the log doesn't say. */
  cost: number | null;
  /** The process of the hive that runs it, or null when none does. */
  pid: number | null;
  /** What it asks the human, or null when it doesn't wait for an answer. */
  asks: Asks | null;
}

export interface Asks {
  /** Tells this question from any other, of this card or another. */
  key: string;
  /** All that the step said, and after it what the gate asks, when it waits at one of the spec's. */
  text: string;
  /** The answer that goes with what the step recommends, or that approves. */
  quick: string;
  /** The command that answers it, in the card's folder, once the answer is added at its end. */
  command: string[];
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
  return { repo, cards: cards.sort((a, b) => STATUSES.indexOf(a.status) - STATUSES.indexOf(b.status) || b.since - a.since), watch: readWatch(repo) };
}

function readWatch(repo: string): Watch {
  const running = watchOf(repo);
  return {
    running: running && { pid: running.pid, since: running.since.getTime() },
    start: [...HIVE, "watch"],
  };
}

/** How the card in `folder` stands, or null when there is none, or its worktree is being removed. */
function look(folder: string, log: Entry[]): Card | null {
  const name = path.basename(folder);
  // What isn't known yet when something can't be read stays as it is here, and the card is stuck on that.
  const card: Card = { id: null, title: name, name, folder, status: "Stuck", text: "", since: 0, steps: [], at: 0, cost: null, pid: null, asks: null };
  try {
    const running = isLocked(folder); // Asked first, since a hive saves its run before it lets go of it.
    card.pid = runnerOf(folder);
    const run = readRun(folder);
    if (run === null) return null;
    Object.assign(card, headOf(run.card));
    const entries = log.filter((line) => line.card === name && line.run === run.started);
    const entry = entries.at(-1);
    card.since = entry === undefined ? savedAt(folder).getTime() : Date.parse(entry.time);
    const costs = entries.flatMap(({ cost }) => cost ?? []);
    if (costs.length > 0) card.cost = costs.reduce((sum, cost) => sum + cost);

    const factory = readFactory(run.factory);
    const { next, gate, slices } = position(factory, run);
    card.steps = Object.keys(factory.steps);
    // At a gate it still stands on the step that the gate is of, and one that is broken down ends there.
    const on = gate !== undefined || slices !== undefined ? run.handoffs.at(-1)!.step : next;
    card.at = on === END ? card.steps.length : card.steps.indexOf(on);
    return { ...card, ...(running ? { status: "Working", text: doing(folder, next, slices !== undefined) } : whyStopped(run, entry, { next, gate, slices })) };
  } catch (error) {
    const made = statSync(path.join(folder, ".git"), { throwIfNoEntry: false });
    return made === undefined ? null : { ...card, since: card.since || made.mtimeMs, text: firstLine((error as Error).message) };
  }
}

/** The name of the issue that a card came from, and its title. The text of one that came from an issue starts with both, and then its link. */
function headOf(card: string): Pick<Card, "id" | "title"> {
  const issue = /^(\S+) (.+)\n\nLink: /.exec(card);
  return issue === null ? { id: null, title: firstLine(card.trim()).replace(/^#+ /, "") } : { id: issue[1]!, title: issue[2]! };
}

/** What the hive that has the card is at. */
function doing(folder: string, step: string, slicing: boolean): string {
  if (slicing) return "its sub-issues are being made";
  const tests = readTests(folder);
  if (tests === null) return step;
  const progress = progressOf(folder);
  return `${step}, ${tests.doing}${progress === null ? "" : `: ${progress}`}`;
}

/** Why a card isn't running: it has reached the end, or it waits for the human. */
function whyStopped(run: Run, entry: Entry | undefined, { next, gate, slices }: ReturnType<typeof position>): Stand {
  const last = run.handoffs.at(-1);
  const stuck = (text: string): Stand => ({ status: "Stuck", text });
  if (gate !== undefined) {
    const { step, text, needsHuman, answers } = last!;
    const asks = { key: [run.folder, run.started, run.handoffs.length, answers.length].join(" "), command: [...HIVE, "answer"] };
    if (needsHuman) return { status: "Asking", text: `${step} asks: ${firstLine(text)}`, asks: { ...asks, text, quick: "yes" } };
    const prompt = gate.when === undefined ? gate.prompt : `${gate.prompt}\nThis is asked when: ${gate.when}`;
    return { status: "Approve?", text: `after ${step}: ${gate.prompt}`, asks: { ...asks, text: `${text}\n\n${prompt}`, quick: "approve" } };
  }
  if (slices !== undefined) return stuck(isFinished(slices) ? "broken down, but its worktree is still there" : "its breakdown into sub-issues isn't finished");
  if (next === END) return { status: "Finished", text: `ended after ${last!.step}` };
  if (ranTooOften(run, next)) return stuck(`stopped, since ${next} has run ${MOST_TIMES} times with no word from you in between`);
  if (entry?.event === "crashed") return stuck(`${next} stopped: ${firstLine(entry.why!)}`);
  if (last?.next === null && !last.needsHuman && last.note === undefined) return stuck(`${last.step} failed: ${firstLine(last.text)}`);
  return stuck(`stopped before ${next} was done`);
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
