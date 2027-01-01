// Which routines hive has: those at the commit that routines/source.yaml names,
// those in routines/ of its checkout, and those of a factory that it ships or that
// gets them from the factory that it extends.
// Starts hive: do, run
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { routinesHere } from "../../src/card/overview.ts";
import { listRoutines } from "../../src/cli/cards.ts";
import { expanded } from "../../src/factory/expand.ts";
import { FactoryError } from "../../src/factory/factory.ts";
import { fetchImport, readImports } from "../../src/factory/imports.ts";
import { readOwnRoutine } from "../../src/routine/routine.ts";
import { findRoutines, readSource, routinesOfFactory } from "../../src/routine/source.ts";
import { extending, importing, sharedDefault, sharedRepo, strict, tempFolder, withImports, writeWorker } from "../factory/imports-shared.ts";
import { ROUTINES, unfetchShipped } from "../factory/shipped-shared.ts";
import { ROUTINE, answered, clonedHive, clonedRepo, commands, fakeClaude, inSpace } from "../fake-claude.ts";
import { FACTORY, asks } from "../fake-cli.ts";
import { addRoutine, hive, stateOf } from "./routine-shared.ts";

const SHA = "5f0c3e1d2b4a69788796a5b4c3d2e1f00f1e2d3c";
const GOOD = `source: acme/parts@${SHA}\npath: routines\n`;
const badSource = (said: string) => `its source is ${said}, and it must be <owner>/<repo>@<40-character SHA>`;
const badPath = (said: string) => `its path is ${said}, and it must be a folder of that repo, by its path from the root`;

/** Each row is a source.yaml, or null for none, and all that hive finds wrong with it. */
const WRONG: [what: string, text: string | null, problems: string[]][] = [
  ["that isn't there", null, ["there is no such file"]],
  ["that isn't YAML", `${GOOD}path: other\n`, ["Map keys must be unique at line 3, column 1:"]],
  ["that is a list", "- source\n", ["it must have the keys source and path"]],
  ["that is empty", "", ["it has no source", "it has no path"]],
  ["with another key", `${GOOD}bundles: [all]\n`, ["it has the key bundles, and it can have only source and path"]],
  ["with no source", "path: routines\n", ["it has no source"]],
  ["with no path", `source: acme/parts@${SHA}\n`, ["it has no path"]],
  ...([
    ["with no commit", "acme/parts"],
    ["with a tag", "acme/parts@v1"],
    ["with a short SHA", `acme/parts@${SHA.slice(0, 12)}`],
    ["with a host", `github.com:acme/parts@${SHA}`],
    ["with a repo that leads out of the folder of its owner", `acme/..@${SHA}`],
  ] as const).map(([what, source]): [string, string, string[]] => [`whose source is one ${what}`, `source: ${source}\npath: routines\n`, [badSource(JSON.stringify(source))]]),
  ["whose source is a mapping", `source: { owner: acme, repo: parts, ref: ${SHA} }\npath: routines\n`, [badSource(`{"owner":"acme","repo":"parts","ref":"${SHA}"}`)]],
  ...['""', "/routines", "../routines", "a/../../b", "a/..", "7"].map((at): [string, string, string[]] => [`whose path is ${at}`, `source: acme/parts@${SHA}\npath: ${at}\n`, [badPath(["7", '""'].includes(at) ? at : JSON.stringify(at))]]),
  ["with three things wrong", "source: acme\npath: /a\nmore: 1\n", ["it has the key more, and it can have only source and path", badSource('"acme"'), badPath('"/a"')]],
];
for (const [what, text, problems] of WRONG) {
  test(`a source.yaml ${what} is refused with why, and leads to no routine`, (t) => {
    const root = tempFolder(t);
    if (text !== null) writeFileSync(path.join(root, "source.yaml"), text);
    const all = problems.map((problem) => `routines/source.yaml: ${problem}`);
    assert.deepEqual(readSource(root), { problems: all });
    assert.deepEqual(findRoutines({ root }), { folders: [], problem: ["The routines that routines/source.yaml names can't be used:", ...all.map((one) => `- ${one}`)].join("\n"), unfetched: false });
  });
}

/** Each row is a source.yaml that is there and can't be read, how it is made at `file`, and the start of why. */
const UNREAD: [what: string, make: (file: string) => void, why: string][] = [
  ["that is a folder", (file) => mkdirSync(file), "EISDIR"],
  ["that is a link to nothing", (file) => symlinkSync("nowhere", file), "ENOENT"],
  ["that is closed", (file) => writeFileSync(file, GOOD, { mode: 0o000 }), "EACCES"],
];
for (const [what, make, why] of UNREAD) {
  test(`a source.yaml ${what} can't be read, and isn't told as one that isn't there or whose routines aren't fetched`, (t) => {
    const root = tempFolder(t);
    make(path.join(root, "source.yaml"));
    const { folders, problem, unfetched } = findRoutines({ root });
    assert.deepEqual([folders, unfetched], [[], false]);
    assert.ok(problem!.startsWith(`The routines that routines/source.yaml names can't be used:\n- routines/source.yaml: it can't be read: ${why}`), problem!);
  });
}

/** A folder with a source.yaml that names `at` of acme/parts at `sha`. */
function pinned(t: TestContext, sha: string, at = "routines"): string {
  const root = tempFolder(t);
  writeFileSync(path.join(root, "source.yaml"), `source: acme/parts@${sha}\npath: ${at}\n`);
  return root;
}

test("each folder with a factory.yaml at the commit that source.yaml names is a routine, but for a link, and the commit is fetched once, and only when that is asked", (t) => {
  const { repo, commit, fetched, kept } = sharedRepo(t);
  const sha = commit((work) => {
    for (const name of ["look", "find"]) cpSync(ROUTINE, path.join(work, "routines", name), { recursive: true });
    mkdirSync(path.join(work, "routines/notes"));
    writeFileSync(path.join(work, "routines/notes/README.md"), "No routine.");
    symlinkSync("look", path.join(work, "routines/linked"));
  });
  const root = pinned(t, sha);
  const before = findRoutines({ root, fetch: false });
  assert.deepEqual([before.folders, before.unfetched, kept()], [[], true, []]);
  const all = { folders: ["find", "look"].map((name) => path.join(fetched, sha, "routines", name)), problem: null, unfetched: false };
  assert.deepEqual([findRoutines({ root }), kept()], [all, [sha]]);
  rmSync(repo, { recursive: true });
  assert.deepEqual([findRoutines({ root }), findRoutines({ root, fetch: false })], [all, all], "it is asked for no more");
  assert.deepEqual(all.folders.map((folder) => readOwnRoutine(folder).name), ["find", "look"], "with no automation.md");

  const own = path.join(root, "look");
  mkdirSync(own);
  writeFileSync(path.join(own, "factory.yaml"), "name: Broken\n");
  assert.deepEqual(findRoutines({ root }).folders, [all.folders[0], own], "one of the checkout's own counts by its name, also when it can't be used");
});

test("a routine at that commit with a link in it can't be used, and one of the checkout's own can", (t) => {
  const { commit } = sharedRepo(t);
  const secret = path.join(tempFolder(t), "secret");
  writeFileSync(secret, "A key.");
  const linked = (folder: string) => {
    cpSync(ROUTINE, folder, { recursive: true });
    rmSync(path.join(folder, "stages/find.md"));
    symlinkSync(secret, path.join(folder, "stages/find.md"));
  };
  const root = pinned(t, commit((work) => linked(path.join(work, "routines/look"))));
  linked(path.join(root, "mine"));
  const [look, mine] = findRoutines({ root }).folders;
  assert.throws(() => readOwnRoutine(look!), (error) => {
    assert.ok(error instanceof FactoryError, String(error));
    assert.deepEqual(error.problems, ["stages/find.md is a link, and hive takes only files"]);
    return true;
  });
  assert.equal(path.basename(mine!), "mine");
  assert.equal(readOwnRoutine(mine!).step.prompt, "A key.");
});

test("the list of hive do has a routine of that commit in one line each, also with a line break in its name or in what it does, and one that can't be used", (t) => {
  const { commit } = sharedRepo(t);
  const sha = commit((work) => {
    const [good, bad] = ["a\nb", "c\nd"].map((name) => path.join(work, "routines", name)) as [string, string];
    cpSync(ROUTINE, good, { recursive: true });
    const spec = path.join(good, "factory.yaml");
    writeFileSync(spec, readFileSync(spec, "utf8").replace(/^description: .*$/m, 'description: "One\\n  two   Looks real\\tor not"'));
    mkdirSync(bad);
    writeFileSync(path.join(bad, "factory.yaml"), "name: Broken\n");
  });
  const [, row, , unusable] = listRoutines(findRoutines({ root: pinned(t, sha) })).split("\n");
  assert.equal(row, "  a␊b   One␊  two   Looks real␉or not");
  assert.ok(unusable!.endsWith("/routines/c␊d can't be used:"), unusable);
});

test("a path that isn't in the commit that source.yaml names is why its routines can't be used, and not that they aren't fetched", (t) => {
  const { commit } = sharedRepo(t);
  const sha = commit((work) => writeFileSync(path.join(work, "README.md"), "Nothing."));
  const root = pinned(t, sha, "factories/routines");
  const problem = `The routines that routines/source.yaml names can't be used:\n- routines/source.yaml: acme/parts at ${sha} has no folder factories/routines`;
  assert.deepEqual(findRoutines({ root }), { folders: [], problem, unfetched: false });
});

test("a folder of the routines at that commit that is closed is why they can't be used, and not that they aren't fetched", (t) => {
  const { commit, fetched } = sharedRepo(t);
  const sha = commit((work) => cpSync(ROUTINE, path.join(work, "routines/look"), { recursive: true }));
  const root = pinned(t, sha);
  assert.equal(findRoutines({ root }).folders.length, 1);
  const shut = path.join(fetched, sha, "routines");
  chmodSync(shut, 0o000);
  try {
    const { folders, problem, unfetched } = findRoutines({ root });
    assert.deepEqual([folders, unfetched], [[], false]);
    assert.ok(problem!.includes(`\n- routines/source.yaml: routines of acme/parts at ${sha} can't be read: EACCES`), problem!);
  } finally {
    chmodSync(shut, 0o700); // So that it can be cleared away.
  }
});

const CARD = { title: "A title", text: "A text" };
/** Has claude keep what it is told, and answer with a report and a card, and gh list one merged pull request. Gives the folder with what claude was told, as `message`. */
const reporting = (t: TestContext) =>
  commands(t, {
    gh: `printf '%s' '${JSON.stringify([{ number: 12, title: "Fix it", mergedAt: "2026-12-13T10:00:00Z", body: "Fixed." }])}'`,
    claude: `cat > "$(dirname "$0")/message"; printf '%s' '${answered("s1", { report: "Found one.", card: CARD })}'`,
  });

for (const [name, { step, worker }] of Object.entries(ROUTINES)) {
  test(`hive do ${name} has its agent do its step from the commit that source.yaml names, and gives its report and its card`, (t) => {
    const folder = reporting(t);
    const { status, stdout, stderr } = hive(clonedRepo(t).checkout, "do", name);
    assert.deepEqual([status, stderr], [0, ""]);
    assert.ok(stdout.startsWith(`Running ${step}, with ${worker}. `), stdout);
    assert.match(stdout, new RegExp(`\n\nFound one\\.\n\nThe report is kept in .*/hive-reports/${name}-\\d[^/]*/report\\.md\n`));
    assert.ok(stdout.includes(`\nThe card to make, with the label Flow/research:\n\n${CARD.title}\n\n${CARD.text}\n`), stdout);
    assert.ok(readFileSync(path.join(folder, "message"), "utf8").includes(`The prompt of ${name}.`));
  });
}

/** A checkout of hive with a routine of its own for each of `names`, whose description and prompt say so, and what runs the hive there in `cwd`. */
function withOwn(t: TestContext, ...names: string[]) {
  const { checkout } = clonedHive(t);
  const routines = path.join(checkout, "routines");
  for (const name of names) addRoutine(routines, name);
  const cli = path.join(checkout, "src/cli.ts");
  return { routines, head: `The routines, each run with node ${cli} do <routine>:`, run: (cwd: string, ...args: string[]) => spawnSync(process.execPath, [cli, "do", ...args], { cwd, encoding: "utf8" }) };
}

test("a routine in routines/ of hive's checkout is listed by its name among those of the commit, and is used in place of the one there of its name", (t) => {
  const { head, run } = withOwn(t, "flaky-tests", "my-own");
  const { status, stdout, stderr } = run(tmpdir());
  assert.deepEqual([status, stderr], [0, ""]);
  const all = Object.entries(ROUTINES).map(([name, { description }]) => [name, description]);
  const rows = [...all.filter(([name]) => name !== "flaky-tests"), ["flaky-tests", "My own flaky-tests"], ["my-own", "My own my-own"]].sort(([one], [other]) => (one! < other! ? -1 : 1));
  assert.equal(stdout, `${head}\n${rows.map(([name, description]) => `  ${name!.padEnd("test-analysis".length)}   ${description}\n`).join("")}`);

  const folder = reporting(t);
  assert.equal(run(clonedRepo(t).checkout, "flaky-tests").status, 0);
  const message = readFileSync(path.join(folder, "message"), "utf8");
  assert.ok(message.includes("My prompt of flaky-tests.") && !message.includes("The prompt of flaky-tests."), message);
});

test("a routine of the factory that hive ships is used in place of one of its name at the commit, and of one in routines/ of hive's checkout", (t) => {
  const { routines, run } = withOwn(t, "flaky-tests");
  const ofFactory = path.join(routines, "../factories/default/routines");
  for (const name of ["flaky-tests", "security"]) writeFileSync(path.join(addRoutine(ofFactory, name), "stages/find.md"), `The factory's prompt of ${name}.\n`);
  const { checkout } = clonedRepo(t, { space: false });
  inSpace(t, checkout, { file: "factory: hive:default\n" });
  const folder = reporting(t);
  for (const name of ["flaky-tests", "security"]) {
    const { status, stderr } = run(checkout, name);
    assert.deepEqual([status, stderr], [0, ""]);
    const message = readFileSync(path.join(folder, "message"), "utf8");
    assert.ok(message.includes(`The factory's prompt of ${name}.`), message);
  }
});

test("while the commit that source.yaml names can't be fetched, hive do lists the checkout's own routines and says why once below them, and does one of these", (t) => {
  const { head, run } = withOwn(t, "my-own");
  const { checkout } = clonedRepo(t, { space: false }); // So that no factory is read, whose import would be fetched.
  const folder = reporting(t);
  unfetchShipped(t);
  const { status, stdout, stderr } = run(tmpdir());
  assert.deepEqual([status, stderr], [0, ""]);
  const start = `${head}\n  my-own   My own my-own\n\nThe routines that routines/source.yaml names can't be used:\n- routines/source.yaml: git couldn't fetch `;
  assert.ok(stdout.startsWith(start), stdout);
  assert.match(stdout.slice(start.length), /^[0-9a-f]{40} of johngaynor\/hive-factories: [^\n]+\n$/);

  const sources = path.join(homedir(), ".hive/sources");
  rmSync(sources, { recursive: true }); // The fetch that failed made it, as any that is tried does.
  const done = run(checkout, "my-own");
  assert.equal(done.stderr, "");
  assert.equal(done.status, 0);
  assert.ok(readFileSync(path.join(folder, "message"), "utf8").includes("My prompt of my-own."));
  assert.ok(!existsSync(sources), "one of the checkout's own is done with no try at a fetch");
});

test("hive do goes on as it began when source.yaml changes once its agent has started, which the next hive do goes by", (t) => {
  const { routines, run } = withOwn(t);
  const { checkout } = clonedRepo(t);
  const folder = commands(t, { claude: `cat > "$(dirname "$0")/message"; echo 'path: other' > '${path.join(routines, "source.yaml")}'; printf '%s' '${answered("s1", { report: "Found one.", card: CARD })}'` });
  const { status, stdout, stderr } = run(checkout, "flaky-tests");
  assert.deepEqual([status, stderr], [0, ""]);
  assert.match(stdout, /\n\nFound one\.\n\nThe report is kept in .*\/hive-reports\/flaky-tests-\d[^/]*\/report\.md\n/);
  assert.ok(stdout.includes(`\nThe card to make, with the label Flow/research:\n\n${CARD.title}\n`), stdout);
  assert.ok(readFileSync(path.join(folder, "message"), "utf8").includes("The prompt of flaky-tests."));

  const next = run(checkout, "flaky-tests");
  assert.deepEqual([next.status, next.stdout, next.stderr], [1, "", "The routines that routines/source.yaml names can't be used:\n- routines/source.yaml: it has no source\n"]);
});

test("while source.yaml can't be used, hive do starts the automation of a name, and with a name that is none says only what is wrong with it", (t) => {
  const { routines, run } = withOwn(t);
  writeFileSync(path.join(routines, "source.yaml"), `${GOOD}more: 1\n`);
  const claude = fakeClaude(t, [asks]);
  const { checkout } = clonedRepo(t, { space: false });
  inSpace(t, checkout, { file: "factory: hive:default\n" }); // It has the automation update-readme.
  const before = stateOf(checkout);
  const none = run(checkout, "nope");
  assert.deepEqual([none.status, none.stdout, none.stderr], [1, "", "The routines that routines/source.yaml names can't be used:\n- routines/source.yaml: it has the key more, and it can have only source and path\n"]);
  assert.deepEqual([stateOf(checkout), existsSync(path.join(checkout, ".git/hive-reports")), claude.calls()], [before, false, []]);

  const { status, stdout, stderr } = run(checkout, "update-readme");
  assert.deepEqual([status, stderr], [0, ""]);
  assert.match(stdout, /^The card runs in /);
  assert.equal(claude.calls().length, 1);
});

/** Puts the routines called `names` in the routines/ of the factory in `folder`. */
const holding = (...names: string[]) => (folder: string) => names.forEach((name) => addRoutine(path.join(folder, "routines"), name));
/** Has the prompt of the routine called `name` of the factory in `folder` be `prompt`. */
const prompting = (name: string, prompt: string) => (folder: string) => writeFileSync(path.join(folder, "routines", name, "stages/find.md"), prompt);

/** Makes a factory in `folder` that extends factories/strict at the commit `second`, which extends factories/default at another. */
function outer(folder: string, second: string): string {
  strict(folder, second);
  writeFileSync(path.join(folder, "factory.yaml"), extending("base/strict"));
  return withImports(folder, { "base.yaml": importing(second, "strict", "foreman, reviewer", "factories/strict") });
}

/** A blueprint with all the steps of base/default inside its one step, whose worker shepherd is the factory's own. */
const AROUND = "blueprint: { worker: foreman, start: { to: ship }, stages: { ship: { extends: base/default, staffing: { foreman: shepherd }, to: end } } }\n";

type Shared = ReturnType<typeof sharedDefault>;
/** Each row is a factory, made in `folder`, whose import has the routines security and tidy, the routines that it has, by where each is from, as its folder and its commit, with null for its own. */
const OF_FACTORY: [what: string, make: (folder: string, shared: Shared) => Record<string, [factory: string, sha: string] | null>][] = [
  ["with a routine of its own beside an import that has one of its name", (folder, { sha }) => {
    holding("tidy")(strict(folder, sha));
    return { security: ["default", sha], tidy: null };
  }],
  ["that extends one that extends the source", (folder, { sha, commit }) => {
    outer(folder, commit((work) => strict(path.join(work, "factories/strict"), sha)));
    return { security: ["default", sha], tidy: ["default", sha] };
  }],
  ["that extends one with a routine of the name of one of the source", (folder, { sha, commit }) => {
    const second = commit((work) => holding("tidy")(strict(path.join(work, "factories/strict"), sha)));
    outer(folder, second);
    return { security: ["default", sha], tidy: ["strict", second] };
  }],
  ["that takes only a worker from the import", (folder, { sha }) => {
    cpSync(FACTORY, folder, { recursive: true });
    rmSync(path.join(folder, "workers/reviewer"), { recursive: true });
    withImports(folder, { "base.yaml": `source: acme/parts@${sha}\npath: factories/default\nworkers: { include: [reviewer] }\n` });
    return {};
  }],
  ["one of whose steps extends the blueprint of the import", (folder, { sha }) => {
    strict(folder, sha);
    writeFileSync(path.join(folder, "factory.yaml"), extending().replace(/^blueprint: .*\n/m, AROUND));
    writeWorker(folder, "shepherd", "description: Leads.", "You lead.");
    return {};
  }],
];
for (const [what, make] of OF_FACTORY) {
  test(`a factory ${what} has the routines of the factories whose blueprints it extends, the nearest of each name`, (t) => {
    const shared = sharedDefault(t, holding("security", "tidy"));
    const folder = path.join(tempFolder(t), "ours");
    const has = make(folder, shared);
    assert.notEqual(expanded(folder), folder, "it can be used, and takes something from the import");
    const routines = Object.entries(has).map(([name, from]) => from === null
      ? { folder: path.join(folder, "routines", name), from }
      : { folder: path.join(shared.fetched, from[1], "factories", from[0], "routines", name), from: { repo: "acme/parts", commit: from[1] } });
    assert.deepEqual(routinesOfFactory(folder), { routines, problem: null, unfetched: false });
  });
}

/** The space acme, with one repo, whose factory ours extends factories/default of acme/parts, which `change` changes. Nothing of that is fetched yet. */
function oursExtends(t: TestContext, change: (factory: string) => void) {
  const shared = sharedDefault(t, change, { ownHome: false });
  const gone = () => shared.kept().forEach((sha) => rmSync(path.join(shared.fetched, sha), { recursive: true, force: true }));
  t.after(gone); // The home is that of all the tests here.
  const { checkout } = clonedRepo(t, { space: false });
  const factory = strict(path.join(inSpace(t, checkout, { file: "factory: ours\n" }), "factories/ours"), shared.sha);
  return { ...shared, gone, checkout, factory };
}

/** What each routine in the list that hive do `printed` does, by name. */
const listedIn = (printed: string) => Object.fromEntries([...printed.matchAll(/^ {2}(\S+) +(.*)$/gm)].map(([, name, does]) => [name, does]));

for (const first of ["hive do", "hive do tidy"]) {
  test(`the panel says that the routines that a factory imports aren't fetched, and ${first} fetches them, after which the repo has each, in place of hive's own of its name and as the commit has it`, async (t) => {
    const { checkout, sha, kept, commitFactory } = oursExtends(t, holding("security", "tidy"));
    commitFactory(prompting("tidy", "A later prompt.\n"));
    const shown = () => routinesHere({ repo: checkout, repos: null, unread: [] });
    const before = await shown();
    assert.deepEqual([before.importUnfetched, before.can.some(({ name }) => name === "tidy"), kept()], [true, false, []]);

    const folder = reporting(t);
    const list = () => {
      const { status, stdout, stderr } = hive(checkout, "do");
      assert.deepEqual([status, stderr], [0, ""]);
      const { security, tidy, ...others } = listedIn(stdout);
      assert.deepEqual([security, tidy, Object.keys(others).length], ["My own security", "My own tidy", Object.keys(ROUTINES).length - 1]);
    };
    const tidy = () => {
      const { status, stderr } = hive(checkout, "do", "tidy");
      assert.deepEqual([status, stderr], [0, ""]);
      assert.ok(readFileSync(path.join(folder, "message"), "utf8").includes("My prompt of tidy."));
    };
    const [one, other] = first === "hive do" ? [list, tidy] : [tidy, list];
    one();
    assert.deepEqual(kept(), [sha]);
    other();

    const after = await shown();
    assert.ok(!("importUnfetched" in after));
    const described = (name: string) => after.can.find((routine) => routine.name === name)?.description;
    assert.deepEqual([described("tidy"), described("security")], ["My own tidy", "My own security"]);
  });
}

test("the panel says of each routine whether it is from the factory itself, from an import, with its repo, or from hive, also in a space with several repos, and has one of the factory's own that is in place of an imported one once", async (t) => {
  const { checkout, factory } = oursExtends(t, holding("security", "tidy"));
  holding("tidy")(factory);
  fetchImport(readImports(factory).imports[0]!);
  const from = { security: { what: "import", repo: "acme/parts" }, tidy: { what: "factory" } };
  const expected = [...new Set([...Object.keys(ROUTINES), "tidy"])].sort().map((name) => [name, from[name as keyof typeof from] ?? { what: "hive" }]);
  const other = clonedRepo(t, { space: false }).checkout; // It is in no space, so it has hive's alone.
  const alone = await routinesHere({ repo: checkout, repos: null, unread: [] });
  assert.deepEqual(alone.can.map(({ name, from }) => [name, from]), expected);
  const both = await routinesHere({ repo: null, repos: [{ name: "api", folder: checkout }, { name: "web", folder: other }], unread: [] });
  const hives = Object.keys(ROUTINES).sort().map((name) => ["web", name, { what: "hive" }]);
  assert.deepEqual(both.can.map(({ repo, name, from }) => [repo, name, from]), [...expected.map((one) => ["api", ...one]), ...hives]);
});

test("hive do does the factory's own routine in place of an imported one of its name", (t) => {
  const { checkout, factory } = oursExtends(t, holding("tidy"));
  holding("tidy")(factory);
  prompting("tidy", "The nearer prompt.\n")(factory);
  const folder = reporting(t);
  const { status, stderr } = hive(checkout, "do", "tidy");
  assert.deepEqual([status, stderr], [0, ""]);
  assert.ok(readFileSync(path.join(folder, "message"), "utf8").includes("The nearer prompt."));
});

/** Each row is what is wrong with an imported routine, what makes it so in its folder, and the problem. */
const UNUSABLE: [what: string, spoil: (routine: string) => void, problem: string][] = [
  ["a factory.yaml that can't be used", (routine) => writeFileSync(path.join(routine, "factory.yaml"), "name: Broken\n"), "factory.yaml: "],
  ["a link in its folder", (routine) => symlinkSync("find.md", path.join(routine, "stages/more.md")), "stages/more.md is a link, and hive takes only files\n"],
];
for (const [what, spoil, problem] of UNUSABLE) {
  test(`a card starts through a factory that imports a routine with ${what}, and hive do lists the others and says below them why that one can't be used, and doesn't do hive's own of that name`, (t) => {
    const { checkout, fetched, sha } = oursExtends(t, (factory) => {
      holding("security", "tidy")(factory);
      spoil(path.join(factory, "routines/security"));
    });
    const claude = fakeClaude(t, [asks]);
    const started = hive(checkout, "run", "Tidy the notes");
    assert.deepEqual([started.status, started.stderr], [0, ""]);

    const why = `${path.join(fetched, sha, "factories/default/routines/security")} can't be used:\n- ${problem}`;
    const { status, stdout, stderr } = hive(checkout, "do");
    assert.deepEqual([status, stderr], [0, ""]);
    const { tidy, security } = listedIn(stdout);
    assert.deepEqual([tidy, security], ["My own tidy", undefined]);
    assert.ok(stdout.includes(`\n\n${why}`), stdout);

    const named = hive(checkout, "do", "security");
    assert.deepEqual([named.status, named.stdout, claude.calls().length], [1, "", 1], "only the card's agent ran");
    assert.ok(named.stderr.startsWith(why), named.stderr);
  });
}

/** Each row is why the routines of an import can't be read, what makes it so in the import's folder, and then once the factory is expanded, and how the problem goes on after the import file. */
const IMPORT_UNREAD: [what: string, change: (factory: string) => void, then: (shared: ReturnType<typeof oursExtends>) => void, why: (sha: string) => string][] = [
  ["are behind a link", (factory) => { renameSync(path.join(factory, "routines"), path.join(factory, "others")); symlinkSync("others", path.join(factory, "routines")); }, () => {}, () => "routines in factories/default is a link, and hive takes only files"],
  ["can't be fetched any more", () => {}, ({ gone, repo }) => { gone(); rmSync(repo, { recursive: true }); }, (sha) => `git couldn't fetch ${sha} of acme/parts: `],
];
for (const [what, change, then, why] of IMPORT_UNREAD) {
  test(`when the routines that a factory imports ${what}, hive do lists its own and says why below them, and with any name but that of one of these says only why, and starts nothing`, (t) => {
    const made = oursExtends(t, (factory) => {
      holding("security", "tidy")(factory);
      change(factory);
    });
    const { checkout, factory, sha } = made;
    holding("mine")(factory);
    expanded(factory);
    then(made);
    const folder = reporting(t);
    const problem = `The routines of the factory ours can't be read: imports/base.yaml: ${why(sha)}`;
    const { status, stdout, stderr } = hive(checkout, "do");
    assert.deepEqual([status, stderr], [0, ""]);
    const { mine, tidy } = listedIn(stdout);
    assert.deepEqual([mine, tidy], ["My own mine", undefined]);
    assert.ok(stdout.includes(`\n\n${problem}`), stdout);

    const before = stateOf(checkout);
    for (const name of ["security", "tidy"]) {
      const refused = hive(checkout, "do", name);
      assert.deepEqual([refused.status, refused.stdout], [1, ""]);
      assert.ok(refused.stderr.startsWith(`hive can't tell whether the repo's factory has a routine called ${name}:\n${problem}`), refused.stderr);
    }
    assert.deepEqual([stateOf(checkout), existsSync(path.join(folder, "message"))], [before, false]);

    const done = hive(checkout, "do", "mine");
    assert.deepEqual([done.status, done.stderr], [0, ""]);
    assert.ok(readFileSync(path.join(folder, "message"), "utf8").includes("My prompt of mine."));
  });
}
