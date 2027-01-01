// What the read of several Herdr spaces at once has, whose folders are given as
// groups. test/herdr/cards-groups.test.ts has what cards.ts prints of it.
// Starts hive: none
import assert from "node:assert/strict";
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { overviewOfGroups } from "../../src/card/overview-groups.ts";
import { HIVE } from "../../src/card/overview.ts";
import { git } from "../../src/git/git.ts";
import { lockRoutine } from "../../src/routine/routine-note.ts";
import { lockWatch } from "../../src/watch/file.ts";
import { sharedDefault, strict } from "../factory/imports-shared.ts";
import { clonedRepo, inSpace, linkSecondRepo, ownSpaceFolder } from "../fake-claude.ts";
import { CAN, DO, cardAt, ends, record, recordOf, routineAt } from "../herdr/herdr-shared.ts";
import { addRoutine } from "../routine/routine-shared.ts";

const nameOf = (checkout: string) => path.basename(path.dirname(checkout));

/** Has a watch of the repo in `checkout` have done what `texts` say, the oldest first. */
function watchDid(checkout: string, ...texts: string[]): void {
  writeFileSync(path.join(checkout, ".git/hive-watch.jsonl"), texts.map((text, i) => `${JSON.stringify({ time: `2026-01-05T13:4${i}:00.000Z`, name: "repo", text })}\n`).join(""));
}

/** A repo whose hive.yaml, on origin's default branch as last fetched, is `file`. */
function repoWith(t: TestContext, file: string): string {
  const { checkout, commitToOrigin } = clonedRepo(t, { space: false });
  commitToOrigin("hive.yaml", file);
  git(checkout, "fetch", "--quiet", "origin");
  return checkout;
}

/** The three tags of something, in one text. */
const tags = ({ herdrSpace, spaceName, repo }: { herdrSpace: string; spaceName: string | null; repo: string }) => `${herdrSpace} ${spaceName} ${repo}`;

test("the read of a repo's folder and of a space with two repos has the watches, what they did and the routines of all three, each with its Herdr space, its hive space and its repo, and each team once", async (t) => {
  const [alone, api, own] = [repoWith(t, "issues: LAB\n"), repoWith(t, "issues: LAB\n"), repoWith(t, "issues: WEB\n")];
  inSpace(t, alone, { name: "acme" });
  const beta = inSpace(t, own, { name: "beta" });
  symlinkSync(api, path.join(beta, "repos/api"));
  for (const repo of [alone, api]) t.after(lockWatch(repo)!);
  watchDid(alone, "alone 1", "alone 2");
  watchDid(api, "api 1");
  watchDid(own, "own 1", "own 2");
  for (const repo of [alone, api]) t.after(lockRoutine(routineAt(repo, "flaky-tests-1")));
  record(alone, ends("of-alone", { time: "2026-01-05T11:00:00.000Z" }));
  record(api, ends("of-api", { time: "2026-01-05T12:00:00.000Z" }));
  record(own, ends("of-own", { time: "2026-01-05T10:00:00.000Z" }));
  const read = await overviewOfGroups([{ id: "s1", folders: [alone, ""] }, { id: "s2", folders: [beta] }]);
  const [ofAlone, ofApi, ofOwn] = [`s1 acme ${nameOf(alone)}`, "s2 beta api", `s2 beta ${nameOf(own)}`];
  assert.deepEqual(read.groups.map(({ links, ...group }) => ({ ...group, links: links && links.map(({ name, links }) => [name, links]) })), [
    { herdrSpace: "s1", spaceName: "acme", labels: ["Space/acme"], teams: ["LAB"], folder: alone, links: null, watch: { folder: alone, start: [...HIVE, "watch"] }, empty: false },
    { herdrSpace: "s2", spaceName: "beta", labels: ["Space/beta"], teams: ["LAB", "WEB"], folder: beta, links: [["api", ["api"]], [nameOf(own), [nameOf(own)]]], watch: { folder: beta, start: [...HIVE, "watch"] }, empty: false },
  ], "the folder is the repo's with one, and the space's with several");
  assert.deepEqual(read.routines.start, DO);
  assert.deepEqual(read.watches.map((watch) => [tags(watch), watch.running, watch.process?.pid, watch.why]), [[ofAlone, true, process.pid, null], [ofApi, true, process.pid, null], [ofOwn, false, undefined, null]]);
  assert.deepEqual(read.did.map((line) => [tags(line), line.text]), [[ofAlone, "alone 2"], [ofAlone, "alone 1"], [ofApi, "api 1"], [ofOwn, "own 2"], [ofOwn, "own 1"]]);
  const { running, ended, can } = read.routines;
  assert.deepEqual(running.map((routine) => [tags(routine), routine.name, routine.pid]), [[ofAlone, "flaky-tests", process.pid], [ofApi, "flaky-tests", process.pid]]);
  assert.deepEqual(ended.map((routine) => [tags(routine), routine.id]), [[ofApi, "of-api"], [ofAlone, "of-alone"], [ofOwn, "of-own"]], "the newest first over all of them");
  assert.deepEqual(can.map((routine) => [tags(routine), routine.name, routine.issues]), [[ofAlone, "LAB"], [ofApi, "LAB"], [ofOwn, "WEB"]].flatMap(([of, issues]) => CAN.map(({ name }) => [of, name, issues])));
  assert.deepEqual(read.teams, ["LAB", "WEB"]);
  assert.deepEqual([read.unread, read.teamsUnread, read.didUnread, read.routines.unread, read.shared], [[], [], [], [], []]);
});

test("the read of two spaces has the routines of a factory for the repo whose cards go through it, and not for the other space's, and says where each is from", async (t) => {
  const [api, web] = [repoWith(t, "issues: LAB\n"), repoWith(t, "issues: LAB\n")];
  const acme = inSpace(t, api, { name: "acme", file: "factory: ours\n", factories: ["ours"] });
  inSpace(t, web, { name: "beta" });
  addRoutine(path.join(acme, "factories/ours/routines"), "tidy");
  const { routines } = await overviewOfGroups([{ id: "s1", folders: [api] }, { id: "s2", folders: [web] }]);
  const names = CAN.map(({ name }) => name);
  const hives = (tag: string) => names.map((name) => [tag, name, { what: "hive" }]);
  const ofApi = `s1 acme ${nameOf(api)}`;
  assert.deepEqual(routines.can.map((routine) => [tags(routine), routine.name, routine.from]), [...hives(ofApi), [ofApi, "tidy", { what: "factory" }], ...hives(`s2 beta ${nameOf(web)}`)]);
});

test("the read of two spaces says that the routines that a factory imports aren't fetched, when that is so of one space's", async (t) => {
  const { sha } = sharedDefault(t, undefined, { ownHome: false });
  const [api, web] = [repoWith(t, "issues: LAB\n"), repoWith(t, "issues: LAB\n")];
  const acme = inSpace(t, api, { name: "acme", file: "factory: ours\n" });
  inSpace(t, web, { name: "beta" });
  strict(path.join(acme, "factories/ours"), sha);
  const [one, other] = [{ id: "s1", folders: [api] }, { id: "s2", folders: [web] }];
  assert.equal((await overviewOfGroups([one, other])).routines.importUnfetched, true);
  assert.ok(!("importUnfetched" in (await overviewOfGroups([other])).routines));
});

/** Each row is a group that can't be read, how its repo in `checkout` or that one's space comes to that, which gives the group's folder, how its why starts, and whether it is a space with no repo. */
const UNREAD_GROUPS: [what: string, make: (checkout: string) => string, why: RegExp, empty?: boolean][] = [
  [
    "a repo that git can't open",
    (checkout) => {
      rmSync(path.join(checkout, ".git/HEAD"));
      return checkout;
    },
    /^fatal: not a git repository/,
  ],
  [
    "a repo whose git folder has a commondir",
    (checkout) => {
      writeFileSync(path.join(checkout, ".git/commondir"), "");
      return checkout;
    },
    /^hive runs no git in .* has a commondir, /,
  ],
  [
    "a repo that has no checkout in its folder",
    (checkout) => {
      rmSync(path.join(checkout, ".git"), { recursive: true });
      git(checkout, "init", "--quiet", "--bare", ".bare");
      writeFileSync(path.join(checkout, ".git"), "gitdir: ./.bare\n");
      return checkout;
    },
    /^git finds no checkout in \S+\/repo$/,
  ],
  [
    "a space with no links",
    (checkout) => {
      rmSync(path.join(ownSpaceFolder(checkout), "repos"), { recursive: true });
      return ownSpaceFolder(checkout);
    },
    /^The space .* has no repo/,
    true,
  ],
  [
    "a repo whose watch's lock can't be read",
    (checkout) => {
      mkdirSync(path.join(checkout, ".git/hive-watch.lock"));
      return checkout;
    },
    /^EISDIR: /,
  ],
];
for (const [what, make, why, empty = false] of UNREAD_GROUPS) {
  test(`beside the group of ${what}, the read has the cards of the other group, and names the first and says why`, async (t) => {
    const [shut, open] = [clonedRepo(t).checkout, clonedRepo(t).checkout];
    cardAt(shut, "A lost card", []);
    cardAt(open, "A card", []);
    const folder = make(shut);
    const { groups, cards, unread, watches } = await overviewOfGroups([{ id: "s1", folders: [folder] }, { id: "s2", folders: [open] }]);
    assert.deepEqual(cards.map(({ title, herdrSpace }) => [title, herdrSpace]), [["A card", "s2"]]);
    assert.deepEqual(unread.map(({ herdrSpace, repo }) => [herdrSpace, repo]), [["s1", null]]);
    assert.match(unread[0]!.why, why);
    assert.deepEqual(groups[0], { herdrSpace: "s1", spaceName: null, labels: [], teams: [], folder: null, links: null, watch: null, empty });
    assert.deepEqual(watches.map(({ herdrSpace }) => herdrSpace), ["s2"]);
  });
}

test("a group in no repo is no group that can't be read", async (t) => {
  const { checkout } = clonedRepo(t);
  const { groups, unread, cards } = await overviewOfGroups([{ id: "s1", folders: [] }, { id: "s2", folders: [path.dirname(checkout), ""] }]);
  assert.deepEqual([groups.map(({ herdrSpace, watch, empty }) => [herdrSpace, watch, empty]), unread, cards], [[["s1", null, false], ["s2", null, false]], [], []]);
});

test("the group of a space whose one repo git can't open has a watch that isn't known, no command to start one, and isn't one with no repo", async (t) => {
  const { checkout } = clonedRepo(t);
  rmSync(path.join(checkout, ".git/HEAD"));
  const { groups, watches } = await overviewOfGroups([{ id: "s1", folders: [ownSpaceFolder(checkout)] }]);
  assert.deepEqual(groups.map(({ watch, empty }) => [watch, empty]), [[null, false]]);
  assert.deepEqual(watches.map(({ herdrSpace, repo, running }) => [herdrSpace, repo, running]), [["s1", nameOf(checkout), null]]);
});

test("the reads have each group's repos and the folders of its cards, also of a repo that an earlier group has, and nothing of a group whose read broke off", async (t) => {
  const [own, other, shut] = [clonedRepo(t).checkout, clonedRepo(t).checkout, clonedRepo(t).checkout];
  const space = ownSpaceFolder(own);
  const [api] = linkSecondRepo(t, space, own) as [string, string];
  const [mine, theirs, alone] = [cardAt(own, "A card", []).folder, cardAt(api, "Another card", []).folder, cardAt(other, "A third card", []).folder];
  mkdirSync(path.join(shut, ".git/hive-watch.lock")); // Has the read of its one repo throw.
  const { reads, cards } = await overviewOfGroups([{ id: "s1", folders: [own] }, { id: "s2", folders: [shut] }, { id: "s3", folders: [space] }, { id: "s4", folders: [other, ""] }, { id: "s5", folders: [] }]);
  const mains = ({ repo, repos }: (typeof reads)[number]) => (repo === null ? (repos ?? []).map(({ folder }) => folder) : [repo]);
  assert.deepEqual(reads.map((read) => [read.herdrSpace, mains(read).sort(), read.cards.map(({ folder, repo }) => [folder, repo]).sort()]), [
    ["s1", [own], [[mine, null]]],
    ["s3", [api, own].sort(), [[mine, nameOf(own)], [theirs, "api"]].sort()],
    ["s4", [other], [[alone, null]]],
    ["s5", [], []],
  ]);
  const whole = new Set(cards.map(({ folder }) => folder));
  assert.ok(reads.flatMap((read) => read.cards).every(({ folder }) => whole.has(folder)), "each is among the cards, which have the rest of it");
});

test("the read has each repo once, with its main folder, and with all the names that a label can have for it only where its space has several repos, also when its group is its checkout alone", async (t) => {
  const [alone, own, two] = [clonedRepo(t).checkout, clonedRepo(t, { space: false }).checkout, clonedRepo(t, { space: false }).checkout];
  const beta = inSpace(t, own, { name: "beta" });
  symlinkSync(own, path.join(beta, "repos/zoo")); // A second link to the same repo.
  const [api] = linkSecondRepo(t, beta, own) as [string, string];
  for (const name of ["one", "other"]) inSpace(t, two, { name });
  const { repos } = await overviewOfGroups([{ id: "s1", folders: [alone] }, { id: "s2", folders: [own, ""] }, { id: "s3", folders: [beta] }, { id: "s4", folders: [two] }, { id: "s5", folders: [] }]);
  assert.deepEqual(repos.map(({ folder, links, ...its }) => [tags(its), folder, links && [...links].sort()]), [
    [`s1 ${path.basename(ownSpaceFolder(alone))} ${nameOf(alone)}`, alone, null],
    [`s2 beta ${nameOf(own)}`, own, [nameOf(own), "zoo"].sort()],
    ["s3 beta api", api, ["api"]],
    ["s4 null repo", two, null],
  ]);
});

type Part = "cards"| "watches" | "teams" | "did" | "routines";

/** Each row is why some of the repo api of a space can't be read, how it comes to that, how its why starts, and what of it that is. */
const UNREAD_REPOS: [what: string, make: (api: string) => void, why: RegExp, parts: Part[]][] = [
  ["git can't open", (api) => rmSync(path.join(api, ".git/HEAD")), /^fatal: not a git repository/, ["cards", "watches", "teams", "did", "routines"]],
  ["has a watch's lock that can't be read", (api) => mkdirSync(path.join(api, ".git/hive-watch.lock")), /^EISDIR: /, ["cards", "watches"]],
  ["has a file of what its watches did that can't be read", (api) => mkdirSync(path.join(api, ".git/hive-watch.jsonl")), /^EISDIR: /, ["did"]],
  ["has a record of its routines that can't be read", (api) => mkdirSync(recordOf(api)), /^EISDIR: /, ["routines"]],
];
for (const [what, make, why, parts] of UNREAD_REPOS) {
  test(`with a repo of a group's space that ${what}, the read has all else of the group and of the other group, and names that repo with the group and says why`, async (t) => {
    const [other, own] = [clonedRepo(t).checkout, clonedRepo(t).checkout];
    const space = ownSpaceFolder(own);
    const [api] = linkSecondRepo(t, space, own) as [string, string];
    cardAt(other, "Another card", []);
    cardAt(own, "A card", []);
    cardAt(api, "A lost card", []);
    make(api);
    const { cards, unread, teamsUnread, didUnread, watches, routines } = await overviewOfGroups([{ id: "s1", folders: [other] }, { id: "s2", folders: [space] }]);
    const lost = parts.includes("cards") ? [] : [["A lost card", "s2", "api"]];
    assert.deepEqual(cards.map(({ title, herdrSpace, repo }) => [title, herdrSpace, repo]).sort(), [["A card", "s2", nameOf(own)], ...lost, ["Another card", "s1", nameOf(other)]]);
    const named = (list: { herdrSpace: string; repo: string | null }[]) => list.map(({ herdrSpace, repo }) => [herdrSpace, repo]);
    for (const [part, list] of [["cards", unread], ["teams", teamsUnread], ["did", didUnread], ["routines", routines.unread]] as const) {
      assert.deepEqual(named(list), parts.includes(part) ? [["s2", "api"]] : [], part);
      for (const one of list) assert.match(one.why, why);
    }
    const watch = watches.find(({ repo }) => repo === "api")!;
    assert.deepEqual([watch.herdrSpace, watch.running, watch.process], ["s2", parts.includes("watches") ? null : false, null]);
    if (parts.includes("watches")) assert.match(watch.why!, why);
    else assert.equal(watch.why, null);
    assert.deepEqual(named(watches).sort(), [["s1", nameOf(other)], ["s2", "api"], ["s2", nameOf(own)]].sort());
  });
}

test("a repo in two hive spaces has no space's name and goes by its main folder's, also where what its watches did and its routines can't be read", async (t) => {
  const { checkout } = clonedRepo(t, { space: false });
  inSpace(t, checkout, { name: "acme" });
  inSpace(t, checkout, { name: "beta" });
  cardAt(checkout, "A card", []);
  for (const file of [path.join(checkout, ".git/hive-watch.jsonl"), recordOf(checkout)]) mkdirSync(file);
  const { groups, cards, didUnread, routines } = await overviewOfGroups([{ id: "s1", folders: [checkout] }]);
  assert.deepEqual(groups, [{ herdrSpace: "s1", spaceName: null, labels: ["Space/acme", "Space/beta"], teams: [], folder: checkout, links: null, watch: { folder: checkout, start: [...HIVE, "watch"] }, empty: false }]);
  assert.deepEqual(cards.map(tags), ["s1 null repo"]);
  for (const list of [didUnread, routines.unread]) {
    assert.deepEqual(list.map(({ herdrSpace, repo }) => [herdrSpace, repo]), [["s1", "repo"]]);
    assert.match(list[0]!.why, /^EISDIR: /);
  }
});

test("a repo that two groups lead to is there once, as the first group's, and the second is named as having it too, whichever of them is a space with another repo", async (t) => {
  const { checkout: own, commitToOrigin } = clonedRepo(t, { space: false });
  const api = repoWith(t, "issues: LAB\n");
  const acme = inSpace(t, own, { name: "acme" });
  symlinkSync(api, path.join(acme, "repos/api"));
  const { folder } = cardAt(own, "A card", []);
  commitToOrigin("hive.yaml", "issues: [\n"); // Only now, since no card starts with such a file.
  git(own, "fetch", "--quiet", "origin");
  cardAt(api, "Another card", []);
  symlinkSync(folder, path.join(acme, "repos/tree")); // A second link to the same repo, by a card's worktree.
  for (const repo of [own, api]) {
    watchDid(repo, "The watch started");
    record(repo, ends("a"));
    t.after(lockRoutine(routineAt(repo, "flaky-tests-1")));
  }
  const [near, whole] = [{ id: "s1", folders: [folder] }, { id: "s2", folders: [acme] }];
  const name = nameOf(own);
  for (const [groups, first, second] of [[[near, whole], "s1", "s2"], [[whole, near], "s2", "s1"]] as const) {
    const read = await overviewOfGroups([...groups]);
    const ofOwn = { herdrSpace: first, spaceName: "acme", repo: name };
    assert.deepEqual(read.shared, [{ herdrSpace: second, repo: name, first: ofOwn }]);
    const both = [tags(ofOwn), "s2 acme api"].sort();
    for (const list of [read.cards, read.watches, read.did, read.routines.running, read.routines.ended]) assert.deepEqual(list.map(tags).sort(), both);
    assert.deepEqual(read.groups.map(({ herdrSpace, watch, empty }) => [herdrSpace, watch?.folder, empty]).sort(), [["s1", own, false], ["s2", acme, false]], "also of the group whose repos are all the first's");
    assert.equal(read.routines.can.length, 2 * CAN.length);
    assert.deepEqual(read.teams, ["LAB"]);
    assert.deepEqual(read.teamsUnread.map(({ herdrSpace, repo }) => [herdrSpace, repo]), [[first, name]], "why its team can't be told is there once too");
    assert.deepEqual([read.unread, read.didUnread, read.routines.unread], [[], [], []]);
  }
});
