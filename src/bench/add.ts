// Makes a task of a benchmark suite from a past card, for hive bench add: from
// the card's issue, the log of its newest run and the commit that it was merged
// as. It makes every check first, and then writes the task's file and adds the
// task to the suite, so that a refusal changes no file.

import { accessSync, closeSync, constants, existsSync, fchmodSync, lstatSync, mkdirSync, openSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { isMap, isScalar, isSeq, parse, parseDocument, stringify } from "yaml";
import type { Node, Pair } from "yaml";
import { readPast } from "../card/card.ts";
import { sendBacks } from "../card/log-summary.ts";
import { linesIn, logOf } from "../card/log.ts";
import type { Entry } from "../card/log.ts";
import { HiveError, saidBy } from "../error.ts";
import { mapping, readYaml } from "../factory/schema.ts";
import { read } from "../files.ts";
import { gitRaw } from "../git/git.ts";
import { originRepoOf } from "../git/github-repo.ts";
import { hasOrigin, latestOf } from "../git/origin.ts";

/** A commit on the first-parent line of origin's default branch. */
interface Commit {
  hash: string;
  /** When it was committed, in milliseconds. */
  time: number;
  subject: string;
}

/** What hive bench add made, and what there is to say of it. */
export interface Added {
  /** The task's file. */
  file: string;
  /** The suite.yaml that it was added to. */
  suite: string;
  /** The issue's name. */
  card: string;
  /** When the run began that the start and the tags are of. */
  run: string;
  start: Commit;
  /** The name of origin's default branch. */
  branch: string;
  /** Whether the issue has a list under DONE_WHEN. Without one, successCriteria is the whole text. */
  hasList: boolean;
  /** The merged commit's subject when it starts with none of the kinds that a tag is for, or else null. */
  noKind: string | null;
}

/** The line that the list of what has to be true stands under, in an issue's text. */
export const DONE_WHEN = "**Done when:**";

/** The label of an issue whose text asks a question. */
const RESEARCH = "Flow/research";

/** The most that git may print, in bytes, since the history of a repo, or what one commit changed, can be longer than Node takes by itself. */
export const MOST_PRINTED = 256 * 1024 * 1024;

/** Makes a task of the issue `given`, a name or a link, in the suite whose folder is `folder`. `checkout` is of the repo that the card was of. Throws a HiveError that says why when it can't, and has changed no file then. */
export async function addTask(checkout: string, folder: string, given: string): Promise<Added> {
  const suite = path.join(folder, "suite.yaml");
  readSuite(suite); // First, since the rest asks Linear and GitHub.
  if (!hasOrigin(checkout)) throw new HiveError("This repo has no remote called origin, and hive starts a trial from the repo on GitHub that it leads to.");
  const repo = originRepoOf(checkout);
  if (repo === null) throw new HiveError("The repo's origin isn't on github.com, and hive starts a trial only from there.");

  const past = await readPast(given);
  if (past === null) throw new HiveError(`hive can't read an issue from ${given}. Give it the name of a Linear issue, such as LAB-123, or its link.`);
  const { issue, text } = past;
  if (issue.subIssues.length > 0) throw new HiveError(`${issue.name} has sub-issues, and hive makes no task of an issue that has any, also when it was built as a card itself. Its sub-issues are ${issue.subIssues.map(({ name }) => name).join(", ")}.`);
  if (issue.labels.includes(RESEARCH)) throw new HiveError(`${issue.name} has the label ${RESEARCH}, and hive makes no task of an issue that has it, since its text asks a question.`);

  const slug = issue.name.toLowerCase();
  const file = path.join(folder, "tasks", `${slug}.yaml`);
  for (const there of [file, path.join(folder, "tasks", `${slug}.yml`)]) if (existsSync(there)) throw new HiveError(`There is a file ${there} already. To make the task again, take that away first, and ${slug} out of tasks in ${suite}.`);

  const { run, lines } = newestRun(checkout, slug, issue.name);
  const { branch, commits } = history(checkout);
  const mergedAt = commits.findIndex(({ subject }) => subject.includes(`(${issue.name})`));
  if (mergedAt === -1) throw new HiveError(`No commit on origin's ${branch} has (${issue.name}) in its subject, so hive can't tell what the card was merged as.`);
  const startAt = commits.findIndex(({ time }) => time < Date.parse(run));
  if (startAt === -1) throw new HiveError(`No commit on origin's ${branch} is from before ${run}, when the newest run of ${issue.name} began, so hive can't tell what it started from.`);
  const [merged, start] = [commits[mergedAt]!, commits[startAt]!];
  if (startAt <= mergedAt) throw new HiveError(`The newest run of ${issue.name} began at ${run}, after it was merged as ${merged.hash}, so a trial would start with the work done already.`);

  const kind = /^(feat|fix|chore)(\([^)]*\))?!?:/.exec(merged.subject)?.[1];
  const list = listUnder(issue.description);
  const task = {
    title: issue.title,
    prompt: text,
    successCriteria: list ?? text,
    tags: [...(kind === undefined ? [] : [kind]), sizeOf(checkout, merged.hash), ...howItWent(lines)],
    startingRepoRefs: [`github.com:${repo}@${start.hash}`],
    "x-hive": { card: issue.name, run, merged: merged.hash, labels: issue.labels },
  };
  const yaml = stringify(task, { lineWidth: 0 }); // With no width, a text of several lines stays as it is, and is easy to read.
  const { problems } = readYaml(yaml, `tasks/${slug}.yaml`, "benchmark-task.schema.json");
  if (problems.length > 0) throw new HiveError(`The task of ${issue.name} would be refused:\n${problems.map((problem) => `- ${problem}`).join("\n")}`);
  write(file, yaml, suite, withTask(suite, readSuite(suite), slug)); // Read again, since another hive bench add may have added to it since.
  return { file, suite, card: issue.name, run, start, branch, hasList: list !== null, noKind: kind === undefined ? merged.subject : null };
}

/** The text of the suite.yaml in `file`, once its schema passes it, but for a `tasks` with no value, which the first task puts right. */
function readSuite(file: string): string {
  const text = textOf(file);
  if (text === null) throw new HiveError(`There is no ${file}, so that folder is no suite. Make that file first, such as with these two lines:\nname: <what to call the suite>\nscopeMode: task`);
  const { data, problems: all } = readYaml(text, file, "benchmark-suite.schema.json");
  const problems = mapping(data)?.tasks === null ? all.filter((problem) => problem !== `${file} tasks: must be array`) : all;
  if (problems.length > 0) throw new HiveError(`The suite has to be put right first:\n${problems.map((problem) => `- ${problem}`).join("\n")}`);
  return text;
}

/** The text of `file`, or null when there is none. Throws a HiveError that says why when it is there and can't be read, or is a link to nothing. */
function textOf(file: string): string | null {
  let text: string | null;
  try {
    text = read(file);
  } catch (error) {
    throw new HiveError(`${file} can't be read: ${(error as Error).message}`);
  }
  if (text === null && lstatSync(file, { throwIfNoEntry: false }) !== undefined) throw new HiveError(`${file} is a link that leads to no file.`);
  return text;
}

/** The newest run of the card that came from the issue `name`, and its lines in the log of the repo, but for those of its tests. A card's name starts with its issue's in lower case, which is `slug`. */
function newestRun(checkout: string, slug: string, name: string): { run: string; lines: Entry[] } {
  const log = logOf(checkout);
  const text = textOf(log); // Not with stepsLogged, which gives no lines for a log that can't be read.
  if (text === null) throw new HiveError(`There is no ${log}, so hive can't tell when ${name} started. The log is on the computer that ran the card.`);
  const ofCard = linesIn<Entry>(text).filter(({ card, run, step }) => !step?.includes("/") && (card === slug || card?.startsWith(`${slug}-`)) && !Number.isNaN(Date.parse(run ?? "")));
  const newest = ofCard.reduce<Entry | null>((best, line) => (best === null || Date.parse(line.run!) > Date.parse(best.run!) ? line : best), null);
  if (newest === null) throw new HiveError(`The log of this repo has no run of ${name}, so hive can't tell when it started. The log is on the computer that ran the card.`);
  return { run: newest.run!, lines: ofCard.filter(({ card, run }) => card === newest.card && run === newest.run) };
}

/** Origin's default branch as it is now, with the commits on its first-parent line, the newest first. */
function history(checkout: string): { branch: string; commits: Commit[] } {
  const { branch, commit } = latestOf(checkout);
  const printed = gitRaw(checkout, { maxBuffer: MOST_PRINTED }, "log", "--first-parent", "--no-show-signature", "--no-color", "--format=%H %ct %s", commit);
  const commits = printed.trimEnd().split("\n").map((line) => {
    const [hash, seconds, ...subject] = line.split(" ");
    return { hash: hash!, time: Number(seconds) * 1000, subject: subject.join(" ") };
  });
  return { branch, commits };
}

/** The tag for how many lines the commit `hash` added and removed together. A binary file has none. */
function sizeOf(checkout: string, hash: string): string {
  const printed = gitRaw(checkout, { maxBuffer: MOST_PRINTED }, "diff", "--numstat", "--find-renames", "--no-ext-diff", "--no-textconv", "--no-relative", "--ignore-submodules=dirty", `${hash}^1`, hash);
  const counts = [...printed.matchAll(/^(\d+)\t(\d+)\t/gm)];
  const lines = counts.reduce((sum, [, added, removed]) => sum + Number(added) + Number(removed), 0);
  return lines < 150 ? "small" : lines < 500 ? "medium" : "large";
}

/** The tags for how the run with these `lines` went. */
function howItWent(lines: Entry[]): string[] {
  const tags = [
    ...(sendBacks(lines).some(({ entry }) => entry.step === "review") ? ["sent-back"] : []),
    ...(lines.some(({ event }) => event === "needs-human") ? ["asked"] : []),
  ];
  return tags.length === 0 ? ["clean"] : tags;
}

/** The list that comes first under DONE_WHEN in `text`, with all that is indented under its items, or null when there is none. */
function listUnder(text: string): string | null {
  const lines = text.split("\n");
  const head = lines.findIndex((line) => line.trim() === DONE_WHEN);
  if (head === -1) return null;
  const under = lines.slice(head + 1);
  const isItem = (line: string) => /^\s*([-*+]|\d+[.)])\s/.test(line);
  const first = under.findIndex((line) => line.trim() !== "");
  if (first === -1 || !isItem(under[first]!)) return null;
  const rest = under.slice(first);
  const end = rest.findIndex((line) => line.trim() !== "" && !isItem(line) && !/^\s/.test(line));
  return (end === -1 ? rest : rest.slice(0, end)).join("\n").trimEnd();
}

/**
 * The `text` of the suite.yaml in `file` with `slug` at the end of its tasks. It
 * is put into the text itself, since yaml would write the whole file anew and
 * change the spaces of other lines. It is refused where that doesn't give the
 * same suite with one more task, as when all of the file is in braces.
 */
function withTask(file: string, text: string, slug: string): string {
  const before = mapping(parse(text))!; // readSuite has passed it.
  const tasks = (before.tasks ?? []) as string[];
  if (tasks.includes(slug)) throw new HiveError(`${file} has ${slug} in tasks already, with no file tasks/${slug}.yaml. Take it out of there first.`);
  const after = inserted(text, slug);
  const isRight = () => {
    try {
      return isDeepStrictEqual(parse(after!), { ...before, tasks: [...tasks, slug] });
    } catch {
      return false; // It isn't YAML any more.
    }
  };
  if (after === null || !isRight()) throw new HiveError(`hive can't tell where to add ${slug} to tasks in ${file}. Write tasks there as a plain list, with a line for each task, and run this again.`);
  return after;
}

/** `text`, a suite.yaml, with `slug` put in where its tasks end, or null when hive can't tell where that is. */
function inserted(text: string, slug: string): string | null {
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const put = (at: number, what: string, until = at) => text.slice(0, at) + what + text.slice(until);
  /** A line of its own after the one that `at` is on. */
  const lineAfter = (at: number, line: string) => {
    const end = text.indexOf("\n", at);
    return end === -1 ? `${text}${eol}${line}${eol}` : put(end + 1, `${line}${eol}`);
  };
  const { contents } = parseDocument(text);
  if (!isMap(contents)) return null;
  const pair = contents.items.find(({ key }) => isScalar(key) && key.value === "tasks") as Pair<Node, Node | null> | undefined;
  if (pair === undefined) return `${text}${text === "" || text.endsWith("\n") ? "" : eol}tasks:${eol}  - ${slug}${eol}`;

  const { key, value } = pair;
  if (value === null || (isScalar(value) && value.value === null)) {
    const [from, to] = value?.range ?? [0, 0];
    if (from < to) return put(from, `[${slug}]`, to); // It is written out, as null or ~.
    const colon = text.indexOf(":", key.range![1]);
    return colon === -1 ? null : put(colon + 1, ` [${slug}]`);
  }
  if (!isSeq(value)) return null;
  const last = value.items.at(-1) as Node | undefined;
  if (value.flow) return last === undefined ? put(value.range![0] + 1, slug) : put(last.range![1], `, ${slug}`);
  const at = last!.range![0];
  const dash = /^[ \t]*-[ \t]+$/.exec(text.slice(text.lastIndexOf("\n", at - 1) + 1, at))?.[0];
  return dash === undefined ? null : lineAfter(last!.range![1], `${dash}${slug}`);
}

/**
 * Writes the task's file, and then the suite.yaml that names it. The suite.yaml
 * is written beside itself and put in place whole, with its own mode, so that
 * its text is never lost, and one that is a link stays one. When any of it fails,
 * what was made is taken away again.
 */
function write(file: string, task: string, suite: string, text: string): void {
  const made: string[] = [];
  /** Makes a file that isn't there yet. It counts as made as soon as it is there, since the disk may be full before it is whole. */
  const make = (at: string, what: string, mode?: number) => {
    const opened = openSync(at, "wx", mode);
    made.push(at);
    try {
      writeFileSync(opened, what);
      if (mode !== undefined) fchmodSync(opened, mode); // The mode above goes by the umask.
    } finally {
      closeSync(opened);
    }
  };
  try {
    mkdirSync(path.dirname(file), { recursive: true });
    make(file, task);
    const real = realpathSync(suite);
    accessSync(real, constants.W_OK); // A rename would replace a file that is closed to writing too.
    const beside = `${real}.new-${process.pid}`;
    make(beside, text, statSync(real).mode & 0o777);
    renameSync(beside, real);
  } catch (error) {
    for (const one of made) rmSync(one, { force: true });
    throw new HiveError(`The task couldn't be written: ${saidBy(error)}`);
  }
}
