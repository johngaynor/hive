// Works out which test areas cover what has changed in a checkout, for
// hive test --changed. It goes by the paths of the files alone, and by
// test/changed.yaml, and never runs any of the repo's code. Whatever it can't
// place runs all the tests, and it never refuses.

import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { parse } from "yaml";
import { saidBy } from "../error.ts";
import { git } from "../git.ts";
import { hasOrigin, latestOf } from "../git/origin.ts";
import { routineIn } from "../routine/routine-note.ts";
import { AREA, takesAreas } from "./tests.ts";

/** The file that lists what needs all the tests, by its path from the repo's root. */
export const CHANGED_FILE = "test/changed.yaml";

/** What hive test --changed runs: the areas, or none for all the tests, and what it says of that before it runs them. */
export interface Picked {
  areas: string[];
  says: string;
}

/** A changed file, by its path from the repo's root, and whether it is gone. */
interface Change {
  file: string;
  deleted: boolean;
}

const ALL = "hive test --changed runs all the tests, since";

/** The areas that cover what has changed in `checkout` against origin's default branch, or all of them, with why. */
export function changedAreas(checkout: string): Picked {
  const all = (why: string): Picked => ({ areas: [], says: `${ALL} ${why}` });
  if (routineIn(checkout) !== null) return all("the tests of a routine can't be run by area.");
  try {
    if (!takesAreas(checkout)) return all("this repo's just test takes no areas.");
  } catch (error) {
    return all(`${lowered(saidBy(error))}.`);
  }
  const listed = readList(checkout);
  if (typeof listed === "string") return all(listed);
  if (!hasOrigin(checkout)) return all("this repo has no origin to tell what changed against.");
  let changes: Change[];
  try {
    changes = changesIn(checkout);
  } catch (error) {
    return all(`git can't tell which files changed: ${saidBy(error)}`);
  }
  if (changes.length === 0) return all("no file has changed against origin's default branch.");
  const needAll = changes.filter(({ file }) => listed.some((entry) => file === entry || (entry.endsWith("/") && file.startsWith(entry))));
  if (needAll.length > 0) return all(`${CHANGED_FILE} says that ${listing(needAll.map(({ file }) => file))} ${needAll.length === 1 ? "needs" : "need"} them all.`);
  const brought = new Map<string, string[]>();
  const unplaced: string[] = [];
  for (const change of changes) {
    const area = placed(checkout, change);
    if (area === undefined) unplaced.push(change.file);
    else if (area !== null) brought.set(area, [...(brought.get(area) ?? []), change.file]);
  }
  if (unplaced.length > 0) return all(`${listing(unplaced)} can't be placed by ${unplaced.length === 1 ? "its path" : "their paths"}.`);
  // A file area inside a folder area runs with it, so its files are that area's.
  for (const area of [...brought.keys()]) {
    const folder = [...brought.keys()].find((other) => area.startsWith(`${other}/`));
    if (folder === undefined) continue;
    brought.set(folder, [...brought.get(folder)!, ...brought.get(area)!]);
    brought.delete(area);
  }
  if (brought.size === 0) return all("no changed file is in a test area.");
  const areas = [...brought.keys()].sort();
  return { areas, says: ["hive test --changed runs these areas:", ...areas.map((area) => `  ${area}, for ${brought.get(area)!.join(", ")}`)].join("\n") };
}

/** The files that test/changed.yaml says need all the tests, or why it can't say. An entry that ends in / is a folder. */
function readList(checkout: string): string[] | string {
  const file = path.join(checkout, CHANGED_FILE);
  if (!existsSync(file)) return `this repo has no ${CHANGED_FILE}.`;
  let all: unknown;
  try {
    all = (parse(readFileSync(file, "utf8")) as { all?: unknown } | null)?.all ?? [];
  } catch (error) {
    return `${CHANGED_FILE} can't be read: ${saidBy(error)}`;
  }
  if (!Array.isArray(all) || !all.every((entry) => typeof entry === "string")) return `the all: of ${CHANGED_FILE} isn't a list of paths.`;
  return all as string[];
}

/** The files changed since HEAD left origin's default branch, committed or not, and the files that git doesn't follow yet but doesn't ignore. */
function changesIn(checkout: string): Change[] {
  const base = git(checkout, "merge-base", "HEAD", latestOf(checkout).commit);
  const status = git(checkout, "diff", "--name-status", "--no-renames", "--no-relative", "--ignore-submodules=none", "-z", base).split("\0").filter((part) => part !== "");
  const changes: Change[] = [];
  for (let at = 0; at + 1 < status.length; at += 2) changes.push({ file: status[at + 1]!, deleted: status[at] === "D" });
  const untracked = git(checkout, "ls-files", "--others", "--exclude-standard", "--full-name", "-z").split("\0").filter((file) => file !== "");
  return [...changes, ...untracked.map((file) => ({ file, deleted: false }))];
}

/** The area that runs the tests of a change, null when it needs none, or undefined when it can't be placed. */
function placed(checkout: string, { file, deleted }: Change): string | null | undefined {
  const parts = file.split("/");
  if (parts[0] === "test" && parts.length > 1 && file.endsWith(".test.ts")) {
    if (deleted) return null;
    const area = file.slice("test/".length, -".test.ts".length);
    return AREA.test(area) ? area : undefined;
  }
  if (parts[0] === "src" && parts.length > 2) return isFolder(path.join(checkout, "test", parts[1]!)) && AREA.test(parts[1]!) ? parts[1]! : undefined;
  if (parts[0] === "herdr" && parts.length > 1) return "herdr";
  return undefined;
}

function isFolder(folder: string): boolean {
  return existsSync(folder) && statSync(folder).isDirectory();
}

/** The paths, as one runs in a sentence. */
function listing(files: string[]): string {
  return files.length === 1 ? files[0]! : `${files.slice(0, -1).join(", ")} and ${files.at(-1)}`;
}

function lowered(text: string): string {
  return `${text[0]!.toLowerCase()}${text.slice(1)}`.replace(/\.$/, "");
}
