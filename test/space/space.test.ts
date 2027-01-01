// Starts hive: run, answer, resume, stop, factories, watching, log, space factory
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { afterEach, test } from "node:test";
import type { TestContext } from "node:test";
import { expanded } from "../../src/factory/expand.ts";
import { graphOf, readFactory } from "../../src/factory/factory.ts";
import { designsOf } from "../../src/repo/designs-of.ts";
import { allReposOfSpace, eachLink, factoryOf, hasSeveralRepos, issueLabels, listSpaces, openedRepos, otherReposOf, pickRepo, repoInSpace, repoOfIssue, repoOfSpace, reposOfSpaces, reposToWatch, spaceGuidance, spaceOf, whoseFactory, whyNotHere } from "../../src/space/space.ts";
import { startCard } from "../../src/card/start.ts";
import { HiveError } from "../../src/error.ts";
import { git } from "../../src/git/git.ts";
import { forgetPlace, notePlace } from "../../src/git/place.ts";
import { makeWorktree } from "../../src/git/worktree.ts";
import { NOTHING_LOGGED } from "../../src/card/log-summary.ts";
import { readRun } from "../../src/card/run-file.ts";
import { lockWatch } from "../../src/watch/file.ts";
import { clonedHive, clonedRepo, commands, fakeClaude, inSpace, linkLost, linkSecondRepo, ownDefault, ownSpaceFolder, setEnv, swap, whyBare, whyRefused } from "../fake-claude.ts";
import { FACTORY, asks, hive } from "../fake-cli.ts";
import { KEPT_NEWEST, behindSpace, sharedDefault, strict, withManifest } from "../factory/imports-shared.ts";
import { PARTS_COMMIT, unfetchShipped, writeOwnDefault } from "../factory/shipped-shared.ts";
import { holdFactory } from "../held-factory.ts";
import "../leftovers.ts";

afterEach(() => rmSync(KEPT_NEWEST, { recursive: true, force: true })); // Many tests here run hive factories, which keeps what GitHub says, and all of them share a home.

const SPACES = path.join(homedir(), ".hive/spaces");

/** What hive says of the repo in `checkout` when it is in no space. */
const noSpace = (checkout: string) => [
  `${checkout} is in no space`,
  `\n  hive space new <name> --repo "${checkout}"\n`,
  "\nIts cards then go through a factory of the space's own, which extends factories/default of johngaynor/hive-factories. To extend another one there, add --factory <name>.\nTo put the repo in a space that you have already, ",
  `\n  ln -s "${checkout}" "${SPACES}/<name>/repos/"\n`,
  "\nThe space gets the label Space/<name> in the Linear team that the repo's hive.yaml names in issues, as the watch makes it. A card in Todo needs that label to start.",
];

/** The lines with which hive says how to give the space acme, or only its repo `repo`, a factory `name` of its own. */
const toExtend = (name: string, repo?: string) => `To give the space one of its own, if johngaynor/hive-factories has a factory ${name} for it to extend:\n  hive space factory acme --extend ${name}${repo === undefined ? "" : ` --repo ${repo}`}`;

/** What hive says of the hive.yaml of the space acme, with what is wrong with it, and the space's own factories, `own`, and then `instead`, or nothing more. */
const unusable =
  (why: string, own = "none", instead?: string) =>
  () => [`${SPACES}/acme/hive.yaml`, why, `\nThe space's own factories, in ${SPACES}/acme/factories: ${own}${instead === undefined ? "" : `\n${instead}`}\n`];

/** Makes the space acme, whose hive.yaml says `file`, with a factory of its own by each name in `factories`. */
const acme = (file: string, factories: string[]) => (t: TestContext, checkout: string) => void inSpace(t, checkout, { file, factories });

/** Each row is a way that a repo has no space that can be used, how it comes to that, what hive then says, and whether no card starts with a factory or a --repo that is given either, and hive log --repo says the same. */
const UNUSABLE: [what: string, make: (t: TestContext, checkout: string) => void, says: (checkout: string) => string[], givenToo?: true][] = [
  ["there are no spaces", () => {}, noSpace, true],
  ["the only space is another repo's", (t) => void clonedRepo(t), noSpace, true],
  ["the only space is one that a killed hive space new left half-made", (t, checkout) => void inSpace(t, checkout, { name: ".acme.new-123" }), noSpace, true],
  ["the only space is one that a killed hive space remove left half-removed", (t, checkout) => void inSpace(t, checkout, { name: ".acme.removing-123" }), noSpace, true],
  [
    "the repo is in two spaces",
    (t, checkout) => ["acme", "other"].forEach((name) => inSpace(t, checkout, { name })),
    (checkout) => [`${checkout} is in more than one space`, `\n  ${SPACES}/acme\n  ${SPACES}/other\n`],
    true,
  ],
  ["the space has no hive.yaml", (t, checkout) => void inSpace(t, checkout, { file: null }), unusable("isn't there")],
  ["its hive.yaml isn't YAML", (t, checkout) => void inSpace(t, checkout, { file: "factory: [default" }), unusable("isn't YAML")],
  ["its hive.yaml is empty", (t, checkout) => void inSpace(t, checkout, { file: "" }), unusable("names no factory")],
  ["its hive.yaml has no factory", (t, checkout) => void inSpace(t, checkout, { file: "issues: LAB\n" }), unusable("names no factory")],
  ["its factory is a list", (t, checkout) => void inSpace(t, checkout, { file: "factory: [default]\n" }), unusable("names no factory")],
  [
    "the space has no factory, and it names one of a folder of hive's checkout",
    acme("factory: default\n", []),
    unusable("names the factory default, which the space doesn't have. It has to name", "none", toExtend("default")),
  ],
  [
    "the space has no factory of that name",
    acme("factory: nosuch\n", ["small", ".hidden"]),
    unusable("names the factory nosuch, which the space doesn't have. It has to name", "small", toExtend("nosuch")),
  ],
  // No command is given for a name that can't be a folder's.
  ["its factory is a path", acme("factory: ../factories/default\n", []), unusable("names the factory ../factories/default, which the space doesn't have. It has to name")],
  ["it names a path as a factory of hive's", acme("factory: hive:../factories/default\n", []), unusable("names the factory hive:../factories/default, but hive ships no factories. It has to name")],
  [
    "its factory is a path into the space's own factories",
    acme("factory: factories/default\n", ["default"]),
    unusable("names the factory factories/default, which the space doesn't have. It has to name", "default"),
  ],
  [
    "it names a factory of hive's",
    acme("factory: hive:default\n", ["small"]),
    unusable("names the factory hive:default, but hive ships no factories. It has to name", "small", toExtend("default")),
  ],
  [
    "it names a factory of hive's, and the space has its own of that name",
    acme("factory: hive:small\n", ["small"]),
    unusable("names the factory hive:small, but hive ships no factories. It has to name", "small", "The space has a factory small of its own. To use it:\n  hive space factory acme space:small"),
  ],
  [
    "it names a factory of its own that it doesn't have",
    acme("factory: space:nosuch\n", ["small"]),
    unusable("names the factory space:nosuch, but the space has no factory nosuch. It has to name", "small"),
  ],
  ...(["acme:small", "Hive:default"] as const).map((factory): (typeof UNUSABLE)[number] => [
    `its factory has the prefix ${factory.split(":")[0]}:, which hive doesn't know`,
    acme(`factory: ${factory}\n`, ["small"]),
    unusable(`names the factory ${factory}, but ${factory.split(":")[0]}: is no prefix that hive knows. space:<name> names one of the space's own factories, and repo:<name> one that the repo holds.`, "small"),
  ]),
  ["its factory is a prefix with no name", acme("factory: 'hive:'\n", []), unusable("names no factory")],
  [
    "the space's own factory that it names with space: can't be used",
    (t, checkout) => writeFileSync(path.join(inSpace(t, checkout, { file: "factory: space:default\n", factories: ["default"] }), "factories/default/factory.yaml"), "name: [default"),
    () => ["The factory default that the space names is the space's own, and hive uses none of another place in its stead.\n"],
  ],
  [
    "the space's own factory that it names can't be used",
    (t, checkout) => writeFileSync(path.join(inSpace(t, checkout, { factories: ["default"] }), "factories/default/factory.yaml"), "name: [default"),
    () => [
      "The factory default that the space names is the space's own, and hive uses none of another place in its stead.\n",
      `\n${SPACES}/acme/factories/default can't be used:\n- factory.yaml: `,
    ],
  ],
  [
    "the space's own factory that it names has x-uses, which only a routine has",
    (t, checkout) => swap(path.join(inSpace(t, checkout, { file: "factory: small\n", factories: ["small"] }), "factories/small"), "factory.yaml", "repositories: []", "repositories: []\nx-uses: 2"),
    () => [
      "The factory small that the space names is the space's own, and hive uses none of another place in its stead.\n",
      `\n${SPACES}/acme/factories/small can't be used:\n- factory.yaml: it has x-uses, and only a routine has that key\n`,
    ],
  ],
  [
    "what the factory that it names imports can't be fetched",
    (t, checkout) => {
      inSpace(t, checkout);
      unfetchShipped(t);
    },
    () => [`${SPACES}/acme/factories/default can't be used:\n- imports/base.yaml: git couldn't fetch ${PARTS_COMMIT} of acme/parts: `],
  ],
];

for (const [what, make, says, givenToo] of UNUSABLE) {
  test(`when ${what}, hive run with no factory${givenToo ? ", or with one, or with --repo, and hive log --repo," : ""} says what to do, reads no card and makes nothing${givenToo ? ", and hive log with no --repo needs no space" : ""}`, (t) => {
    setEnv(t, "LINEAR_API_KEY", undefined); // With no key, a card that is read before the space gives another error.
    const claude = fakeClaude(t, [asks]);
    const { checkout } = clonedRepo(t, { space: false });
    make(t, checkout);
    const named = ["--repo", path.basename(path.dirname(checkout))];
    const given = [["run", FACTORY, "LAB-123"], ["run", ...named, "LAB-123"], ["log", ...named]];
    for (const args of [["run", "LAB-123"], ...(givenToo ? given : [])]) {
      const { status, stdout, stderr } = hive(checkout, ...args);
      assert.equal(status, 1, `${args.join(" ")}: ${stderr}`);
      assert.equal(stdout, "");
      for (const part of says(checkout)) assert.ok(stderr.includes(part), `${part} is in ${stderr}`);
      assert.equal(git(checkout, "branch", "--format=%(refname:short)"), "main");
      assert.ok(!existsSync(`${checkout}-worktrees`));
      assert.deepEqual(claude.calls(), []);
    }
    if (givenToo) {
      const { status, stdout, stderr } = hive(checkout, "log");
      assert.deepEqual([status, stdout, stderr], [0, `${NOTHING_LOGGED}\n`, ""]);
    }
  });
}

/** Each row is the factories that a space has of its own, the one that its hive.yaml names, and then another that it names after the first card has started, if any. */
const LOOKUP: [what: string, factories: string[], named: string, then?: string][] = [
  ["its hive.yaml has the bare name, and then another", ["default", "small"], "small", "default"],
  ["its hive.yaml has the name after space:, and then the bare name of another", ["default", "small"], "space:small", "default"],
  ["it has the name of a folder in hive's checkout", ["default"], "default"],
];

for (const [what, factories, ...named] of LOOKUP) {
  test(`a card goes through the factory that its space names, when ${what}, and a card that has started keeps its own`, (t) => {
    fakeClaude(t, [asks, asks]);
    const { checkout } = clonedRepo(t, { space: false });
    const space = inSpace(t, checkout, { factories });
    const started: [folder: string, factory: string][] = [];
    for (const [i, written] of named.filter((one) => one !== undefined).entries()) {
      writeFileSync(path.join(space, "hive.yaml"), `factory: ${written}\n`);
      const name = written.slice(written.indexOf(":") + 1);
      const factory = path.join(space, "factories", name);
      assert.equal(factoryOf(checkout), factory);
      const { status, stdout, stderr } = hive(checkout, "run", `Card ${i}`);
      assert.equal(status, 0, stderr);
      assert.ok(stdout.startsWith(`The card runs in ${checkout}-worktrees/card-${i}, on the branch card/card-${i}, through the space acme's factory ${name}.\n`), stdout);
      started.push([path.join(`${checkout}-worktrees`, `card-${i}`), factory]);
      for (const [folder, factory] of started) assert.equal(readRun(folder)!.factory, factory);
    }
  });
}

/** Makes the space acme, whose hive.yaml says `file`, with a factory of its own by each name in `factories` and two repos: `own`, linked as `name`, and `api`. */
function twoRepos(t: TestContext, file: string, factories: string[] = []) {
  const { checkout: own } = clonedRepo(t, { space: false });
  const space = inSpace(t, own, { file, factories });
  return { space, own, name: path.basename(path.dirname(own)), api: linkSecondRepo(t, space, own)[0]! };
}

/** Checks that hive run in `checkout` starts the card `title` through the factory that hive calls `called`, and gives back the card's worktree. */
function startsThrough(checkout: string, title: string, called: string): string {
  const { status, stdout, stderr } = hive(checkout, "run", title);
  assert.equal(status, 0, stderr);
  const name = title.toLowerCase().replaceAll(" ", "-");
  const folder = path.join(`${checkout}-worktrees`, name);
  assert.ok(stdout.startsWith(`The card runs in ${folder}, on the branch card/${name}, through ${called}.\n`), stdout);
  return folder;
}

/** Checks that hive run in `checkout` is refused with each of `says`, and makes nothing. */
function startsNone(checkout: string, says: string[]): void {
  const { status, stdout, stderr } = hive(checkout, "run", "A card");
  assert.equal(status, 1, stderr);
  assert.equal(stdout, "");
  for (const part of says) assert.ok(stderr.includes(part), `${part} is in ${stderr}`);
  assert.equal(git(checkout, "branch", "--format=%(refname:short)"), "main");
  assert.ok(!existsSync(`${checkout}-worktrees`));
}

test("a card goes through the factory that repo-factories names for its repo, one of another repo through the space's, and a card that has started keeps its own", (t) => {
  fakeClaude(t, [asks, asks, asks]);
  const { space, own, api } = twoRepos(t, "factory: default\nrepo-factories:\n  api: space:small\n  shop: nosuch\n", ["default", "docs", "small"]); // The space has no repo shop.
  const small = path.join(space, "factories/small");
  const first = startsThrough(api, "First card", "the space acme's factory small");
  assert.equal(readRun(first)!.factory, small);
  assert.equal(readRun(startsThrough(own, "Other card", "the space acme's factory default"))!.factory, ownDefault(space));

  writeFileSync(path.join(space, "hive.yaml"), "factory: default\nrepo-factories:\n  api: docs\n");
  assert.equal(readRun(startsThrough(api, "Second card", "the space acme's factory docs"))!.factory, path.join(space, "factories/docs"));
  assert.equal(readRun(first)!.factory, small);
});

test("a space that names a factory of hive's starts a card once the command that hive run gives has run, which gives the space one of its own", (t) => {
  sharedDefault(t, (factory) => withManifest(factory, "{ default: { blueprints: [default], workers: [foreman, reviewer] } }"), { ownHome: false, named: "johngaynor/hive-factories" });
  fakeClaude(t, [asks]);
  const { checkout } = clonedRepo(t, { space: false });
  const space = inSpace(t, checkout, { file: "factory: hive:default\n" });
  startsNone(checkout, [`${space}/hive.yaml names the factory hive:default, but hive ships no factories.`, "\n  hive space factory acme --extend default\n"]);
  const { status, stderr } = hive(checkout, "space", "factory", "acme", "--extend", "default");
  assert.equal(status, 0, stderr);
  assert.equal(readRun(startsThrough(checkout, "A card", "the space acme's factory default"))!.from, ownDefault(space));
});

/** What hive says of what repo-factories has for the repo api, with what is wrong with it, and then `instead`, or nothing more. */
const unusableForApi = (why: string, instead?: string) => [
  `${SPACES}/acme/hive.yaml ${why}. It has to name the factory that the cards of the repo api go through, in lines such as:\n  repo-factories:\n    api: <factory>\n`,
  `\nThe space's own factories, in ${SPACES}/acme/factories: default, small${instead === undefined ? "" : `\n${instead}`}\n`,
];

/** Each row is what repo-factories has for the repo api that keeps its cards from starting, and what hive then says. The space's own factory small can't be used. */
const WRONG_FOR_API: [what: string, value: string, says: string[]][] = [
  ["a factory that the space doesn't have", "nosuch", unusableForApi("names the factory nosuch, which the space doesn't have", toExtend("nosuch", "api"))],
  ["a factory of hive's", "hive:docs", unusableForApi("names the factory hive:docs, but hive ships no factories", toExtend("docs", "api"))],
  ["a factory of hive's that the space has its own of", "hive:default", unusableForApi("names the factory hive:default, but hive ships no factories", "The space has a factory default of its own. To use it:\n  hive space factory acme space:default --repo api")],
  ["a prefix that hive doesn't know", "acme:small", unusableForApi("names the factory acme:small, but acme: is no prefix that hive knows. space:<name> names one of the space's own factories, and repo:<name> one that the repo holds")],
  ["a value that isn't text", "[default]", unusableForApi("names no factory")],
  ["a blank value", "' '", unusableForApi("names no factory")],
  ["no value", "", unusableForApi("names no factory")],
  [
    "one of the space's own that can't be used",
    "small",
    ["The factory small that the space names is the space's own, and hive uses none of another place in its stead.\n", `\n${SPACES}/acme/factories/small can't be used:\n- factory.yaml: `],
  ],
];

for (const [what, value, says] of WRONG_FOR_API) {
  test(`when repo-factories has ${what} for a repo, hive run says so there and makes nothing, and the other repo's card starts`, (t) => {
    const claude = fakeClaude(t, [asks]);
    const { space, own, api } = twoRepos(t, `factory: default\nrepo-factories:\n  api: ${value}\n`, ["default", "small"]);
    writeFileSync(path.join(space, "factories/small/factory.yaml"), "name: [small");
    startsNone(api, says);
    assert.deepEqual(claude.calls(), []);
    startsThrough(own, "A card", "the space acme's factory default");
  });
}

/** What hive says of the space acme when its repo-factories isn't a mapping. */
const NO_MAPPING = [`${SPACES}/acme/hive.yaml has a repo-factories that isn't a mapping. `, "\n  repo-factories:\n    <repo>: <factory>\n", `\nThe space's own factories, in ${SPACES}/acme/factories: `];

for (const [what, value] of [["text", "small"], ["a list", "[api]"]] as const) {
  test(`when repo-factories is ${what}, hive run says so in each repo of the space and makes nothing`, (t) => {
    const claude = fakeClaude(t, [asks]);
    const { own, api } = twoRepos(t, `factory: default\nrepo-factories: ${value}\n`);
    for (const checkout of [own, api]) startsNone(checkout, NO_MAPPING);
    assert.deepEqual(claude.calls(), []);
  });
}

/** Each row is what the space's hive.yaml says, given the name of the first repo's link, which is also linked as zz, beside a link gone to a folder that isn't there, and which of the space's own factories, default and docs, the cards of that repo and of api go through, or what hive says when none does. */
const BY_REPO: [what: string, file: (name: string) => string, own: string | RegExp, api: string | RegExp][] = [
  ["there is no factory, and api is named", () => "repo-factories: { api: docs }\n", /names no factory/, "docs"],
  ["the factory is one that nobody has, and api is named", () => "factory: nosuch\nrepo-factories: { api: docs }\n", /names the factory nosuch/, "docs"],
  ["repo-factories has no value", () => "factory: docs\nrepo-factories:\n", "docs", "docs"],
  ["repo-factories is an empty mapping", () => "factory: docs\nrepo-factories: {}\n", "docs", "docs"],
  ["a repo is named by its second link", () => "factory: default\nrepo-factories: { zz: docs }\n", "docs", "default"],
  ["a repo is named by both of its links, and the first by name counts", (name) => `factory: default\nrepo-factories: { zz: default, ${name}: docs }\n`, "docs", "default"],
  ["a link that leads to a folder that is gone is named", () => "factory: default\nrepo-factories: { gone: docs }\n", "default", "default"],
];

for (const [what, file, ...factories] of BY_REPO) {
  test(`each repo of a space has the factory that its hive.yaml names for it, when ${what}`, (t) => {
    const { space, own, name, api } = twoRepos(t, "", ["default", "docs"]);
    symlinkSync(own, path.join(space, "repos/zz"));
    symlinkSync(path.join(own, "gone"), path.join(space, "repos/gone"));
    writeFileSync(path.join(space, "hive.yaml"), file(name));
    for (const [i, checkout] of [own, api].entries()) {
      const factory = factories[i]!;
      if (typeof factory === "string") assert.equal(factoryOf(checkout), path.join(space, "factories", factory));
      else assert.throws(() => factoryOf(checkout), factory);
    }
  });
}

test("hive run from the folder of a space with one repo starts the card in that repo, as from its main folder", (t) => {
  const claude = fakeClaude(t, [asks]);
  const { checkout } = clonedRepo(t);
  const folder = path.join(`${checkout}-worktrees`, "a-card");
  const { status, stdout, stderr } = hive(ownSpaceFolder(checkout), "run", "A card");
  assert.equal(status, 0, stderr);
  assert.ok(stdout.startsWith(`The card runs in ${folder}, on the branch card/a-card, through the space ${path.basename(ownSpaceFolder(checkout))}'s factory default.\nRunning plan`), stdout);
  assert.ok(stdout.includes(`\n  cd "${folder}"\n`), stdout);
  assert.equal(git(folder, "branch", "--show-current"), "card/a-card");
  assert.deepEqual(claude.calls().map(({ cwd }) => cwd), [folder]);
  assert.equal(readRun(folder)!.from, ownDefault(ownSpaceFolder(checkout)));
});

for (const [runs, dot] of [[false, false], [true, false], [true, true]] as const) {
  test(`hive watching says the same from the folder of a space with one repo${dot ? ", whose link has a name that starts with a dot," : ""} as from its main folder, when ${runs ? "a" : "no"} watch runs`, (t) => {
    const { checkout, commitToOrigin } = clonedRepo(t);
    commitToOrigin("hive.yaml", "issues: LAB\n");
    if (dot) {
      const repos = path.join(ownSpaceFolder(checkout), "repos");
      renameSync(path.join(repos, path.basename(path.dirname(checkout))), path.join(repos, ".dotfiles"));
      writeFileSync(path.join(repos, ".DS_Store"), "");
    }
    if (runs) t.after(lockWatch(checkout)!);
    const said = (cwd: string) => {
      const { status, stdout, stderr } = hive(cwd, "watching");
      return { status, stdout, stderr };
    };
    const there = said(checkout);
    assert.equal(there.status, 0, there.stderr);
    assert.ok(there.stdout.includes(checkout), there.stdout);
    if (runs) assert.ok(there.stdout.includes(`that has the label Space/${path.basename(ownSpaceFolder(checkout))} and that nothing blocks`), there.stdout);
    assert.deepEqual(said(ownSpaceFolder(checkout)), there);
  });
}

/** Each row is a space that hive can't act on from its folder, how it comes to that, what hive then says, given the space's folder and its repo's main folder, the arguments of hive run, when it says so only with a factory, and whether hive watching, hive watch and hive log are for each repo there, as test/watch/watching-space.test.ts, test/watch/watch-space.test.ts and test/card/log-summary.test.ts show. Where hive run says so only with a factory, hive do says something else too, as test/routine/routine-agent.test.ts shows, and so do hive log --repo, as test/card/log-summary.test.ts shows, and hive answer, resume and stop, as test/cli.test.ts shows. */
const NO_ONE_REPO: [what: string, make: (t: TestContext, space: string, checkout: string) => void, says: (space: string, checkout: string) => string[], run?: string[], watches?: "each"][] = [
  [
    "two repos",
    (t, space) => symlinkSync(clonedRepo(t, { space: false }).checkout, path.join(space, "repos/api")),
    (space, checkout) => [
      `The space ${space} has more than one repo`,
      `\n  api → `,
      `\n  ${path.basename(path.dirname(checkout))} → ${checkout}\n`,
      "Run this from the main folder of the repo that you mean.",
    ],
    [FACTORY, "A card"],
    "each",
  ],
  [
    "one repo that is linked twice",
    (_, space, checkout) => symlinkSync(checkout, path.join(space, "repos/again")),
    (space, checkout) => [`The space ${space} has more than one repo`, `\n  again → ${checkout}\n`, `\n  ${path.basename(path.dirname(checkout))} → ${checkout}\n`],
  ],
  [
    "no links",
    (_, space) => rmSync(path.join(space, "repos"), { recursive: true }),
    (space) => [`The space ${space} has no repo`, `\n  hive space repo "${path.basename(space)}" "<repo's main folder>"`],
  ],
  [
    "an only link that leads nowhere",
    (_, space, checkout) => {
      const link = path.join(space, "repos", path.basename(path.dirname(checkout)));
      rmSync(link);
      symlinkSync(path.join(checkout, "gone"), link);
    },
    (space, checkout) => [
      `The space ${space} has no repo`,
      `\n  ${path.join(space, "repos", path.basename(path.dirname(checkout)))}\n`,
      `\n  hive space repo "${path.basename(space)}" "<repo's main folder>"`,
    ],
  ],
  [
    "a link that can't be followed, since it leads to itself",
    (_, space) => symlinkSync(path.join(space, "repos/again"), path.join(space, "repos/again")),
    () => ["hive can't read your spaces, so it can't tell which factory this repo's cards go through: ELOOP"],
  ],
];

for (const [what, make, says, run, watches] of NO_ONE_REPO) {
  const others = [...(run === undefined ? [["log", "--repo", "again"], ["do", "flaky-tests"], ["answer", "x"], ["resume"], ["stop"]] : []), ...(watches === "each" ? [] : [["watching"], ["watch"], ["log"]])];
  test(`from the folder of a space with ${what}, hive run${run === undefined ? ", also with --repo" : " with a factory"}${others.map((args) => `, and ${args.join(" ")}`).join("")}, say what to do and make nothing`, (t) => {
    const claude = fakeClaude(t, [asks]);
    const { checkout } = clonedRepo(t);
    const space = ownSpaceFolder(checkout);
    make(t, space, checkout);
    const runs = run === undefined ? [["run", "A card"], ["run", "--repo", "again", "A card"]] : [["run", ...run]];
    for (const args of [...runs, ...others]) {
      const { status, stdout, stderr } = hive(space, ...args);
      assert.equal(status, 1, `${args.join(" ")}: ${stderr}`);
      assert.equal(stdout, "");
      for (const part of says(space, checkout)) assert.ok(stderr.includes(part), `${part} is in ${stderr}`);
    }
    assert.equal(git(checkout, "branch", "--format=%(refname:short)"), "main");
    assert.ok(!existsSync(`${checkout}-worktrees`));
    assert.deepEqual(claude.calls(), []);
  });
}

/** Each row is a folder that a killed hive left among the spaces, and how many repos it links to, since hive says something else from the folder of a space with one, with several and with none. */
const LEFT: [name: string, count: 0 | 1 | 2][] = [
  [".acme.new-123", 1],
  [".acme.new-123", 2],
  [".acme.removing-123", 0],
];

for (const [name, count] of LEFT) {
  test(`the folder ${name} among the spaces, with ${count} repos, is no space's: hive says there that it is in no checkout, and its factory isn't called a space's`, async (t) => {
    const { checkout } = clonedRepo(t, { space: false });
    const left = inSpace(t, checkout, { name, factories: ["small"] });
    if (count === 0) rmSync(path.join(left, "repos"), { recursive: true });
    if (count === 2) linkSecondRepo(t, left, checkout);
    for (const args of [["run", "A card"], ["watching"], ["log"]]) {
      const { status, stdout, stderr } = hive(left, ...args);
      assert.deepEqual([status, stdout, stderr], [1, "", "Run this from a checkout of the card's repo. This folder isn't in one.\n"], args.join(" "));
    }
    assert.equal(reposToWatch(left), null);
    assert.equal(allReposOfSpace(left), null);
    const factory = path.join(left, "factories/small");
    assert.equal(whoseFactory(factory), `the factory in ${factory}`);
  });
}

/** Runs `hive factories`, with `--json` or without, from a folder that is no repo, and gives back what it said. */
const listed = (t: TestContext, ...args: string[]) => {
  const folder = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-nowhere-")));
  t.after(() => rmSync(folder, { recursive: true }));
  return hive(folder, "factories", ...args);
};

/** What `hive factories --json` says of each of the `names`, which are factories of the space in `space` that can be used, of which it uses the one called `used`, if any. */
const usable = (space: string, names: string[], used: string | null) =>
  names.map((name) => {
    const folder = path.join(space, "factories", name);
    return { name, whose: "space", folder, called: `the space ${path.basename(space)}'s factory ${name}`, used: name === used, graph: graphOf(readFactory(expanded(folder))) };
  });

for (const [what, factories, written] of LOOKUP) {
  test(`hive factories --json lists each space, its own factories and no other, and the one that it uses, when ${what.split(", and then")[0]}`, (t) => {
    const { checkout } = clonedRepo(t, { space: false });
    const space = inSpace(t, checkout, { file: `factory: ${written}\n`, factories });
    const name = written.slice(written.indexOf(":") + 1);
    const { status, stdout, stderr } = listed(t, "--json");
    assert.equal(status, 0, stderr);
    assert.deepEqual(JSON.parse(stdout), {
      spaces: [
        {
          name: "acme",
          folder: space,
          claudeMd: false,
          uses: { written, name, whose: "space", folder: path.join(space, "factories", name), called: `the space acme's factory ${name}` },
          factories: usable(space, factories, name),
        },
      ],
    });
  });
}

test("hive factories lists the same, with --json and without, from a checkout of hive that has no folder factories", (t) => {
  const { checkout } = clonedRepo(t, { space: false });
  const space = inSpace(t, checkout, { factories: ["default", "small"] });
  const own = clonedHive(t).checkout;
  rmSync(path.join(own, "factories"), { recursive: true });
  const from = (...args: string[]) => {
    const { status, stdout, stderr } = spawnSync(process.execPath, [path.join(own, "src/cli.ts"), "factories", ...args], { cwd: own, encoding: "utf8" });
    assert.equal(status, 0, stderr);
    return stdout;
  };
  const json = from("--json");
  assert.equal(json, listed(t, "--json").stdout);
  assert.deepEqual(JSON.parse(json).spaces.find(({ name }: { name: string }) => name === "acme").factories, usable(space, ["default", "small"], "default"));
  const text = from();
  assert.ok(text.includes(`acme, in ${space}\n  Uses the space acme's factory default\n  Has no CLAUDE.md\n  Its own factories:\n    default\n    small\n`), text);
  assert.doesNotMatch(text, /hive's factories/);
});

/** Each row is what the space's CLAUDE.md holds, or null for none, and whether its cards' steps are given it. */
const CLAUDE_MDS: [what: string, text: string | null, given: boolean][] = [
  ["a CLAUDE.md with text", "# acme\nThe api serves web.\n", true],
  ["a blank CLAUDE.md", "  \n\n", false],
  ["no CLAUDE.md", null, false],
];

for (const [what, text, given] of CLAUDE_MDS) {
  test(`hive factories --json says whether each space has a CLAUDE.md that its cards' steps are given, for a space with ${what}`, (t) => {
    const { checkout } = clonedRepo(t, { space: false });
    const space = inSpace(t, checkout);
    if (text !== null) writeFileSync(path.join(space, "CLAUDE.md"), text);
    const { status, stdout, stderr } = listed(t, "--json");
    assert.equal(status, 0, stderr);
    assert.equal(JSON.parse(stdout).spaces[0].claudeMd, given);
  });
}

/** What `hive factories --json` says that the space in `space` uses, when that is its own default. */
const usesDefault = (space: string) => ({ written: "default", name: "default", whose: "space", folder: ownDefault(space), called: `the space ${path.basename(space)}'s factory default` });

/** What hive factories says as unusable does, of the space acme with its one factory, default, where nothing comes after it, as in the text that hive run ends with a newline. */
const toldOf = (why: string, instead?: string) => unusable(why, "default", instead)().map((part) => part.trimEnd());

/** Each row is a way that a space can't be used, how it comes to that given the space's folder, which has the one factory default, what hive says of it, and whether hive can't tell then what the file names. */
const BROKEN: [what: string, make: (space: string) => void, says: string[], unsure?: true][] = [
  ["it has no hive.yaml", (space) => rmSync(path.join(space, "hive.yaml")), toldOf("isn't there")],
  ["its hive.yaml can't be read", (space) => chmodSync(path.join(space, "hive.yaml"), 0o000), ["hive can't read your spaces", "EACCES: permission denied"], true],
  ["its hive.yaml isn't YAML", (space) => writeFileSync(path.join(space, "hive.yaml"), "factory: [default"), toldOf("isn't YAML"), true],
  ["its hive.yaml names no factory", (space) => writeFileSync(path.join(space, "hive.yaml"), "issues: LAB\n"), toldOf("names no factory")],
  ["it doesn't have the factory", (space) => writeFileSync(path.join(space, "hive.yaml"), "factory: nosuch\n"), toldOf("names the factory nosuch, which the space doesn't have.", toExtend("nosuch"))],
  ["it names a factory of hive's", (space) => writeFileSync(path.join(space, "hive.yaml"), "factory: hive:docs\n"), toldOf("names the factory hive:docs, but hive ships no factories.", toExtend("docs"))],
  [
    "its factory has a prefix that hive doesn't know",
    (space) => writeFileSync(path.join(space, "hive.yaml"), "factory: acme:small\n"),
    toldOf("names the factory acme:small, but acme: is no prefix that hive knows."),
  ],
  ["its repo-factories isn't a mapping", (space) => writeFileSync(path.join(space, "hive.yaml"), "factory: default\nrepo-factories: small\n"), NO_MAPPING, true],
  [
    "its own factory that it names can't be used",
    (space) => writeFileSync(path.join(ownDefault(space), "factory.yaml"), "name: [default"),
    ["The factory default that the space names is the space's own, and hive uses none of another place in its stead.\n", `\n${SPACES}/acme/factories/default can't be used:\n- factory.yaml: `],
  ],
  [
    "its own factory that it names has x-pulls, which only a routine has",
    (space) => swap(ownDefault(space), "factory.yaml", "repositories: []", "repositories: []\nx-pulls: 3"),
    [`\n${SPACES}/acme/factories/default can't be used:\n- factory.yaml: it has x-pulls, and only a routine has that key`],
  ],
];

for (const [what, make, says, unsure] of BROKEN) {
  test(`hive factories says what is wrong with a space when ${what}, lists the others, and exits with 0`, (t) => {
    const { checkout } = clonedRepo(t, { space: false });
    const space = inSpace(t, checkout, { factories: ["default"] });
    const good = inSpace(t, checkout, { name: "good", factories: ["default"] });
    const shown = usable(space, ["default"], null);
    make(space);
    const { status, stdout, stderr } = listed(t, "--json");
    assert.equal(status, 0, stderr);
    const [acme, healthy] = JSON.parse(stdout).spaces;
    assert.equal(acme.name, "acme");
    for (const part of says) assert.ok(acme.problem.includes(part), `${part} is in ${acme.problem}`);
    assert.equal(acme.unsure, unsure);
    if (what.startsWith("its own factory")) {
      assert.deepEqual(acme.uses, usesDefault(space));
      const [own, ...others] = acme.factories;
      assert.equal(own.used, true);
      assert.equal(own.graph, undefined);
      assert.ok(own.problems.length > 0 && own.problems[0].startsWith("factory.yaml: "), JSON.stringify(own.problems));
      assert.deepEqual(others, []);
    } else {
      assert.equal(acme.uses, undefined);
      assert.deepEqual(acme.factories, shown);
    }
    assert.deepEqual(healthy, { name: "good", folder: good, claudeMd: false, uses: usesDefault(good), factories: usable(good, ["default"], "default") });
    const text = listed(t);
    assert.equal(text.status, 0, text.stderr);
    for (const part of [`acme, in ${space}\n`, `good, in ${good}\n  Uses the space good's factory default\n  Has no CLAUDE.md\n`]) assert.ok(text.stdout.includes(part), `${part} is in ${text.stdout}`);
    const lines = text.stdout.split("\n").map((line) => line.trimStart());
    for (const line of says.join("\n").split("\n").filter((line) => line.startsWith("  hive space "))) assert.ok(lines.includes(line.trimStart()), `${line} is in ${text.stdout}`);
  });
}

/** What `hive factories --json` says that one of the space acme's repos uses, when that is the space's own docs, or its own small. */
const OWN_DOCS = { written: "docs", name: "docs", whose: "space", folder: `${SPACES}/acme/factories/docs`, called: "the space acme's factory docs" };
const OWN_SMALL = { written: "space:small", name: "small", whose: "space", folder: `${SPACES}/acme/factories/small`, called: "the space acme's factory small" };

/** What `hive factories` says of the repo that the factory of writeOwnDefault imports, up to git's own reason, since the tests have git reach no other computer. */
const cantAsk = `acme/parts at ${PARTS_COMMIT}. GitHub couldn't be asked for the newest commit of acme/parts: `;

test("hive factories says which of a space's repos has a factory of its own, and which name there is no repo of the space, with --json and without", (t) => {
  const { space } = twoRepos(t, "factory: default\nrepo-factories: { api: space:small, wbe: space:small }\n", ["small"]);
  writeOwnDefault(space);
  const text = listed(t);
  assert.equal(text.status, 0, text.stderr);
  const says = [
    `acme, in ${space}`,
    "  Uses the space acme's factory default",
    "  Its repo api uses the space acme's factory small",
    "  Its hive.yaml names a factory for the repo wbe, which the space doesn't have",
    "  Has no CLAUDE.md",
    "  Its own factories:",
    "    default",
    "    small",
    "  Shared repos that its factories import:",
    `    ${cantAsk}`,
  ];
  const all = says.join("\n");
  assert.equal(text.stdout.slice(0, all.length), all); // What follows is git's own reason.
  const json = listed(t, "--json");
  assert.equal(json.status, 0, json.stderr);
  assert.deepEqual(JSON.parse(json.stdout), {
    spaces: [
      {
        name: "acme",
        folder: space,
        claudeMd: false,
        uses: usesDefault(space),
        repos: [
          { name: "api", uses: OWN_SMALL },
          { name: "wbe", problem: "Its hive.yaml names a factory for the repo wbe, which the space doesn't have" },
        ],
        shared: [{ factory: ownDefault(space), repo: "acme/parts", commit: PARTS_COMMIT }],
        factories: usable(space, ["default", "small"], "default"),
      },
    ],
  });
});

/** `text` as `hive factories` puts it below the line that it belongs to. */
const below = (text: string) => text.replace(/^/gm, "    ");

/** What a row of WRONG_BY_REPO is given: the name of the first repo's link and its main folder, the folder that the link web leads to, or "" when there is none, and why no card starts in the repo api, as factoryOf throws it, or "" when one does. */
type Wrong = { name: string; own: string; web: string; why: string };

/** What hive says of the name web when its link leads to a folder of the first repo that isn't its main folder. */
const notMain = ({ own, web }: Wrong) => `Its hive.yaml names a factory for the repo web, but its link leads to ${web}, and not to the repo's main folder, which is ${own}. So no card goes by what is named there`;

/** Each row is what the hive.yaml of the space acme says, what else is in its repos/, whose maker may give back a function that undoes it, the `repos` that hive factories --json then gives, and what it says for a person of the space's factory and its repos, and of the space's cards after that, if anything. The space has the repo api, and its own factory small can't be used. */
const WRONG_BY_REPO: [what: string, file: (name: string) => string, link: (t: TestContext, repos: string, own: string) => (() => void) | void, repos: (given: Wrong) => object[], says: (given: Wrong) => string, starts?: string][] = [
  [
    "a repo's factory is one that nobody has",
    () => "factory: default\nrepo-factories: { api: nosuch }\n",
    () => {},
    ({ why }) => [{ name: "api", problem: why }],
    ({ why }) => `  Uses the space acme's factory default\n  No card of its repo api starts:\n${below(why)}\n`,
  ],
  [
    "a repo's factory is the space's own and can't be used",
    () => "factory: default\nrepo-factories: { api: space:small }\n",
    () => {},
    ({ why }) => [{ name: "api", uses: OWN_SMALL, problem: why }],
    ({ why }) => `  Uses the space acme's factory default\n  Its repo api uses the space acme's factory small\n  No card of its repo api starts:\n${below(why)}\n`,
  ],
  [
    "it names no factory for itself, and a good one for a repo",
    () => "repo-factories: { api: docs }\n",
    () => {},
    () => [{ name: "api", uses: OWN_DOCS }],
    () => "  Its repo api uses the space acme's factory docs\n",
    "  No card of its other repos starts:\n",
  ],
  [
    "its factory is one that nobody has, and a repo has a good one",
    () => "factory: nosuch\nrepo-factories: { api: docs }\n",
    () => {},
    () => [{ name: "api", uses: OWN_DOCS }],
    () => "  Its repo api uses the space acme's factory docs\n",
    "  No card of its other repos starts:\n",
  ],
  [
    "its factory and a repo's are ones that nobody has",
    () => "factory: nosuch\nrepo-factories: { api: nosuch }\n",
    () => {},
    ({ why }) => [{ name: "api", problem: why }],
    ({ why }) => `  No card of its repo api starts:\n${below(why)}\n`,
    "  No card of it starts:\n",
  ],
  [
    "its factory is one that nobody has, and a repo's is the space's own and can't be used",
    () => "factory: nosuch\nrepo-factories: { api: space:small }\n",
    () => {},
    ({ why }) => [{ name: "api", uses: OWN_SMALL, problem: why }],
    ({ why }) => `  Its repo api uses the space acme's factory small\n  No card of its repo api starts:\n${below(why)}\n`,
    "  No card of it starts:\n",
  ],
  [
    "its factory is one that nobody has, and a name that is no repo comes before a repo with a good one",
    () => "factory: nosuch\nrepo-factories: { wbe: docs, api: docs }\n",
    () => {},
    () => [{ name: "wbe", problem: "Its hive.yaml names a factory for the repo wbe, which the space doesn't have" }, { name: "api", uses: OWN_DOCS }],
    () => "  Its hive.yaml names a factory for the repo wbe, which the space doesn't have\n  Its repo api uses the space acme's factory docs\n",
    "  No card of its other repos starts:\n",
  ],
  [
    "a path to a repo is named",
    () => "factory: default\nrepo-factories: { ../repos/api: docs }\n",
    () => {},
    () => [{ name: "../repos/api", problem: "Its hive.yaml names a factory for the repo ../repos/api, which the space doesn't have" }],
    () => "  Uses the space acme's factory default\n  Its hive.yaml names a factory for the repo ../repos/api, which the space doesn't have\n",
  ],
  [
    "a link to a folder in no checkout is named",
    () => "factory: default\nrepo-factories: { web: docs }\n",
    (_, repos, own) => symlinkSync(path.dirname(own), path.join(repos, "web")),
    () => [{ name: "web", problem: "Its hive.yaml names a factory for the repo web, which the space doesn't have" }],
    () => "  Uses the space acme's factory default\n  Its hive.yaml names a factory for the repo web, which the space doesn't have\n",
  ],
  [
    "a link to a card's worktree is named",
    () => "factory: default\nrepo-factories: { web: docs }\n",
    (_, repos, own) => symlinkSync(makeWorktree(own, "A card").folder, path.join(repos, "web")),
    (given) => [{ name: "web", problem: notMain(given) }],
    (given) => `  Uses the space acme's factory default\n  ${notMain(given)}\n`,
  ],
  [
    "its factory is one that nobody has, and a link to a folder inside a checkout is named",
    () => "factory: nosuch\nrepo-factories: { web: docs }\n",
    (_, repos, own) => {
      mkdirSync(path.join(own, "inside"));
      symlinkSync(path.join(own, "inside"), path.join(repos, "web"));
    },
    (given) => [{ name: "web", problem: notMain(given) }],
    (given) => `  ${notMain(given)}\n`,
    "  No card of it starts:\n",
  ],
  [
    "a repo that git refuses, as for its owner, is named",
    () => "factory: default\nrepo-factories: { web: docs }\n",
    (t, repos) => {
      const { checkout } = clonedRepo(t, { space: false });
      symlinkSync(checkout, path.join(repos, "web"));
      commands(t, { git: `if [ "$(pwd -P)" = "${checkout}" ]; then echo 'fatal: detected dubious ownership' >&2; exit 128; fi\nPATH="${process.env.PATH}" exec git "$@"` });
    },
    () => [{ name: "web", problem: "hive can't open this repo: fatal: detected dubious ownership", unsure: true }],
    () => "  Uses the space acme's factory default\n  No card of its repo web starts:\n    hive can't open this repo: fatal: detected dubious ownership\n",
  ],
  [
    "a repo whose main folder can't be opened is named",
    () => "factory: default\nrepo-factories: { web: docs }\n",
    (t, repos) => {
      const { checkout } = clonedRepo(t, { space: false });
      symlinkSync(checkout, path.join(repos, "web"));
      chmodSync(checkout, 0o000);
      return () => chmodSync(checkout, 0o755);
    },
    ({ web }) => [{ name: "web", problem: `hive can't open this repo: EACCES: permission denied, lstat '${web}/.git'`, unsure: true }],
    ({ web }) => `  Uses the space acme's factory default\n  No card of its repo web starts:\n    hive can't open this repo: EACCES: permission denied, lstat '${web}/.git'\n`,
  ],
  [
    "a repo inside another, whose git folder is damaged, is named", // Git passes over that git folder and finds the outer repo.
    () => "factory: default\nrepo-factories: { web: docs }\n",
    (_, repos, own) => {
      mkdirSync(path.join(own, "inner/.git"), { recursive: true });
      symlinkSync(path.join(own, "inner"), path.join(repos, "web"));
    },
    ({ web }) => [{ name: "web", problem: `hive can't open this repo: fatal: not a gitdir '${web}/.git'`, unsure: true }],
    ({ web }) => `  Uses the space acme's factory default\n  No card of its repo web starts:\n    hive can't open this repo: fatal: not a gitdir '${web}/.git'\n`,
  ],
  [
    "a repo inside another, whose .git is a link that leads nowhere, is named",
    () => "factory: default\nrepo-factories: { web: docs }\n",
    (_, repos, own) => {
      mkdirSync(path.join(own, "inner"));
      symlinkSync(path.join(own, "gone"), path.join(own, "inner/.git"));
      symlinkSync(path.join(own, "inner"), path.join(repos, "web"));
    },
    ({ web }) => [{ name: "web", problem: `hive can't open this repo: fatal: not a gitdir '${web}/.git'`, unsure: true }],
    ({ web }) => `  Uses the space acme's factory default\n  No card of its repo web starts:\n    hive can't open this repo: fatal: not a gitdir '${web}/.git'\n`,
  ],
  [
    "a link whose folder is gone is named",
    () => "factory: default\nrepo-factories: { web: docs }\n",
    (_, repos, own) => symlinkSync(path.join(own, "gone"), path.join(repos, "web")),
    () => [{ name: "web", problem: "Its hive.yaml names a factory for the repo web, which the space doesn't have" }],
    () => "  Uses the space acme's factory default\n  Its hive.yaml names a factory for the repo web, which the space doesn't have\n",
  ],
  [
    "a link to a worktree whose .git was replaced is named, which is a repo that it has",
    () => "factory: default\nrepo-factories: { web: docs }\n",
    (t, repos) => symlinkSync(replacedWorktree(t), path.join(repos, "web")),
    () => [{ name: "web", uses: OWN_DOCS }],
    () => "  Uses the space acme's factory default\n  Its repo web uses the space acme's factory docs\n",
  ],
  [
    "a link that leads to itself is named", // It is the first by name, so hive meets it as it looks for the space of api, and says the same there.
    () => "factory: default\nrepo-factories: { '0': docs }\n",
    (_, repos) => symlinkSync(path.join(repos, "0"), path.join(repos, "0")),
    ({ why }) => [{ name: "0", problem: why, unsure: true }],
    ({ why }) => `  Uses the space acme's factory default\n  No card of its repo 0 starts:\n${below(why)}\n`,
  ],
  [
    "a repo is named by both of its links, and the first by name counts",
    (name) => `factory: default\nrepo-factories: { zz: default, ${name}: docs }\n`,
    (_, repos, own) => symlinkSync(own, path.join(repos, "zz")),
    ({ name }) => [{ name: "zz", uses: OWN_DOCS }, { name, uses: OWN_DOCS }],
    ({ name }) => `  Uses the space acme's factory default\n  Its repo zz uses the space acme's factory docs\n  Its repo ${name} uses the space acme's factory docs\n`,
  ],
];

for (const [what, file, link, repos, says, starts] of WRONG_BY_REPO) {
  test(`hive factories says what is so of a space's repos when ${what}, lists the others, and exits with 0`, (t) => {
    const { space, own, name, api } = twoRepos(t, "", ["default", "docs", "small"]);
    writeFileSync(path.join(space, "hive.yaml"), file(name));
    writeFileSync(path.join(space, "factories/small/factory.yaml"), "name: [small");
    const undo = link(t, path.join(space, "repos"), own);
    const good = inSpace(t, own, { name: "good", factories: ["default"] });
    const web = path.join(space, "repos/web");
    const given = { name, own, web: existsSync(web) ? realpathSync(web) : "", why: "" };
    let json: ReturnType<typeof listed>;
    let text: ReturnType<typeof listed>;
    try {
      try {
        factoryOf(api);
      } catch (error) {
        assert.ok(error instanceof HiveError, String(error));
        given.why = error.message;
      }
      json = listed(t, "--json");
      text = listed(t);
    } finally {
      undo?.(); // So that the repo can be cleared away.
    }

    assert.equal(json.status, 0, json.stderr);
    const [acme, healthy] = JSON.parse(json.stdout).spaces;
    assert.deepEqual(acme.repos, repos(given));
    assert.deepEqual(acme.uses, starts === undefined ? usesDefault(space) : undefined);
    assert.equal(acme.problem === undefined, starts === undefined);
    assert.equal(acme.unsure, undefined, "what its hive.yaml names is known");
    assert.deepEqual(acme.factories.slice(0, -1), usable(space, ["default", "docs"], starts === undefined ? "default" : null));
    assert.deepEqual(healthy, { name: "good", folder: good, claudeMd: false, uses: usesDefault(good), factories: usable(good, ["default"], "default") });

    assert.equal(text.status, 0, text.stderr);
    const start = `acme, in ${space}\n${says(given)}  Has no CLAUDE.md\n${starts === undefined ? "" : `${starts}${below(acme.problem)}\n`}  Its own factories:\n`;
    assert.equal(text.stdout.slice(0, start.length), start);
    assert.ok(text.stdout.includes(`\n\ngood, in ${good}\n  Uses the space good's factory default\n  Has no CLAUDE.md\n`), text.stdout);
  });
}

/** Has git fail in `checkout` when its arguments have `args` among them. */
function gitFails(t: TestContext, checkout: string, args: string): void {
  commands(t, { git: `case "$(pwd -P) $*" in "${checkout} "*"${args}"*) echo 'fatal: It is broken.' >&2; exit 128 ;; esac\nPATH="${process.env.PATH}" exec git "$@"` });
}

/** Each row is what the hive.yaml of the space acme says, the repo that its own factory small is for, what else is done to its repos/ given the main folders of web and api, which may give back what the reason then calls web in place of acme/web, what hive factories says of the space's factory and those of its repos, which links it says small isn't for, and, when the space has a problem, how it says that no card starts, and the repos that it gives the reasons for or, as text, how the problem goes on after the space's folder. The space has the repos api and web, which are acme/api and acme/web on GitHub. */
const NOT_FOR: [what: string, file: string, isFor: string, make: (t: TestContext, repos: string, web: string, api: string) => string | void, uses: string, notFor: string[], none?: [starts: string, repos: string[] | string]][] = [
  ["the factory of one repo is for the other", "factory: default\nrepo-factories: { web: space:small }\n", "api", () => {}, "  Uses the space acme's factory default\n  Its repo web uses the space acme's factory small\n", ["web"]],
  ["its factory is for neither repo", "factory: small\n", "app", () => {}, "  Uses the space acme's factory small\n", [], ["No card of it starts:", ["api", "web"]]],
  ["its factory isn't for its repos, and one has a good one", "factory: small\nrepo-factories: { web: docs }\n", "app", () => {}, "  Uses the space acme's factory small\n  Its repo web uses the space acme's factory docs\n", [], ["No card of its other repos starts:", ["api"]]],
  ["its factory isn't for its repos, and one names the same", "factory: small\nrepo-factories: { web: space:small }\n", "app", () => {}, "  Uses the space acme's factory small\n  Its repo web uses the space acme's factory small\n", ["web"], ["No card of it starts:", ["api"]]],
  [
    "its factory is for one of its two repos, beside a link to itself and one to a card's worktree",
    "factory: small\n",
    "api",
    (_, repos, web) => {
      symlinkSync(path.join(repos, "loop"), path.join(repos, "loop"));
      symlinkSync(makeWorktree(web, "A card").folder, path.join(repos, "tree"));
    },
    "  Uses the space acme's factory small\n",
    ["web"],
  ],
  ["the repo that its factory isn't for has a good one by its second link", "factory: small\nrepo-factories: { zz: docs }\n", "api", (_, repos, web) => symlinkSync(web, path.join(repos, "zz")), "  Uses the space acme's factory small\n  Its repo zz uses the space acme's factory docs\n", []],
  ["its factory isn't for a repo that is linked twice", "factory: small\n", "api", (_, repos, web) => symlinkSync(web, path.join(repos, "zz")), "  Uses the space acme's factory small\n", ["web", "zz"]],
  ["its factory is for neither repo, and one is linked twice", "factory: small\n", "app", (_, repos, web) => symlinkSync(web, path.join(repos, "zz")), "  Uses the space acme's factory small\n", [], ["No card of it starts:", ["api", "web"]]],
  [
    "the repo that its factory isn't for has no remote on GitHub",
    "factory: small\n",
    "api",
    (_, _repos, web) => {
      git(web, "remote", "remove", "upstream");
      return `the repo in ${web}, which has no remote on GitHub`;
    },
    "  Uses the space acme's factory small\n",
    ["web"],
  ],
  [
    "its factory is one that it doesn't have, and that of one repo is for the other",
    "factory: nosuch\nrepo-factories: { web: space:small }\n",
    "api",
    () => {},
    "  Its repo web uses the space acme's factory small\n",
    ["web"],
    ["No card of it starts:", "/hive.yaml names the factory nosuch, which the space doesn't have."],
  ],
  ["the remotes of the repo that its factory isn't for can't be read", "factory: small\n", "api", (t, _, web) => gitFails(t, web, "remote --verbose"), "  Uses the space acme's factory small\n", []],
  // The repo that its factory is for can't be told in these, so hive doesn't say that it is for none.
  ["the remotes of the repo that its factory is for can't be read", "factory: small\n", "api", (t, _repos, _web, api) => gitFails(t, api, "remote --verbose"), "  Uses the space acme's factory small\n", ["web"]],
  ["git can't list the worktrees of the repo that its factory is for", "factory: small\n", "api", (t, _repos, _web, api) => gitFails(t, api, "worktree list"), "  Uses the space acme's factory small\n", ["web"]],
  ["git can't open the repo that its factory is for", "factory: small\n", "api", (_t, _repos, _web, api) => rmSync(path.join(api, ".git/HEAD")), "  Uses the space acme's factory small\n", ["web"]],
  [
    "the folder of the repo that its factory is for can't be entered",
    "factory: small\n",
    "api",
    (t, repos, _web, api) => {
      const closed = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-"))); // One of its own, since what removes api runs before a t.after here could open it again.
      cpSync(api, closed, { recursive: true });
      chmodSync(closed, 0o000);
      t.after(() => {
        chmodSync(closed, 0o755);
        rmSync(closed, { recursive: true });
      });
      rmSync(path.join(repos, "api"));
      symlinkSync(closed, path.join(repos, "api"));
    },
    "  Uses the space acme's factory small\n",
    ["web"],
  ],
  [
    "the link to the repo that its factory is for leads nowhere",
    "factory: small\n",
    "api",
    (_, repos, _web, api) => {
      rmSync(path.join(repos, "api"));
      symlinkSync(path.join(api, "gone"), path.join(repos, "api"));
    },
    "  Uses the space acme's factory small\n",
    ["web"],
  ],
  [
    "the link to the repo that its factory is for leads to itself",
    "factory: small\n",
    "api",
    (_, repos) => {
      rmSync(path.join(repos, "api"));
      symlinkSync(path.join(repos, "api"), path.join(repos, "api"));
    },
    "  Uses the space acme's factory small\n",
    ["web"],
  ],
  [
    "the repo that its factory is for is inside another, and its git folder is damaged", // Git passes over that git folder and finds the outer repo.
    "factory: small\n",
    "api",
    (_, repos, web) => {
      rmSync(path.join(repos, "api"));
      mkdirSync(path.join(web, "inner/.git"), { recursive: true });
      symlinkSync(path.join(web, "inner"), path.join(repos, "api"));
    },
    "  Uses the space acme's factory small\n",
    ["web"],
  ],
  [
    "the repo that its factory is for is inside another, and its .git is a link that leads nowhere",
    "factory: small\n",
    "api",
    (_, repos, web) => {
      rmSync(path.join(repos, "api"));
      mkdirSync(path.join(web, "inner"));
      symlinkSync(path.join(web, "gone"), path.join(web, "inner/.git"));
      symlinkSync(path.join(web, "inner"), path.join(repos, "api"));
    },
    "  Uses the space acme's factory small\n",
    ["web"],
  ],
  [
    "the repo that its factory is for is where a card's worktree was", // hive's note of the worktree is still there, so it runs no git in the repo.
    "factory: small\n",
    "api",
    (_, repos, web, api) => {
      const { folder } = makeWorktree(web, "A card");
      rmSync(folder, { recursive: true });
      cpSync(api, folder, { recursive: true });
      rmSync(path.join(repos, "api"));
      symlinkSync(folder, path.join(repos, "api"));
    },
    "  Uses the space acme's factory small\n",
    ["web"],
  ],
  [
    "the repo that its factory is for is inside a worktree whose .git was replaced",
    "factory: small\n",
    "api",
    (t, repos, _web, api) => {
      const inner = path.join(replacedWorktree(t), "inner");
      cpSync(api, inner, { recursive: true });
      rmSync(path.join(repos, "api"));
      symlinkSync(inner, path.join(repos, "api"));
    },
    "  Uses the space acme's factory small\n",
    ["web"],
  ],
  ...(
    [
      ["where a card's worktree was, and its .git is a link to its git folder", (_, web) => makeWorktree(web, "A card").folder, "link"],
      ["inside a worktree whose .git was replaced, and its .git is a link to its git folder", (t) => path.join(replacedWorktree(t), "inner"), "link"],
      ["inside a worktree whose .git was replaced, and its .git is a file that names its git folder", (t) => path.join(replacedWorktree(t), "inner"), "file"],
    ] as [where: string, place: (t: TestContext, web: string) => string, dotGit: "link" | "file"][]
  ).map(([where, place, dotGit]): (typeof NOT_FOR)[number] => [
    `the repo that its factory is for is ${where}`,
    "factory: small\n",
    "api",
    (t, repos, web, api) => {
      const folder = place(t, web);
      rmSync(folder, { recursive: true, force: true });
      mkdirSync(folder);
      const [own, gitDir] = [path.join(folder, ".git"), path.join(api, ".git")];
      if (dotGit === "link") symlinkSync(gitDir, own);
      else writeFileSync(own, `gitdir: ${gitDir}\n`);
      rmSync(path.join(repos, "api"));
      symlinkSync(folder, path.join(repos, "api"));
    },
    "  Uses the space acme's factory small\n",
    ["web"],
  ]),
  // No card goes by the other links in these, so they don't keep hive from saying that its factory is for none.
  ...(
    [
      [
        "a worktree that hive didn't make, inside one whose .git was replaced",
        (t, repos, web) => {
          const inner = path.join(replacedWorktree(t), "inner");
          git(web, "worktree", "add", "--quiet", "--detach", inner);
          symlinkSync(inner, path.join(repos, "tree"));
        },
      ],
      ["a card's worktree whose .git is gone", (t, repos) => linkLost(t, path.join(repos, "tree"))],
      [
        "a worktree that git can't open",
        (t, repos, web) => {
          const { folder } = makeWorktree(web, "A card");
          symlinkSync(folder, path.join(repos, "tree"));
          gitFails(t, folder, "rev-parse --show-toplevel");
        },
      ],
      [
        "a worktree in which git can't list the worktrees",
        (t, repos, web) => {
          const { folder } = makeWorktree(web, "A card");
          symlinkSync(folder, path.join(repos, "tree"));
          gitFails(t, folder, "worktree list");
        },
      ],
      [
        "a folder inside a checkout in which git can't list the worktrees",
        (t, repos, web) => {
          const inside = path.join(web, "inside");
          mkdirSync(inside);
          symlinkSync(inside, path.join(repos, "inside"));
          gitFails(t, inside, "worktree list");
        },
      ],
    ] as [to: string, make: (typeof NOT_FOR)[number][3]][]
  ).map(([to, make]): (typeof NOT_FOR)[number] => [
    `its factory is for neither repo, beside a link to ${to}`,
    "factory: small\n",
    "app",
    make,
    "  Uses the space acme's factory small\n",
    [],
    ["No card of it starts:", ["api", "web"]],
  ]),
  [
    "its factory is for neither repo, beside a link to a card's worktree and one to a folder inside a checkout",
    "factory: small\n",
    "app",
    (_, repos, web) => {
      symlinkSync(makeWorktree(web, "A card").folder, path.join(repos, "tree"));
      mkdirSync(path.join(web, "inside"));
      symlinkSync(path.join(web, "inside"), path.join(repos, "inside"));
    },
    "  Uses the space acme's factory small\n",
    [],
    ["No card of it starts:", ["api", "web"]],
  ],
  [
    "its factory is for neither repo, beside a link to a folder in no checkout and a stray file",
    "factory: small\n",
    "app",
    (_, repos, web) => {
      symlinkSync(path.dirname(web), path.join(repos, "notes"));
      writeFileSync(path.join(repos, "todo.txt"), "");
    },
    "  Uses the space acme's factory small\n",
    [],
    ["No card of it starts:", ["api", "web"]],
  ],
  [
    "its factory is for neither repo, beside a link to a worktree whose .git was replaced and one to a folder inside it",
    "factory: small\n",
    "app",
    (t, repos) => {
      const tree = replacedWorktree(t);
      symlinkSync(tree, path.join(repos, "tree"));
      mkdirSync(path.join(tree, "inside"));
      symlinkSync(path.join(tree, "inside"), path.join(repos, "inside"));
    },
    "  Uses the space acme's factory small\n",
    [],
    ["No card of it starts:", ["api", "web"]],
  ],
  [
    "its factory is for neither repo, beside a link that leads nowhere and has a factory of its own",
    "factory: small\nrepo-factories: { gone: docs }\n",
    "app",
    (_, repos, web) => symlinkSync(path.join(web, "gone"), path.join(repos, "gone")),
    "  Uses the space acme's factory small\n  Its hive.yaml names a factory for the repo gone, which the space doesn't have\n",
    [],
    ["No card of it starts:", ["api", "web"]],
  ],
  [
    "its factory isn't for one repo, and the remotes of the other, which names the same, can't be read",
    "factory: small\nrepo-factories: { web: space:small }\n",
    "app",
    (t, _, web) => gitFails(t, web, "remote --verbose"),
    "  Uses the space acme's factory small\n  Its repo web uses the space acme's factory small\n",
    [],
    ["No card of its other repos starts:", ["api"]],
  ],
  [
    "its factory is for neither repo, and git can't open one that has a factory of its own",
    "factory: small\nrepo-factories: { web: docs }\n",
    "app",
    (t, _, web) => gitFails(t, web, "rev-parse --show-toplevel"),
    "  Uses the space acme's factory small\n  No card of its repo web starts:\n    hive can't open this repo: fatal: It is broken.\n",
    [],
    ["No card of it starts:", ["api"]],
  ],
  [
    "its factory is for some repo, and its repos/ can't be read",
    "factory: small\n",
    "api",
    (_, repos) => {
      rmSync(repos, { recursive: true });
      symlinkSync(repos, repos);
    },
    "  Uses the space acme's factory small\n",
    [],
  ],
];

for (const [what, file, isFor, make, uses, notFor, none] of NOT_FOR) {
  test(`hive factories says which repos of a space start no card since a factory isn't for them, with --json and without, when ${what}`, (t) => {
    const { space, own: web, name, api } = twoRepos(t, file, ["default", "docs", "small"]);
    const repos = path.join(space, "repos");
    renameSync(path.join(repos, name), path.join(repos, "web"));
    for (const [repo, checkout] of [["api", api], ["web", web]] as const) git(checkout, "remote", "add", "upstream", `https://github.com/acme/${repo}.git`);
    const small = path.join(space, "factories/small");
    swap(small, "factory.yaml", "repositories: []", `repositories: [{ owner: acme, name: ${isFor} }]`);
    const called = make(t, repos, web, api) ?? "acme/web";
    const why = (repo: string) => `${small} is for acme/${isFor}, not for ${repo}`;
    const reasons = notFor.map((name) => ({ name, why: why(called) })); // Each of those links leads to web.

    const json = listed(t, "--json");
    assert.equal(json.status, 0, json.stderr);
    const [acme] = JSON.parse(json.stdout).spaces;
    assert.deepEqual(acme.notFor, reasons.length === 0 ? undefined : reasons);
    const { problem } = acme;
    if (typeof none?.[1] === "string") assert.ok(problem.startsWith(`${space}${none[1]}`), problem);
    else assert.equal(problem, none?.[1].map((repo) => why(`acme/${repo}`)).join("\n"));

    const text = listed(t);
    assert.equal(text.status, 0, text.stderr);
    const lines = reasons.map(({ name, why }) => `  No card of its repo ${name} starts:\n${below(why)}\n`).join("");
    const start = `acme, in ${space}\n${uses}${lines}  Has no CLAUDE.md\n${none === undefined ? "" : `  ${none[0]}\n${below(problem)}\n`}  Its own factories:\n`;
    assert.equal(text.stdout.slice(0, start.length), start);
  });
}

test("hive factories --json gives a factory that imports its graph, and one whose commit can't be fetched its problems, with the other spaces still listed", (t) => {
  const { sha } = sharedDefault(t, () => {}, { ownHome: false });
  const { checkout } = clonedRepo(t, { space: false });
  const space = inSpace(t, checkout, { file: "factory: gone\n" });
  const healthy = inSpace(t, checkout, { name: "good", factories: ["default"] });
  const own = strict(path.join(space, "factories/small"), sha);
  const none = "131a6e04ef01c287967a0470a55a9cf48b05b907";
  strict(path.join(space, "factories/gone"), none);
  const { status, stdout, stderr } = listed(t, "--json");
  assert.equal(status, 0, stderr);
  const [acme, good] = JSON.parse(stdout).spaces;
  const [gone, small, ...others] = acme.factories;
  assert.deepEqual(small, { name: "small", whose: "space", folder: own, called: "the space acme's factory small", used: false, graph: { ...graphOf(readFactory(FACTORY)), name: "Strict" } });
  assert.equal(gone.graph, undefined);
  assert.equal(gone.problems.length, 1);
  const why = `imports/base.yaml: git couldn't fetch ${none} of acme/parts: `;
  assert.ok(gone.problems[0].startsWith(why), gone.problems[0]);
  assert.ok(acme.problem.endsWith(`${space}/factories/gone can't be used:\n- ${gone.problems[0]}`), acme.problem); // The two are of one fetch, since what git says can differ from one to the next.
  assert.deepEqual(others, []);
  assert.deepEqual(good.factories, usable(healthy, ["default"], "default"));
});

test("hive factories says for a person which factory each space uses, which it has, and what is wrong with any", (t) => {
  const { checkout } = clonedRepo(t, { space: false });
  const space = inSpace(t, checkout, { factories: ["default", "small"] });
  const broken = inSpace(t, checkout, { name: "broken", factories: ["small"] });
  writeFileSync(path.join(broken, "factories/small/factory.yaml"), "name: [small");
  writeFileSync(path.join(space, "CLAUDE.md"), "The api serves web.\n");
  const { status, stdout, stderr } = listed(t);
  assert.equal(status, 0, stderr);
  for (const part of [
    `\n  Shared repos that its factories import:\n    ${cantAsk}`, // Only broken uses a factory that imports.
    `acme, in ${space}\n  Uses the space acme's factory default\n  Has a CLAUDE.md, which each step of its cards is given\n  Its own factories:\n    default\n    small\n\n`,
    `broken, in ${broken}\n  Uses the space broken's factory default\n  Has no CLAUDE.md\n  Its own factories:\n    default\n    small, which can't be used:\n      - factory.yaml: `,
  ])
    assert.ok(stdout.includes(part), `${part} is in ${stdout}`);
});

test("hive factories says which commit each space's shared repo is at, the newest one and the command that moves the space, and asks GitHub once for two spaces", (t) => {
  const { sha: older, commit } = sharedDefault(t, () => {}, { ownHome: false });
  const newer = commit((work) => writeFileSync(path.join(work, "newer"), ""));
  const { checkout } = clonedRepo(t, { space: false });
  for (const name of ["acme", "my shop"]) strict(path.join(inSpace(t, checkout, { name, file: "factory: ours\n" }), "factories/ours"), older);
  const asked = path.join(realpathSync(mkdtempSync(path.join(tmpdir(), "hive-asked-"))), "asked");
  t.after(() => rmSync(path.dirname(asked), { recursive: true }));
  commands(t, { git: `for one in "$@"; do [ "$one" = ls-remote ] && echo "$*" >> "${asked}"; done\nPATH="${process.env.PATH}" exec git "$@"` });
  const { status, stdout, stderr } = listed(t);
  assert.equal(status, 0, stderr);
  const says = (command: string) => `  Shared repos that its factories import:\n    acme/parts at ${older}, and the newest is ${newer}. To move the space: ${command}\n`;
  const [acme, shop] = stdout.split(/^(?=my shop, in )/m) as [string, string];
  assert.ok(acme.endsWith(`${says("hive space update acme")}\n`), acme);
  assert.ok(shop.endsWith(says("hive space update 'my shop'")), shop);
  assert.equal(readFileSync(asked, "utf8").trim().split("\n").length, 1, "GitHub is asked once");
});

test("hive factories --json has the commit that each factory in use is at, and once hive factories asked GitHub, the newest one and when, and never asks itself", (t) => {
  const { sha, commit } = sharedDefault(t, () => {}, { ownHome: false, named: "johngaynor/hive-factories" });
  const newer = commit((work) => writeFileSync(path.join(work, "newer"), ""));
  const { space } = twoRepos(t, "factory: space:ours\nrepo-factories: { api: space:theirs }\n");
  const [ours, theirs] = [path.join(space, "factories/ours"), path.join(space, "factories/theirs")];
  swap(strict(ours, sha), "imports/base.yaml", "acme/parts", "johngaynor/hive-factories");
  swap(strict(theirs, newer), "imports/base.yaml", "acme/parts", "johngaynor/hive-factories");
  strict(path.join(space, "factories/unused"), sha);
  const shared = () => {
    const { status, stdout, stderr } = listed(t, "--json");
    assert.equal(status, 0, stderr);
    return JSON.parse(stdout).spaces[0].shared;
  };
  const each = [{ factory: ours, repo: "johngaynor/hive-factories", commit: sha }, { factory: theirs, repo: "johngaynor/hive-factories", commit: newer }];
  assert.deepEqual(shared(), each);
  assert.ok(!existsSync(KEPT_NEWEST), "nothing was asked");

  writeFileSync(KEPT_NEWEST, JSON.stringify({ "acme/other": { commit: sha, asked: "2027-01-01T10:00:00.000Z" } }));
  const before = new Date().toISOString();
  assert.equal(listed(t).status, 0);
  const text = readFileSync(KEPT_NEWEST, "utf8");
  const { asked } = JSON.parse(text)["johngaynor/hive-factories"];
  assert.ok(asked >= before && asked <= new Date().toISOString(), asked);
  assert.deepEqual(JSON.parse(text)["acme/other"], { commit: sha, asked: "2027-01-01T10:00:00.000Z" }, "the other repos stay");
  commit((work) => writeFileSync(path.join(work, "newest"), ""));
  assert.deepEqual(shared(), each.map((one) => ({ ...one, newest: newer, asked })));
  assert.equal(readFileSync(KEPT_NEWEST, "utf8"), text);
});

test("hive factories lists the spaces and the newest commits also when it can't keep them", (t) => {
  const { newer } = behindSpace(t);
  mkdirSync(KEPT_NEWEST);
  const { status, stdout, stderr } = listed(t);
  assert.deepEqual([status, stderr], [0, ""]);
  assert.ok(stdout.includes(`and the newest is ${newer}. To move the space: hive space update acme`), stdout);
});

test("hive factories says nothing of the commits that a factory which a repo holds itself imports, since no command moves them", (t) => {
  const { sha, commit } = sharedDefault(t, () => {}, { ownHome: false });
  commit((work) => writeFileSync(path.join(work, "newer"), ""));
  const { space, own } = twoRepos(t, "factory: space:ours\n", ["small"]);
  strict(path.join(space, "factories/ours"), sha);
  holdFactory(own, "held", (folder) => void strict(folder, sha));
  git(own, "fetch", "--quiet", "origin");
  const shared = () => {
    const { status, stdout, stderr } = listed(t);
    assert.equal(status, 0, stderr);
    return stdout;
  };
  assert.match(shared(), /Shared repos that its factories import:\n {4}acme\/parts at /);

  writeFileSync(path.join(space, "hive.yaml"), `factory: small\nrepo-factories:\n  ${path.basename(path.dirname(own))}: repo:held\n`);
  const held = shared();
  assert.match(held, /\n {2}Its repo \S+ uses the repo \S+'s factory held\n/);
  assert.doesNotMatch(held, /acme\/parts at/);
});

test("the Pipeline tile's factories.ts prints what hive factories --json does, for a space with factories of its own", (t) => {
  const { checkout } = clonedRepo(t, { space: false });
  const space = inSpace(t, checkout, { factories: ["default", "small"] });
  inSpace(t, checkout, { name: "broken", factories: ["small"] });
  writeFileSync(path.join(SPACES, "broken/factories/small/factory.yaml"), "name: [small");
  const panel = spawnSync(process.execPath, [path.join(import.meta.dirname, "../../herdr/mods/hive/factories.ts")], { encoding: "utf8" });
  assert.equal(panel.status, 0, panel.stderr);
  const json = listed(t, "--json");
  assert.equal(json.status, 0, json.stderr);
  const said = JSON.parse(panel.stdout);
  assert.deepEqual(said, JSON.parse(json.stdout));
  assert.deepEqual(said.spaces.map(({ folder }: { folder: string }) => folder), [space, path.join(SPACES, "broken")]);
});

test("with no spaces, hive factories says so and exits with 0", (t) => {
  const text = listed(t);
  assert.equal(text.status, 0, text.stderr);
  assert.equal(text.stdout, `There are no spaces in ${SPACES}.\n`);
  const json = listed(t, "--json");
  assert.equal(json.status, 0, json.stderr);
  assert.deepEqual(JSON.parse(json.stdout), { spaces: [] });
});

test("a space's other keys, a second link to the repo, and what else is among the spaces change nothing", (t) => {
  const { checkout } = clonedRepo(t, { space: false });
  const space = inSpace(t, checkout, { file: "factory: default\nrepos: [api]\nissues: not a team\nanything: else\n", factories: ["default"] });
  symlinkSync(checkout, path.join(space, "repos/again"));
  symlinkSync(path.join(checkout, "gone"), path.join(space, "repos/gone"));
  symlinkSync(path.join(checkout, "gone"), path.join(inSpace(t, clonedRepo(t).checkout, { name: "another", file: null }), "repos/gone"));
  for (const left of [".acme.new-123", ".acme.removing-123"]) inSpace(t, checkout, { name: left, file: "factory: docs\n" });
  symlinkSync("loop", path.join(inSpace(t, clonedRepo(t).checkout, { name: ".another.new-123" }), "repos/loop")); // It leads to itself, so hive would say that it can't read the spaces if it followed it.
  const [empty, ...strays] = ["empty", ".DS_Store", "notes.txt"].map((name) => path.join(SPACES, name)) as [string, string, string]; // The search for a repo's space tries to read only the last as a folder.
  t.after(() => [empty, ...strays].forEach((one) => rmSync(one, { recursive: true, force: true })));
  mkdirSync(empty);
  for (const stray of strays) writeFileSync(stray, "");
  assert.equal(spaceOf(checkout), space);
  assert.equal(factoryOf(checkout), ownDefault(space));
});

/** A card's worktree, of a repo in no space, whose .git was replaced. */
function replacedWorktree(t: TestContext): string {
  const { folder } = makeWorktree(clonedRepo(t, { space: false }).checkout, "A card");
  writeFileSync(path.join(folder, ".git"), "gitdir: /elsewhere\n");
  return folder;
}

/** The main folder of a repo in no space, whose git folder has a commondir. */
function refusedMain(t: TestContext): string {
  const { checkout } = clonedRepo(t, { space: false });
  writeFileSync(path.join(checkout, ".git/commondir"), "");
  return checkout;
}

/** The git folder of a repo in no space, whose files are in another folder, which its core.worktree names, and which has a commondir. */
function refusedGitFolder(t: TestContext): string {
  const { gitDir } = namingFiles(t);
  writeFileSync(path.join(gitDir, "commondir"), "");
  return gitDir;
}

/** The main folder of a repo in no space, which has files, and in whose config core.bare is on. */
function bareByConfig(t: TestContext): string {
  const { checkout } = clonedRepo(t, { space: false });
  git(checkout, "config", "core.bare", "true");
  return checkout;
}

/** Each row is how many repos a space links to, what else is in its repos/, by name, and whether the space has several repos. `loop` is a link that leads to itself, which the file system refuses to follow, `again` a second link to the first repo, `replaced` one to a worktree whose .git was replaced, and `refused` one to a main folder whose git folder has a commondir. Loops come both first and last by name, so that one is met whatever the order. */
const SEVERAL: [what: string, repos: number, others: Record<string, "loop" | "again" | "replaced" | "refused">, several: boolean][] = [
  ["two repos and a worktree whose .git was replaced", 2, { "0": "replaced" }, true],
  ["one repo and a worktree whose .git was replaced", 1, { "0": "replaced" }, false],
  ["one repo and one whose git folder has a commondir", 1, { "0": "refused" }, true],
  ["no repo but one whose git folder has a commondir", 0, { "0": "refused" }, false],
  ["one repo, among links that can't be followed", 1, { "0": "loop", zz: "loop" }, false],
  ["two repos, among links that can't be followed", 2, { "0": "loop", zz: "loop" }, true],
  ["one repo that is linked twice", 1, { again: "again" }, false],
];

for (const [what, count, others, several] of SEVERAL) {
  test(`a space has ${several ? "several repos" : "not several repos"}, with ${what}`, (t) => {
    const { checkout } = clonedRepo(t, { space: false });
    const space = inSpace(t, checkout);
    if (count === 0) rmSync(path.join(space, "repos", path.basename(path.dirname(checkout))));
    if (count === 2) linkSecondRepo(t, space, checkout);
    for (const [name, leads] of Object.entries(others)) {
      const link = path.join(space, "repos", name);
      symlinkSync(leads === "loop" ? link : leads === "again" ? checkout : leads === "refused" ? refusedMain(t) : replacedWorktree(t), link);
    }
    assert.equal(hasSeveralRepos(space), several);
  });
}

/** Each row is what a link leads to that hive can't use, since it runs no git there or git finds no checkout, what makes that, how what hive says of it starts, given its folder, and whether it is a repo that the space still has. */
const UNUSED: [what: string, make: (t: TestContext) => string, says: (folder: string) => string, isRepo: boolean][] = [
  ["a repo with files whose config has core.bare on", bareByConfig, whyBare, true],
  ["a worktree whose .git was replaced", replacedWorktree, (folder) => `hive runs no git in the worktree ${folder}, since its .git leads to "/elsewhere", `, false],
  ["a main folder whose git folder has a commondir", refusedMain, (folder) => `hive runs no git in ${folder}, since the git folder of its repo, ${folder}/.git, has a commondir, `, true],
  ["a git folder that has a commondir and whose files are in another folder", refusedGitFolder, (folder) => `hive runs no git in ${folder}, since the git folder of its repo, ${folder}, has a commondir, `, true],
];

/** A folder that a link of a space leads to, and the git folder that git goes by there. */
type Linked = { folder: string; gitDir: string };

/** A folder of a test's own, with a new bare repo in it, called `name`, whose folder is `gitDir`. */
function newBare(t: TestContext, name: string): { project: string; gitDir: string } {
  const project = path.join(path.dirname(clonedRepo(t, { space: false }).checkout), "project");
  git(path.dirname(project), "init", "--quiet", "--bare", `project/${name}`);
  return { project, gitDir: path.join(project, name) };
}

/** A folder whose .git leads to a new bare repo in it. */
function bareProject(t: TestContext): Linked {
  const { project, gitDir } = newBare(t, ".bare");
  writeFileSync(path.join(project, ".git"), "gitdir: ./.bare\n");
  return { folder: project, gitDir };
}

/** Each row is where git finds a repo but no checkout, and what makes it. */
const NO_CHECKOUT: [what: string, make: (t: TestContext) => Linked][] = [
  ["a bare repo", (t) => (({ gitDir }) => ({ folder: gitDir, gitDir }))(newBare(t, "bare.git"))],
  [
    "a bare repo with no config",
    (t) => {
      const { gitDir } = newBare(t, "bare.git");
      rmSync(path.join(gitDir, "config"));
      return { folder: gitDir, gitDir };
    },
  ],
  [
    "a bare repo whose config.worktree names a folder with files, which git doesn't read",
    (t) => {
      const { gitDir } = newBare(t, "bare.git");
      writeFileSync(path.join(gitDir, "config.worktree"), `[core]\n\tworktree = ${path.dirname(gitDir)}\n`);
      return { folder: gitDir, gitDir };
    },
  ],
  ["the .git of a repo", (t) => ((folder) => ({ folder, gitDir: folder }))(path.join(clonedRepo(t, { space: false }).checkout, ".git"))],
  ["a folder whose .git is a bare repo", (t) => (({ project, gitDir }) => ({ folder: project, gitDir }))(newBare(t, ".git"))],
  ["a folder whose .git leads to a bare repo", bareProject],
  [
    "a folder whose .git leads to a repo that only its config.worktree says is bare",
    (t) => {
      const { folder, gitDir } = bareProject(t);
      git(gitDir, "config", "--unset", "core.bare");
      git(gitDir, "config", "extensions.worktreeConfig", "true");
      writeFileSync(path.join(gitDir, "config.worktree"), "[core]\n\tbare = yes\n");
      return { folder, gitDir };
    },
  ],
  [
    "a folder whose .git leads to a bare repo that names a folder with files too",
    (t) => {
      const { folder, gitDir } = bareProject(t);
      git(gitDir, "config", "core.worktree", folder);
      return { folder, gitDir };
    },
  ],
  [
    "a folder whose .git leads to a bare repo with a worktree, which alone has an index",
    (t) => {
      const { folder, gitDir } = bareProject(t);
      git(gitDir, "fetch", "--quiet", clonedRepo(t, { space: false }).checkout, "HEAD");
      git(gitDir, "worktree", "add", "--quiet", "--detach", path.join(folder, "a-worktree"), "FETCH_HEAD");
      return { folder, gitDir };
    },
  ],
  [
    "a git folder whose config names a folder with files but has no version, so that git doesn't go by it",
    (t) => {
      const { folder, gitDir } = namingFiles(t);
      git(gitDir, "config", "--unset", "core.repositoryFormatVersion");
      return { folder, gitDir };
    },
  ],
];
for (const [what, make] of NO_CHECKOUT) {
  test(`a link to ${what} counts for nothing in a space, also while the git folder there has a commondir`, (t) => {
    const { checkout } = clonedRepo(t, { space: false });
    const space = inSpace(t, checkout, { file: "factory: default\nrepo-factories:\n  other: docs\n", factories: ["default", "docs"] });
    writeFileSync(path.join(space, "CLAUDE.md"), "How they relate.");
    const { folder, gitDir } = make(t);
    symlinkSync(folder, path.join(space, "repos/other"));
    const said = () => {
      const left: string[] = [];
      const briefed = reposOfSpaces((line) => left.push(line));
      return { several: hasSeveralRepos(space), others: otherReposOf(checkout), guidance: spaceGuidance(checkout), all: allReposOfSpace(space), opened: openedRepos(space), watched: reposToWatch(space), repo: repoInSpace(checkout), picked: repoOfSpace(space), links: eachLink(space), factories: listSpaces().find(({ name }) => name === "acme")?.repos, briefed, left };
    };
    const before = said();
    assert.deepEqual(before.factories, [{ name: "other", problem: "Its hive.yaml names a factory for the repo other, which the space doesn't have" }]);
    assert.deepEqual([before.several, before.others, before.all?.repos, before.opened.repos.map(({ main }) => main), before.opened.closed, before.watched, before.picked, before.briefed, before.left], [false, [], [checkout], [checkout], [], null, checkout, [checkout], []]);
    assert.deepEqual(before.links.filter(({ name }) => name === "other"), [{ name: "other", main: folder, why: `It leads to ${folder}, which is no git checkout`, mayBeRepo: false }]);
    for (const text of [`${clonedRepo(t, { space: false }).checkout}/.git\n`, ""]) {
      writeFileSync(path.join(gitDir, "commondir"), text);
      assert.deepEqual(said(), before);
    }
  });
}

/** The git folder of a repo, moved away from the repo's files in `checkout`. */
function storeOf(t: TestContext): { checkout: string; gitDir: string } {
  const { checkout } = clonedRepo(t, { space: false });
  const gitDir = path.join(path.dirname(checkout), "store");
  renameSync(path.join(checkout, ".git"), gitDir);
  return { checkout, gitDir };
}

/** A git folder whose config names the folder with the repo's files. */
function namingFiles(t: TestContext): Linked {
  const { checkout, gitDir } = storeOf(t);
  git(gitDir, "config", "core.worktree", checkout);
  return { folder: gitDir, gitDir };
}

/** Each row is a repo that a space has all the same where the git folder may look like that of a bare repo, what makes it, what git makes of it before its git folder has a commondir, and what is done to the git folder as that comes there. Git `opens` it, finds no checkout since core.bare is on, as `bare`, or can't use its .git, as `damaged`. The last kind alone doesn't count as one of the space's repos. */
const STILL_REPO: [what: string, make: (t: TestContext) => Linked, now: "opens" | "bare" | "damaged", spoil?: (gitDir: string) => void][] = [
  [
    "a folder with files inside its own git folder",
    (t) => {
      const gitDir = path.join(path.dirname(clonedRepo(t, { space: false }).checkout), "store");
      const folder = path.join(gitDir, "files");
      mkdirSync(folder, { recursive: true });
      git(folder, "init", "--quiet", `--separate-git-dir=${gitDir}`);
      return { folder, gitDir };
    },
    "opens",
  ],
  [
    "a git folder with files in it, whose own .git names it",
    (t) => {
      const { gitDir } = storeOf(t);
      writeFileSync(path.join(gitDir, ".git"), "gitdir: .\n");
      return { folder: gitDir, gitDir };
    },
    "opens",
  ],
  [
    "a git folder whose config.worktree names the folder with the files",
    (t) => {
      const { checkout, gitDir } = storeOf(t);
      git(gitDir, "config", "extensions.worktreeConfig", "true");
      writeFileSync(path.join(gitDir, "config.worktree"), `[core]\n\tworktree = ${checkout}\n`);
      return { folder: gitDir, gitDir };
    },
    "opens",
  ],
  [
    "a folder whose .git leads to a git folder that has core.bare on in a config with no version, so that git doesn't go by it",
    (t) => {
      const { folder, gitDir } = bareProject(t);
      git(gitDir, "config", "--unset", "core.repositoryFormatVersion");
      return { folder, gitDir };
    },
    "opens",
  ],
  [
    "a repo with files whose config has core.bare on",
    (t) => ((folder) => ({ folder, gitDir: path.join(folder, ".git") }))(bareByConfig(t)),
    "bare",
  ],
  [
    "a folder in a repo with files whose config has core.bare on",
    (t) => {
      const checkout = bareByConfig(t);
      mkdirSync(path.join(checkout, "packages/web"), { recursive: true });
      return { folder: path.join(checkout, "packages/web"), gitDir: path.join(checkout, ".git") };
    },
    "bare",
  ],
  [
    "a git folder whose config has core.bare on and names the folder with the files",
    (t) => {
      const linked = namingFiles(t);
      git(linked.gitDir, "config", "core.bare", "true");
      return linked;
    },
    "bare",
  ],
  ["a git folder whose config may not be read later", namingFiles, "opens", (gitDir) => chmodSync(path.join(gitDir, "config"), 0o000)],
  ["a git folder whose config is a folder later", namingFiles, "opens", (gitDir) => (rmSync(path.join(gitDir, "config")), mkdirSync(path.join(gitDir, "config")))],
  [
    "a bare repo with a .git in it that git can't use",
    (t) => {
      const { gitDir } = newBare(t, "bare.git");
      mkdirSync(path.join(gitDir, ".git"));
      return { folder: gitDir, gitDir };
    },
    "damaged",
  ],
  [
    "a repo whose .git git can't use, in a folder whose .git leads to a bare repo",
    (t) => {
      const { folder, gitDir } = bareProject(t);
      const inner = path.join(folder, "inner");
      mkdirSync(path.join(inner, ".git"), { recursive: true });
      return { folder: inner, gitDir };
    },
    "damaged",
  ],
  [
    "a repo whose .git git can't use, in a repo with files whose config has core.bare on",
    (t) => {
      const checkout = bareByConfig(t);
      const inner = path.join(checkout, "inner");
      mkdirSync(path.join(inner, ".git"), { recursive: true });
      return { folder: inner, gitDir: path.join(checkout, ".git") };
    },
    "damaged",
  ],
];
for (const [what, make, now, spoil = () => {}] of STILL_REPO) {
  test(`a link to ${what} isn't passed over in a space, also while the git folder that git goes by there has a commondir`, (t) => {
    const { checkout } = clonedRepo(t, { space: false });
    const own = path.basename(path.dirname(checkout));
    const space = inSpace(t, checkout, { file: "factory: default\nrepo-factories:\n  other: docs\n", factories: ["default", "docs"] });
    const { folder, gitDir } = make(t);
    symlinkSync(folder, path.join(space, "repos/other"));
    const said = () => ({
      opened: openedRepos(space).repos.map(({ name }) => name),
      closed: openedRepos(space).closed,
      several: hasSeveralRepos(space),
      others: otherReposOf(checkout),
      refused: allReposOfSpace(space)?.refused,
    });
    const counts = now !== "damaged";
    /** What said gives while hive can't open the repo for `why`, or can when that is null. */
    const expected = (why: string | null) => ({
      opened: why === null ? [own, "other"].sort() : [own],
      closed: why === null ? [] : [{ name: "other", why }],
      several: counts,
      others: counts ? [{ name: "other", folder }] : [],
      refused: counts && why !== null ? [{ link: "other", why }] : [],
    });
    const problem = () => listSpaces().find(({ name }) => name === "acme")?.repos?.[0]?.problem;
    const why = now === "opens" ? null : now === "bare" ? whyBare(folder, gitDir) : `git can't use ${folder}/.git, and goes by ${gitDir} there, which gives it no checkout`;
    assert.deepEqual(said(), expected(why));
    if (why !== null) assert.equal(problem(), `hive can't open this repo: ${why}`);
    spoil(gitDir);
    writeFileSync(path.join(gitDir, "commondir"), "");
    const refused = whyRefused(folder);
    assert.deepEqual(said(), expected(refused));
    assert.equal(problem(), counts ? undefined : `hive can't open this repo: ${refused}`);
  });
}

/** A space whose links are one to the repo in `checkout`, when `count` isn't 0, api to a second one when it is 2, and one called `name` to what `make` makes, in `bad`. `why` is how hive says that it can't use that. */
function besideUnusable(t: TestContext, [, make, says]: (typeof UNUSED)[number], count: number, name: string) {
  const { checkout } = clonedRepo(t, { space: false });
  const space = inSpace(t, checkout);
  const own = path.basename(path.dirname(checkout));
  if (count === 0) rmSync(path.join(space, "repos", own));
  const api = count === 2 ? linkSecondRepo(t, space, checkout)[0]! : null;
  const bad = make(t);
  symlinkSync(bad, path.join(space, "repos", name));
  const why = (error: unknown) => {
    assert.ok(error instanceof HiveError, String(error));
    assert.ok(error.message.startsWith(`hive can't use repos/${name} of the space acme: ${says(bad)}`), error.message);
    return true;
  };
  return { checkout, space, own, api, bad, why };
}

/** Each row is how many repos a space has beside a link that hive can't use, that link's name, and the name and the labels that a repo is picked by, given the name of the first repo's link. */
const PICKS_NONE: [what: string, count: number, link: string, name: (own: string) => string | undefined, labels: string[]][] = [
  ["no other repo", 0, "web", () => undefined, []],
  ["no other repo, and the link's name starts with a dot", 0, ".web", () => undefined, []],
  ["no other repo, and a name that none has", 0, "web", () => "shop", []],
  ["one other repo, and nothing says which one is meant", 1, "web", () => undefined, []],
  ["one other repo, and the link's own name", 1, "web", () => "web", []],
  ["two other repos, and the link's own name", 2, "web", () => "web", []],
  ["two other repos, and an issue with the link's label", 2, "web", () => undefined, ["Repo/web"]],
];
for (const unusable of UNUSED) {
  const [leads, , says, isRepo] = unusable;
  for (const [what, count, link, name, labels] of PICKS_NONE) {
    test(`from a space's folder with a link to ${leads}, no repo is picked, and hive says why, with ${what}`, async (t) => {
      const { space, own, why } = besideUnusable(t, unusable, count, link);
      await assert.rejects(pickRepo(space, "card", name(own), async () => ({ name: "LAB-12", labels })), why);
      if (count < 2) assert.throws(() => repoOfSpace(space), why);
      if (count === 0) assert.throws(() => allReposOfSpace(space), why);
    });
  }

  test(`a link to ${leads} keeps the space's other repos from nothing, and hive says why where an issue is for it`, async (t) => {
    const { checkout, space, own, api, bad, why } = besideUnusable(t, unusable, 2, "web");
    symlinkSync(realpathSync(path.join(space, "repos/web")), path.join(space, "repos/.web"));
    writeFileSync(path.join(space, "CLAUDE.md"), "How they relate.");
    assert.equal(await pickRepo(space, "card", own), checkout);
    assert.equal(await pickRepo(space, "card", undefined, async () => ({ name: "LAB-12", labels: ["Repo/api"] })), api);
    const still = (name: string) => (isRepo ? [{ name, folder: bad }] : []);
    assert.deepEqual(otherReposOf(checkout), [...still(".web"), { name: "api", folder: api }, ...still("web")]);
    assert.deepEqual(spaceGuidance(checkout)?.repos.map(({ main }) => main).sort(), [api!, checkout, ...(isRepo ? [bad, bad] : [])].sort());
    assert.deepEqual(allReposOfSpace(space)?.repos.sort(), [api!, checkout].sort());
    await assert.rejects(pickRepo(checkout, "card", "web"), why);

    rmSync(path.join(space, "repos/api"));
    assert.equal(await pickRepo(space, "card", own), checkout, "a name says which one is meant");
    const repo = repoInSpace(checkout);
    assert.deepEqual(repoOfIssue([`Repo/${own}`], repo), { is: "own" });
    assert.deepEqual(repoOfIssue([], repo), { is: "unlabelled" }, "it may be for the one that hive can't use");
    assert.equal(repo.label, `Repo/${own}`);
    assert.ok(whyNotHere(repoOfIssue(["Repo/web"], repo), repo)!.startsWith(`it has the label Repo/web, whose repo hive can't use: ${says(bad)}`));
    assert.throws(() => startCard(checkout, FACTORY, { card: "A card", labels: ["Repo/web"] }), (error) => error instanceof HiveError && error.message.includes(`The card has the label Repo/web, whose repo hive can't use: ${says(bad)}`));
  });

  test(`where hive lists the repos of a space with a link to ${leads}, it says of that link why it can't use it`, async (t) => {
    const { checkout, space, own, api, bad } = besideUnusable(t, unusable, 2, "web");
    const list = `  repos/api → ${api}\n  repos/${own} → ${checkout}\n  repos/web, which hive can't use: ${says === whyBare ? whyBare(bad) : whyRefused(bad)}`;
    const issue = (...labels: string[]) => async () => ({ name: "LAB-12", labels });
    const noShop = `The space acme has no repo named shop:\n${list}`;
    await assert.rejects(pickRepo(space, "card"), new HiveError(`The space acme has several repos, so hive can't tell which one this card is for:\n${list}\nName the repo: hive run --repo <name> "<card>"`));
    await assert.rejects(pickRepo(space, "card", undefined, issue()), (error) => (error as Error).message.startsWith(`LAB-12 has no Repo label, and the space acme has several repos, so hive can't tell which one it is for:\n${list}\n`));
    await assert.rejects(pickRepo(space, "card", undefined, issue("Repo/shop")), new HiveError(`LAB-12 has the label Repo/shop, and the space acme has no repo of that name:\n${list}`));
    await assert.rejects(pickRepo(space, "card", "shop"), new HiveError(noShop));
    await assert.rejects(pickRepo(checkout, "card", "shop"), new HiveError(`This is the repo ${own}, and not shop. ${noShop}`));
    assert.throws(() => repoOfSpace(space), (error) => (error as Error).message.includes(`:\n${list.replaceAll("  repos/", "  ")}\nhive works from a space's folder only when `));
    rmSync(path.join(space, "repos/api"));
    await assert.rejects(pickRepo(space, "card", "shop"), new HiveError(`This is the repo ${own}, and not shop. ${noShop.replace(`  repos/api → ${api}\n`, "")}`));
  });
}

for (const count of [1, 2]) {
  test(`in a worktree, all that hive says of its repo in a space with ${count === 1 ? "one repo" : "two repos"} stays as it was once hive runs no git in the repo's main folder, or git finds no checkout there`, async (t) => {
    const [ofSpace, ofRepo] = ["system", "repo-system"].map((name) => `design:\n  system: https://claude.ai/design/p/abc/artifact/${name}\n`);
    const { checkout, commitToOrigin } = clonedRepo(t, { space: false });
    const space = inSpace(t, checkout, { file: `factory: default\n${ofSpace}` });
    if (count === 2) linkSecondRepo(t, space, checkout);
    commitToOrigin("hive.yaml", ofRepo);
    writeFileSync(path.join(space, "CLAUDE.md"), "How they relate.");
    const { folder } = makeWorktree(checkout, "A card");
    const own = path.basename(path.dirname(checkout));
    const said = async () => ({ repo: repoInSpace(folder), labels: issueLabels(folder), guidance: spaceGuidance(folder), others: otherReposOf(folder), designs: designsOf(folder), picked: await pickRepo(folder, "card", own) });
    const before = await said();
    assert.deepEqual([before.repo.refused, before.labels, before.designs.system?.from, before.picked], [[], count === 1 ? ["Space/acme"] : ["Space/acme", `Repo/${own}`], count === 1 ? "space" : "repo", folder]);
    assert.deepEqual(before.guidance?.repos.filter((one) => one.own).map(({ main }) => main), [checkout]);
    const commondir = path.join(checkout, ".git/commondir");
    const refuse = [
      () => writeFileSync(commondir, `${clonedRepo(t, { space: false }).checkout}/.git\n`),
      () => writeFileSync(commondir, ""),
      () => git(folder, "config", "core.bare", "true"), // Git goes on in the worktree, but finds no checkout in the main folder.
      () => (git(folder, "config", "core.bare", "false"), rmSync(commondir), leaveOldNote(t, checkout)),
    ];
    for (const refused of refuse) {
      refused();
      assert.throws(() => repoInSpace(checkout), new HiveError(whyRefused(checkout)));
      assert.deepEqual(await said(), before);
    }
    forgetPlace(checkout);
    git(folder, "config", "core.bare", "true");
    assert.deepEqual(await said(), before, "git runs in the main folder again, and finds no checkout there");
    assert.deepEqual(repoInSpace(checkout), before.repo);
    git(folder, "config", "core.bare", "false");
    rmSync(path.join(checkout, ".git/HEAD"));
    assert.deepEqual(await said(), before, "git can't open the main folder");
  });
}

test("in a worktree of a bare repo that a space links to, hive has that repo as the worktree's own, also while the git folder there has a commondir", (t) => {
  const { project, gitDir } = newBare(t, "bare.git");
  const worktree = path.join(project, "a-worktree");
  git(gitDir, "fetch", "--quiet", clonedRepo(t, { space: false }).checkout, "HEAD");
  git(gitDir, "worktree", "add", "--quiet", "--detach", worktree, "FETCH_HEAD");
  const space = inSpace(t, gitDir);
  const own = { name: path.basename(project), folder: gitDir, links: [path.basename(project)] };
  const said = () => [repoInSpace(worktree), issueLabels(worktree), hasSeveralRepos(space, worktree)];
  assert.deepEqual(said(), [{ space: "acme", own, others: [], refused: [], label: null }, ["Space/acme"], false]);
  writeFileSync(path.join(gitDir, "commondir"), `${clonedRepo(t, { space: false }).checkout}/.git\n`);
  assert.deepEqual(said(), [{ space: "acme", own, others: [], refused: [], label: null }, ["Space/acme"], false]);
});

/** Leaves hive's note of a worktree of another repo, which was removed by hand, where the repo in `checkout` is now. */
function leaveOldNote(t: TestContext, checkout: string): void {
  const aside = `${checkout}-aside`;
  renameSync(checkout, aside);
  git(clonedRepo(t, { space: false }).checkout, "worktree", "add", "--quiet", checkout);
  notePlace(checkout);
  t.after(() => forgetPlace(checkout));
  rmSync(checkout, { recursive: true });
  renameSync(aside, checkout);
}

test("reposOfSpaces gives the main folder of each repo that any space links to, once each, and leaves out a link that leads to no checkout and a repo in no space", (t) => {
  const [first, second] = [clonedRepo(t).checkout, clonedRepo(t).checkout];
  clonedRepo(t, { space: false });
  const shared = inSpace(t, first, { name: "shared" });
  symlinkSync(second, path.join(shared, "repos/second"));
  symlinkSync(path.join(first, "gone"), path.join(shared, "repos/gone"));
  const replaced = replacedWorktree(t);
  symlinkSync(replaced, path.join(shared, "repos/replaced"));
  const stray = path.join(SPACES, ".DS_Store");
  t.after(() => rmSync(stray, { force: true }));
  writeFileSync(stray, "");
  const said: string[] = [];
  assert.deepEqual(reposOfSpaces((line) => said.push(line)), [first, second].sort());
  assert.deepEqual(said, [`Left ${replaced} out of the brief: ${whyRefused(replaced)}`]);
});
