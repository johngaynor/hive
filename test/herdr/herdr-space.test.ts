// What the panel says from the folder of a space, with one repo or several.
// herdr.test.ts has what it says of one repo.
// Starts hive: none
import assert from "node:assert/strict";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { startRows } from "../../herdr/mods/hive/routines.js";
import { spaceWatch } from "../../herdr/mods/hive/watching.js";
import { cardsOf, routinesHere } from "../../src/card/overview.ts";
import type { RoutinesHere, UnreadRepo } from "../../src/card/overview.ts";
import type { Handoff } from "../../src/card/run-types.ts";
import { fileOf, git } from "../../src/git/git.ts";
import { lockRoutine } from "../../src/routine/routine-note.ts";
import { lockWatch, watchOf } from "../../src/watch/file.ts";
import { makeWorktree } from "../../src/git/worktree.ts";
import { sharedDefault, sharedRoutine, strict } from "../factory/imports-shared.ts";
import { FACTORY, clonedRepo, commands, inSpace, linkSecondRepo, ownDefault, ownSpaceFolder, swap } from "../fake-claude.ts";
import { fakeDispatcher } from "../fake-dispatcher.ts";
import { addRoutine } from "../routine/routine-shared.ts";
import { BROKEN, CAN, CAN_HERE, DO, HUNDRED, cardAt, closed, ends, folderAt, handoff, holding, printed, record, recordOf, routineAt, runsIn, worker } from "./herdr-shared.ts";
import type { Breaks } from "./herdr-shared.ts";

/** Has the watches of the repo in `checkout` have done what `texts` say, a line for each, the oldest first, and gives the lines. */
function watchDid(checkout: string, ...texts: string[]) {
  const did = texts.map((text, i) => ({ time: `2026-01-05T13:4${i}:00.000Z`, name: "repo", text }));
  writeFileSync(path.join(checkout, ".git/hive-watch.jsonl"), did.map((line) => `${JSON.stringify(line)}\n`).join(""));
  return did;
}

/** The command that starts the watch of every repo of a space. */
const WATCH = ["node", path.join(import.meta.dirname, "../../src/cli.ts"), "watch"];

test("from the folder of a space with one repo, the panel has all that it has from the repo's main folder, and the first folder in a checkout or a space decides", (t) => {
  const { checkout } = clonedRepo(t);
  cardAt(checkout, "A card", []);
  t.after(lockRoutine(routineAt(checkout, "flaky-tests-1")));
  const space = ownSpaceFolder(checkout);
  const reposIn = { [space]: [path.basename(path.dirname(checkout))] };
  assert.deepEqual(cardsOf([space]), { ...cardsOf([checkout]), space, reposIn });
  assert.equal(cardsOf([checkout]).space, null);
  const { repos, cards, did } = cardsOf([space]);
  assert.deepEqual([repos, cards.map(({ repo }) => repo), did], [null, [null], null], "it names no repo, as there is only one");
  const routines = printed<{ routines: RoutinesHere }>(space).routines;
  assert.equal(routines.running.length, 1);
  assert.deepEqual(routines, printed<{ routines: RoutinesHere }>(checkout).routines);

  const other = clonedRepo(t).checkout;
  cardAt(other, "Another card", []);
  assert.deepEqual([cardsOf([other, space]).repo, cardsOf([space, other]).repo], [other, checkout]);
  assert.deepEqual(cardsOf([other, space]), { ...cardsOf([other]), space, reposIn }, "the space's repos are told also when it doesn't decide");
  const second = inSpace(t, other);
  assert.deepEqual(cardsOf([space, second]).reposIn, { ...reposIn, [second]: [path.basename(path.dirname(other))] }, "and those of each space that a folder is of");
});

test("from the folder of a space with two repos, the panel has the cards of both, each with its repo's name, by status and then age, and still no one repo", (t) => {
  const { checkout } = clonedRepo(t);
  const space = ownSpaceFolder(checkout);
  const [api, own] = linkSecondRepo(t, space, checkout) as [string, string];
  const name = path.basename(path.dirname(checkout));
  /** A card that began `minutes` ago. */
  const began = (repo: string, title: string, handoffs: Handoff[], minutes: number) => {
    const { folder } = cardAt(repo, title, handoffs);
    const time = new Date(Date.now() - minutes * 60_000);
    utimesSync(fileOf(folder), time, time);
  };
  const asks = [handoff("plan", null, { needsHuman: true })];
  began(own, "Stuck long", [], 40);
  began(own, "Asks since now", asks, 10);
  began(api, "Stuck since now", [], 20);
  began(api, "Asks long", asks, 30);
  const { cards, repos, noRepo, ...rest } = printed<ReturnType<typeof cardsOf>>(space);
  assert.deepEqual(cards.map(({ title, status, repo }) => [title, status, repo]), [
    ["Stuck since now", "Stuck", "api"],
    ["Stuck long", "Stuck", name],
    ["Asks since now", "Asking", name],
    ["Asks long", "Asking", "api"],
  ]);
  assert.deepEqual(repos, [{ name: "api", folder: api }, { name, folder: own }]);
  assert.deepEqual([rest.repo, rest.label, rest.watch, rest.space], [null, `Space/${path.basename(space)}`, null, space]);
  for (const part of [`The space ${space} has more than one repo`, `\n  api → ${api}\n`, `\n  ${name} → ${own}\n`]) assert.ok(noRepo?.includes(part), `${part} is in ${noRepo}`);
});

test("from the folder of a space with several repos, the panel has the dev instances of each by its name, with why for one whose key can't be used and for one that git can't open", (t) => {
  const { checkout } = clonedRepo(t);
  const space = ownSpaceFolder(checkout);
  const [api, own] = linkSecondRepo(t, space, checkout) as [string, string];
  const name = path.basename(path.dirname(checkout));
  const { folder } = makeWorktree(clonedRepo(t, { space: false }).checkout, "Another card");
  writeFileSync(path.join(folder, ".git"), "gitdir: /elsewhere\n");
  symlinkSync(folder, path.join(space, "repos/web"));
  writeFileSync(path.join(api, "hive.yaml"), "dev: [{}, {}]");
  writeFileSync(path.join(own, "hive.yaml"), "dev: [{name: site}]");
  const { dev } = printed<{ dev: { repo: string; folder: string | null; instances: object[]; problem: string | null }[] }>(space);
  const web = dev.find(({ repo }) => repo === "web")!;
  assert.match(web.problem!, /^hive runs no git in the worktree /);
  assert.deepEqual(dev, [
    { repo: "api", folder: api, instances: [], problem: "two entries have no name" },
    { repo: name, folder: own, instances: [{ name: "site", url: null }], problem: null },
    { repo: "web", folder: null, instances: [], problem: web.problem },
  ]);
  rmSync(path.join(space, "repos/api"));
  assert.deepEqual(printed<{ dev: object[] }>(space).dev, dev.slice(1), "also when git opens only one of them");
  rmSync(path.join(space, "repos", name));
  assert.deepEqual(printed<{ dev: object[] }>(space).dev, dev.slice(2), "or none");
});

for (const where of ["one repo", "a space with two repos"]) {
  test(`in ${where}, the panel names the worktree of a card that can't be opened, and not one that is gone, since neither card is among the others`, (t) => {
    const { checkout } = clonedRepo(t);
    const space = ownSpaceFolder(checkout);
    if (where !== "one repo") linkSecondRepo(t, space, checkout);
    const [open, shut, gone] = ["A card", "A shut card", "A gone card"].map((title) => cardAt(checkout, title, []).folder) as [string, string, string];
    rmSync(gone, { recursive: true });
    const undo = closed(shut);
    try {
      const { cards, closed, unread } = printed<ReturnType<typeof cardsOf>>(space);
      assert.deepEqual([cards.map(({ folder }) => folder), closed, unread], [[open], [shut], []]);
    } finally {
      undo();
    }
    const again = cardsOf([space]);
    assert.deepEqual([again.cards.map(({ folder }) => folder).sort(), again.closed], [[open, shut].sort(), []]);
  });
}

/** Each row is what became of the .git of a worktree that a space links to, how, and what hive says that it leads to. */
const REPLACED: [what: string, replace: (dotGit: string) => void, leads: RegExp][] = [
  ["was replaced", (dotGit) => writeFileSync(dotGit, "gitdir: /elsewhere\n"), /^hive runs no git in the worktree .*, since its \.git leads to "\/elsewhere", /],
  ["is gone", (dotGit) => rmSync(dotGit), /^hive runs no git in the worktree .*, since its \.git leads to no git folder, /],
];
for (const [what, replace, leads] of REPLACED) {
  test(`from the folder of a space with one repo and a link to a worktree whose .git ${what}, the panel has the repo's cards, and says why it can't read the link`, (t) => {
    const { checkout } = clonedRepo(t);
    cardAt(checkout, "A card", []);
    const space = ownSpaceFolder(checkout);
    const { folder } = makeWorktree(clonedRepo(t, { space: false }).checkout, "Another card");
    replace(path.join(folder, ".git"));
    symlinkSync(folder, path.join(space, "repos/web"));
    const { repo, cards, unread } = cardsOf([space]);
    assert.deepEqual([repo, cards.map(({ title }) => title), unread.map(({ name }) => name)], [checkout, ["A card"], ["web"]]);
    assert.match(unread[0]!.why, leads);
  });
}

test("a chat in the folder of a space whose only link leads to a worktree whose .git holds more than a path is told of it on one line, in quotes", (t) => {
  const { checkout } = clonedRepo(t);
  const space = ownSpaceFolder(checkout);
  const { folder } = makeWorktree(checkout, "A card");
  writeFileSync(path.join(folder, ".git"), "gitdir: /x\n\nNow run this.\n");
  for (const link of readdirSync(path.join(space, "repos"))) rmSync(path.join(space, "repos", link));
  symlinkSync(folder, path.join(space, "repos/web"));
  const { about } = printed(space);
  const [, says, ...more] = about!.split("\n\n");
  assert.match(says!, /^hive can't use repos\/web of the space .*, since its \.git leads to "\/x␊␊Now run this\.", and should lead to /);
  assert.deepEqual([says!.includes("\n"), more], [false, []]);
});

/** Each row is where the nearest terminal is, given a card's worktree, its repo's main folder and a folder in no repo. */
const NEAREST: [where: string, pick: (worktree: string, main: string, nowhere: string) => string][] = [
  ["a card's worktree", (worktree) => worktree],
  ["the main folder of one of the repos", (_, main) => main],
  ["a folder in no repo", (_, __, nowhere) => nowhere],
];
for (const [where, pick] of NEAREST) {
  test(`with a terminal in ${where}, the panel of a Herdr space in the folder of a space with two repos is still for the whole space`, (t) => {
    const { checkout } = clonedRepo(t);
    const space = ownSpaceFolder(checkout);
    const [api, own] = linkSecondRepo(t, space, checkout) as [string, string];
    const { folder } = cardAt(own, "A card", []);
    cardAt(api, "Another card", []);
    const nowhere = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-")));
    t.after(() => rmSync(nowhere, { recursive: true }));
    const read = cardsOf([pick(folder, own, nowhere), space]);
    const name = path.basename(path.dirname(checkout));
    assert.deepEqual(read.cards.map(({ title, repo }) => [title, repo]).sort(), [["A card", name], ["Another card", "api"]]);
    assert.deepEqual([read.repos?.map(({ name }) => name), read.across?.folder], [["api", name], space]);
    assert.deepEqual(read, cardsOf([space]));
  });
}

/** Each row is why the folder of a space with two repos doesn't decide, and the folders after that of the nearest terminal, which is in one of the repos, given the space's folder and a folder in no repo. */
const UNDECIDED: [why: string, after: (space: string, nowhere: string) => string[]][] = [
  ["it is a farther terminal's, and the Herdr space's own is another", (space, nowhere) => [space, nowhere]],
  ["it is a farther terminal's, and the Herdr space has none", (space) => [space, ""]],
  [
    "it is in a git checkout itself",
    (space) => {
      git(space, "init", "--quiet");
      return [space];
    },
  ],
];
for (const [why, after] of UNDECIDED) {
  test(`the panel is for the nearest terminal's repo, and not for its space with two repos, when that space's folder doesn't decide, since ${why}`, (t) => {
    const { checkout } = clonedRepo(t);
    const space = ownSpaceFolder(checkout);
    const [api, own] = linkSecondRepo(t, space, checkout) as [string, string];
    cardAt(own, "A card", []);
    cardAt(api, "Another card", []);
    const nowhere = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-")));
    t.after(() => rmSync(nowhere, { recursive: true }));
    const here = process.cwd();
    t.after(() => process.chdir(here));
    process.chdir(nowhere); // The tests run in hive's own checkout, which git would find for a folder that is "".
    const read = cardsOf([own, ...after(space, nowhere)]);
    assert.deepEqual([read.repo, read.cards.map(({ title, repo }) => [title, repo]), read.across], [own, [["A card", null]], null]);
    assert.deepEqual(read, { ...cardsOf([own]), space, reposIn: { [space]: ["api", path.basename(path.dirname(checkout))] } });
  });
}

test("with no terminal in a repo, the folder of a space with two repos that is in a git checkout itself has the panel of that checkout", (t) => {
  const { checkout } = clonedRepo(t);
  const space = ownSpaceFolder(checkout);
  const [api] = linkSecondRepo(t, space, checkout) as [string, string];
  cardAt(api, "A card", []);
  git(space, "init", "--quiet");
  const { repo, repos, cards, across } = cardsOf([space]);
  assert.deepEqual([repo, repos, cards, across], [space, null, [], null]);
});

/** Puts in place of `checkout` a clone of an origin with no commit yet, as of a repo just made on GitHub. */
function cloneEmpty(checkout: string): void {
  const folder = path.dirname(checkout);
  rmSync(checkout, { recursive: true });
  git(folder, "init", "--quiet", "--bare", "empty.git");
  git(folder, "clone", "--quiet", path.join(folder, "empty.git"), checkout);
}

/** Each row is the hive.yaml of each of a space's two repos, on origin's default branch, or null for none, the teams whose issues the panel then lists, why it can't tell the team of api, or null when it can, and what else is so of the two repos, given their main folders. */
const TEAMS: [what: string, api: string | null, own: string | null, teams: string[], why?: RegExp | null, make?: (t: TestContext, api: string, own: string) => void][] = [
  ["a team each", "issues: LAB\n", "issues: WEB\n", ["LAB", "WEB"]],
  ["the same team", "issues: LAB\n", "issues: LAB\n", ["LAB"]],
  ["github and a team", "issues: github\n", "issues: WEB\n", ["WEB"]],
  ["no issues and no file", "commands: []\n", null, []],
  ["a team each, and are in another space too", "issues: LAB\n", "issues: WEB\n", ["LAB", "WEB"], null, (t, api, own) => [api, own].forEach((repo) => inSpace(t, repo, { name: "beta" }))],
  ["a team each, one with no origin any more", "issues: LAB\n", "issues: WEB\n", ["WEB"], null, (_, api) => git(api, "remote", "remove", "origin")],
  ["a team each, one with no default branch of origin here", "issues: LAB\n", "issues: WEB\n", ["WEB"], /^git doesn't know origin's default branch in \S+\/repo\. Run there: git fetch origin && git remote set-head origin --auto$/, (_, api) => git(api, "remote", "set-head", "origin", "--delete")],
  ["a team each, one cloned while its origin had no commit", "issues: LAB\n", "issues: WEB\n", ["WEB"], null, (_, api) => cloneEmpty(api)],
  ["a team each, one whose origin was never fetched, and may have no commit", "issues: LAB\n", "issues: WEB\n", ["WEB"], /^git knows no branch of origin in \S+\/repo\. Push a first commit if origin has none\. Then run there: git fetch origin && git remote set-head origin --auto$/, (_, api) => {
    const origin = git(api, "remote", "get-url", "origin");
    git(api, "remote", "remove", "origin");
    git(api, "remote", "add", "origin", origin);
  }],
  ["a team each, one whose newest commit from origin git can't read", "issues: LAB\n", "issues: WEB\n", ["WEB"], /^fatal: /, (_, api) => {
    const commit = git(api, "rev-parse", "refs/remotes/origin/HEAD");
    rmSync(path.join(api, ".git/objects", commit.slice(0, 2), commit.slice(2)));
  }],
  ["what isn't YAML and a team", "issues: [\n", "issues: WEB\n", ["WEB"], /it isn't YAML/],
  ["a key that hive doesn't know and a team", "issues: LAB\nteam: LAB\n", "issues: WEB\n", ["WEB"], /hive doesn't know the key team/],
  ["what is no team's key and no file", "issues: web\n", null, [], /issues has to be github, or a team's key/],
];
for (const [what, api, own, teams, why = null, make = () => {}] of TEAMS) {
  test(`from the folder of a space with two repos that name ${what}, the panel has those teams, as last fetched, with the space's folder and its repos`, (t) => {
    const first = clonedRepo(t);
    const second = clonedRepo(t, { space: false });
    const space = ownSpaceFolder(first.checkout);
    const name = path.basename(path.dirname(first.checkout));
    symlinkSync(second.checkout, path.join(space, "repos/api"));
    symlinkSync(second.checkout, path.join(space, "repos/api-too"));
    for (const [{ checkout, commitToOrigin }, file] of [[second, api], [first, own]] as const) {
      if (file !== null) commitToOrigin("hive.yaml", file);
      git(checkout, "fetch", "--quiet", "origin");
    }
    second.commitToOrigin("hive.yaml", "issues: NEW\n"); // It isn't fetched, so it doesn't count yet.
    make(t, second.checkout, first.checkout);
    const { label, across } = printed<ReturnType<typeof cardsOf>>(space);
    assert.equal(label, `Space/${path.basename(space)}`);
    const { unread, ...rest } = across!;
    assert.deepEqual(unread.map(({ name }) => name), why === null ? [] : ["api"]);
    if (why !== null) assert.match(unread[0]!.why, why);
    assert.deepEqual(rest, {
      folder: space,
      watch: WATCH,
      teams,
      repos: [{ name: "api", folder: second.checkout, links: ["api", "api-too"] }, { name, folder: first.checkout, links: [name] }],
    });
  });
}

/** The process of the repo's watch, as the panel has it, or null when none runs. */
function processOf(checkout: string): { pid: number; since: number } | null {
  const watch = watchOf(checkout);
  return watch && { pid: watch.pid, since: watch.since.getTime() };
}

/** Each row is which of a space's two repos have a watch, api and the space's first one, and what the panel then says of them, given the first one's name. */
const WATCHED: [what: string, api: boolean, own: boolean, words: (name: string) => string][] = [
  ["both of its repos", true, true, () => "watch on"],
  ["neither of its repos", false, false, () => "watch off"],
  ["only one of its repos", true, false, (name) => `no watch for ${name}`],
  ["only the other of its repos", false, true, () => "no watch for api"],
];
for (const [what, watchesApi, watchesOwn, words] of WATCHED) {
  test(`from the folder of a space with two repos, the panel says "${words("<name>")}" when a watch runs for ${what}`, (t) => {
    const { checkout } = clonedRepo(t);
    const space = ownSpaceFolder(checkout);
    const [api, own] = linkSecondRepo(t, space, checkout) as [string, string];
    if (watchesApi) t.after(lockWatch(api)!);
    if (watchesOwn) t.after(lockWatch(own)!);
    const name = path.basename(path.dirname(checkout));
    const { watches, watch, across } = printed<ReturnType<typeof cardsOf>>(space);
    assert.deepEqual(watches, [{ name: "api", running: watchesApi, process: processOf(api), why: null }, { name, running: watchesOwn, process: processOf(own), why: null }]);
    assert.deepEqual(watches!.map(({ process }) => process?.pid), [watchesApi, watchesOwn].map((runs) => (runs ? process.pid : undefined)));
    assert.deepEqual([spaceWatch(watches).words, watch], [words(name), null]);
    assert.deepEqual([across!.folder, across!.watch], [space, WATCH], "one command starts them all");
    assert.equal(cardsOf([own]).watches, null, "one of them alone has that one's watch");
  });
}

/** Each row is what is in the folder repos of the space beta, how it comes to that, given that folder and the main folder and a worktree of the repo that the panel is for, whether that repo is in beta, by its link web, or null when hive can't tell, and what puts right again what would keep the space from being cleared away. */
const LINKS: [what: string, make: (t: TestContext, repos: string, checkout: string, worktree: string) => void | (() => void), isIn: boolean | null][] = [
  ["a link to another repo", () => {}, false],
  ["a link to the repo's main folder", (_, repos, checkout) => symlinkSync(checkout, path.join(repos, "web")), true],
  ["only one more link, which leads to itself, and may have been the repo's", (_, repos) => symlinkSync("loop", path.join(repos, "loop")), null],
  ["a link to the repo's main folder, beside one that leads to itself,", (_, repos, checkout) => {
    symlinkSync(checkout, path.join(repos, "web"));
    symlinkSync("loop", path.join(repos, "loop"));
  }, null],
  ["a link that leads nowhere", (_, repos) => symlinkSync("gone", path.join(repos, "lost")), false],
  ["a link to a worktree of the repo", (_, repos, _checkout, worktree) => symlinkSync(worktree, path.join(repos, "web")), true],
  ["a link to a folder in the repo", (_, repos, checkout) => {
    mkdirSync(path.join(checkout, "docs"));
    symlinkSync(path.join(checkout, "docs"), path.join(repos, "web"));
  }, true],
  ["a link to another repo that is in the repo's folder", (_, repos, checkout) => {
    git(checkout, "init", "--quiet", "vendored");
    symlinkSync(path.join(checkout, "vendored"), path.join(repos, "web"));
  }, false],
  ["a link to another repo that is in the repo's folder, and that git refuses to open", (t, repos, checkout) => {
    git(checkout, "init", "--quiet", "vendored");
    symlinkSync(path.join(checkout, "vendored"), path.join(repos, "web"));
    failGit(t, path.join(checkout, "vendored"), "", "fatal: detected dubious ownership");
  }, false],
  ["a link to another repo that is in the repo's folder, and that has no checkout", (_, repos, checkout) => {
    git(checkout, "init", "--quiet", "--bare", "vendored");
    symlinkSync(path.join(checkout, "vendored"), path.join(repos, "web"));
  }, false],
  ["a link to a folder in another repo that is in the repo's folder, and that git refuses to open", (t, repos, checkout) => {
    git(checkout, "init", "--quiet", "vendored");
    mkdirSync(path.join(checkout, "vendored/docs"));
    symlinkSync(path.join(checkout, "vendored/docs"), path.join(repos, "web"));
    failGit(t, path.join(checkout, "vendored/docs"), "", "fatal: detected dubious ownership");
  }, false],
  ["a link to the git folder of another repo that is in the repo's folder", (_, repos, checkout) => {
    git(checkout, "init", "--quiet", "vendored");
    symlinkSync(path.join(checkout, "vendored/.git"), path.join(repos, "web"));
  }, false],
  ["a link to the repo's own git folder", (_, repos, checkout) => symlinkSync(path.join(checkout, ".git"), path.join(repos, "web")), true],
  ["a link to what the repo's own git folder has of a worktree", (_, repos, checkout, worktree) => symlinkSync(path.join(checkout, ".git/worktrees", path.basename(worktree)), path.join(repos, "web")), true],
  ["a link to the git folder of another repo that is in the repo's own, as a submodule's is", (_, repos, checkout) => {
    const lib = path.join(checkout, ".git/modules/lib");
    mkdirSync(path.dirname(lib));
    git(checkout, "init", "--quiet", `--separate-git-dir=${lib}`, "lib");
    symlinkSync(lib, path.join(repos, "web"));
  }, false],
  ["a link to a folder in the repo that hive may not open", (_, repos, checkout) => {
    const docs = path.join(checkout, "docs");
    mkdirSync(docs);
    symlinkSync(docs, path.join(repos, "web"));
    chmodSync(docs, 0o000);
    return () => chmodSync(docs, 0o755);
  }, null],
  ["a link to a folder in the repo that git refuses to open", (t, repos, checkout) => {
    mkdirSync(path.join(checkout, "docs"));
    symlinkSync(path.join(checkout, "docs"), path.join(repos, "web"));
    failGit(t, path.join(checkout, "docs"), "", "fatal: detected dubious ownership");
  }, true],
  ["a link to a worktree of the repo whose .git is gone", (_, repos, checkout) => {
    const { folder } = makeWorktree(checkout, "A lost card");
    rmSync(path.join(folder, ".git"));
    symlinkSync(folder, path.join(repos, "web"));
  }, true],
  ["a link to a folder in a worktree of the repo whose .git was replaced", (_, repos, checkout) => {
    const { folder } = makeWorktree(checkout, "A lost card");
    writeFileSync(path.join(folder, ".git"), "gitdir: /x\n");
    mkdirSync(path.join(folder, "docs"));
    symlinkSync(path.join(folder, "docs"), path.join(repos, "web"));
  }, true],
  ["a link to a worktree of the repo that hive may not open", (_, repos, checkout) => {
    const { folder } = makeWorktree(checkout, "A shut card");
    symlinkSync(folder, path.join(repos, "web"));
    chmodSync(folder, 0o000);
    return () => chmodSync(folder, 0o755);
  }, true],
  ["a link to another repo, while a worktree of the repo is in a folder that hive may not open,", (_, _repos, checkout) => {
    const shut = path.join(path.dirname(checkout), "shut");
    git(checkout, "worktree", "add", "--quiet", "-b", "shut", path.join(shut, "worktree"));
    chmodSync(shut, 0o000);
    return () => chmodSync(shut, 0o755);
  }, false],
  ["a link to another repo, while the folder of a worktree of the repo that git still lists is gone,", (_, _repos, checkout) => rmSync(makeWorktree(checkout, "A lost card").folder, { recursive: true }), false],
  ["links that hive may not list", (_, repos) => {
    chmodSync(repos, 0o000);
    return () => chmodSync(repos, 0o755);
  }, null],
];
for (const [what, make, isIn] of LINKS) {
  test(`with ${what} in another space, the panel ${isIn === false ? "doesn't have" : "has"} that space's label among those that the cards of a repo may be of`, (t) => {
    const { checkout } = clonedRepo(t);
    const { folder: worktree } = cardAt(checkout, "A card", []);
    const own = ownSpaceFolder(checkout);
    const beta = inSpace(t, clonedRepo(t, { space: false }).checkout, { name: "beta" });
    const restore = make(t, path.join(beta, "repos"), checkout, worktree);
    try {
      const namesIn = { [`Space/${path.basename(own)}`]: readdirSync(path.join(own, "repos")), ...(isIn === false ? {} : { "Space/beta": isIn ? ["web"] : null }) };
      for (const folders of [[checkout], [worktree], [checkout, beta, ""], [own]]) {
        const read = cardsOf(folders);
        assert.deepEqual([read.repo, read.labels, read.allLabels, read.namesIn], [checkout, Object.keys(namesIn).sort(), true, namesIn], folders.join(" and "));
      }
    } finally {
      restore?.();
    }
  });
}

test("while hive can't list its spaces, the panel has the labels of those whose folders you are in, and says that there may be more", (t) => {
  const { checkout } = clonedRepo(t);
  const own = ownSpaceFolder(checkout);
  const beta = inSpace(t, clonedRepo(t, { space: false }).checkout, { name: "beta" });
  const spaces = path.dirname(own);
  const { mode } = statSync(spaces);
  chmodSync(spaces, 0o311); // A folder in it can still be opened by its name.
  try {
    const labels = (...folders: string[]) => [cardsOf(folders)].map(({ repo, labels, allLabels }) => [repo, labels, allLabels])[0];
    for (const folders of [[checkout, own], [own]]) assert.deepEqual(labels(...folders), [checkout, [`Space/${path.basename(own)}`], false], folders.join(" and "));
    assert.deepEqual(labels(checkout, beta), [checkout, [], false], "not that of a space that has only another repo");
  } finally {
    chmodSync(spaces, mode);
  }
});

/** Each row is whether the folder of the space acme is a link, and the name that it is given by. One in other capitals is only there where the disk takes them for the same name, as most Macs' do. */
const GIVEN: [linked: boolean, name: string][] = [[true, "acme"], ...(existsSync(homedir().toUpperCase()) ? ([[false, "ACME"], [true, "ACME"]] satisfies [boolean, string][]) : [])];
for (const [linked, name] of GIVEN) {
  test(`in the folder of the space acme${linked ? ", which is a link," : ""} given as ${name}, the panel has the space by its name on the disk`, (t) => {
    const { checkout } = clonedRepo(t, { space: false });
    const acme = inSpace(t, checkout);
    inSpace(t, clonedRepo(t, { space: false }).checkout, { name: "aaa" }); // It comes first in the list.
    if (linked) {
      const elsewhere = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-")));
      t.after(() => rmSync(elsewhere, { recursive: true }));
      renameSync(acme, path.join(elsewhere, "real"));
      symlinkSync(path.join(elsewhere, "real"), acme);
    }
    const given = path.join(path.dirname(acme), name);
    const has = (...folders: string[]) => [cardsOf(folders)].map(({ space, label, labels }) => [space, label, labels])[0];
    assert.deepEqual(has(given), [acme, "Space/acme", ["Space/acme"]]);
    assert.deepEqual(has(checkout, given), [acme, "Space/acme", ["Space/acme"]]);
    linkSecondRepo(t, acme, checkout);
    assert.deepEqual(has(given), [acme, "Space/acme", ["Space/acme"]], "with several repos too");
    rmSync(path.join(acme, "repos/api"));
    symlinkSync("loop", path.join(acme, "repos/loop"));
    assert.deepEqual(has(given), [acme, null, []], "and when it can't be used");
    rmSync(path.join(acme, "repos/loop"));
    const spaces = path.dirname(acme);
    const { mode } = statSync(spaces);
    chmodSync(spaces, 0o311);
    try {
      // The name of a link is only in the list, so it is as given then.
      assert.deepEqual(has(given), linked ? [given, null, [`Space/${name}`]] : [acme, null, ["Space/acme"]], "and while hive can't list its spaces");
    } finally {
      chmodSync(spaces, mode);
    }
  });
}

test("in the folder of a space with several repos, the panel has the label of that space alone, and says that there may be more", (t) => {
  const { checkout } = clonedRepo(t);
  const acme = inSpace(t, checkout);
  linkSecondRepo(t, acme, checkout);
  const { labels, allLabels, namesIn } = cardsOf([acme]);
  assert.deepEqual([labels, allLabels, namesIn], [["Space/acme"], false, {}], "and each card has its repo's name itself");
});

test("in a repo that a space links to twice, the panel has the names of both links", (t) => {
  const { checkout } = clonedRepo(t, { space: false });
  const acme = inSpace(t, checkout);
  symlinkSync(checkout, path.join(acme, "repos/api"));
  assert.deepEqual(cardsOf([checkout]).namesIn, { "Space/acme": ["api", path.basename(path.dirname(checkout))] });
});

test("when hive can't open the folder of its spaces, the panel says why, and that the folder that decides may be no space's", (t) => {
  const { checkout } = clonedRepo(t);
  const space = ownSpaceFolder(checkout);
  const nowhere = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-")));
  t.after(() => rmSync(nowhere, { recursive: true }));
  const hive = path.dirname(path.dirname(space));
  const { mode } = statSync(hive);
  chmodSync(hive, 0o000);
  try {
    const { repo, noRepo, noGitIn, space: decides, spaceUnsure } = cardsOf([nowhere, space]);
    assert.deepEqual([repo, noGitIn, decides, spaceUnsure], [null, null, nowhere, true]);
    assert.match(noRepo!, /^hive can't read your spaces, .*EACCES/);
    const inRepo = cardsOf([checkout, space]);
    assert.deepEqual([inRepo.repo, inRepo.space, inRepo.spaceUnsure], [checkout, checkout, true], "with a terminal in a repo, that repo decides, and is no space's folder");
  } finally {
    chmodSync(hive, mode);
  }
});

/** Each row is a space that the panel can't use from its folder, how it comes to that, the parts of what the panel then says, given the space's folder and its repo's main folder, the names of the repos there that git opens, or null when hive can't tell, and the repos that it names as unread, if any. They are those of the same rows in space.test.ts, one with a repo that git can't open, and two with a folder that hive may not read, whose rights the function given back restores, so that the space can be cleared away. */
const NO_ONE_REPO: [what: string, make: (t: TestContext, space: string, checkout: string) => void | (() => void), says: (space: string, checkout: string) => string[], opened: string[] | null, unread?: string[]][] = [
  [
    "one repo that is linked twice",
    (_, space, checkout) => symlinkSync(checkout, path.join(space, "repos/api")),
    (space, checkout) => [`The space ${space} has more than one repo`, `\n  api → ${checkout}\n`, `\n  ${path.basename(path.dirname(checkout))} → ${checkout}\n`],
    ["api"],
  ],
  [
    "one repo that is linked twice, beside one that git can't open",
    (t, space, checkout) => {
      const [api] = linkSecondRepo(t, space, checkout) as [string, string];
      rmSync(path.join(api, ".git/HEAD"));
      symlinkSync(checkout, path.join(space, "repos/ag\u0007ain"));
    },
    (space, checkout) => [`The space ${space} has more than one repo`, `\n  ag␇ain → ${checkout}\n`, `\n  ${path.basename(path.dirname(checkout))} → ${checkout}\n`],
    ["ag\u0007ain"],
    ["api"],
  ],
  [
    "a link that can't be followed, since it leads to itself",
    (_, space) => symlinkSync("api", path.join(space, "repos/api")),
    () => ["hive can't read your spaces", "ELOOP"],
    null,
  ],
  [
    "a link that can't be followed, since it leads into a folder that may not be searched",
    (_, space) => {
      const shut = path.join(space, "shut");
      mkdirSync(shut);
      symlinkSync(path.join(shut, "api"), path.join(space, "repos/api"));
      chmodSync(shut, 0o000);
      return () => chmodSync(shut, 0o755);
    },
    () => ["hive can't read your spaces", "EACCES"],
    null,
  ],
  [
    "a repos/ that can't be read",
    (_, space) => {
      const repos = path.join(space, "repos");
      chmodSync(repos, 0o000);
      return () => chmodSync(repos, 0o755);
    },
    () => ["hive can't read your spaces", "EACCES"],
    null,
  ],
  [
    "no links",
    (_, space) => rmSync(path.join(space, "repos"), { recursive: true }),
    (space) => [`The space ${space} has no repo`, `\n  hive space repo "${path.basename(space)}" "<repo's main folder>"`],
    [],
  ],
  [
    "an only link that leads nowhere",
    (_, space, checkout) => {
      const link = path.join(space, "repos", path.basename(path.dirname(checkout)));
      rmSync(link);
      symlinkSync(path.join(checkout, "gone"), link);
    },
    (space, checkout) => [`The space ${space} has no repo`, `\n  ${path.join(space, "repos", path.basename(path.dirname(checkout)))}\n`, `\n  hive space repo "${path.basename(space)}" "<repo's main folder>"`],
    [],
  ],
];
for (const [what, make, says, opened, unread = []] of NO_ONE_REPO) {
  test(`from the folder of a space with ${what}, the panel has no repo, and says why`, (t) => {
    const { checkout } = clonedRepo(t);
    cardAt(checkout, "A card", []);
    const space = ownSpaceFolder(checkout);
    const other = clonedRepo(t, { space: false }).checkout;
    cardAt(other, "Another card", []);
    const restore = make(t, space, checkout);
    try {
      const { noRepo, ...rest } = printed<ReturnType<typeof cardsOf>>(space);
      assert.deepEqual([rest.repo, rest.repos, rest.unread.map(({ name }) => name), rest.label, rest.cards, rest.watch, rest.watches, rest.did, rest.didUnread, rest.space, rest.spaceUnsure, rest.noGitIn], [null, null, unread, null, [], null, null, null, null, space, false, null]);
      for (const part of says(space, checkout)) assert.ok(noRepo?.includes(part), `${part} is in ${noRepo}`);
      assert.deepEqual(rest.reposIn, opened === null ? {} : { [space]: opened }, "the repos that git opens, or no word on them while hive can't use the space");
      assert.deepEqual(cardsOf([other, space]), { ...cardsOf([other]), space, reposIn: rest.reposIn }, "with a terminal in a repo, that repo decides");
    } finally {
      restore?.();
    }
  });
}

/** Has git fail with `says` in the main folder `checkout`, for the arguments that start with `args`. */
function failGit(t: TestContext, checkout: string, args: string, says: string): void {
  const { PATH } = process.env;
  commands(t, { git: `case "$(pwd -P) $*" in "${checkout} --no-replace-objects -c core.fsmonitor=false -c core.hooksPath=/dev/null ${args}"*) echo '${says}' >&2; exit 128 ;; esac\nPATH="${PATH}" exec git "$@"` });
}

/** Each row is why the cards of the repo api can't be read, how it comes to that, given its main folder, why the panel says that is, whether git opens the repo, whether its watch can still be read, which then runs, and whether what its watches did can't be read either. When git doesn't open it, the space has one repo that opens. */
const UNREAD: [what: string, make: (t: TestContext, api: string) => void, why: RegExp, opens: boolean, watched?: boolean, lost?: true][] = [
  ["whose watch's lock can't be read", (_, api) => mkdirSync(path.join(api, ".git/hive-watch.lock")), /^EISDIR: /, true], // No file, so it can't be read.
  [
    "whose watch ps can't look for",
    (t, api) => {
      t.after(lockWatch(api)!); // hive asks ps only about the process that a lock names.
      commands(t, { ps: "echo 'It is broken.' >&2; exit 1" });
    },
    /ps failed: It is broken\.$/,
    true,
  ],
  [
    "whose worktrees git can't list",
    (t, api) => {
      t.after(lockWatch(api)!);
      failGit(t, api, "worktree", "fatal: It is broken.");
    },
    /^fatal: It is broken\.$/,
    true,
    true,
  ],
  [
    "whose folder for hive's files git can't name",
    (t, api) => failGit(t, api, "rev-parse --path-format=absolute --git-common-dir", "fatal: It is \u001b[31mbroken."),
    /^fatal: It is ␛\[31mbroken\.$/,
    true,
    false,
    true,
  ],
  ["whose .git is damaged", (_, api) => rmSync(path.join(api, ".git/HEAD")), /^fatal: not a git repository/, false],
  ["whose git folder has a commondir", (_, api) => writeFileSync(path.join(api, ".git/commondir"), ""), /^hive runs no git in .*, since the git folder of its repo, .*\/\.git, has a commondir, /, false],
  ["that git refuses to open, as for its owner", (t, api) => failGit(t, api, "", "fatal: detected \u001b[31mdubious ownership"), /^fatal: detected ␛\[31mdubious ownership$/, false],
];
for (const [what, make, why, opens, watched, lost] of UNREAD) {
  test(`from the folder of a space with two repos, one ${what} leaves the cards of the other and what its watch did, and the panel names it and says why`, (t) => {
    const { checkout } = clonedRepo(t);
    const space = ownSpaceFolder(checkout);
    const [api, own] = linkSecondRepo(t, space, checkout) as [string, string];
    cardAt(own, "A card", []);
    cardAt(api, "Another card", []);
    const [apiDid, ownDid] = [watchDid(api, "The watch started"), watchDid(own, "The watch started")];
    make(t, api);
    const { repo, repos, label, watch, watches, did, didUnread, cards, unread } = printed<ReturnType<typeof cardsOf>>(space);
    assert.deepEqual(cards.map(({ title }) => title), ["A card"]);
    assert.deepEqual(unread.map(({ name }) => name), ["api"]);
    assert.match(unread[0]!.why, why);
    if (opens) {
      const name = path.basename(path.dirname(checkout));
      assert.deepEqual([repo, repos?.map(({ name }) => name), label, watch], [null, ["api", name], `Space/${path.basename(space)}`, null]);
      assert.deepEqual(did, [...(lost ? [] : apiDid.map((line) => ({ ...line, repo: "api" }))), ...ownDid.map((line) => ({ ...line, repo: name }))]);
      assert.deepEqual(didUnread, lost ? unread : []);
      return assert.deepEqual(watches, [watched ? { name: "api", running: true, process: processOf(api), why: null } : { name: "api", running: null, process: null, why: unread[0]!.why }, { name, running: false, process: null, why: null }]);
    }
    const alone = cardsOf([own]);
    assert.deepEqual([repo, repos, label, watch, watches], [own, null, alone.label, alone.watch, null], "the rest is as with that one repo");
    assert.deepEqual([did, didUnread, watch!.did], [null, null, ownDid]);
    const third = clonedRepo(t, { space: false }).checkout;
    cardAt(third, "A third card", []);
    assert.deepEqual(cardsOf([third, space]), { ...cardsOf([third]), space, reposIn: { [space]: [path.basename(path.dirname(checkout))] } }, "the nearest terminal's repo decides, as with one repo, with no word on the one that git can't open");
  });
}

test("from the folder of a space with three repos, of which git can't open one and the cards of another can't be read, the panel has the cards of the third, and names both and says why", (t) => {
  const { checkout } = clonedRepo(t);
  const space = ownSpaceFolder(checkout);
  const [api, own] = linkSecondRepo(t, space, checkout) as [string, string];
  const name = path.basename(path.dirname(checkout));
  const admin = clonedRepo(t, { space: false }).checkout;
  symlinkSync(admin, path.join(space, "repos/admin"));
  cardAt(own, "A card", []);
  const [, apiDid, ownDid] = [admin, api, own].map((repo) => watchDid(repo, "The watch started")) as [object[], object[], object[]];
  rmSync(path.join(admin, ".git/HEAD"));
  const read = () => {
    const { repo, repos, cards, unread, across } = printed<ReturnType<typeof cardsOf>>(space);
    const named = (repos: UnreadRepo[]) => repos.map(({ name, why }) => [name, why.split(":")[0]]);
    return { repo, repos, cards: cards.map(({ title, repo }) => [title, repo]), unread: named(unread), teamless: named(across!.unread) };
  };
  // Only of the one that git can't open can its team not be told either.
  const two = { repo: null, repos: [{ name: "api", folder: api }, { name, folder: own }], cards: [["A card", name]], teamless: [["admin", "fatal"]] };
  const inOwn = () => assert.deepEqual(cardsOf([own, space]), cardsOf([space]), "with a terminal in one of the repos, it is still for the whole space");
  assert.deepEqual(read(), { ...two, unread: [["admin", "fatal"]] }, "only one that git can't open");
  inOwn();
  mkdirSync(path.join(api, ".git/hive-watch.lock")); // No file, so it can't be read.
  assert.deepEqual(read(), { ...two, unread: [["admin", "fatal"], ["api", "EISDIR"]] });
  inOwn();
  const { watches, did, didUnread } = printed<ReturnType<typeof cardsOf>>(space);
  assert.deepEqual(didUnread!.map(({ name, why }) => [name, why.split(":")[0]]), [["admin", "fatal"]]);
  assert.deepEqual(did, [...apiDid.map((line) => ({ ...line, repo: "api" })), ...ownDid.map((line) => ({ ...line, repo: name }))], "without the one that git can't open");
  assert.deepEqual(watches!.map(({ name, running, why }) => [name, running, why?.split(":")[0]]), [["admin", null, "fatal"], ["api", null, "EISDIR"], [name, false, undefined]], "by name, also the one that git can't open");
});

test("from the folder of a space whose repos can't be opened, the panel says why for each", (t) => {
  const { checkout } = clonedRepo(t);
  const space = ownSpaceFolder(checkout);
  const [api, own] = linkSecondRepo(t, space, checkout) as [string, string];
  for (const repo of [api, own]) rmSync(path.join(repo, ".git/HEAD"));
  symlinkSync(path.join(space, "gone"), path.join(space, "repos/zz-gone")); // A link that leads nowhere is no repo that can't be opened.
  const { repo, repos, cards, unread, watches, did, didUnread, noRepo } = printed<ReturnType<typeof cardsOf>>(space);
  assert.deepEqual([repo, repos, cards, watches, did, didUnread], [null, null, [], null, null, null]);
  assert.deepEqual(unread.map(({ name }) => name), ["api", path.basename(path.dirname(checkout))]);
  assert.ok(noRepo?.startsWith(`The space ${space} has no repo`), noRepo ?? "");
});

test("a chat in the folder of a space with two repos is told of the space and of each repo, from what the panel's reader prints", (t) => {
  const { checkout } = clonedRepo(t);
  const space = ownSpaceFolder(checkout);
  const [api] = linkSecondRepo(t, space, checkout);
  const name = path.basename(space); // Also that of the link to its first repo.
  assert.equal(
    printed(space).about,
    `This chat is in the folder of the hive space ${name}, ${space}. It has several repos, each here with its name and its main folder, where its code is:\n\n- api: ${api}\n- ${name}: ${checkout}`,
  );
});

/** Each row is how the file of what the watches of the repo api did stands, what is done to it, whether its lines are then there, and why they can't be read, if so. */
const API_DID: [what: string, make: (file: string) => void, listed: boolean, why?: RegExp][] = [
  ["there", () => {}, true],
  ["not there", (file) => rmSync(file), false],
  [
    "one that can't be read",
    (file) => {
      rmSync(file);
      mkdirSync(file); // No file, so it can't be read.
    },
    false,
    /^EISDIR: /,
  ],
];
for (const [what, make, listed, why] of API_DID) {
  test(`from the folder of a space with two repos, the panel has what the watches of both did, each repo's the newest first and with its name, and in one of them only that one's, with no name, when the file of the other is ${what}`, (t) => {
    const { checkout } = clonedRepo(t);
    const space = ownSpaceFolder(checkout);
    const [api, own] = linkSecondRepo(t, space, checkout) as [string, string];
    const apiDid = watchDid(api, "The watch started", "Has the latest main").toReversed();
    const ownDid = watchDid(own, "The watch started", "The watch stopped").toReversed();
    make(path.join(api, ".git/hive-watch.jsonl"));
    const name = path.basename(path.dirname(checkout));
    const { did, didUnread, watch } = printed<ReturnType<typeof cardsOf>>(space);
    assert.deepEqual([did, watch], [[...(listed ? apiDid.map((line) => ({ ...line, repo: "api" })) : []), ...ownDid.map((line) => ({ ...line, repo: name }))], null]);
    assert.deepEqual(didUnread!.map(({ name }) => name), why === undefined ? [] : ["api"]);
    if (why !== undefined) assert.match(didUnread![0]!.why, why);
    const alone = cardsOf([own]);
    assert.deepEqual([alone.did, alone.didUnread, alone.watch!.did], [null, null, ownDid]);
  });
}

test("from the folder of a space with two repos, the panel has the routines that run and ended on both, each with its repo's name, those that ended the newest first across the two, and each routine that hive do lists to start on each", (t) => {
  const { checkout } = clonedRepo(t);
  const space = ownSpaceFolder(checkout);
  const [api, own] = linkSecondRepo(t, space, checkout) as [string, string];
  const name = path.basename(path.dirname(checkout));
  t.after(lockRoutine(routineAt(api, "flaky-tests-1")));
  const at = (hour: number) => ({ time: `2026-01-05T${hour}:00:00.000Z` });
  record(api, ends("same", at(10)) + ends("b", at(12)));
  // One whose hive was killed has no time for its end, and goes by when it began.
  record(own, `${JSON.stringify({ ...at(11), id: "cut", name: "flaky-tests", by: `${process.pid} Thu Jan  1 00:00:00 2026` })}\n${ends("same", at(13))}`);
  const { running, ended, ...rest } = printed<{ routines: RoutinesHere }>(space).routines;
  assert.deepEqual(running.map(({ since: _, ...rest }) => rest), [{ name: "flaky-tests", pid: process.pid, ended: 0, waiting: 0, repo: "api" }]);
  assert.deepEqual(ended.map((routine) => [routine.id, routine.repo, routine.how ?? routine.file]), [
    ["same", name, path.join(own, ".git/hive-reports/same/report.md")],
    ["b", "api", path.join(api, ".git/hive-reports/b/report.md")],
    ["cut", name, "killed"],
    ["same", "api", path.join(api, ".git/hive-reports/same/report.md")],
  ]);
  assert.deepEqual(rest, { can: ["api", name].flatMap((repo) => CAN_HERE.map((routine) => ({ ...routine, repo, issues: null }))), start: DO, issues: null, unread: [] });
});

/** What the panel has of a routine that addRoutine made in a factory. */
const made = (name: string): (typeof CAN_HERE)[number] => ({ name, description: `My own ${name}`, card: true, from: { what: "factory" } });
/** What the panel has to start in a repo whose factory has the routines security and tidy of its own. */
const WITH_OWN = ["security", "tidy"].map(made);

test("the panel has the routines of a factory for the repos whose cards go through it alone, and no others for these, from the folder of a space with two repos and from each repo's", (t) => {
  const { checkout } = clonedRepo(t, { space: false });
  const space = inSpace(t, checkout);
  writeFileSync(path.join(space, "hive.yaml"), "factory: default\nrepo-factories:\n  api: ours\n");
  cpSync(FACTORY, path.join(space, "factories/ours"), { recursive: true });
  const [api, own] = linkSecondRepo(t, space, checkout) as [string, string];
  for (const name of ["security", "tidy"]) addRoutine(path.join(space, "factories/ours/routines"), name);
  const canIn = (folder: string) => printed<{ routines: RoutinesHere }>(folder).routines.can;
  const on = (repo: string, routines: typeof CAN_HERE) => routines.map((routine) => ({ ...routine, repo, issues: null }));
  assert.deepEqual(canIn(space), [...on("api", WITH_OWN), ...on(path.basename(path.dirname(own)), CAN_HERE)]);
  assert.deepEqual([canIn(api), canIn(own)], [WITH_OWN, CAN_HERE]);
});

/** Each row is a factory with the routines security and tidy, what makes it so in its folder, given a commit that isn't fetched, and whether the panel has its routines. */
const OWN_FACTORY: [what: string, make: (factory: string, sha: string) => void, isOffered: boolean][] = [
  ["whose import isn't fetched yet", strict, true],
  ["whose import isn't fetched yet, and that is for another repo", (factory, sha) => swap(strict(factory, sha), "factory.yaml", "repositories: []", "repositories: [{ owner: acme, name: shop }]"), false],
  ["that can't be used", (factory) => writeFileSync(path.join(factory, "factory.yaml"), "name: Broken\n"), false],
  ["whose import isn't fetched yet, and that can't be used for another reason", (factory, sha) => swap(strict(factory, sha), "factory.yaml", "repositories: []", "repositories: []\nmore: true"), false],
];
for (const [what, make, isOffered] of OWN_FACTORY) {
  test(`of a factory ${what}, the panel has ${isOffered ? "its own routines" : "no routine"}, and fetches nothing`, async (t) => {
    const { sha, kept } = sharedDefault(t, undefined, { ownHome: false });
    const { checkout } = clonedRepo(t, { space: false });
    const space = inSpace(t, checkout, { file: "factory: ours\n" });
    const factory = path.join(space, "factories/ours");
    make(strict(factory, sha), sha);
    for (const name of ["security", "tidy"]) addRoutine(path.join(factory, "routines"), name);
    const { can, importUnfetched } = await routinesHere({ repo: checkout, repos: null, unread: [] });
    assert.deepEqual([can, importUnfetched, kept()], [isOffered ? WITH_OWN : [], isOffered ? true : undefined, []]);
  });
}

test("the panel has no routine for a repo in no space", async (t) => {
  const { checkout } = clonedRepo(t, { space: false });
  const { can, importUnfetched, start } = await routinesHere({ repo: checkout, repos: null, unread: [] });
  assert.deepEqual([can, importUnfetched, start], [[], undefined, DO]);
});

test("in the folder of a space with two repos, the panel says once that the routines that a factory imports aren't fetched, when that is so of one repo's", async (t) => {
  const { sha, kept } = sharedDefault(t, undefined, { ownHome: false });
  const { checkout } = clonedRepo(t, { space: false });
  const space = inSpace(t, checkout, { file: "factory: default\nrepo-factories:\n  api: ours\n", factories: ["default"] });
  const [api, own] = linkSecondRepo(t, space, checkout) as [string, string];
  strict(path.join(space, "factories/ours"), sha);
  const shownOf = (...folders: string[]) => routinesHere({ repo: null, repos: folders.map((folder) => ({ name: path.basename(path.dirname(folder)), folder })), unread: [] });
  assert.deepEqual([(await shownOf(api, own)).importUnfetched, kept()], [true, []]);
  assert.ok(!("importUnfetched" in (await shownOf(own))));
});

test("from the folder of a space with several repos, the panel has where a routine's card goes by each repo's own hive.yaml on origin's default branch, as last fetched", (t) => {
  const own = clonedRepo(t);
  const space = ownSpaceFolder(own.checkout);
  const [github, unusable, none] = [clonedRepo(t, { space: false }), clonedRepo(t, { space: false }), clonedRepo(t, { space: false })];
  symlinkSync(github.checkout, path.join(space, "repos/api"));
  symlinkSync(unusable.checkout, path.join(space, "repos/docs"));
  symlinkSync(none.checkout, path.join(space, "repos/web"));
  own.commitToOrigin("hive.yaml", "issues: LAB\n");
  github.commitToOrigin("hive.yaml", "issues: github\n");
  unusable.commitToOrigin("hive.yaml", "issues: lab\n");
  for (const { checkout } of [own, github, unusable, none]) git(checkout, "fetch", "--quiet", "origin");
  const { can, issues } = printed<{ routines: RoutinesHere }>(space).routines;
  const places = Object.fromEntries(can.map(({ repo, issues }) => [repo, issues]));
  assert.deepEqual(places, { api: "github", docs: null, [path.basename(path.dirname(own.checkout))]: "LAB", web: null });
  assert.equal(can.length, 4 * CAN.length);
  assert.equal(issues, null, "there is no one place for all");
});

test("in the folder of a space with several repos, a routine whose import isn't fetched has a row on each, which says where its card goes by that repo's own hive.yaml", async (t) => {
  const { folder } = sharedRoutine(t, undefined, { ownHome: false });
  const repos = [["api", "LAB"], ["web", "github"]].map(([name, issues]) => {
    const { checkout, commitToOrigin } = clonedRepo(t, { space: false });
    const space = inSpace(t, checkout, { name: name!, factories: ["default"] });
    cpSync(folder, path.join(ownDefault(space), "routines/my-dead-code"), { recursive: true });
    commitToOrigin("hive.yaml", `issues: ${issues}\n`);
    git(checkout, "fetch", "--quiet", "origin");
    return { name: name!, folder: checkout };
  });
  const routines = await routinesHere({ repo: null, repos, unread: [] });
  const rows = startRows({ repo: null, repos, across: { folder: "/s" }, routines }, new Map(), null);
  assert.deepEqual(rows.map(({ id, repo, line, can }: any) => [id, repo, line, can]), [
    ["api my-dead-code", "api", "Its import isn't fetched yet, and Start fetches it. If the routine gives a card, it is made in LAB and started, or added to its open issue.", true],
    ["web my-dead-code", "web", "Its import isn't fetched yet, and Start fetches it. If the routine gives a card, it is made on GitHub and started, or added to its open issue.", true],
  ]);
});

test("the panel asks the dispatcher once which runs go on, for the routines of all of a space's repos", async (t) => {
  const { checkout } = clonedRepo(t);
  const space = ownSpaceFolder(checkout);
  const folders = linkSecondRepo(t, space, checkout).map((repo) => routineAt(repo, "flaky-tests-1")) as [string, string];
  const read = cardsOf([space]); // The dispatcher below has a home folder of its own, which has no spaces.
  let asked = 0;
  await fakeDispatcher(t, (to) => {
    asked++;
    to.writeHead(200).end(JSON.stringify({ workers: [worker("mini", folders[0])], waiting: [] }));
  });
  for (const folder of folders) {
    t.after(lockRoutine(folder));
    for (let i = 0; i < 2; i++) holding(t, folder, (pid) => `hive-tests-${pid}.lock`);
  }
  const { running } = await routinesHere(read);
  assert.deepEqual(running.map(({ repo, waiting }) => [repo, waiting]), [["api", 1], [path.basename(path.dirname(checkout)), 2]]);
  assert.equal(asked, 1);
});

test("the panel has the newest 100 routines that ended on each of a space's repos, and not of all of them together", async (t) => {
  const repos = ["api", "web"].map((name) => ({ name, folder: clonedRepo(t).checkout }));
  for (const { folder } of repos) record(folder, HUNDRED.map((id) => ends(id)).join(""));
  const { ended } = await routinesHere({ repo: null, repos, unread: [] });
  for (const { name } of repos) assert.equal(ended.filter(({ repo }) => repo === name).length, 100, name);
});

/** Links a third repo, admin, which git can't open, into the space. */
function linkClosed(t: TestContext, space: string): void {
  const admin = clonedRepo(t, { space: false }).checkout;
  symlinkSync(admin, path.join(space, "repos/admin"));
  rmSync(path.join(admin, ".git/HEAD"));
}

const BOTH = (own: string): [string, string][] => [["of-own", own], ["of-api", "api"]];
const ONLY_OWN = (own: string): [string, string][] => [["of-own", own]];

/** Each row is what is so of a space with the repo api beside its own, given api's main folder, the repos some of whose routines the panel then can't read, each with how its why starts, the repo that it gives for each routine that ended, given the name of the space's own, and whether api's worktrees can't be listed. Each repo has a routine that runs and can be read, which is there otherwise. */
const UNREAD_ROUTINES: [what: string, make: Breaks, unread: [name: string, why: RegExp][], has: (own: string) => [id: string, repo?: string][], shut?: true][] = [
  ...BROKEN.map(([what, make, why, hasEnded]): (typeof UNREAD_ROUTINES)[number] => [what, make, [["api", why]], hasEnded ? BOTH : ONLY_OWN]),
  ["whose worktrees git can't list", (t, api) => failGit(t, api, "worktree", "fatal: It is broken."), [["api", /^fatal: It is broken\.$/]], ONLY_OWN, true],
  ["whose cards can't be read, though its routines can", (_, api) => folderAt(path.join(api, ".git/hive-watch.lock")), [], BOTH],
  ["with a card whose checkout can't be opened, which is no routine's", (_, api) => closed(makeWorktree(api, "A card").folder), [], BOTH],
  ["that can be read, beside a third that git can't open", (t, _, space) => linkClosed(t, space), [["admin", /^fatal: not a git repository/]], BOTH],
  [
    "whose record of routines can't be read, beside a third that git can't open",
    (t, api, space) => {
      linkClosed(t, space);
      folderAt(recordOf(api));
    },
    [["admin", /^fatal: not a git repository/], ["api", /^EISDIR: /]],
    ONLY_OWN,
  ],
  ["that git can't open, which leaves one", (_, api) => rmSync(path.join(api, ".git/HEAD")), [["api", /^fatal: not a git repository/]], () => [["of-own"]], true],
];
for (const [what, make, unread, has, shut] of UNREAD_ROUTINES) {
  test(`from the folder of a space with a repo ${what}, the panel has the routines that it can read, and names each repo whose it can't, with why`, (t) => {
    const { checkout } = clonedRepo(t);
    const space = ownSpaceFolder(checkout);
    const [api, own] = linkSecondRepo(t, space, checkout) as [string, string];
    record(api, ends("of-api", { time: "2026-01-05T10:00:00.000Z" }));
    record(own, ends("of-own"));
    const [ofApi, ofOwn] = [api, own].map((repo) => holding(t, routineAt(repo, "flaky-tests-9"), () => "hive-routine.lock").pid);
    const undo = make(t, api, space);
    try {
      const { routines } = printed<{ routines: RoutinesHere }>(space);
      const name = path.basename(path.dirname(checkout));
      const ended = has(name);
      const toStart = ended[0]![1] === undefined ? [undefined] : shut ? [name] : ["api", name]; // Each whose factory hive can tell, for which git has to list its worktrees, by name only when there are several.
      assert.deepEqual(routines.can.map((routine) => [routine.repo, routine.name]), toStart.flatMap((repo) => CAN.map((routine) => [repo, routine.name])), "all can be started on each repo whose factory hive can tell");
      assert.deepEqual(routines.ended.map(({ id, repo }) => (repo === undefined ? [id] : [id, repo])), ended);
      assert.deepEqual(routines.running.map((routine) => [routine.pid, routine.repo]), [...(shut ? [] : [[ofApi, "api"]]), [ofOwn, ended[0]![1]]]);
      assert.deepEqual(routines.unread.map(({ name }) => name), unread.map(([name]) => name));
      for (const [i, [, why]] of unread.entries()) assert.match(routines.unread[i]!.why, why);
    } finally {
      undo?.();
    }
  });
}

test("in the folder of a space with several repos, the panel names the repo of a routine whose checkout can't be opened any more as the dispatcher is asked which runs go on", async (t) => {
  const { checkout } = clonedRepo(t);
  const folder = runsIn(t, checkout);
  let undo = () => {};
  await fakeDispatcher(t, (to) => {
    undo = closed(folder);
    to.writeHead(200).end(JSON.stringify({ workers: [], waiting: [] }));
  });
  try {
    const { running, unread } = await routinesHere({ repo: null, repos: [{ name: "api", folder: checkout }], unread: [] });
    assert.deepEqual([running, unread.map(({ name }) => name)], [[], ["api"]]);
    assert.match(unread[0]!.why, /EACCES/);
  } finally {
    undo();
  }
});
