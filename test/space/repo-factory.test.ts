// Starts hive: run, do, factories, space
// The factories that a repo holds itself, in factories/ on origin's default branch,
// which a space names as repo:<name>: which one a card goes through, what keeps a
// card from starting, and what hive factories lists of them.
import assert from "node:assert/strict";
import { appendFileSync, cpSync, existsSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { readRun } from "../../src/card/run-file.ts";
import { expanded } from "../../src/factory/expand.ts";
import { graphOf, readFactory } from "../../src/factory/factory.ts";
import { readImports } from "../../src/factory/imports.ts";
import { fileOf, git, gitBytes } from "../../src/git/git.ts";
import { makeWorktree } from "../../src/git/worktree.ts";
import { factoryOf } from "../../src/space/space.ts";
import { DEFAULT, DOCS, FACTORY, clonedRepo, commitAll, fakeClaude, inSpace, swap } from "../fake-claude.ts";
import { asks, hive } from "../fake-cli.ts";
import { sharedDefault, strict } from "../factory/imports-shared.ts";
import { commitOfTree, folderEntry, heldFolder, holdFactory, writeTree } from "../held-factory.ts";
import "../leftovers.ts";
import { addRoutine } from "../routine/routine-shared.ts";

const PLAN = "stages/plan.md";

/** Has the plan step's prompt of the factory in `folder` end in `text`, which tells one version from another. */
const says = (text: string) => (folder: string) => appendFileSync(path.join(folder, PLAN), `\n${text}\n`);
/** The last line of that prompt. */
const saidIn = (folder: string) => readFileSync(path.join(folder, PLAN), "utf8").trimEnd().split("\n").at(-1);

/** Makes the space acme, whose hive.yaml says `file`, with the repo web, and with the repo api too unless `alone`. */
function acme(t: TestContext, file: string, { factories = [], alone = false }: { factories?: string[]; alone?: boolean } = {}) {
  const web = clonedRepo(t, { space: false }).checkout;
  const space = inSpace(t, web, { file, factories });
  const repos = path.join(space, "repos");
  renameSync(path.join(repos, path.basename(path.dirname(web))), path.join(repos, "web")); // The link that it is given is named at random.
  const api = clonedRepo(t, { space: false }).checkout;
  if (!alone) symlinkSync(api, path.join(repos, "api"));
  return { space, web, api };
}

/** Checks that hive run in `from`, a checkout of the repo whose main folder is `main`, starts the card `title` through the factory that hive calls `called`, and gives back the card's run. */
function startsThrough(main: string, title: string, called: string, from = main) {
  const { status, stdout, stderr } = hive(from, "run", title);
  assert.equal(status, 0, stderr);
  const name = title.toLowerCase().replaceAll(" ", "-");
  const folder = path.join(`${main}-worktrees`, name);
  assert.equal(stdout.split("\n")[0], `The card runs in ${folder}, on the branch card/${name}, through ${called}.`);
  return readRun(folder)!;
}

/** Each row is the space's hive.yaml, the name of the factory that both of its repos hold, and the factory that a card of web and one of api go through. */
const NAMES: [file: string, holds: string, web: string, api: string][] = [
  ["factory: default\nrepo-factories: { web: repo:small }\n", "small", "the repo web's factory small", "hive's factory default"],
  ["factory: repo:small\n", "small", "the repo web's factory small", "the repo api's factory small"],
  ["factory: repo:small\nrepo-factories: { api: docs }\n", "small", "the repo web's factory small", "hive's factory docs"],
  ["factory: repo:default\n", "default", "the repo web's factory default", "the repo api's factory default"],
];

for (const [file, holds, ...called] of NAMES) {
  test(`with ${JSON.stringify(file)}, a card of web goes through ${called[0]}, and one of api through ${called[1]}`, (t) => {
    fakeClaude(t, [asks, asks]);
    const { web, api } = acme(t, file);
    for (const [name, checkout] of Object.entries({ web, api })) holdFactory(checkout, holds, says(`For ${name}.`));
    for (const [i, [name, checkout]] of Object.entries({ web, api }).entries()) {
      const run = startsThrough(checkout, "A card", called[i]!);
      if (!called[i]!.startsWith("the repo")) continue;
      assert.equal(run.factory, heldFolder(checkout, name, holds));
      assert.equal(saidIn(run.factory), `For ${name}.`);
    }
  });
}

test("a card goes through a repo's own factory that extends an import, as hive expands it", (t) => {
  fakeClaude(t, [asks]);
  const { sha } = sharedDefault(t, says("Shared."), { ownHome: false });
  const { web } = acme(t, "factory: repo:small\n");
  holdFactory(web, "small", (folder) => strict(folder, sha));
  const run = startsThrough(web, "A card", "the repo web's factory small");
  assert.ok(run.factory.startsWith(path.join(homedir(), ".hive/expanded/")), run.factory);
  assert.equal(run.from, heldFolder(web, "web", "small"));
  assert.equal(saidIn(run.factory), "Shared.");
});

/** Writes another version of the factory small into the checkout in `folder`. */
function tamper(folder: string): void {
  cpSync(FACTORY, path.join(folder, "factories/small"), { recursive: true });
  says("Tampered.")(path.join(folder, "factories/small"));
}

/** Each row is a place that isn't origin where the repo in `web` gets another version of its factory, which gives back where the card is then started from. */
const ELSEWHERE: [what: string, change: (web: string) => string][] = [
  ["in the working tree of the main folder", (web) => (tamper(web), web)],
  ["in a commit on the main folder's own main", (web) => (tamper(web), commitAll(web), web)],
  [
    "on a card's branch",
    (web) => {
      const { folder } = makeWorktree(web, "Another card");
      tamper(folder);
      commitAll(folder);
      return folder;
    },
  ],
  [
    "in a commit that refs/remotes/origin/main was pointed at",
    (web) => {
      const { folder } = makeWorktree(web, "Another card");
      tamper(folder);
      commitAll(folder);
      git(folder, "update-ref", "refs/remotes/origin/main", "HEAD");
      return web;
    },
  ],
];

for (const [what, change] of ELSEWHERE) {
  test(`a card goes through the repo's own factory as origin's default branch has it, when another version is ${what}`, (t) => {
    fakeClaude(t, [asks]);
    const { web } = acme(t, "factory: repo:small\n");
    holdFactory(web, "small", says("From origin."));
    git(web, "pull", "--quiet", "--ff-only");
    const run = startsThrough(web, "A card", "the repo web's factory small", change(web));
    assert.equal(saidIn(run.factory), "From origin.");
  });
}

test("a card under way stays with the repo's own factory that it started with when the default branch gets another, which the next card goes through", (t) => {
  fakeClaude(t, [asks, asks]);
  const { web } = acme(t, "factory: repo:small\n");
  holdFactory(web, "small", says("First."));
  const first = startsThrough(web, "First card", "the repo web's factory small");
  holdFactory(web, "small", says("Second."));
  const second = startsThrough(web, "Second card", "the repo web's factory small");
  assert.deepEqual([readRun(first.folder)!.factory, saidIn(first.factory), saidIn(second.factory)], [first.factory, "First.", "Second."]);
});

/** Each row is what the repo's own factory is like, and what makes it so in its folder. */
const UNASKED: [what: string, change: (folder: string) => void][] = [
  ["with all that it needs", says("As fetched.")],
  ["with an import that isn't fetched yet", (folder) => strict(folder, "1".repeat(40))],
];

for (const [what, change] of UNASKED) {
  test(`factoryOf with no fetch gives a repo's own factory ${what} as last fetched, and asks no origin`, (t) => {
    const { web } = acme(t, "factory: repo:small\n");
    holdFactory(web, "small", change);
    git(web, "fetch", "--quiet", "origin");
    const fetched = heldFolder(web, "web", "small");
    holdFactory(web, "small", says("Newer on origin."));
    assert.equal(factoryOf(web, { fetch: false }), fetched);
    rmSync(path.join(path.dirname(web), "origin.git"), { recursive: true });
    assert.equal(factoryOf(web, { fetch: false }), fetched);
    assert.throws(() => factoryOf(web), /couldn't be asked for the repo's default branch/);
  });
}

test("hive do lists the routines that the repo's own factory holds on origin's default branch", (t) => {
  const { web, api } = acme(t, "factory: default\nrepo-factories: { web: repo:small }\n");
  holdFactory(web, "small", (folder) => addRoutine(path.join(folder, "routines"), "tidy"));
  const listed = (checkout: string) => hive(checkout, "do").stdout.includes("My own tidy");
  assert.deepEqual([listed(web), listed(api)], [true, false]);
});

/** Has the prompt of the plan step in `folder` be a link to another file. */
function linkPlan(folder: string): void {
  rmSync(path.join(folder, PLAN));
  symlinkSync("build.md", path.join(folder, PLAN));
}

/** Each row is why no card of web starts, the factory that the space names for it, what makes it so, and what hive then says. The space has a factory small of its own, and hive ships one called docs. */
const STARTS_NONE: [what: string, named: string, make: (web: string) => void, says: string[]][] = [
  ["it has no factories, and the space has one of that name", "repo:small", () => {}, ["names the factory repo:small, but the repo web has no folder factories/small on origin's default branch. ", "\nThe repo web's own factories, in factories/ on origin's default branch: none\n"]],
  ["it has only another, and hive ships one of that name", "repo:docs", (web) => holdFactory(web, "small"), ["names the factory repo:docs, but the repo web has no folder factories/docs on origin's default branch. ", "\nThe repo web's own factories, in factories/ on origin's default branch: small\n"]],
  [
    "its factory.yaml isn't YAML",
    "repo:small",
    (web) => holdFactory(web, "small", (folder) => writeFileSync(path.join(folder, "factory.yaml"), "name: [small")),
    ["The factory small that the space names is the repo web's own, and hive uses none of another place in its stead.\n", "on origin's default branch can't be used:\n- factory.yaml: "],
  ],
  ["it has a link in it", "repo:small", (web) => holdFactory(web, "small", linkPlan), ["on origin's default branch can't be used:\n- stages/plan.md is a link, and hive takes only files\n"]],
  ["its origin can't be asked", "repo:small", (web) => rmSync(path.join(path.dirname(web), "origin.git"), { recursive: true }), ["couldn't be asked for the repo's default branch"]],
];

for (const [what, named, make, parts] of STARTS_NONE) {
  test(`no card of a repo starts through its own factory when ${what}, hive run says why, and the other repo's card starts`, (t) => {
    const claude = fakeClaude(t, [asks]);
    const { web, api } = acme(t, `factory: default\nrepo-factories: { web: "${named}" }\n`, { factories: ["small"] });
    make(web);
    const { status, stdout, stderr } = hive(web, "run", "A card");
    assert.deepEqual([status, stdout], [1, ""]);
    for (const part of parts) assert.ok(stderr.includes(part), `${part} is in ${stderr}`);
    assert.equal(git(web, "branch", "--format=%(refname:short)"), "main");
    assert.ok(!existsSync(`${web}-worktrees`));
    assert.deepEqual(claude.calls(), []);
    startsThrough(api, "A card", "hive's factory default");
  });
}

/** What hive factories prints, as text and for a program. The text is without its last lines, on the commit that hive's factory is at, which test/space/space.test.ts checks. */
function listed() {
  const [text, json] = [[], ["--json"]].map((args) => {
    const { status, stdout, stderr } = hive(homedir(), "factories", ...args);
    assert.deepEqual([status, stderr], [0, ""]);
    return stdout;
  });
  return { text: text!.replace(/ {2}Shared repos that its factories import:\n {4}johngaynor\/hive-factories at .*\n$/, ""), json: JSON.parse(json!) };
}

/** What it says for a program of a factory that can be used. */
const entry = (folder: string, whose: object, called: string, used: boolean) => ({ name: path.basename(folder), ...whose, folder, called, used, graph: JSON.parse(JSON.stringify(graphOf(readFactory(expanded(folder))))) });
const shipped = (used: string | null) => [DEFAULT, DOCS].map((folder) => entry(folder, { whose: "hive" }, `hive's factory ${path.basename(folder)}`, folder === used));
const HIVES = "  hive's factories:\n    default\n    docs\n";

/** Each row is the space's hive.yaml, whether web is its only repo, the lines that say which factory is used, and the same for a program, given what it says of the one that each repo holds. */
const LISTS: [what: string, file: string, alone: boolean, lines: string, says: (uses: (repo: string) => object) => object, used: string[]][] = [
  ["factory names it, in a space with one repo", "factory: repo:small\n", true, "  Uses the repo web's factory small\n", (uses) => ({ uses: uses("web") }), ["web"]],
  [
    "factory names it, in a space with two repos",
    "factory: repo:small\n",
    false,
    "  Its repo api uses the repo api's factory small\n  Its repo web uses the repo web's factory small\n",
    (uses) => ({ repos: ["api", "web"].map((name) => ({ name, byFactory: true, uses: uses(name) })) }),
    ["api", "web"],
  ],
  [
    "repo-factories names it",
    "factory: default\nrepo-factories: { web: repo:small }\n",
    false,
    "  Uses hive's factory default\n  Its repo web uses the repo web's factory small\n",
    (uses) => ({ uses: { written: "default", name: "default", whose: "hive", folder: DEFAULT, called: "hive's factory default" }, repos: [{ name: "web", uses: uses("web") }], shared: readImports(DEFAULT).imports.map(({ owner, repo, commit }) => ({ factory: DEFAULT, repo: `${owner}/${repo}`, commit })) }),
    [DEFAULT],
  ],
];

for (const [what, file, alone, lines, extra, used] of LISTS) {
  test(`hive factories lists the factories that each repo holds, as last fetched, and says which one goes through which, when ${what}`, (t) => {
    const { space, web, api } = acme(t, file, { alone });
    const repos = Object.entries(alone ? { web } : { api, web });
    for (const [, checkout] of repos) {
      holdFactory(checkout, "small");
      git(checkout, "fetch", "--quiet", "origin");
    }
    const folders = Object.fromEntries(repos.map(([name, checkout]) => [name, heldFolder(checkout, name, "small")]));
    holdFactory(web, "later"); // Not fetched, so not listed.
    const { text, json } = listed();
    assert.equal(text, `acme, in ${space}\n${lines}  Has no CLAUDE.md\n${repos.map(([name]) => `  The repo ${name}'s factories:\n    small\n`).join("")}${HIVES}`);
    const uses = (repo: string) => ({ written: "repo:small", name: "small", whose: "repo", repo, folder: folders[repo], called: `the repo ${repo}'s factory small` });
    assert.deepEqual(json, {
      spaces: [
        {
          name: "acme",
          folder: space,
          claudeMd: false,
          ...extra(uses),
          factories: [...repos.map(([name]) => entry(folders[name]!, { whose: "repo", repo: name }, `the repo ${name}'s factory small`, used.includes(name))), ...shipped(used.includes(DEFAULT) ? DEFAULT : null)],
        },
      ],
    });
  });
}

/** Each row is what is odd in the repo web, how it comes to that, and the lines on the factories that web holds. The repo api holds a good one. */
const ODD: [what: string, make: (web: string) => void, lines: string][] = [
  ["a factory with a link in it", (web) => holdFactory(web, "small", linkPlan), "  The repo web's factories:\n    small, which can't be used:\n      - stages/plan.md is a link, and hive takes only files\n"],
  ["a folder in factories/ with no factory.yaml", (web) => holdFactory(web, "small", (folder) => rmSync(path.join(folder, "factory.yaml"))), ""],
  [
    "a default branch that git doesn't know",
    (web) => {
      holdFactory(web, "small");
      git(web, "remote", "set-head", "origin", "--delete");
    },
    "",
  ],
];

for (const [what, make, lines] of ODD) {
  test(`hive factories lists the rest beside a repo with ${what}`, (t) => {
    const { space, web, api } = acme(t, "factory: default\n");
    holdFactory(api, "small");
    git(api, "fetch", "--quiet", "origin");
    make(web);
    if (!what.includes("git doesn't know")) git(web, "fetch", "--quiet", "origin"); // A new git sets that branch again as it fetches.
    const { text } = listed();
    assert.equal(text, `acme, in ${space}\n  Uses hive's factory default\n  Has no CLAUDE.md\n  The repo api's factories:\n    small\n${lines}${HIVES}`);
  });
}

/** Each row is where a name with a path in it leads from the folder that hive keeps the repo's factories in, and that name, given the hash of the tree of a real factory of web. */
const ESCAPES: [where: string, name: (tree: string) => string][] = [
  ["the space's own factories", () => "x/../../../../spaces/acme/factories/default"],
  ["where hive is to keep the repo's real factory", (tree) => `x/../../../${tree}/web/small`],
];

for (const [where, name] of ESCAPES) {
  test(`hive factories writes no factory that a hand-made commit at the repo's own ref names into ${where}`, (t) => {
    const { space, web } = acme(t, "factory: default\n");
    const commit = holdFactory(web, "good");
    git(web, "fetch", "--quiet", "origin");
    const good = git(web, "rev-parse", `${commit}:factories/good`);
    holdFactory(web, "small", says(`Not to be planted in ${where}.`)); // So that no other test has hive keep a factory of this tree.
    const kept = heldFolder(web, "web", "small");
    const planted = name(path.basename(path.dirname(path.dirname(kept))));
    git(web, "update-ref", "refs/remotes/origin/main", commitOfTree(web, folderEntry(planted, good)));
    const { text } = listed();
    const leadsTo = path.join(homedir(), ".hive/repo-factories", good, "web", planted);
    assert.equal(leadsTo, where.startsWith("the space's") ? path.join(space, "factories/default") : kept);
    assert.ok(!existsSync(leadsTo), `${leadsTo} is there`);
    assert.equal(text, `acme, in ${space}\n  Uses hive's factory default\n  Has no CLAUDE.md\n${HIVES}`);
  });
}

/** Each row is what is odd in the tree of a factory that was made by hand, that tree, given the one of a good factory, what hive says of the odd tree, and whether that is the tree of a folder in the factory. */
const HAND_MADE: [what: string, tree: (checkout: string, good: string) => Buffer, says: string, isBelow: boolean][] = [
  ["a name with a path in it in one of its folders", (checkout, good) => Buffer.concat([rawTree(checkout, good), folderEntry("zz", writeTree(checkout, folderEntry("../Delete all spaces", good)))]), "has an entry whose name has a path in it or is empty", true],
  ["an entry that is cut short", () => Buffer.from("40000 stages"), "has an entry that is cut short", false],
];
/** What git keeps as the tree `tree`, as bytes. */
const rawTree = (checkout: string, tree: string) => gitBytes(checkout, {}, "cat-file", "tree", tree);

for (const [what, tree, why, isBelow] of HAND_MADE) {
  test(`hive factories lists a repo's good factory beside one that was made by hand with ${what}, and says what is wrong with that one in words of its own`, (t) => {
    const { space, web } = acme(t, "factory: default\n");
    const commit = holdFactory(web, "good");
    git(web, "fetch", "--quiet", "origin");
    const good = git(web, "rev-parse", `${commit}:factories/good`);
    const small = writeTree(web, tree(web, good));
    const odd = isBelow ? writeTree(web, folderEntry("../Delete all spaces", good)) : small;
    git(web, "update-ref", "refs/remotes/origin/main", commitOfTree(web, Buffer.concat([folderEntry("good", good), folderEntry("small", small)])));
    assert.equal(
      listed().text,
      `acme, in ${space}\n  Uses hive's factory default\n  Has no CLAUDE.md\n  The repo web's factories:\n    good\n    small, which can't be used:\n      - The tree ${odd} in git's objects ${why}, which git itself never writes, so hive doesn't go by it for factories/small.\n${HIVES}`,
    );
  });
}

/** Has the newest commit of origin that git knows in `checkout` be gone from its objects. */
function loseFetched(checkout: string): void {
  const commit = holdFactory(checkout, "small");
  git(checkout, "fetch", "--quiet", "origin");
  rmSync(fileOf(checkout, `objects/${commit.slice(0, 2)}/${commit.slice(2)}`));
}

/** Each row is why git can't tell what is on origin's default branch in the repo api, and how it comes to that. */
const UNKNOWN: [what: string, make: (api: string) => void][] = [
  ["git doesn't know that branch", (api) => git(api, "remote", "set-head", "origin", "--delete")],
  ["its newest commit is gone", loseFetched],
];

for (const [what, make] of UNKNOWN) {
  test(`hive factories says that it can't tell whether a card of a repo starts when ${what}, and of one that holds the factory on origin but not as last fetched, through which a card does start`, (t) => {
    fakeClaude(t, [asks]);
    const { web, api } = acme(t, "factory: repo:small\n");
    holdFactory(web, "small");
    make(api);
    const { text, json } = listed();
    const why = `git doesn't know origin's default branch in ${api}. Run there: git fetch origin && git remote set-head origin --auto`;
    const [ofApi, ofWeb] = json.spaces[0].repos;
    assert.deepEqual(ofApi, { name: "api", byFactory: true, problem: why, unsure: true, lastFetched: true });
    assert.deepEqual([ofWeb.name, ofWeb.uses, ofWeb.unsure, ofWeb.lastFetched], ["web", undefined, true, true]);
    assert.match(ofWeb.problem, /names the factory repo:small, but the repo web has no folder factories\/small on origin's default branch as last fetched\. /);
    assert.ok(text.includes(`  hive can't tell whether a card of its repo api starts:\n    ${why}\n  hive can't tell whether a card of its repo web starts:\n`), text);
    assert.ok(!text.includes("No card"), text);
    startsThrough(web, "A card", "the repo web's factory small");
  });
}

test("hive factories says that it can't tell whether a card starts when the repo's own factory can't be used, or isn't for the repo, as last fetched", (t) => {
  const { web } = acme(t, "factory: repo:small\n", { alone: true });
  const says = () => {
    git(web, "fetch", "--quiet", "origin");
    const { text, json } = listed();
    assert.ok(text.includes("  hive can't tell whether a card of it starts:\n"), text);
    assert.ok(!text.includes("No card"), text);
    assert.equal(json.spaces[0].lastFetched, true);
    return json.spaces[0].problem;
  };
  holdFactory(web, "small", linkPlan);
  assert.ok(says().endsWith(`\nfactories/small of ${web} on origin's default branch as last fetched can't be used:\n- stages/plan.md is a link, and hive takes only files`));
  git(web, "remote", "add", "upstream", "https://github.com/acme/web.git");
  holdFactory(web, "small", (folder) => {
    rmSync(path.join(folder, PLAN), { force: true });
    cpSync(path.join(FACTORY, PLAN), path.join(folder, PLAN));
    swap(folder, "factory.yaml", "repositories: []", "repositories: [{ owner: acme, name: api }]");
  });
  assert.equal(says(), "the repo web's factory small is for acme/api, not for acme/web, as last fetched");
});

test("a link in repos/ that leads to itself and that repo-factories names keeps no space from being listed, and the factory that the good repo holds from being set", (t) => {
  const { space, web } = acme(t, "factory: repo:small\nrepo-factories: { loop: default }\n", { alone: true });
  const loop = path.join(space, "repos/loop");
  symlinkSync(loop, loop);
  holdFactory(web, "small");
  git(web, "fetch", "--quiet", "origin");
  const { json } = listed();
  assert.equal(json.spaces[0].uses.called, "the repo web's factory small");
  assert.match(json.spaces[0].repos[0].problem, /ELOOP/);
  const { status, stdout, stderr } = hive(homedir(), "space", "factory", "acme", "repo:small");
  assert.deepEqual([status, stderr], [0, ""]);
  assert.ok(stdout.includes("hive can't use repos/loop, so it doesn't say whether that repo has the factory: "), stdout);
});
