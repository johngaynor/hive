// Works out which test areas cover what has changed in a checkout, for
// hive test --changed. In a repo whose justfile has a recipe changed, it runs that,
// gives it the paths of the changed files and takes the areas that it prints. That is
// the repo's own code, so it runs only in the tests' sandbox, or with none where the
// tests may run with none, and there it can do no more than the tests that hive runs
// right after it. Nothing else here runs any of the repo's code, and nothing below
// counts for such a repo. When the recipe can't pick, all the tests run.
//
// In any other repo, it goes by the paths of the files, by the relative
// imports that the repo's files hold, by the hive commands and the files that each
// test file says it starts, and by test/changed.yaml. It only reads them.
// Whatever it can't place by its path runs all the
// tests, and it never refuses. A file under src/cli/, where the command
// groups are, has no area of its own: one that test/changed.yaml names for a
// command runs the tests that start that command, and any other counts as
// src/cli.ts. README.md, or a doc in docs/, runs the area docs, which checks
// their links, and each test file that names it by its path. Once it is
// deleted, it runs only docs. CLAUDE.md at the repo's root is placed as
// README.md is. test/times.txt, the list of how long each test
// file takes, runs the area shards, which checks it. test/changed.yaml has no
// area of its own, and runs each test file whose text has changed.yaml. A helper
// in test/, which is a .ts or .js file there that isn't a test file, has no area
// of its own either: it runs the test files whose imports reach it. One that no
// file imports, or that is deleted, adds none. A file under factories/<name>/
// runs the area factory, when test/factory/ is there, and each test file whose
// text has factories/<name> or hive's factory <name>, also once the file is
// deleted. A file right in factories/ can't be placed. A changed file that isn't
// deleted also runs each test file that says in a line at its top, as in
// Starts file: src/agent/guard.ts, that it starts that file or one whose imports
// reach it, since imports don't show what a test starts by its path.
//
// When the areas that it picks so are more than half of the suite, by the seconds
// in test/times.txt, it narrows them: it runs only the own area of each changed
// file, and those that the always: of test/changed.yaml lists, which check the
// whole repo. src/cli.ts and each file under src/cli/ then count as the area cli,
// when test/cli.test.ts is there. The pick runs as it is when no changed file has
// an own area but those of always:, and with no test/times.txt or one that can't
// be used.
//
// The all: of test/changed.yaml lists the files that need all the tests. One that
// has an own area, as those in src/ do, counts as a pick of 100%, and is narrowed
// so. One with none, as those under test/, runs all the tests. So does the first
// kind beside one with none or a file that can't be placed, with no test/times.txt
// or one that can't be used, or when no changed file has an own area but those of
// always:. Nothing else that runs all the tests is narrowed.

import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { stripVTControlCharacters } from "node:util";
import { parse } from "yaml";
import { saidBy } from "../error.ts";
import { git, gitRaw } from "../git/git.ts";
import { hasOrigin, latestOf } from "../git/origin.ts";
import { routineIn } from "../routine/routine-note.ts";
import { TOLD_FIRST } from "./failed.ts";
import { AREA } from "./reach.ts";
import { RECIPE_LIMIT, askRecipe, recipesOf } from "./tests.ts";
import { TIMES, inArea, readTimes } from "./times.ts";

/** The file that lists what needs all the tests, or is narrowed from them to its own area, the areas that always run beside a narrowed pick, the modules of each hive command and the helpers that start the CLI, by its path from the repo's root. A change to it runs the test files whose text has its name, changed.yaml. */
const CHANGED_FILE = "test/changed.yaml";

/** The command line, which tests start as a process of its own. A change to it picks every test that starts it. */
const CLI = "src/cli.ts";

/** The folder of the command groups, whose files src/cli.ts dispatches to. One that commands: names is a module of those commands, and any other counts as src/cli.ts. */
const CLI_FOLDER = "src/cli/";

/** The test of the command line, which is the area cli, the own area of CLI and of each file in CLI_FOLDER in a narrowed pick. */
const CLI_TEST = "test/cli.test.ts";

/** The folder of the docs, one for each subject. A change to one runs the area docs, which is DOCS_TEST, and, unless it is deleted, the test files that name it by its path. */
const DOCS = "docs/";

/** The overview at the repo's root, which is placed as a doc in DOCS is. */
const README = "README.md";

/** What the repo's root tells the agents, which is placed as README is, since a doc can link to its headings. One in a folder goes by the rules of its folder. */
const GUIDE = "CLAUDE.md";

/** The test of the links of README and the docs, which is the area docs. */
const DOCS_TEST = "test/docs.test.ts";

/** The test of the list TIMES and of how the test files are dealt out by it, which is the area shards. A change to that list, also when it is deleted, runs it. */
const SHARDS_TEST = "test/shards.test.ts";

/** The folder of the factories that hive's repo holds for its own cards, each in a folder of its own. A change to a file of one, also when it is deleted, runs the area factory and the test files that name that factory. */
const FACTORIES = "factories/";

/** What begins the line near the top of a test file that names the hive commands it starts, after which they come with commas between. */
const HEADER = "// Starts hive:";

/** What begins the line near the top of a test file that names the files it starts by their paths, as Claude Code does a hook, itself or through another program. They come after it by their paths from the repo's root, with commas between. */
const FILES_HEADER = "// Starts file:";

/** What test/changed.yaml says: the files that need all the tests, or are narrowed from them to their own area, the areas that always run beside a narrowed pick, the modules that handle each command, by its one or two words, and the helpers in test/ that start the CLI. */
export interface Listed {
  all: string[];
  always: string[];
  commands: Record<string, string[]>;
  startsCli: string[];
}

/** How a command is named, in the map and in a header: one word, or two, as in install worker. */
const COMMAND = /^[a-z][\w-]*( [a-z][\w-]*)?$/;

/** What hive test --changed runs: the areas, or none for all the tests, and what it says of that before it runs them. With `stopped`, hive was stopped while the repo's own recipe ran, so it is to run none. */
interface Picked {
  areas: string[];
  says: string;
  stopped?: boolean;
}

/** A changed file, by its path from the repo's root, and whether it is gone. */
export interface Change {
  file: string;
  deleted: boolean;
}

/** How long the line of an area is at most in a list that is cut for an agent, and how much is kept there of the end of why all the tests run, in characters. */
const LINE = 300;
const END = 250;

/** All the tests, with why, which is cut in its middle for an agent when it is longer than TOLD_FIRST, since it can name many files. */
function allTests(why: string, forAgent: boolean): Picked {
  const says = `hive test --changed runs all the tests, since ${why}`;
  const gap = " … ";
  return { areas: [], says: !forAgent || says.length <= TOLD_FIRST ? says : `${says.slice(0, TOLD_FIRST - gap.length - END)}${gap}${says.slice(-END)}` };
}

/** What hive says of the areas that it runs, by the line of each, after `first`, when that is given, which is never cut. For an agent, a list longer than TOLD_FIRST, with `first`, has only the first of them, each cut to LINE, and then how many more there are. */
function areasSaid(lines: string[], forAgent: boolean, first?: string): string {
  const heading = `${first === undefined ? "" : `${first}\n`}hive test --changed runs these areas:`;
  const whole = [heading, ...lines].join("\n");
  if (!forAgent || whole.length <= TOLD_FIRST) return whole;
  const more = (count: number) => (count === 0 ? "" : `\nAnd ${count} more ${count === 1 ? "area" : "areas"}.`);
  let says = heading;
  let left = lines.length;
  for (const line of lines) {
    const next = `${says}\n${line.length <= LINE ? line : `${line.slice(0, LINE - 1)}…`}`;
    if (next.length + more(left - 1).length > TOLD_FIRST) break;
    says = next;
    left--;
  }
  return says + more(left);
}

/** The areas that cover what has changed in `checkout` against origin's default branch, or all of them, with why, which is kept short for an agent. In a repo whose justfile has a recipe changed, that picks them, in `limit` seconds, and hive's own rules pick nothing. */
export async function changedAreas(checkout: string, forAgent = false, limit = RECIPE_LIMIT): Promise<Picked> {
  const all = (why: string) => allTests(why, forAgent);
  if (routineIn(checkout) !== null) return all("the tests of a routine can't be run by area.");
  let hasRecipe: boolean;
  try {
    const { takesAreas, hasChanged } = recipesOf(checkout);
    if (!takesAreas) return all("this repo's just test takes no areas.");
    hasRecipe = hasChanged;
  } catch (error) {
    return all(`${lowered(saidBy(error))}.`);
  }
  const listed = hasRecipe ? null : readChanged(checkout);
  if (typeof listed === "string") return all(listed);
  if (!hasOrigin(checkout)) return all("this repo has no origin to tell what changed against.");
  let changes: Change[];
  try {
    changes = changesIn(checkout);
  } catch (error) {
    return all(`git can't tell which files changed: ${saidBy(error)}`);
  }
  if (changes.length === 0) return all("no file has changed against origin's default branch.");
  return listed === null ? pickedByRecipe(checkout, changes, forAgent, limit) : pickedFor(checkout, changes, listed, { forAgent });
}

/** What just itself says last of a recipe that failed, which says less than what the recipe printed. By its version, just writes recipe with a capital or not. */
const JUSTS_OWN = /^error: recipe `[^`]*` /i;

/** The areas that the repo's own just changed picks for `changes`, in its order and each once, or all of them, with why. */
async function pickedByRecipe(checkout: string, changes: Change[], forAgent: boolean, limit: number): Promise<Picked> {
  const all = (why: string) => allTests(why, forAgent);
  const files = [...new Set(changes.map(({ file }) => file))];
  if (files.some((file) => file.includes("\n"))) return all("the name of a changed file has a line break in it, so the repo's just changed can't be given it.");
  let asked: Awaited<ReturnType<typeof askRecipe>>;
  try {
    asked = await askRecipe(checkout, files, limit);
  } catch (error) {
    return all(`the repo's just changed can't run here: ${lowered(saidBy(error))}.`);
  }
  const { code, stopped, overdue, out, err } = asked;
  if (stopped) return { areas: [], says: "", stopped };
  if (overdue) return all(`the repo's just changed took longer than ${limit} seconds.`);
  if (code !== 0) {
    const lines = stripVTControlCharacters(err).split("\n").map((line) => line.trim()).filter((line) => line !== "");
    const line = lines.findLast((one) => !JUSTS_OWN.test(one)) ?? lines.at(-1);
    return all(`the repo's just changed ended with ${code}${line === undefined ? "." : `: ${line}`}`);
  }
  const areas = [...new Set(out.split("\n").filter((line) => line !== ""))];
  if (areas.length === 0) return all("the repo's just changed picked no area.");
  const odd = areas.find((area) => !AREA.test(area));
  if (odd !== undefined) return all(`the repo's just changed picked ${JSON.stringify(odd)}, which can't be the name of a test area.`);
  return { areas, says: areasSaid(areas.map((area) => `  ${area}`), forAgent, "hive test --changed asked the repo's just changed, which picked the areas.") };
}

/**
 * The areas that cover `changes` in `checkout`, where `listed` is what
 * test/changed.yaml says, or all of them, with why. With `headers` false, it
 * leaves out what the test files say of the commands and files they start, and then a
 * change to src/cli.ts, or to a file under src/cli/ that no command names,
 * can't be placed. What it picks is narrowed as narrowed() says, and what it says
 * then starts with a line on that. A file in the all: list that has an own area
 * counts as all the tests there, unless another changed file has to run them all.
 * With `narrows` false, the pick is left as it is.
 * With `forAgent`, what it says is TOLD_FIRST characters at most, since Claude
 * Code shows an agent only some of a long output.
 */
export function pickedFor(checkout: string, changes: Change[], listed: Listed, { headers = true, narrows = true, forAgent = false }: { headers?: boolean; narrows?: boolean; forAgent?: boolean } = {}): Picked {
  const all = (why: string) => allTests(why, forAgent);
  const needAll = changes.filter(({ file }) => listed.all.some((entry) => file === entry || (entry.endsWith("/") && file.startsWith(entry))));
  if (needAll.length > 0) {
    const canNarrow = narrows && changes.every((change) => {
      const area = ownArea(onDisk(checkout), change);
      return area !== undefined && (area !== null || !needAll.includes(change));
    });
    const narrow = canNarrow ? narrowed(checkout, changes, listed.always, null) : null;
    if (narrow !== null) return ranNarrowed(narrow, forAgent);
    return all(`${CHANGED_FILE} says that ${listing(needAll.map(({ file }) => file))} ${needAll.length === 1 ? "needs" : "need"} them all.`);
  }
  const brought = new Map<string, string[]>();
  const bring = (area: string, why: string) => brought.set(area, [...(brought.get(area) ?? []), why]);
  const unplaced: string[] = [];
  let cli = false;
  const named = new Set(Object.values(listed.commands).flat());
  for (const change of changes) {
    // A file under src/cli/ that no command names is as much the CLI as src/cli.ts is.
    const isCli = change.file === CLI || (change.file.startsWith(CLI_FOLDER) && !named.has(change.file));
    if (headers && isCli) {
      cli = true; // It brings the tests that start it, below.
      continue;
    }
    const area = isCli ? undefined : placed(onDisk(checkout), change);
    if (area === undefined) unplaced.push(change.file);
    else if (area !== null) bring(area, change.file);
  }
  if (unplaced.length > 0) return all(`${listing(unplaced)} can't be placed by ${unplaced.length === 1 ? "its path" : "their paths"}.`);
  const changed = new Set(changes.map(({ file }) => file));
  let walk: Walk | undefined;
  const walked = () => (walk ??= importersIn(checkout));
  // The tests of what uses a changed source file, or a changed helper in test/, run too, placed by the same
  // rules. A file that they give no area, such as another helper, is followed through to what uses it.
  const sources = changes.filter(({ file, deleted }) => !deleted && !isTest(file));
  if (sources.length > 0) {
    const { importers } = walked();
    const reaches = new Map<string, string[]>();
    for (const { file } of sources) {
      for (const importer of reaching(importers, file)) if (!changed.has(importer)) reaches.set(importer, [...(reaches.get(importer) ?? []), file]);
    }
    for (const [importer, reached] of reaches) {
      const area = placed(onDisk(checkout), { file: importer, deleted: false });
      if (typeof area === "string") bring(area, `${importer}, whose imports reach ${listing(reached)}`);
    }
  }
  // A test file that names a changed doc by its path, such as docs/tests.md, README.md or CLAUDE.md, or test/changed.yaml as changed.yaml, may read it, so it runs too, but not for a deleted one.
  // One that names a factory runs for a change to any file of that, also for a deleted one, since the factory may still be there.
  const docs = changes.filter(({ file, deleted }) => !deleted && (isDoc(file) || file === CHANGED_FILE)).map(({ file }) => file);
  const factories = changes.map(({ file }) => factoryOf(file)).filter((factory) => factory !== undefined);
  const sought = [...docs, ...new Set(factories)];
  if (sought.length > 0) {
    for (const [test, named] of namersOf(checkout, sought, changed, walked().files)) {
      const area = placed(onDisk(checkout), { file: test, deleted: false });
      if (typeof area === "string") bring(area, `${test}, which names ${listing(named)}`);
    }
  }
  // The tests that start the CLI, which their imports don't show, run too for what the commands they start reach.
  if (headers && (cli || sources.length > 0)) {
    for (const [test, why] of startersOf(checkout, sources, changed, listed, walked(), cli)) {
      const area = placed(onDisk(checkout), { file: test, deleted: false });
      if (typeof area === "string") bring(area, why);
    }
  }
  // So do those that start a changed file by its path, or one whose imports reach it.
  if (headers && sources.length > 0) {
    for (const [test, why] of fileStartersOf(checkout, sources, changed, walked())) {
      const area = placed(onDisk(checkout), { file: test, deleted: false });
      if (typeof area === "string") bring(area, why);
    }
  }
  if (brought.size === 0) return all("no changed file is in a test area.");
  const picked = folded(brought);
  const narrow = narrows ? narrowed(checkout, changes, listed.always, [...picked.keys()]) : null;
  return narrow === null ? ran(picked, forAgent) : ranNarrowed(narrow, forAgent);
}

/** What narrowed() gives, and what hive says of it, which starts with how much of the suite the pick was. */
function ranNarrowed({ brought, share }: { brought: Map<string, string[]>; share: number }, forAgent: boolean): Picked {
  return ran(brought, forAgent, `hive test --changed picked ${Math.round(100 * share)}% of the tests by ${TIMES}, so it runs only the changed files' own areas. The pull request's checks run the rest.`);
}

/** The areas in `brought`, and what hive says of them, after `first`, when that is given. One that nothing brought is there since always: has it. */
function ran(brought: Map<string, string[]>, forAgent: boolean, first?: string): Picked {
  const areas = [...brought.keys()].sort();
  const why = (by: string[]) => (by.length === 0 ? `which ${CHANGED_FILE} always runs` : `for ${by.join(", ")}`);
  return { areas, says: areasSaid(areas.map((area) => `  ${area}, ${why(brought.get(area)!)}`), forAgent, first) };
}

/** The areas in `brought`, each with what brought it, where a file area inside a folder area that is there too runs with that, so its files are the folder area's. */
function folded(brought: Map<string, string[]>): Map<string, string[]> {
  const left = new Map(brought);
  for (const area of brought.keys()) {
    const folder = [...left.keys()].find((other) => area.startsWith(`${other}/`));
    if (folder === undefined) continue;
    left.set(folder, [...left.get(folder)!, ...left.get(area)!]);
    left.delete(area);
  }
  return left;
}

/**
 * What runs in place of `picked`, the areas that cover `changes`, or null for all
 * the tests, when they are more than half of the suite, and the share of it that
 * they are: the own area of each changed file, and those in `always`, with nothing
 * as what brought one that no changed file did. It is null when `picked` runs as
 * it is: when it is half of the suite or less, when shareOf can't tell, or when
 * each own area is one of `always` or inside one, or there is none.
 */
function narrowed(checkout: string, changes: Change[], always: string[], picked: string[] | null): { brought: Map<string, string[]>; share: number } | null {
  const share = shareOf(checkout, picked);
  if (share === null || share <= 0.5) return null;
  const brought = new Map<string, string[]>();
  for (const change of changes) {
    const area = ownArea(onDisk(checkout), change);
    if (typeof area === "string") brought.set(area, [...(brought.get(area) ?? []), change.file]);
  }
  if ([...brought.keys()].every((area) => always.some((one) => area === one || area.startsWith(`${one}/`)))) return null;
  for (const area of always) if (!brought.has(area)) brought.set(area, []);
  return { brought: folded(brought), share };
}

/** How much of the seconds that test/times.txt lists are those of the test files in `areas`, from 0 to 1, which is 1 when `areas` is null, for all the tests. It is null when there is no such list, when it can't be used, and when it adds up to 0 seconds. */
function shareOf(checkout: string, areas: string[] | null): number | null {
  let times: [file: string, seconds: number][];
  try {
    times = [...readTimes(path.join(checkout, TIMES))];
  } catch {
    return null;
  }
  const sum = (some: typeof times) => some.reduce((sum, [, seconds]) => sum + seconds, 0);
  const suite = sum(times);
  if (suite === 0) return null;
  return areas === null ? 1 : sum(times.filter(([file]) => areas.some((area) => inArea(file, area)))) / suite;
}

/** What test/changed.yaml says, or why it can't say. An entry of all: that ends in / is a folder. */
export function readChanged(checkout: string): Listed | string {
  const file = path.join(checkout, CHANGED_FILE);
  if (!existsSync(file)) return `this repo has no ${CHANGED_FILE}.`;
  let read: { all?: unknown; always?: unknown; commands?: unknown; "starts-cli"?: unknown } | null;
  try {
    read = parse(readFileSync(file, "utf8")) as typeof read;
  } catch (error) {
    return `${CHANGED_FILE} can't be read: ${saidBy(error)}`;
  }
  const { all = [], always = [], commands = {}, "starts-cli": startsCli = [] } = read ?? {};
  if (!isPaths(all)) return `the all: of ${CHANGED_FILE} isn't a list of paths.`;
  if (!Array.isArray(always) || !always.every((area): area is string => typeof area === "string" && AREA.test(area))) return `the always: of ${CHANGED_FILE} isn't a list of areas.`;
  const isMap = typeof commands === "object" && commands !== null && !Array.isArray(commands);
  if (!isMap || !Object.entries(commands).every(([name, modules]) => COMMAND.test(name) && isPaths(modules))) return `the commands: of ${CHANGED_FILE} isn't a map of hive commands to lists of paths.`;
  if (!isPaths(startsCli)) return `the starts-cli: of ${CHANGED_FILE} isn't a list of paths.`;
  return { all, always, commands: commands as Record<string, string[]>, startsCli };
}

function isPaths(list: unknown): list is string[] {
  return Array.isArray(list) && list.every((entry) => typeof entry === "string");
}

/** What the line of a test file's text that begins with `header` names, which are commands for HEADER and paths for FILES_HEADER, with none for `none` alone, or null when it has no such line. The line is among the comment lines at its top. */
function headerOf(text: string, header: string): string[] | null {
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (trimmed === "") continue;
    if (!trimmed.startsWith("//")) return null;
    if (!trimmed.startsWith(header)) continue;
    const names = trimmed.slice(header.length).split(",").map((name) => name.trim().replace(/\s+/g, " ")).filter((name) => name !== "");
    return names.length === 1 && names[0] === "none" ? [] : names;
  }
  return null;
}

/**
 * The test files that start a command whose modules are a changed source file
 * or reach it through imports, each with why, and all those that start any
 * command when `cli` says that src/cli.ts has changed, or a file under
 * src/cli/ that no command names. A group's file there that commands: names is
 * a module like any other, so it brings only the tests of its commands, but
 * only when it has changed itself, not through what it imports. A test file that names a
 * command the map lacks, or names none and imports a helper of starts-cli:,
 * counts as starting every command. A changed test file runs already.
 */
function startersOf(checkout: string, sources: Change[], changed: Set<string>, listed: Listed, { files, importers }: Walk, cli: boolean): [test: string, why: string][] {
  const keys = Object.keys(listed.commands);
  const covers = (name: string) => keys.filter((key) => key === name || key.startsWith(`${name} `));
  const helperOf = new Map<string, string>();
  for (const helper of listed.startsCli) for (const file of reaching(importers, helper)) if (!helperOf.has(file)) helperOf.set(file, helper);
  // For each command, the changed source files that its modules are or reach. A group's file under src/cli/ counts
  // only when it has changed itself: it imports what all of its group's commands call, and the other modules that
  // commands: lists give what each one reaches.
  const reachedBy = new Map<string, string[]>();
  for (const { file } of sources) {
    const up = new Set([file, ...reaching(importers, file).filter((importer) => !importer.startsWith(CLI_FOLDER))]);
    for (const key of keys) if (listed.commands[key]!.some((module) => up.has(module))) reachedBy.set(key, [...(reachedBy.get(key) ?? []), file]);
  }
  const found: [string, string][] = [];
  for (const test of files.filter(isTest)) {
    if (changed.has(test)) continue;
    let text: string;
    try {
      text = readFileSync(path.join(checkout, test), "utf8");
    } catch {
      continue;
    }
    const names = headerOf(text, HEADER);
    let starts: string[];
    let every: string | null = null; // Why it counts as starting every command.
    if (names === null) {
      const helper = helperOf.get(test);
      if (helper === undefined) continue;
      [starts, every] = [keys, `it starts hive through ${helper} and names no commands`];
    } else {
      const unknown = names.filter((name) => covers(name).length === 0);
      if (unknown.length > 0) [starts, every] = [keys, `it names hive ${listing(unknown)}, which ${CHANGED_FILE} doesn't map`];
      else starts = keys.filter((key) => names.some((name) => covers(name).includes(key)));
    }
    if (cli && every !== null) found.push([test, `${test}, which counts as starting every command of ${CLI}, since ${every}`]);
    else if (cli && names !== null && names.length > 0) found.push([test, `${test}, which starts hive ${listing(names)} through ${CLI}`]);
    // Each changed file once, by the first command that reaches it.
    const told = new Set<string>();
    for (const key of starts) {
      const reached = (reachedBy.get(key) ?? []).filter((file) => !told.has(file));
      if (reached.length === 0) continue;
      for (const file of reached) told.add(file);
      const reach = `${test}, which ${every === null ? "starts" : "counts as starting"} hive ${key}, whose modules reach ${listing(reached)}`;
      found.push([test, every === null ? reach : `${reach}, since ${every}`]);
    }
  }
  return found;
}

/**
 * The test files whose FILES_HEADER line names a changed file, or one whose
 * imports reach it, each with why, once for each such file that the line names.
 * A changed test file runs already, and one that can't be read or has no such
 * line starts none.
 */
function fileStartersOf(checkout: string, sources: Change[], changed: Set<string>, { files, importers }: Walk): [test: string, why: string][] {
  const reachedBy = new Map<string, string[]>(); // For each file, the changed ones that its imports reach.
  for (const { file } of sources) for (const importer of reaching(importers, file)) reachedBy.set(importer, [...(reachedBy.get(importer) ?? []), file]);
  const found: [string, string][] = [];
  for (const test of files.filter(isTest)) {
    if (changed.has(test)) continue;
    let text: string;
    try {
      text = readFileSync(path.join(checkout, test), "utf8");
    } catch {
      continue;
    }
    for (const started of headerOf(text, FILES_HEADER) ?? []) {
      const reached = reachedBy.get(started);
      if (sources.some(({ file }) => file === started)) found.push([test, `${test}, which starts ${started}`]);
      else if (reached !== undefined) found.push([test, `${test}, which starts ${started}, whose imports reach ${listing(reached)}`]);
    }
  }
  return found;
}

/**
 * The test files of `files` that name any of `sought` in their text, each with
 * the paths of those it names. A doc is named by its path, and test/changed.yaml
 * by changed.yaml alone, since a test can build its path from parts. A factory,
 * which `sought` has by its folder, is named by that or as hive calls it in what
 * it prints. A changed test file runs already, and one that can't be read names none.
 */
function namersOf(checkout: string, sought: string[], changed: Set<string>, files: string[]): [test: string, named: string[]][] {
  const found: [string, string[]][] = [];
  for (const test of files.filter(isTest)) {
    if (changed.has(test)) continue;
    let text: string;
    try {
      text = readFileSync(path.join(checkout, test), "utf8");
    } catch {
      continue;
    }
    const named = sought.filter((one) => namesOf(one).some((name) => text.includes(name)));
    if (named.length > 0) found.push([test, named]);
  }
  return found;
}

/** What a test file's text can have to name `sought`, which is a doc, test/changed.yaml or the folder of a factory. */
function namesOf(sought: string): string[] {
  if (sought === CHANGED_FILE) return [path.posix.basename(sought)];
  if (sought.startsWith(FACTORIES)) return [sought, `hive's factory ${sought.slice(FACTORIES.length)}`];
  return [sought];
}

/** The folder of the factory that a file is in, as factories/<name>, or undefined for a file right in factories/ or anywhere else. */
function factoryOf(file: string): string | undefined {
  const parts = file.split("/");
  return file.startsWith(FACTORIES) && parts.length > 2 ? `${FACTORIES}${parts[1]!}` : undefined;
}

/** Whether a file is README.md or CLAUDE.md at the repo's root, or under docs/. */
function isDoc(file: string): boolean {
  return file === README || file === GUIDE || file.startsWith(DOCS);
}

function isTest(file: string): boolean {
  return file.startsWith("test/") && file.endsWith(".test.ts");
}

/** Whether a file is a helper of the tests: a .ts or .js file under test/ that isn't a test file, by either ending. */
function isHelper(file: string): boolean {
  return file.startsWith("test/") && /\.[tj]s$/.test(file) && !/\.test\.[tj]s$/.test(file);
}

/** The files changed since HEAD left origin's default branch, committed or not, and the files that git doesn't follow yet but doesn't ignore. */
function changesIn(checkout: string): Change[] {
  const changes = changesFrom(checkout, git(checkout, "merge-base", "HEAD", latestOf(checkout).commit));
  const untracked = git(checkout, "ls-files", "--others", "--exclude-standard", "--full-name", "-z").split("\0").filter((file) => file !== "");
  return [...changes, ...untracked.map((file) => ({ file, deleted: false }))];
}

/** The files that differ between the commit `base` and `tree`, or, with no `tree`, the files that git follows in `checkout`, as they are on disk. With a `tree`, the list may be of any length. Without one, git fails on a list that is more than Node takes by itself, and hive test --changed then runs all the tests. */
export function changesFrom(checkout: string, base: string, tree?: string): Change[] {
  const [limit, against] = tree === undefined ? [{}, []] : [{ maxBuffer: Infinity }, [tree]];
  const status = gitRaw(checkout, limit, "diff", "--name-status", "--no-renames", "--no-relative", "--ignore-submodules=dirty", "-z", base, ...against).split("\0").filter((part) => part !== "");
  const changes: Change[] = [];
  for (let at = 0; at + 1 < status.length; at += 2) changes.push({ file: status[at + 1]!, deleted: status[at] === "D" });
  return changes;
}

/** How placed and ownArea ask whether a folder or a file of the repo is there, by its path from the repo's root. */
export interface Paths {
  isFolder: (folder: string) => boolean;
  isFile: (file: string) => boolean;
}

/** Those that are in `checkout` on disk. */
function onDisk(checkout: string): Paths {
  return { isFolder: (folder) => isFolder(path.join(checkout, folder)), isFile: (file) => isFile(path.join(checkout, file)) };
}

/** The area that runs the tests of a change, null when it has none of its own, as a helper in test/, a file under src/cli/ and a deleted test file have none, or undefined when it can't be placed. */
function placed(paths: Paths, { file, deleted }: Change): string | null | undefined {
  const parts = file.split("/");
  if (parts[0] === "test" && parts.length > 1 && file.endsWith(".test.ts")) {
    if (deleted) return null;
    const area = file.slice("test/".length, -".test.ts".length);
    return AREA.test(area) ? area : undefined;
  }
  if (isHelper(file)) return null; // Its tests are those whose imports reach it, which pickedFor brings, and a deleted one has none.
  if (file.startsWith(CLI_FOLDER)) return null; // Its tests are those that start the commands it handles, which startersOf brings, and never test/cli/.
  if (parts[0] === "src" && parts.length > 2) return paths.isFolder(`test/${parts[1]!}`) && AREA.test(parts[1]!) ? parts[1]! : undefined;
  if (parts[0] === "herdr" && parts.length > 1) return "herdr";
  if (isDoc(file)) return paths.isFile(DOCS_TEST) ? "docs" : undefined;
  if (factoryOf(file) !== undefined) return paths.isFolder("test/factory") ? "factory" : undefined;
  if (file === TIMES) return paths.isFile(SHARDS_TEST) ? "shards" : undefined;
  if (file === CHANGED_FILE) return null; // Its tests are those that name it, which namersOf brings.
  return undefined;
}

/** The area of a changed file itself, which is all that it brings to a narrowed pick: cli for src/cli.ts and any file under src/cli/, when CLI_TEST is there, or else none, and for any other file what placed gives. */
export function ownArea(paths: Paths, change: Change): string | null | undefined {
  if (change.file === CLI || change.file.startsWith(CLI_FOLDER)) return paths.isFile(CLI_TEST) ? "cli" : null;
  return placed(paths, change);
}

/** The relative specifiers of import … from, export … from, import "…" and import("…"). */
const IMPORT = /\b(?:import|export)\s[^"';]*?\bfrom\s*["'](\.\.?\/[^"']+)["']|\bimport\s*\(?\s*["'](\.\.?\/[^"']+)["']/g;

/** The .ts and .js files under src/, herdr/ and test/, and for each that another one imports by a relative path, the files that import it. */
interface Walk {
  files: string[];
  importers: Map<string, Set<string>>;
}

/** What Walk holds, for `checkout`. Each file is only read, and one that can't be read imports nothing. */
export function importersIn(checkout: string): Walk {
  const files = git(checkout, "ls-files", "--cached", "--others", "--exclude-standard", "--full-name", "-z", "--", "src", "herdr", "test")
    .split("\0")
    .filter((file) => file.endsWith(".ts") || file.endsWith(".js"));
  const known = new Set(files);
  const importers = new Map<string, Set<string>>();
  for (const file of files) {
    let text: string;
    try {
      text = readFileSync(path.join(checkout, file), "utf8");
    } catch {
      continue;
    }
    for (const [, from, bare] of text.matchAll(IMPORT)) {
      const imported = path.posix.join(path.posix.dirname(file), (from ?? bare)!);
      if (!known.has(imported) || imported === file) continue;
      importers.set(imported, (importers.get(imported) ?? new Set()).add(file));
    }
  }
  return { files, importers };
}

/** The files whose imports reach `file`, directly or through other files, nearest first. */
function reaching(importers: Map<string, Set<string>>, file: string): string[] {
  const seen = new Set([file]);
  const found: string[] = [];
  for (let at = 0, next = [file]; at < next.length; at++) {
    for (const importer of [...(importers.get(next[at]!) ?? [])].sort()) {
      if (seen.has(importer)) continue;
      seen.add(importer);
      found.push(importer);
      next.push(importer);
    }
  }
  return found;
}

function isFolder(folder: string): boolean {
  return existsSync(folder) && statSync(folder).isDirectory();
}

function isFile(file: string): boolean {
  return existsSync(file) && statSync(file).isFile();
}

/** The paths, as one runs in a sentence. */
function listing(files: string[]): string {
  return files.length === 1 ? files[0]! : `${files.slice(0, -1).join(", ")} and ${files.at(-1)}`;
}

function lowered(text: string): string {
  return `${text[0]!.toLowerCase()}${text.slice(1)}`.replace(/\.$/, "");
}
