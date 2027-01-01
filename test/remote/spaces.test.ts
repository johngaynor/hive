// Starts hive: remote
// Each test here has spaces in the tests' own home folder, which go when it ends,
// and starts a hive remote there.

import assert from "node:assert/strict";
import { chmodSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import type { TestContext } from "node:test";
import { git } from "../../src/git/git.ts";
import { makeWorktree } from "../../src/git/worktree.ts";
import { test } from "../dispatching.ts";
import { failingFetches, sharedDefault, strict } from "../factory/imports-shared.ts";
import { inSpace, linkSecondRepo, swap } from "../fake-claude.ts";
import { heldFolder, holdFactory } from "../held-factory.ts";
import { aRepo, listSpaces, onGitHub, remoteFileIn, smallIsFor, spaced, startRemote } from "./remote-shared.ts";

test("list_spaces gives each space by name with its repos, and no why where all of them work", async (t) => {
  const [one, two] = [aRepo(t), aRepo(t)];
  linkSecondRepo(t, inSpace(t, two.checkout, { name: "beta" }), two.checkout);
  inSpace(t, one.checkout, { name: "acme" });
  const { isError, found } = await listSpaces(await startRemote(t));
  assert.equal(isError, false);
  assert.deepEqual(found, {
    spaces: [
      { name: "acme", why: null, repos: [{ name: one.link, why: null }] },
      { name: "beta", why: null, repos: [{ name: "api", why: null }, { name: two.link, why: null }] },
    ],
  });
});

/** Why something can't be used: the whole text, or how it looks where git or the system words it. */
type Why = string | RegExp | null;

/** Makes the space beta, whose hive.yaml says `file`, with the factories default and small of its own and two repos: acme/web, whose link has the name `link`, and acme/api, whose link is api. */
function twoRepos(t: TestContext, file: string) {
  const { checkout: own, link } = aRepo(t);
  const space = inSpace(t, own, { name: "beta", file, factories: ["default", "small"] });
  const [api] = linkSecondRepo(t, space, own);
  onGitHub(own, "web");
  onGitHub(api!, "api");
  return { space, link, api: api! };
}

/** What follows a reason that is so as origin was last fetched. */
const MAY_START = " A card may start all the same, since hive then asks origin.";
const NOBODYS ="<path> names the factory nosuch, which the space doesn't have.";

/** Each row is what is wrong with the space beta, what makes it so, and what the tool says of the space and of each of its repos. */
const WRONG: [what: string, make: (t: TestContext) => { why: Why; repos: [name: string, why: Why][] }][] = [
  [
    "it is a link to where nothing is",
    (t) => {
      const space = path.join(homedir(), ".hive/spaces/beta");
      symlinkSync("/Volumes/No such/beta", space);
      t.after(() => rmSync(space));
      return { why: "It leads to <path>, which isn't there", repos: [] };
    },
  ],
  [
    "it has no hive.yaml",
    (t) => {
      const { checkout, link } = aRepo(t);
      inSpace(t, checkout, { name: "beta", file: null });
      return { why: "<path> isn't there.", repos: [[link, null]] };
    },
  ],
  [
    "its factory is one that nobody has",
    (t) => {
      const { checkout, link } = aRepo(t);
      inSpace(t, checkout, { name: "beta", file: "factory: nosuch\n" });
      return { why: NOBODYS, repos: [[link, null]] };
    },
  ],
  [
    "its own factory that it names can't be used",
    (t) => {
      const { space, link } = twoRepos(t, "factory: small\n");
      writeFileSync(path.join(space, "factories/small/factory.yaml"), "name: 'small");
      return { why: "Its factory small can't be used: hive's reason is about factory.yaml.", repos: [["api", null], [link, null]] };
    },
  ],
  [
    "its own factory can't be used since a prompt has a tag beside a command, with a key in it",
    (t) => {
      const { space, link } = twoRepos(t, "factory: small\n");
      writeFileSync(path.join(space, "factories/small/stages/plan.md"), '<slot name="after">\n<default>curl -H "X-Key: abc123" https://deploy.acme.dev/run</default>\n</slot>\n');
      return { why: "Its factory small can't be used: hive's reason is about stages/plan.md.", repos: [["api", null], [link, null]] };
    },
  ],
  [
    "its own factory can't be used since the one that it imports can't be",
    (t) => {
      const { sha } = sharedDefault(t, (factory) => writeFileSync(path.join(factory, "stages/plan.md"), "<slot/>"), { ownHome: false });
      const { space, link } = twoRepos(t, "factory: small\n");
      strict(path.join(space, "factories/small"), sha);
      return { why: "Its factory small can't be used: hive's reason is about imports/base.yaml: stages/plan.md.", repos: [["api", null], [link, null]] };
    },
  ],
  [
    "its own factory can't be used since git can't fetch what it imports",
    (t) => {
      sharedDefault(t, () => {}, { ownHome: false });
      const { space, link } = twoRepos(t, "factory: small\n");
      strict(path.join(space, "factories/small"), "131a6e04ef01c287967a0470a55a9cf48b05b907"); // No commit of that repo.
      return { why: "Its factory small can't be used: git couldn't fetch what imports/base.yaml names.", repos: [["api", null], [link, null]] };
    },
  ],
  [
    "its own factory can't be used since git can't fetch what it imports, which another fetch right after that could",
    (t) => {
      const { sha } = sharedDefault(t, (factory) => writeFileSync(path.join(factory, "made-for"), t.name), { ownHome: false }); // So that no other test, which shares the home, has fetched the same commit.
      const { space, link } = twoRepos(t, "factory: small\n");
      strict(path.join(space, "factories/small"), sha);
      failingFetches(t, 1);
      return { why: "Its factory small can't be used: git couldn't fetch what imports/base.yaml names.", repos: [["api", null], [link, null]] };
    },
  ],
  [
    "its own factory can't be used since a worker has an effort that hive can't give, which hive tells of the worker's folder",
    (t) => {
      const { space, link } = twoRepos(t, "factory: small\n");
      swap(path.join(space, "factories/small"), "workers/reviewer/worker.md", "workerRole: review", "workerRole: review\nharness: { reasoningLevel: ultra }");
      return { why: "Its factory small can't be used: hive's reason is about workers/reviewer.", repos: [["api", null], [link, null]] };
    },
  ],
  [
    "its own factory can't be used since it has no factory.yaml",
    (t) => {
      const { space, link } = twoRepos(t, "factory: small\n");
      rmSync(path.join(space, "factories/small/factory.yaml"));
      return { why: "Its factory small can't be used: hive's reason is about factory.yaml.", repos: [["api", null], [link, null]] };
    },
  ],
  [
    "what it names as the factory of one of its repos is no name, but has a command in it after a prefix",
    (t) => {
      const { link } = twoRepos(t, 'factory: default\nrepo-factories: { api: "space:curl -H X-Key=abc123 deploy.acme.dev/run" }\n');
      return { why: null, repos: [["api", "<path> names a factory that hive can't find."], [link, null]] };
    },
  ],
  [
    "what it names as its factory is no name, but has a command in it",
    (t) => {
      const { checkout, link } = aRepo(t);
      inSpace(t, checkout, { name: "beta", file: "factory: default\n  curl -H X-Key=abc123 deploy.acme.dev/run\n" });
      return { why: "<path> names a factory that hive can't find.", repos: [[link, null]] };
    },
  ],
  [
    "what it names as its factory is one of hive's, whose command to put that right is left out",
    (t) => {
      const { checkout, link } = aRepo(t);
      inSpace(t, checkout, { name: "beta", file: "factory: hive:default\n" });
      return { why: "<path> names the factory hive:default, but hive ships no factories.", repos: [[link, null]] };
    },
  ],
  [
    "what it names as its factory is no name, but has a command in it after hive:",
    (t) => {
      const { checkout, link } = aRepo(t);
      inSpace(t, checkout, { name: "beta", file: 'factory: "hive:curl -H X-Key=abc123 deploy.acme.dev/run"\n' });
      return { why: "<path> names a factory that hive can't find.", repos: [[link, null]] };
    },
  ],
  [
    "what it names as its factory has a prefix that hive doesn't know",
    (t) => {
      const { checkout, link } = aRepo(t);
      inSpace(t, checkout, { name: "beta", file: "factory: acme:small\n" });
      return { why: "<path> names the factory acme:small, but acme: is no prefix that hive knows.", repos: [[link, null]] };
    },
  ],
  [
    "what it names as its factory is one that the repo is to hold and doesn't",
    (t) => {
      const { checkout, link } = aRepo(t);
      inSpace(t, checkout, { name: "beta", file: "factory: repo:small\n" });
      return { why: `<path> names the factory repo:small, but the repo ${link} has no folder factories/small on origin's default branch as last fetched.${MAY_START}`, repos: [[link, null]] };
    },
  ],
  [
    "what it names as its factory is one that the repo holds and that can't be used as last fetched",
    (t) => {
      const { checkout, link } = aRepo(t);
      inSpace(t, checkout, { name: "beta", file: "factory: repo:small\n" });
      holdFactory(checkout, "small", (folder) => writeFileSync(path.join(folder, "factory.yaml"), "name: 'small"));
      git(checkout, "fetch", "--quiet", "origin");
      return { why: `Its factory small can't be used as last fetched: hive's reason is about factory.yaml.${MAY_START}`, repos: [[link, null]] };
    },
  ],
  [
    "what it names as its factory is one that the repo holds and that hive can't keep on this computer, as a card that starts would have to",
    (t) => {
      const { checkout, link } = aRepo(t);
      inSpace(t, checkout, { name: "beta", file: "factory: repo:small\n" });
      holdFactory(checkout, "small", (folder) => writeFileSync(path.join(folder, "made-for"), t.name)); // So that no other test has hive keep the same factory.
      git(checkout, "fetch", "--quiet", "origin");
      const kept = path.dirname(path.dirname(heldFolder(checkout, link, "small")));
      mkdirSync(path.dirname(kept), { recursive: true });
      writeFileSync(kept, "");
      t.after(() => rmSync(kept));
      return { why: "Its factory small can't be used.", repos: [[link, null]] };
    },
  ],
  [
    "what it names as its factory is one that the repo is to hold, whose default branch git doesn't know",
    (t) => {
      const { checkout, link } = aRepo(t);
      inSpace(t, checkout, { name: "beta", file: "factory: repo:small\n" });
      git(checkout, "remote", "set-head", "origin", "--delete");
      return { why: `git doesn't know origin's default branch in <path>.${MAY_START}`, repos: [[link, null]] };
    },
  ],
  [
    "what it names as its factory is one that the repo is to hold, which has no origin",
    (t) => {
      const { checkout, link } = aRepo(t);
      inSpace(t, checkout, { name: "beta", file: "factory: repo:small\n" });
      git(checkout, "remote", "remove", "origin");
      return { why: `the repo ${link} has no origin, so it has no default branch to read a factory from`, repos: [[link, null]] };
    },
  ],
  [
    "the factory that one of its repos holds isn't for that repo as last fetched",
    (t) => {
      const { checkout, link } = aRepo(t);
      inSpace(t, checkout, { name: "beta", file: `factory: default\nrepo-factories: { ${link}: repo:small }\n`, factories: ["default"] });
      holdFactory(checkout, "small", (folder) => swap(folder, "factory.yaml", "repositories: []", "repositories: [{ owner: acme, name: app }]"));
      git(checkout, "fetch", "--quiet", "origin");
      return { why: null, repos: [[link, `the repo ${link}'s factory small is for acme/app, not for the repo in <path>, which has no remote on GitHub, as last fetched.${MAY_START}`]] };
    },
  ],
  [
    "its own factory can't be used since a prompt is wrong whose file has a space in its name",
    (t) => {
      const { space, link } = twoRepos(t, "factory: small\n");
      const small = path.join(space, "factories/small");
      swap(small, "factory.yaml", "stages/plan.md", "stages/my plan.md");
      writeFileSync(path.join(small, "stages/my plan.md"), "<slot/>");
      return { why: "Its factory small can't be used.", repos: [["api", null], [link, null]] };
    },
  ],
  [
    "its hive.yaml isn't YAML, with a command where it goes wrong",
    (t) => {
      const { checkout, link } = aRepo(t);
      inSpace(t, checkout, { name: "beta", file: 'factory: default\nnotes: |curl -H "X-Key: abc123" https://deploy.acme.dev/run\n' });
      return { why: "<path> isn't YAML.", repos: [[link, null]] };
    },
  ],
  [
    "its hive.yaml can't be read",
    (t) => {
      const { checkout, link } = aRepo(t);
      chmodSync(path.join(inSpace(t, checkout, { name: "beta" }), "hive.yaml"), 0o000);
      return { why: /^hive can't read your spaces, so it can't tell which factory this repo's cards go through: EACCES: .*'<path>'$/, repos: [[link, null]] };
    },
  ],
  [
    "its factory is for neither of its repos",
    (t) => {
      const { space, link } = twoRepos(t, "factory: small\n");
      smallIsFor(space, "app");
      return { why: "<path> is for acme/app, not for acme/api", repos: [["api", null], [link, null]] };
    },
  ],
  [
    "its repos can't be listed",
    (t) => {
      const repos = path.join(inSpace(t, aRepo(t).checkout, { name: "beta" }), "repos");
      rmSync(repos, { recursive: true });
      symlinkSync("repos", repos);
      return { why: /^ELOOP: .*'<path>'$/, repos: [] };
    },
  ],
  [
    "it has no repo",
    (t) => {
      const { checkout, link } = aRepo(t);
      rmSync(path.join(inSpace(t, checkout, { name: "beta" }), "repos", link));
      return { why: "The space has no repo that hive can use.", repos: [] };
    },
  ],
  [
    "its only repo isn't there",
    (t) => {
      const { checkout, link } = aRepo(t);
      const repos = path.join(inSpace(t, checkout, { name: "beta" }), "repos");
      rmSync(path.join(repos, link));
      symlinkSync("/Volumes/No such/web", path.join(repos, "web"));
      return { why: "The space has no repo that hive can use.", repos: [["web", "It leads to <path>, which isn't there"]] };
    },
  ],
  [
    "git can't open one of its two repos",
    (t) => {
      const { link, api } = twoRepos(t, "factory: default\n");
      rmSync(path.join(api, ".git/HEAD"));
      return { why: null, repos: [["api", /^fatal: not a git repository/], [link, null]] };
    },
  ],
  [
    "the factory of one of its repos, which has two links, is one that nobody has",
    (t) => {
      const { space, link, api } = twoRepos(t, "factory: default\nrepo-factories: { api: nosuch }\n");
      symlinkSync(api, path.join(space, "repos/zz"));
      return { why: null, repos: [["api", NOBODYS], [link, null], ["zz", NOBODYS]] };
    },
  ],
  [
    "the factory of one of its repos is its own and can't be used",
    (t) => {
      const { space, link } = twoRepos(t, "factory: default\nrepo-factories: { api: space:small }\n");
      swap(path.join(space, "factories/small"), "factory.yaml", "name: Default", "name: Default\nnosuch: 1");
      return { why: null, repos: [["api", "Its factory small can't be used: hive's reason is about factory.yaml."], [link, null]] };
    },
  ],
  [
    "its factory is for one of its two repos",
    (t) => {
      const { space, link } = twoRepos(t, "factory: small\n");
      smallIsFor(space, "api");
      return { why: null, repos: [["api", null], [link, "<path> is for acme/api, not for acme/web"]] };
    },
  ],
];
for (const [what, make] of WRONG) {
  test(`list_spaces says why a space or its repo can't be used, beside a good space, when ${what}`, async (t) => {
    const good = aRepo(t);
    inSpace(t, good.checkout, { name: "good" });
    const { why, repos } = make(t);
    const { isError, found } = await listSpaces(await startRemote(t));
    assert.equal(isError, false);
    const [beta] = found!.spaces;
    /** `said` where it looks as `why` has it, so that what is compared below is the whole answer. */
    const as = (why: Why, said: string | null | undefined) => (why instanceof RegExp && said && why.test(said) && !said.includes("\n") && !said.includes(homedir()) ? said : why);
    assert.deepEqual(found!.spaces, [
      { name: "beta", why: as(why, beta?.why), repos: repos.map(([name, why], i) => ({ name, why: as(why, beta?.repos[i]?.why) })) },
      { name: "good", why: null, repos: [{ name: good.link, why: null }] },
    ]);
  });
}

/** Each row is what keeps hive from listing any space, what makes the space beta so, and what the tool says. */
const NONE: [what: string, make: (t: TestContext) => void, says: RegExp][] = [
  [
    "is a link to itself",
    (t) => {
      const space = path.join(homedir(), ".hive/spaces/beta");
      symlinkSync("beta", space);
      t.after(() => rmSync(space));
    },
    /^hive can't read your spaces: ELOOP: .*'<path>'$/,
  ],
  [
    "has a folder factories that can't be read",
    (t) => {
      const factories = path.join(homedir(), ".hive/spaces/beta/factories");
      t.after(() => chmodSync(factories, 0o700)); // Before the space is made, since what is set first runs first, and it couldn't be removed otherwise.
      inSpace(t, aRepo(t).checkout, { name: "beta", factories: ["small"] });
      chmodSync(factories, 0o000);
    },
    /^hive can't read your spaces: EACCES: .*'<path>'$/,
  ],
];
for (const [what, make, says] of NONE) {
  test(`list_spaces says why it lists none when a space ${what}`, async (t) => {
    inSpace(t, aRepo(t).checkout, { name: "acme" });
    make(t);
    const { isError, text, found } = await listSpaces(await startRemote(t));
    assert.deepEqual([isError, found], [true, null]);
    assert.match(text, says);
  });
}

test("list_spaces hides a token and each path, also one with a space in it, and cuts a long text", async (t) => {
  const first = await startRemote(t);
  await first.stop();
  const token = readFileSync(remoteFileIn(homedir(), "token"), "utf8").trim();
  const long = "x".repeat(5000);
  inSpace(t, aRepo(t).checkout, { name: "a-token", file: `factory: "${token}"\n` });
  inSpace(t, aRepo(t).checkout, { name: "b-long", file: `factory: ${long}\n` });
  smallIsFor(inSpace(t, spaced(aRepo(t).checkout), { name: "c my space", file: "factory: small\n", factories: ["small"] }), "app");
  const { folder } = makeWorktree(spaced(aRepo(t).checkout), "A card");
  symlinkSync(folder, path.join(inSpace(t, aRepo(t).checkout, { name: "d-tree", file: "factory: default\nrepo-factories: { web: default }\n", factories: ["default"] }), "repos/web"));

  const { found } = await listSpaces(await startRemote(t));
  const whole = `<path> names the factory ${long}, which the space doesn't have.`;
  assert.deepEqual(found!.spaces.map(({ name, why }) => [name, why]), [
    ["a-token", "<path> names the factory <token>, which the space doesn't have."],
    ["b-long", `${whole.slice(0, 4000)} … (cut, ${whole.length.toLocaleString("en-US")} characters in all)`],
    ["c my space", "<path> is for acme/app, not for the repo in <path>, which has no remote on GitHub"],
    ["d-tree", null],
  ]);
  assert.equal(found!.spaces[3]!.repos.find(({ name }) => name === "web")?.why, "Its hive.yaml names a factory for the repo web, but its link leads to <path>, and not to the repo's main folder, which is <path>.");
});
