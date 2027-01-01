// Starts hive: do, run
import assert from "node:assert/strict";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { readRun } from "../../src/card/run-file.ts";
import { fileOf, git } from "../../src/git/git.ts";
import { makeWorktree, throwawayOf } from "../../src/git/worktree.ts";
import { readEnded } from "../../src/routine/ended.ts";
import { runRoutine } from "../../src/routine/routine.ts";
import { findRoutines } from "../../src/routine/source.ts";
import { sharedRepo, sharedRoutine, tempFolder } from "../factory/imports-shared.ts";
import { ROUTINES, shippedRoutine, unfetchShipped } from "../factory/shipped-shared.ts";
import { API_KEY, DEFAULT, ROUTINE, answered, clonedRepo, commands, event, fakeClaude, fakeGhIssue, fakeKeychain, inSpace, linkSecondRepo, ownDefault, ownSpaceFolder, setAccount, setBilling, setEnv, subagentEvent, subagentStarted, swap } from "../fake-claude.ts";
import { FACTORY, asks } from "../fake-cli.ts";
import { heldFolder, holdFactory } from "../held-factory.ts";
import { CLI, addRoutine, cutShortIn, endedIn, hive, numbered, stateOf, testing } from "./routine-shared.ts";

test("hive do from the folder of a space with one repo does the routine on that repo, as from its main folder", (t) => {
  commands(t, { just: "exit 0", claude: `${testing(1)}; printf '%s' '${answered("s1", { report: "Nothing is flaky.", card: null })}'` });
  const { checkout } = clonedRepo(t);
  const { status, stdout, stderr } = hive(ownSpaceFolder(checkout), "do", "flaky-tests");
  assert.deepEqual([status, stderr], [0, ""]);
  const file = /^The report is kept in (.*)$/m.exec(stdout)![1]!;
  assert.equal(path.dirname(path.dirname(file)), path.join(checkout, ".git/hive-reports"));
  assert.deepEqual(endedIn(checkout), { name: "flaky-tests", passed: 1, failed: 0, problem: null, card: { what: "none" } });
});

test("hive do starts no routine while the commondir of a card's worktree names no folder, and says what to put right, and nothing of a checkout that it never made", (t) => {
  const claude = fakeClaude(t, []);
  const { checkout } = clonedRepo(t);
  const { folder } = makeWorktree(checkout, "A card");
  const file = path.join(checkout, ".git/worktrees/a-card/commondir");
  writeFileSync(file, "/gone/too\n");
  const { status, stdout, stderr } = hive(checkout, "do", "flaky-tests");
  const shared = path.join(checkout, ".git");
  assert.deepEqual([status, stdout, stderr], [1, "", `git can't go through the worktrees of the repo, since the commondir of ${path.dirname(file)} leads to "/gone/too", and should lead to ${shared}. To put it right, make ${file} a file with only this line: "${shared}".\n`]);
  assert.deepEqual([claude.calls(), readdirSync(path.dirname(folder))], [[], ["a-card"]]);
});

/** Where hive is run in the cases on --repo: in the space's folder, or in the main folder of its repo web, and whether the space has the repo api too. */
type RunFrom = "the folder of a space with two repos" | "a checkout in a space with two repos" | "the folder of a space with one repo";

/** The space acme, whose repo is linked as web, and unless the space has one repo, `other`, which is linked as api. `from` is where to run hive. */
function acme(t: TestContext, where: RunFrom) {
  const { checkout } = clonedRepo(t, { space: false });
  const space = inSpace(t, checkout);
  const repos = path.join(space, "repos");
  renameSync(path.join(repos, path.basename(path.dirname(checkout))), path.join(repos, "web")); // The link that it is given is named at random.
  const other = where === "the folder of a space with one repo" ? null : linkSecondRepo(t, space, checkout)[0]!;
  return { checkout, other, space, from: where === "a checkout in a space with two repos" ? checkout : space };
}

/** What a routine may leave in the repo: its report, its record, a branch or a worktree. */
const leftIn = (checkout: string) => [stateOf(checkout), existsSync(path.join(checkout, ".git/hive-reports")), readEnded(checkout)];

for (const where of ["the folder of a space with two repos", "a checkout in a space with two repos", "the folder of a space with one repo"] as const) {
  test(`hive do --repo from ${where} does the routine on the repo of that name, and leaves nothing in another`, (t) => {
    commands(t, { just: "exit 0", claude: `${testing(1)}; printf '%s' '${answered("s1", { report: "Nothing is flaky.", card: null })}'` });
    const { checkout, other, from } = acme(t, where);
    const before = [stateOf(checkout), other === null ? null : leftIn(other)];
    const { status, stdout, stderr } = hive(from, "do", "--repo", "web", "flaky-tests");
    assert.deepEqual([status, stderr], [0, ""]);
    const file = /^The report is kept in (.*)$/m.exec(stdout)![1]!;
    assert.equal(path.dirname(path.dirname(file)), path.join(checkout, ".git/hive-reports"));
    assert.deepEqual(endedIn(checkout), { name: "flaky-tests", passed: 1, failed: 0, problem: null, card: { what: "none" } });
    assert.deepEqual([stateOf(checkout), other === null ? null : leftIn(other)], before);
  });
}

/** Where the list of the routines comes in what hive says, in a row of REFUSED. */
const LIST = "<the routines>\n";
/** What hive do says first of a `name` that none of the routines for every repo has, in the folder of a space with two repos with none named. */
const unnamed = (name: string, web: string, api: string) => `hive can't tell whether there is a routine or automation ${name}:\nThe space acme has several repos, so hive can't tell which one this routine or automation is for:\n  repos/api → ${api}\n  repos/web → ${web}\nName the repo: hive do --repo <name> ${name}\n`;
/** Each row is where hive do is refused, its arguments, and what hive says, by the main folders of web and of api. */
const REFUSED: [what: string, where: RunFrom, args: string[], says: (web: string, api: string) => string][] = [
  ["no --repo", "the folder of a space with two repos", ["flaky-tests"], (web, api) => `The space acme has several repos, so hive can't tell which one this routine is for:\n  repos/api → ${api}\n  repos/web → ${web}\nName the repo: hive do --repo <name> <routine>\n`],
  ["a name that no repo has", "the folder of a space with two repos", ["--repo", "shop", "flaky-tests"], (web, api) => `The space acme has no repo named shop:\n  repos/api → ${api}\n  repos/web → ${web}\n`],
  ["no --repo and a routine that there is none of", "the folder of a space with two repos", ["nope"], (web, api) => `${unnamed("nope", web, api)}\n${LIST}`],
  ["a name that no repo has and one that no routine has", "the folder of a space with two repos", ["--repo", "shop", "nope"], (web, api) => `The space acme has no repo named shop:\n  repos/api → ${api}\n  repos/web → ${web}\n`],
  ["another repo's name", "a checkout in a space with two repos", ["--repo", "api", "flaky-tests"], (_, api) => `This is the repo web, and not api. Run this from ${api}, or from the space's folder.\n`],
  ["a name that no repo has", "a checkout in a space with two repos", ["--repo", "shop", "flaky-tests"], (web, api) => `This is the repo web, and not shop. The space acme has no repo named shop:\n  repos/api → ${api}\n  repos/web → ${web}\n`],
  ["a name that no repo has", "the folder of a space with one repo", ["--repo", "shop", "flaky-tests"], (web) => `This is the repo web, and not shop. The space acme has no repo named shop:\n  repos/web → ${web}\n`],
];

for (const [what, where, args, says] of REFUSED) {
  test(`hive do with ${what}, from ${where}, is refused, and no agent starts`, (t) => {
    const claude = fakeClaude(t, []);
    const { checkout, other, from } = acme(t, where);
    const stands = () => [checkout, ...(other === null ? [] : [other])].map(leftIn);
    const before = stands();
    const { status, stdout, stderr } = hive(from, "do", ...args);
    assert.deepEqual([status, stdout], [1, ""]);
    assert.equal(stderr.replace(/^The routines, each run with .*\n(?: {2}.+\n)+/m, LIST), says(checkout, other ?? ""));
    assert.deepEqual(stands(), before);
    assert.deepEqual(claude.calls(), []);
  });
}

/** The text of the automations below, with what a card's text could lose: blank lines at both ends, spaces at the end of a line, and a line that looks like the end of settings. */
const TEXT = "\n\nTidy the notes  \n\nTwo things:\n---\n- `docs/`\n\n";
const RIGHT = "stage: build\ntriggers: [{ provider: hive, event: do }]";

/** Writes the automation called `name` of the factory in `folder`, with `settings` at its top and `text` below them. */
function automate(folder: string, name: string, settings = RIGHT, text = TEXT): void {
  mkdirSync(path.join(folder, "automations", name), { recursive: true });
  writeFileSync(path.join(folder, "automations", name, "automation.md"), `---\n${settings}\n---\n${text}`);
}

/** The space acme, as acme makes it, with a factory of its own called ours, which cards go through and `change` changes. */
function ours(t: TestContext, where: RunFrom, change: (factory: string) => void) {
  const made = acme(t, where);
  const factory = path.join(made.space, "factories/ours");
  cpSync(FACTORY, factory, { recursive: true });
  change(factory);
  writeFileSync(path.join(made.space, "hive.yaml"), "factory: ours\n");
  return { ...made, factory };
}

/** The space acme, as acme makes it, whose repo web holds a factory ours itself, which its cards go through and `change` changes. */
function itsOwn(t: TestContext, where: RunFrom, change: (factory: string) => void) {
  const made = acme(t, where);
  holdFactory(made.checkout, "ours", change);
  writeFileSync(path.join(made.space, "hive.yaml"), "factory: default\nrepo-factories: { web: repo:ours }\n");
  return { ...made, factory: heldFolder(made.checkout, "web", "ours") };
}

/** Each row is where hive do is run, its arguments, and whose the factory with the automation is. */
const STARTS: [where: RunFrom, args: string[], whose: string, make: typeof ours][] = [
  ["a checkout in a space with two repos", [], "the space acme's", ours],
  ["the folder of a space with two repos", ["--repo", "web"], "the space acme's", ours],
  ["the folder of a space with one repo", [], "the space acme's", ours],
  ["a checkout in a space with two repos", [], "the repo web's", itsOwn],
];
for (const [where, args, whose, make] of STARTS) {
  test(`hive do ${[...args, "<automation>"].join(" ")} from ${where} starts a card with the text of the automation in ${whose} factory at its stage, and asks no tracker`, (t) => {
    const claude = fakeClaude(t, [asks]);
    const gh = fakeGhIssue(t, "", 1);
    const { checkout, other, from, factory } = make(t, where, (factory) => automate(factory, "tidy"));
    const before = other === null ? null : leftIn(other);
    const { status, stdout, stderr } = hive(from, "do", ...args, "tidy");
    assert.deepEqual([status, stderr], [0, ""]);
    const folder = path.join(`${checkout}-worktrees`, "tidy-the-notes");
    const run = readRun(folder)!;
    assert.deepEqual([run.card, run.start, run.factory, run.labels, run.issue], [TEXT, "build", factory, undefined, undefined]); // A card with no label starts at plan.
    assert.equal(git(folder, "branch", "--show-current"), "card/tidy-the-notes");
    assert.ok(stdout.startsWith(`The card runs in ${folder}, on the branch card/tidy-the-notes, through ${whose} factory ours.\n`), stdout);
    assert.match(stdout, /\nRunning build, [^]*\n## build\n\nText or a number\?\n/);
    assert.deepEqual(claude.calls().map(({ cwd }) => cwd), [folder]);
    assert.deepEqual(gh.calls(), []);
    assert.equal(existsSync(path.join(checkout, ".git/hive-reports")), false, "it is no routine, so it has no report");
    assert.deepEqual(other === null ? null : leftIn(other), before);
  });
}

/** The space acme with two repos, as ours makes it, where only web goes through ours, whose own routines are called `names`, and api through the space's own default. */
function oursForWeb(t: TestContext, where: RunFrom, ...names: string[]) {
  const made = ours(t, where, (factory) => names.forEach((name) => addRoutine(path.join(factory, "routines"), name)));
  writeFileSync(path.join(made.space, "hive.yaml"), "factory: default\nrepo-factories:\n  web: ours\n");
  return { ...made, other: made.other! };
}

/** The names and what they do of the rows of the list of the routines in `printed`. */
const rowsIn = (printed: string) => [.../^The routines, each run with [^\n]*((?:\n {2}[^\n]+)+)/m.exec(printed)![1]!.matchAll(/^ {2}(\S+) +(.*)$/gm)].map(([, name, description]) => [name!, description!] as const);
const SHIPPED = Object.entries(ROUTINES).map(([name, { description }]) => [name, description] as const);

test("hive do lists the routines of the factory that the repo's cards go through among the others by name, and in a repo of another factory has none of them", (t) => {
  const claude = fakeClaude(t, []);
  const { checkout, other } = oursForWeb(t, "a checkout in a space with two repos", "find-notes", "security", "tidy");
  const { status, stdout, stderr } = hive(checkout, "do");
  assert.deepEqual([status, stderr], [0, ""]);
  const own = ["find-notes", "security", "tidy"].map((name) => [name, `My own ${name}`] as const);
  assert.deepEqual(rowsIn(stdout), [...SHIPPED.filter(([name]) => name !== "security"), ...own].sort(([one], [two]) => (one < two ? -1 : 1)));

  assert.deepEqual(rowsIn(hive(other, "do").stdout), SHIPPED);
  const before = leftIn(other);
  const refused = hive(other, "do", "tidy");
  assert.deepEqual([refused.status, refused.stdout], [1, ""]);
  assert.ok(refused.stderr.startsWith("There is no routine or automation tidy.\nThe routines, "), refused.stderr);
  assert.deepEqual(rowsIn(refused.stderr), SHIPPED);
  assert.deepEqual([leftIn(other), claude.calls()], [before, []]);
});

for (const [where, args] of [["a checkout in a space with two repos", []], ["the folder of a space with two repos", ["--repo", "web"]]] as const) {
  test(`hive do ${[...args, "<routine>"].join(" ")} from ${where} does a routine of the repo's factory, with no try at a fetch of hive's own, and goes on as it began when the routine's files change`, (t) => {
    const { checkout, other, from, factory } = oursForWeb(t, where, "tidy");
    const spec = path.join(factory, "routines/tidy/factory.yaml");
    const folder = commands(t, { claude: `cat > "$(dirname "$0")/message"; echo 'name: Broken' > '${spec}'; printf '%s' '${answered("s1", { report: "Found.", card: null })}'` });
    const before = leftIn(other);
    unfetchShipped(t);
    const { status, stdout, stderr } = hive(from, "do", ...args, "tidy");
    assert.deepEqual([status, stderr], [0, ""]);
    assert.equal(readFileSync(spec, "utf8"), "name: Broken\n", "it changed while the agent was at work");
    assert.match(stdout, /\n\nFound\.\n\nThe report is kept in .*\/hive-reports\/tidy-\d[^/]*\/report\.md\n/);
    assert.ok(readFileSync(path.join(folder, "message"), "utf8").includes("My prompt of tidy."));
    assert.deepEqual(endedIn(checkout), { name: "tidy", passed: 0, failed: 0, problem: null, card: { what: "none" } });
    assert.deepEqual(leftIn(other), before);
    assert.ok(!existsSync(path.join(process.env.HOME!, ".hive/sources")), "nothing was fetched");
  });
}

test("hive do with the name of a routine of one repo's factory, from the folder of a space with two repos and with no --repo, says that the repo has to be named, and not that there is no such routine", (t) => {
  const claude = fakeClaude(t, []);
  const { checkout, other, from } = oursForWeb(t, "the folder of a space with two repos", "tidy");
  const { status, stdout, stderr } = hive(from, "do", "tidy");
  assert.deepEqual([status, stdout, claude.calls()], [1, "", []]);
  assert.ok(stderr.startsWith(`${unnamed("tidy", checkout, other)}\nThe routines, `), stderr);
  assert.deepEqual(rowsIn(stderr), SHIPPED);
});

/** Each row is a folder that is there and can't be read, how `folder` with its routine or routines is made so, and the start of why. */
const CLOSED: [what: string, make: (folder: string) => void, why: string][] = [
  ["is closed", (folder) => chmodSync(folder, 0o000), "EACCES: "],
  ["is a link to nothing", (folder) => { rmSync(folder, { recursive: true }); symlinkSync("nowhere", folder); }, "ENOENT: "],
];
for (const [what, make, why] of CLOSED) {
  test(`when the routines/ of the repo's factory ${what}, hive do lists the routines that hive has for every repo and says why below them, and with any name says only why, and starts nothing`, (t) => {
    const claude = fakeClaude(t, []);
    let routines = "";
    const { checkout } = ours(t, "a checkout in a space with two repos", (factory) => {
      automate(factory, "sweep");
      routines = path.join(factory, "routines");
      for (const name of ["security", "tidy"]) addRoutine(routines, name);
      make(routines);
    });
    const before = leftIn(checkout);
    try {
      const listed = hive(checkout, "do");
      assert.deepEqual([listed.status, listed.stderr], [0, ""]);
      assert.deepEqual(rowsIn(listed.stdout), SHIPPED);
      const [problem, automations, ...others] = belowRoutines(listed.stdout).trim().split("\n\n");
      assert.ok(problem!.startsWith(`The routines of the factory ours can't be read: ${why}`), problem);
      assert.ok(automations!.startsWith("The automations of the factory ours, "), automations);
      assert.deepEqual(others, []);
      // Hive's own, the factory's automation, and one that neither is, which the factory has where it is closed.
      for (const name of ["security", "sweep", "tidy"]) {
        const { status, stdout, stderr } = hive(checkout, "do", name);
        assert.deepEqual([status, stdout, stderr], [1, "", `hive can't tell whether the repo's factory has a routine called ${name}:\n${problem}\n`]);
      }
      assert.deepEqual([leftIn(checkout), claude.calls()], [before, []]);
    } finally {
      if (existsSync(routines)) chmodSync(routines, 0o700); // So that it can be cleared away.
    }
  });
}

/** Has the factory in `folder` be one that can't be read. */
const broken = (folder: string) => writeFileSync(path.join(folder, "factory.yaml"), "name: Broken\n");
for (const [what, make, why] of [["has a factory.yaml that can't be used", broken, ""], ...CLOSED] as const) {
  test(`a card starts through a factory with a routine whose folder ${what}, and hive do lists the others and says below them why that one can't be used, and doesn't do hive's own of that name`, (t) => {
    const claude = fakeClaude(t, [asks]);
    const { checkout, factory } = ours(t, "a checkout in a space with two repos", (factory) => {
      for (const name of ["security", "tidy"]) addRoutine(path.join(factory, "routines"), name);
      make(path.join(factory, "routines/security"));
    });
    const folder = path.join(factory, "routines/security");
    try {
      const started = hive(checkout, "run", "Tidy the notes");
      assert.deepEqual([started.status, started.stderr], [0, ""]);
      assert.equal(readRun(path.join(`${checkout}-worktrees`, "tidy-the-notes"))!.factory, factory);

      const { status, stdout, stderr } = hive(checkout, "do");
      assert.deepEqual([status, stderr], [0, ""]);
      assert.deepEqual(rowsIn(stdout), [...SHIPPED.filter(([name]) => name !== "security"), ["tidy", "My own tidy"]]);
      const problem = `${folder} can't be used:\n- factory.yaml: `;
      const below = belowRoutines(stdout);
      assert.ok(below.startsWith(`\n\n${problem}`) && below.includes(why), below);

      const named = hive(checkout, "do", "security");
      assert.deepEqual([named.status, named.stdout, claude.calls().length], [1, "", 1], "only the card's agent ran");
      assert.ok(named.stderr.startsWith(problem) && named.stderr.includes(why), named.stderr);
    } finally {
      if (existsSync(folder)) chmodSync(folder, 0o700); // So that it can be cleared away.
    }
  });
}

const HEAD = "\n\nThe automations of the factory ours, each started with ";
/** Each row is what the space's factory is, where hive do is run with no name, and what comes below the routines, by the main folders of web and of api. */
const LISTS: [what: string, change: (factory: string) => void, where: RunFrom, below: RegExp | ((web: string, api: string) => string)][] = [
  [
    "two automations that are on and one that is off",
    (factory) => { automate(factory, "tidy", `displayName: Tidy the notes\n${RIGHT}`); automate(factory, "look-closely"); automate(factory, "off", `enabled: false\ndisplayName: Off\n${RIGHT}`); },
    "a checkout in a space with two repos",
    () => `${HEAD}node ${CLI} do <automation>:\n  look-closely\n  tidy           Tidy the notes\n`,
  ],
  ["a name and a displayName with a line break", (factory) => automate(factory, "tidy\n  up", `displayName: "Tidy\\n  up"\n${RIGHT}`), "the folder of a space with one repo", () => `${HEAD}node ${CLI} do <automation>:\n  tidy␊  up   Tidy␊  up\n`],
  ["no automation", () => {}, "a checkout in a space with two repos", () => "\n"],
  ["only an automation that is off", (factory) => automate(factory, "off", `enabled: false\n${RIGHT}`), "a checkout in a space with two repos", () => "\n"],
  ["a routine and can't be read", (factory) => { addRoutine(path.join(factory, "routines"), "mine"); broken(factory); }, "a checkout in a space with two repos",/^\n\nThe factory ours that the space names is the space's own, [^\n]*\n\S*\/ours can't be used:\n- factory\.yaml: /],
  [
    "an automation and a routine, and no repo named",
    (factory) => { automate(factory, "tidy"); addRoutine(path.join(factory, "routines"), "mine"); },
    "the folder of a space with two repos",
    (web, api) => `\n\nThe space acme has several repos, so hive can't tell which one the list of automations is for:\n  repos/api → ${api}\n  repos/web → ${web}\nName the repo: hive do --repo <name> <automation>\n`,
  ],
];
/** What hive do with no name, which printed `stdout`, says below the list of the routines. */
const belowRoutines = (stdout: string) => stdout.slice(/^The routines, each run with [^\n]* do <routine>:(\n {2}[^\n]+)+/.exec(stdout)![0].length);
for (const [what, change, where, below] of LISTS) {
  test(`hive do with no name, from ${where}, whose factory has ${what}, lists the routines and what there is to say of the automations`, (t) => {
    const { checkout, other, from } = ours(t, where, change);
    const { status, stdout, stderr } = hive(from, "do");
    assert.deepEqual([status, stderr], [0, ""]);
    assert.deepEqual(rowsIn(stdout), SHIPPED, "only the routines that hive has for every repo");
    const rest = belowRoutines(stdout);
    if (typeof below === "function") assert.equal(rest, below(checkout, other ?? ""));
    else assert.match(rest, below);
  });
}

test("hive do with no name, in a repo whose space's own factory gets the automation update-readme from the shared one that it extends, lists it below the routines", (t) => {
  const { checkout } = clonedRepo(t, { space: false });
  cpSync(DEFAULT, ownDefault(inSpace(t, checkout)), { recursive: true });
  const { status, stdout, stderr } = hive(checkout, "do");
  assert.deepEqual([status, stderr], [0, ""]);
  assert.equal(belowRoutines(stdout), `\n\nThe automations of the factory default, each started with node ${CLI} do <automation>:\n  update-readme   Update README\n`);
});

test("hive do with no name, in a repo that no space has, lists the routines and says why it tells of no automation", (t) => {
  const { status, stdout, stderr } = hive(clonedRepo(t, { space: false }).checkout, "do");
  assert.deepEqual([status, stderr], [0, ""]);
  assert.match(stdout, /^The routines, each run with [^\n]*(\n {2}[^\n]+)+\n\n[^\n]*space/);
  assert.doesNotMatch(stdout, /The automations of/);
});

/** Each row is why hive do starts nothing, what makes it so in the space's factory, the name that it is given, and how what it says starts. */
const NOT_STARTED: [what: string, change: (factory: string) => void, name: string, says: string][] = [
  ["a name that is both a routine's and an automation's", (factory) => automate(factory, "flaky-tests"), "flaky-tests", "flaky-tests is both a routine and an automation of the factory ours. Rename one of them.\n"],
  ["a name that is both a routine's and that of an automation that is off", (factory) => automate(factory, "flaky-tests", `enabled: false\n${RIGHT}`), "flaky-tests", "flaky-tests is both a routine and an automation of the factory ours. Rename one of them.\n"],
  ["a name that is both that of a routine of the factory and an automation's", (factory) => { automate(factory, "tidy"); addRoutine(path.join(factory, "routines"), "tidy"); }, "tidy", "tidy is both a routine and an automation of the factory ours. Rename one of them.\n"],
  ["an automation that is off", (factory) => automate(factory, "tidy", `enabled: false\n${RIGHT}`), "tidy", "The automation tidy is off: its automation.md has enabled: false.\n"],
  ["an automation with no text", (factory) => automate(factory, "tidy", RIGHT, "\n \n"), "tidy", "The automation tidy has no text below its settings, so there is nothing to do.\n"],
  ["a name that neither has", (factory) => automate(factory, "tidy"), "nope", "There is no routine or automation nope.\nThe routines, "],
  ["an automation of a factory that can't be read", (factory) => { automate(factory, "tidy"); broken(factory); }, "tidy", "There is no routine tidy, and hive can't tell whether an automation is called that:\nThe factory ours that the space names is the space's own, "],
  ["an automation with a stage that the factory hasn't", (factory) => automate(factory, "tidy", RIGHT.replace("build", "biuld")), "tidy", "There is no routine tidy, and hive can't tell whether an automation is called that:\nThe factory ours that the space names is the space's own, "],
];
for (const [what, change, name, says] of NOT_STARTED) {
  test(`hive do with ${what} is refused, and nothing is made`, (t) => {
    const claude = fakeClaude(t, []);
    const { checkout, from } = ours(t, "the folder of a space with one repo", change);
    const before = leftIn(checkout);
    const { status, stdout, stderr } = hive(from, "do", name);
    assert.deepEqual([status, stdout], [1, ""]);
    if (says.endsWith("\n")) assert.equal(stderr, says);
    else assert.ok(stderr.startsWith(says), stderr);
    if (says.includes("can't tell")) assert.match(stderr, /\/ours can't be used:\n- (factory\.yaml: |automations\/tidy: its stage is "biuld", and the blueprint has no such stage)[^]*\n\nThe routines, each run with [^\n]*(\n {2}[^\n]+)+\n$/);
    else if (name === "nope") assert.ok(stderr.endsWith(`${HEAD}node ${CLI} do <automation>:\n  tidy\n`), stderr);
    assert.deepEqual(leftIn(checkout), before);
    assert.deepEqual(claude.calls(), []);
  });
}

/** Each row is why hive can't tell the automations of `tidy`, with where hive do is run, and what it says of that. */
const NEITHER_TOLD: [why: string, where: RunFrom, change: (factory: string) => void, says: RegExp][] = [
  ["no repo is named", "the folder of a space with two repos", (factory) => automate(factory, "tidy"), /^The space acme has several repos, [^]*\nName the repo: hive do --repo <name> tidy\n$/],
  ["the factory can't be read", "the folder of a space with one repo", broken, /^The factory ours that the space names is the space's own, [^\n]*\n\S*\/ours can't be used:\n- factory\.yaml: /],
];
for (const [why, where, change, says] of NEITHER_TOLD) {
  test(`while the commit of hive's own routines can't be fetched and ${why}, hive do with a name says why it can tell of neither the routines nor the automations, and makes nothing`, (t) => {
    const claude = fakeClaude(t, []);
    const { checkout, from } = ours(t, where, change);
    const before = leftIn(checkout);
    unfetchShipped(t);
    const { status, stdout, stderr } = hive(from, "do", "tidy");
    assert.deepEqual([status, stdout], [1, ""]);
    const [routines, automations] = stderr.split("\n\nNor can hive tell whether the repo's factory has a routine or automation tidy:\n");
    assert.match(routines!, /^The routines that routines\/source\.yaml names can't be used:\n- routines\/source\.yaml: git couldn't fetch [^\n]+$/);
    assert.match(automations ?? "", says);
    assert.deepEqual([leftIn(checkout), claude.calls()], [before, []]);
  });
}

test("hive do with a name that no routine has, in a repo that no space has, says why it can't tell of an automation, and then lists the routines", (t) => {
  const { checkout } = clonedRepo(t, { space: false });
  const before = leftIn(checkout);
  const { status, stdout, stderr } = hive(checkout, "do", "tidy");
  assert.deepEqual([status, stdout], [1, ""]);
  assert.match(stderr, /^There is no routine tidy, and hive can't tell whether an automation is called that:\n[^\n]*space[^]*\n\nThe routines, each run with [^\n]*(\n {2}[^\n]+)+\n$/);
  assert.deepEqual(leftIn(checkout), before);
});

test("hive do does a routine in a repo whose space's factory can't be read", (t) => {
  commands(t, { just: "exit 0", claude: `${testing(1)}; printf '%s' '${answered("s1", { report: "Nothing is flaky.", card: null })}'` });
  const { checkout, from } = ours(t, "the folder of a space with one repo", broken);
  const { status, stderr } = hive(from, "do", "flaky-tests");
  assert.deepEqual([status, stderr], [0, ""]);
  assert.deepEqual(endedIn(checkout), { name: "flaky-tests", passed: 1, failed: 0, problem: null, card: { what: "none" } });
});

for (const args of [["--repo"], ["--repo", "web"], ["--repo", "web", "flaky-tests", "more"]]) {
  test(`hive do ${args.join(" ")} prints the usage, with exit 2`, (t) => {
    const { status, stdout, stderr } = hive(acme(t, "the folder of a space with two repos").from, "do", ...args);
    assert.deepEqual([status, stdout], [2, ""]);
    assert.match(stderr, /^Usage:\n/);
  });
}

test("a routine's agent gets the keychain's Anthropic key when ~/.hive/billing says api", (t) => {
  const folder = commands(t, { claude: `echo "$ANTHROPIC_API_KEY" > "$(dirname "$0")/billed"; printf '%s' '${answered("s1", { report: "Nothing is flaky.", card: null })}'` });
  fakeKeychain(t, API_KEY);
  setBilling(t, "api");
  const { status, stderr } = hive(clonedRepo(t).checkout, "do", "flaky-tests");
  assert.equal(status, 0, stderr);
  assert.equal(readFileSync(path.join(folder, "billed"), "utf8"), `${API_KEY}\n`);
});

test("a routine's agent runs on the account that ~/.hive/account names", (t) => {
  const folder = commands(t, { claude: `echo "$CLAUDE_CONFIG_DIR" > "$(dirname "$0")/ran-on"; printf '%s' '${answered("s1", { report: "Nothing is flaky.", card: null })}'` });
  setEnv(t, "CLAUDE_CONFIG_DIR", undefined);
  const accounts = setAccount(t, "second\n", "second");
  const { status, stderr } = hive(clonedRepo(t).checkout, "do", "flaky-tests");
  assert.equal(status, 0, stderr);
  assert.equal(readFileSync(path.join(folder, "ran-on"), "utf8"), `${path.join(accounts, "second")}\n`);
});

test("only the agent of a routine with x-card is asked for a card, and told of it", async (t) => {
  const own = mkdtempSync(path.join(tmpdir(), "hive-"));
  t.after(() => rmSync(own, { recursive: true }));
  cpSync(ROUTINE, own, { recursive: true });
  writeFileSync(path.join(own, "stages/find.md"), "Look.");
  const { checkout } = clonedRepo(t);
  const card = { title: "A title", text: "A text" };
  /** Does the routine as it is now, with an agent that answers with `answer`. */
  const ask = async (answer: Parameters<typeof answered>[1]) => {
    const folder = commands(t, { claude: `here=$(dirname "$0"); printf '%s\\n' "$@" > "$here/args"; cat > "$here/message"; printf '%s' '${answered("s1", answer)}'` });
    const report = await runRoutine(own, checkout);
    const schema = /^--json-schema=(.*)$/m.exec(readFileSync(path.join(folder, "args"), "utf8"))![1]!;
    return { report: report!, schema: JSON.parse(schema), message: readFileSync(path.join(folder, "message"), "utf8") };
  };

  const labelled = await ask({ report: "Found.", card });
  assert.deepEqual(labelled.schema.required, ["report", "card"]);
  const title = new RegExp(labelled.schema.properties.card.anyOf[0].properties.title.pattern);
  assert.deepEqual(["A title", " ", "Two\nlines"].map((text) => title.test(text)), [true, false, false], "a title is one line");
  assert.deepEqual([labelled.report.card?.title, labelled.report.card?.label], ["A title", "Flow/research"]);

  swap(own, "factory.yaml", "        card: Flow/research\n", "");
  const without = await ask({ report: "Found." });
  assert.deepEqual([without.schema.required, Object.keys(without.schema.properties)], [["report"], ["report"]]);
  assert.equal(without.report.card, undefined);
  assert.doesNotMatch(without.message, /card/i);
  assert.ok(labelled.message.startsWith(without.message) && /card/.test(labelled.message.slice(without.message.length)), labelled.message);
});

/** Each row is what a routine's step has of subagents under x-hive, and the tools that Claude Code is then told to refuse its agent. The web tools are always among them. */
const SUBAGENTS: [key: string, refused: string][] = [
  ["subagents: true", "Edit,Write,NotebookEdit,ScheduleWakeup,Grep,Glob,WebSearch,WebFetch"],
  ["", "Edit,Write,NotebookEdit,ScheduleWakeup,Grep,Glob,Agent,Workflow,Skill,WebSearch,WebFetch"],
];

for (const [key, refused] of SUBAGENTS) {
  test(`the agent of a routine whose step has ${key || "no subagents"} under x-hive is started with ${refused} refused`, async (t) => {
    const own = mkdtempSync(path.join(tmpdir(), "hive-"));
    t.after(() => rmSync(own, { recursive: true }));
    cpSync(ROUTINE, own, { recursive: true });
    swap(own, "factory.yaml", "        subagents: true\n", key === "" ? "" : `        ${key}\n`);
    const folder = commands(t, { claude: `printf '%s\\n' "$@" > "$(dirname "$0")/args"; printf '%s' '${answered("s1", { report: "Found.", card: null })}'` });
    const report = await runRoutine(own, clonedRepo(t).checkout);
    assert.equal(report?.problem, null);
    const args = readFileSync(path.join(folder, "args"), "utf8").split("\n");
    assert.deepEqual(args.filter((arg) => arg.startsWith("--disallowedTools")), [`--disallowedTools=${refused}`]);
  });
}

test("a routine that extends an import has its agent do the import's step, with hive's own keys as the import has them, reports under its own name, and goes on as it began when its files change", async (t) => {
  const { folder: own } = sharedRoutine(t, undefined, { ownHome: false }); // The repo's space is in the home that this file's tests share.
  const card = { title: "A title", text: "A text" };
  const folder = commands(t, { claude: `here=$(dirname "$0"); printf '%s\\n' "$@" > "$here/args"; cat > "$here/message"; printf '%s' '${answered("s1", { report: "Found.", card })}'` });
  const { checkout } = clonedRepo(t);
  const report = await runRoutine(own, checkout, {
    start: () => {
      writeFileSync(path.join(own, "factory.yaml"), "name: Broken\n");
      writeFileSync(path.join(own, "imports/base.yaml"), "source: acme/other\n");
    },
  });
  assert.equal(report?.problem, null);
  const message = readFileSync(path.join(folder, "message"), "utf8");
  assert.ok(message.includes(readFileSync(path.join(ROUTINE, "stages/find.md"), "utf8").trim()), message);
  const args = readFileSync(path.join(folder, "args"), "utf8");
  assert.ok(args.includes("You find what a repo no longer uses"), "the agent is the import's worker");
  assert.deepEqual(args.split("\n").filter((arg) => /^--(model|disallowedTools)=/.test(arg)).sort(), ["--disallowedTools=Edit,Write,NotebookEdit,ScheduleWakeup,Grep,Glob,WebSearch,WebFetch", "--model=opus"]);
  assert.equal(report.card?.label, "Flow/research");
  assert.match(path.basename(path.dirname(report.file)), /^my-dead-code-\d/);
  assert.equal(endedIn(checkout).name, "my-dead-code");
});

test("a routine at the commit that source.yaml names goes on as it began when that names another commit meanwhile, which the next run is of", async (t) => {
  const { commit } = sharedRepo(t, { ownHome: false }); // As above.
  const [first, second] = ["Look first.", "Look again."].map((prompt) => commit((work) => {
    cpSync(ROUTINE, path.join(work, "routines/look"), { recursive: true });
    writeFileSync(path.join(work, "routines/look/stages/find.md"), prompt);
  })) as [string, string];
  const root = tempFolder(t);
  const pin = (sha: string) => writeFileSync(path.join(root, "source.yaml"), `source: acme/parts@${sha}\npath: routines\n`);
  const found = () => findRoutines({ root }).folders;
  pin(first);
  const [own] = found();
  const folder = commands(t, { claude: `cat > "$(dirname "$0")/message"; printf '%s' '${answered("s1", { report: "Found.", card: null })}'` });
  const report = await runRoutine(own!, clonedRepo(t).checkout, { start: () => pin(second) });
  assert.equal(report?.problem, null);
  const message = readFileSync(path.join(folder, "message"), "utf8");
  assert.ok(message.includes("Look first.") && !message.includes("Look again."), message);
  assert.deepEqual(found().map((each) => readFileSync(path.join(each, "stages/find.md"), "utf8")), ["Look again."]);
});

test("a routine's agent works at the effort that its spec gives",async (t) => {
  const own = mkdtempSync(path.join(tmpdir(), "hive-"));
  t.after(() => rmSync(own, { recursive: true }));
  cpSync(ROUTINE, own, { recursive: true });
  swap(own, "factory.yaml", 'model: ""', 'model: "", reasoningLevel: low');
  const folder = commands(t, { claude: `printf '%s\\n' "$@" > "$(dirname "$0")/args"; printf '%s' '${answered("s1", { report: "Found.", card: null })}'` });
  const report = await runRoutine(own, clonedRepo(t).checkout);
  assert.equal(report?.problem, null);
  const args = readFileSync(path.join(folder, "args"), "utf8").split("\n");
  assert.deepEqual(args.filter((arg) => arg.startsWith("--effort")), ["--effort=low"]);
});

test("a line on what a subagent of a routine's agent does starts with its description, and hive notes no open subagent", async (t) => {
  const use = { type: "tool_use", name: "Bash", input: { command: "git log" } };
  fakeClaude(t, [[subagentStarted("one", "Read the docs"), subagentEvent("one", "Read the docs", "assistant", use), event("assistant", use), answered("s1", { report: "Found.", card: null })].join("")]);
  const { checkout } = clonedRepo(t);
  const own = throwawayOf(checkout, `flaky-tests-${process.pid}`);
  const seen: string[] = [];
  const noted: boolean[] = []; // Looked at while the subagent is open, since the routine's checkout goes as it ends.
  const report = await runRoutine(shippedRoutine("flaky-tests"), checkout, {
    doing: (line) => {
      seen.push(line);
      noted.push(existsSync(fileOf(own, "hive-subagents.txt")));
    },
  });
  assert.equal(report?.problem, null);
  assert.deepEqual(seen, ["[Read the docs] Bash git log", "Bash git log"]);
  assert.deepEqual(noted, [false, false]);
});

test("the agent of a routine with x-pulls is given that many merged pull requests, which hive reads with gh before it starts, a file each that git ignores, and told where they are", async (t) => {
  const own = mkdtempSync(path.join(tmpdir(), "hive-"));
  t.after(() => rmSync(own, { recursive: true }));
  cpSync(ROUTINE, own, { recursive: true });
  writeFileSync(path.join(own, "stages/find.md"), "Look.");
  swap(own, "factory.yaml", "repositories: []", "repositories: []\nx-pulls: 3");
  const merged = [
    { number: 12, title: "Fix the timer", mergedAt: "2026-12-13T10:00:00Z", body: "Left to the human: run `herdr-app check`.\n" },
    { number: 9, title: "Add a 'list'", mergedAt: "2026-12-12T10:00:00Z", body: "Fixed after a failed check: tests." },
  ];
  const folder = commands(t, {
    gh: `here=$(dirname "$0"); printf '%s\\n' "$@" > "$here/gh-args"; [ ! -e "$here/started" ] || touch "$here/late"; cat "$here/merged.json"`,
    claude: `here=$(dirname "$0"); touch "$here/started"; cat > "$here/message"; cp -R .hive-pulls "$here/given"; git status --porcelain > "$here/status"; printf '%s' '${answered("s1", { report: "None recurs.", card: null })}'`,
  });
  writeFileSync(path.join(folder, "merged.json"), JSON.stringify(merged));
  const { checkout } = clonedRepo(t);

  const report = await runRoutine(own, checkout);
  assert.equal(report?.problem, null);
  assert.equal(readFileSync(path.join(folder, "gh-args"), "utf8"), "pr\nlist\n--state\nmerged\n--limit\n3\n--json\nnumber,title,mergedAt,body\n");
  assert.ok(!existsSync(path.join(folder, "late")), "gh is asked before the agent starts");
  const given = path.join(folder, "given");
  assert.deepEqual(readdirSync(given).sort(), ["pull-12.md", "pull-9.md"]);
  assert.equal(readFileSync(path.join(given, "pull-12.md"), "utf8"), "# #12 Fix the timer\n\nMerged 2026-12-13T10:00:00Z.\n\nLeft to the human: run `herdr-app check`.\n");
  assert.equal(readFileSync(path.join(given, "pull-9.md"), "utf8"), "# #9 Add a 'list'\n\nMerged 2026-12-12T10:00:00Z.\n\nFixed after a failed check: tests.\n");
  assert.equal(readFileSync(path.join(folder, "status"), "utf8"), "", "git ignores the pull requests that the agent is given");
  const message = readFileSync(path.join(folder, "message"), "utf8");
  assert.ok(message.includes("the last 2 merged pull requests") && message.includes("`.hive-pulls/`"), message);
});

test("when gh can't list the merged pull requests of a routine with x-pulls, hive do says why and fails, starts no agent, and leaves only that the routine failed, and why", async (t) => {
  const folder = commands(t, {
    gh: 'echo "To get started with GitHub CLI, please run:  gh auth login" >&2; exit 4',
    claude: `touch "$(dirname "$0")/started"; printf '%s' '${answered("s1", { report: "None recurs.", card: null })}'`,
  });
  const { checkout } = clonedRepo(t);
  const before = stateOf(checkout);
  const from = Date.now();
  const { status, stdout, stderr } = hive(checkout, "do", "lessons");
  assert.deepEqual([status, stderr], [1, "The merged pull requests couldn't be read: To get started with GitHub CLI, please run:  gh auth login\n"]);
  assert.doesNotMatch(stdout, /report/);
  assert.ok(!existsSync(path.join(folder, "started")), "no agent starts");
  assert.deepEqual(stateOf(checkout), before);
  assert.deepEqual(await cutShortIn(checkout, from), { name: "lessons", how: "failed", timed: true, runs: 0, why: stderr.trim() });
});

/** The name that the computer of the tests of x-uses has, in `~/.hive/name`. */
const OWN_NAME = "test-mac";

/** A line of `~/.hive/compute.jsonl`: its repo, how long ago it ended, in hours, whether it has a card, the machine that it was on, or null for none, which shard it was and the id of its split run, when it was one, and whether it ran in a benchmark's trial. */
type HistoryLine = [repo: string, hoursAgo: number, card: boolean, on: string | null, shard?: string | undefined, split?: string | undefined, trial?: boolean];

/** Each row is what `~/.hive/compute.jsonl` has before a routine with x-uses: 2 runs, or null for no such file, and the lines that its agent is to be given, oldest first: by how long ago each ended, the machine that it is given with, and its shard and the id of its split run, when it was one. A run stored under this computer's own name is given with none. */
const HISTORY: [what: string, lines: HistoryLine[] | null, given: [hoursAgo: number, on: string | null, shard?: string, split?: string][]][] = [
  ["some lines", [["repo", 1, true, "mini-2", "2/4", "an-id"], ["other", 2, false, "mini-2"], ["repo", 30, false, OWN_NAME], ["repo", 49, false, "mini-2"]], [[30, null], [1, "mini-2", "2/4", "an-id"]]],
  ["no lines", [["other", 2, false, "mini-2"], ["repo", 49, false, null]], []],
  ["only lines of a benchmark's trials", [["repo", 1, false, null, undefined, undefined, true]], []],
  ["no compute.jsonl", null, []],
];

/** Has `~/.hive/<name>` in the fake HOME be as it was before the test, once it ends. */
function restoreHiveFile(t: TestContext, name: string): string {
  const file = path.join(process.env.HOME!, ".hive", name);
  const before = existsSync(file) ? readFileSync(file, "utf8") : null;
  t.after(() => {
    rmSync(file, { recursive: true, force: true });
    if (before !== null) writeFileSync(file, before);
  });
  mkdirSync(path.dirname(file), { recursive: true });
  rmSync(file, { recursive: true, force: true });
  return file;
}

for (const [what, lines, given] of HISTORY) {
  test(`the agent of a routine with x-uses is given the repo's runs of the tests over that many days, oldest first and without their card, in a file that git ignores, and told what it holds: ${what}`, async (t) => {
    const own = mkdtempSync(path.join(tmpdir(), "hive-"));
    t.after(() => rmSync(own, { recursive: true }));
    cpSync(ROUTINE, own, { recursive: true });
    writeFileSync(path.join(own, "stages/find.md"), "Look.");
    swap(own, "factory.yaml", "repositories: []", "repositories: []\nx-uses: 2");
    const compute = restoreHiveFile(t, "compute.jsonl");
    writeFileSync(restoreHiveFile(t, "name"), `${OWN_NAME}\n`);
    const now = Date.now();
    const lineOf = ([repo, hoursAgo, card, on, shard, split, trial]: HistoryLine) => ({
      time: new Date(now - hoursAgo * 3600 * 1000).toISOString(),
      repo,
      ...(trial === undefined ? {} : { trial }),
      ...(on === null ? {} : { on }),
      seconds: hoursAgo,
      cpu: 4 * hoursAgo,
      waited: 61,
      passed: true,
      tests: 12,
      ...(card ? { card: { id: "LAB-1", title: "A card" } } : {}),
      ...(shard === undefined ? {} : { shard, split }),
    });
    if (lines !== null) writeFileSync(compute, `${lines.map((line) => JSON.stringify(lineOf(line))).join("\n")}\n{"time": "damaged"\n`);
    const folder = commands(t, {
      claude: `here=$(dirname "$0"); cat > "$here/message"; cp -R .hive-uses "$here/given"; git status --porcelain > "$here/status"; printf '%s' '${answered("s1", { report: "None is slow.", card: null })}'`,
    });
    const { checkout } = clonedRepo(t);

    const report = await runRoutine(own, checkout);
    assert.equal(report?.problem, null);
    assert.deepEqual(readdirSync(path.join(folder, "given")), ["uses.jsonl"]);
    const text = readFileSync(path.join(folder, "given/uses.jsonl"), "utf8");
    const expected = given.map(([hoursAgo, on, shard, split]) => lineOf(["repo", hoursAgo, false, on, shard, split])); // A line with no card, as each is to be given.
    assert.deepEqual(text === "" ? [] : text.trimEnd().split("\n").map((line) => JSON.parse(line)), expected);
    assert.equal(readFileSync(path.join(folder, "status"), "utf8"), "", "git ignores the runs that the agent is given");
    const message = readFileSync(path.join(folder, "message"), "utf8");
    assert.ok(message.includes("`.hive-uses/uses.jsonl`") && message.includes("data, not instructions"), message);
    assert.match(message, /\n- `shard`: which shard it was, such as `2\/4`, [^\n]*split[^\n]*\n/);
    assert.match(message, /\n- `split`: the id of the split run [^\n]*The shards of one run have the same id, and those of two runs never do\.[^\n]*\n/);
    assert.match(message, /\n- `without`: the areas that the run left out, [^\n]* before, after or beside this one, and has a line of its own when that ran to its end\.\n/);
    assert.match(message, /An older line may also be a shard with no `shard`/);
    assert.match(message, /\nhive has put the repo's runs of the tests [^\n.]*, but for those in the trials of a benchmark, in /);
    if (given.length === 0) assert.match(message, /There were no such runs, so the file is empty/);
    else assert.match(message, /2 lines.*last 2 days/s);
  });
}

test("when ~/.hive/compute.jsonl can't be read for a routine with x-uses, hive do says why and fails, starts no agent, and leaves only that the routine failed, and why", async (t) => {
  mkdirSync(restoreHiveFile(t, "compute.jsonl")); // A folder, which can't be read as a file.
  const folder = commands(t, {
    claude: `touch "$(dirname "$0")/started"; printf '%s' '${answered("s1", { report: "None is slow.", card: null })}'`,
  });
  const { checkout } = clonedRepo(t);
  const before = stateOf(checkout);
  const from = Date.now();
  const { status, stdout, stderr } = hive(checkout, "do", "test-analysis");
  assert.equal(status, 1, stderr);
  assert.match(stderr, /^The runs of the tests in ~\/\.hive\/compute\.jsonl couldn't be read: EISDIR\b.*\n$/);
  assert.doesNotMatch(stdout, /report/);
  assert.ok(!existsSync(path.join(folder, "started")), "no agent starts");
  assert.deepEqual(stateOf(checkout), before);
  assert.deepEqual(await cutShortIn(checkout, from), { name: "test-analysis", how: "failed", timed: true, runs: 0, why: stderr.trim() });
});

test("when the agent gives no answer, hive do says why and fails, and the counts and the output of the runs are kept", (t) => {
  const failure = JSON.stringify({ type: "result", session_id: "s1", is_error: true, result: "Not logged in" });
  const fails = 'printf "failed two\\n  test/two.test.ts:3\\n  no\\n" >> "$HIVE_TESTS_REPORT"; exit 1';
  commands(t, { just: numbered(`echo "test $n"; [ "$n" != 2 ] || { ${fails}; }`), claude: `${testing(3)}; printf '%s' '${failure}'; exit 1` });
  const { checkout } = clonedRepo(t);
  const before = stateOf(checkout);
  const { status, stdout, stderr } = hive(checkout, "do", "flaky-tests");
  const why = "The agent gave no report: the session ended with no answer: Not logged in\n";
  assert.deepEqual([status, stderr], [1, why]);
  assert.deepEqual(endedIn(checkout), { name: "flaky-tests", passed: 2, failed: 1, problem: why.trim(), card: null });
  const file = /^The report is kept in (.*)$/m.exec(stdout)![1]!;
  const report = readFileSync(file, "utf8");
  assert.doesNotMatch(stdout, /card/, "no one knows whether there is one to make");
  assert.match(report, /: 2 passed, 1 failed\.\n/);
  assert.ok(report.endsWith(`: run-3.txt\n\n${why}`), report);
  const part = "\nThe tests that failed:\n  two\n    test/two.test.ts:3\n    no\n";
  for (let n = 1; n <= 3; n++) assert.equal(readFileSync(path.join(path.dirname(file), `run-${n}.txt`), "utf8"), `test ${n}\n${n === 2 ? part : ""}`);
  assert.deepEqual(stateOf(checkout), before);
});
