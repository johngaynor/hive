// A repo with a benchmark suite, the stand-ins that its trials run, and what hive
// kept of them, for the tests that run hive bench.

import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import type { TestContext } from "node:test";
import type { Side, TrialLine } from "../../src/bench/record.ts";
import { readLog } from "../../src/card/log.ts";
import { git } from "../../src/git/git.ts";
import { answered, clonedRepo, commands, fakeClaude, inSpace, setEnv } from "../fake-claude.ts";

/** Where the trials' repos are, in the tests' own home folder. */
export const BENCHES = path.join(homedir(), "hive-bench");

/** What is in BENCHES, or null when it isn't there. */
export const inBenches = (): string[] | null => (existsSync(BENCHES) ? readdirSync(BENCHES) : null);

/** A task as a test tells of it: the commit that it starts from, and what isn't as in most tests. */
export interface Told {
  commit: string;
  /** Its title, when that isn't its slug. */
  title?: string;
  prompt?: string;
  labels?: string[];
  /** The repo that it is of, as owner/name. */
  repo?: string;
  /** The commit that its card was merged as, when it says one. */
  merged?: string;
}

/** The card's text of the task called `slug`, when a test doesn't say another. */
export const promptOf = (slug: string) => `LAB-1 The card ${slug}\n\nDo what ${slug} says.`;

/** What a suite.yaml has beside its tasks, unless a test says otherwise: its trials stop before pr. */
export const SUITE = "name: Try\nscopeMode: task\nx-hive: { stop-before: [pr] }\n";

/** Writes the suite in `folder`, with the text `suite` and a file for each of `tasks`, by its slug. */
export function writeSuite(folder: string, tasks: Record<string, Told>, suite = SUITE): void {
  mkdirSync(path.join(folder, "tasks"), { recursive: true });
  writeFileSync(path.join(folder, "suite.yaml"), `${suite}tasks: ${JSON.stringify(Object.keys(tasks))}\n`);
  for (const [slug, { commit, title = slug, prompt = promptOf(slug), labels = ["Flow/fast"], repo = "acme/shop", merged }] of Object.entries(tasks)) {
    const task = { title, prompt, successCriteria: "It is done.", startingRepoRefs: [`github.com:${repo}@${commit}`], "x-hive": { labels, merged } }; // JSON leaves out one that is undefined.
    writeFileSync(path.join(folder, "tasks", `${slug}.yaml`), JSON.stringify(task));
  }
}

/**
 * A clonedRepo that hive takes to be acme/shop on GitHub, though it still fetches
 * from the folder. Its main folder is called shop, since a trial's own repo is
 * called repo, as every clonedRepo is. It is in a space whose factory is one of its
 * own, `factory`, a copy of the test factory, and `suite` is the folder for a suite
 * of that, which writeSuite makes.
 */
export function benchRepo(t: TestContext): ReturnType<typeof clonedRepo> & { factory: string; suite: string } {
  setEnv(t, "GIT_DEFAULT_HASH", "sha1"); // So that a hash has 40 characters, whatever git's own default is.
  const repo = clonedRepo(t, { space: false });
  const checkout = path.join(path.dirname(repo.checkout), "shop");
  renameSync(repo.checkout, checkout);
  git(checkout, "config", "remote.origin.pushurl", "git@github.com:acme/shop.git"); // Only this one, so that hive still fetches from the folder.
  const factory = path.join(inSpace(t, checkout, { file: "factory: own\n", factories: ["own"] }), "factories/own");
  return { ...repo, checkout, factory, suite: path.join(factory, "benchmarks/try-it") };
}

/** Writes the suite with one task, `one`, which starts from origin's newest commit, and gives back its folder. */
export function oneTask({ suite, commitToOrigin }: ReturnType<typeof benchRepo>, text = SUITE, folder = suite): string {
  writeSuite(folder, { one: { commit: commitToOrigin() } }, text);
  return folder;
}

/** A step's answer that it is done and goes to `next`, with what its session has cost by then. */
export const done = (cost: number, next?: string, session = "main") => answered(session, { status: "done", handoff: "It is done.", ...(next !== undefined && { next }) }, cost);

/** Puts a claude first on the PATH that gives `outputs` in turn, as fakeClaude does. In the trial's worktree, it runs the shell script `before` ahead of that, with what it was told in $message, and `after` once it has answered. */
export function claudeThat(t: TestContext, outputs: (string | Error)[], before: string, after = ""): ReturnType<typeof fakeClaude> {
  const claude = fakeClaude(t, outputs);
  commands(t, { claude: `message=$(cat)\n${before}\nprintf '%s' "$message" | "${claude.folder}/claude" "$@"\ncode=$?\n${after}\nexit $code` });
  return claude;
}

/** What a stand-in for just does only for the tests at the commit that a task starts from, by the shell script `script`. */
export const atStart = (script: string) => `case "$PWD" in *-start/repo) ${script} ;; esac\n`;

/** The lines that hive bench printed: those of the tests at the commits that the tasks start from, which can come before or after any trial's, and the others. */
export function printedIn(stdout: string): { starts: string[]; others: string[] } {
  const isStart = (line: string) => line.includes(", at its start: ");
  const lines = stdout.split("\n");
  return { starts: lines.filter(isStart), others: lines.filter((line) => !isStart(line)) };
}

/** The text of a file that a stand-in writes, or nothing when it wrote none. */
export const textIn = (file: string) => (existsSync(file) ? readFileSync(file, "utf8") : "");

/** The lines of a file in the git folder of `checkout` that has a JSON object on each, or none when it isn't there. */
export function linesIn(checkout: string, ...names: string[]): Record<string, unknown>[] {
  const text = textIn(path.join(checkout, ".git", ...names)).trim();
  return text === "" ? [] : text.split("\n").map((line) => JSON.parse(line) as Record<string, unknown>);
}

/** The seconds that the trial called `name` took, and each of its steps, by the log that hive kept of it. */
export function secondsIn(checkout: string, id: string, name: string): { seconds: number; of: (step: string) => number } {
  const ended = readLog(path.join(checkout, ".git/hive-bench", id, name, "hive-log.jsonl")).filter(({ step, seconds }) => !step.includes("/") && seconds !== undefined);
  const sum = (entries: typeof ended) => entries.reduce((all, { seconds }) => all + seconds!, 0);
  return { seconds: sum(ended), of: (step) => sum(ended.filter((entry) => entry.step === step)) };
}

/** A line of trials.jsonl: the run `n` of the task on that side, which got done for 10 dollars in 40 minutes with no step sending it back, none asking and its tests passing, but for what `more` says. */
export const trialOf = (task: string, side: Side, n = 1, more: Partial<TrialLine> = {}): TrialLine => ({ task, side, factory: `/factories/${side}`, n, ended: "done", cost: 10, seconds: 2400, steps: {}, sentBack: 0, asks: 0, testsPassed: true, ...more });

/** The text of a file with one JSON object on each line. */
export const asLines = (objects: object[]): string => objects.map((one) => `${JSON.stringify(one)}\n`).join("");

/** The names of the benchmarks that hive kept something of in the git folder of `checkout`. */
export function keptIn(checkout: string): string[] {
  const kept = path.join(checkout, ".git/hive-bench");
  return existsSync(kept) ? readdirSync(kept) : [];
}
