// What cards.ts prints when it is given the folders of several Herdr spaces, as
// groups. test/card/overview-groups.test.ts has the rest of what it reads of them.
// Starts hive: none
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { rmSync, utimesSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { GroupsOverview } from "../../src/card/overview-groups.ts";
import { HIVE } from "../../src/card/overview.ts";
import type { Handoff } from "../../src/card/run-types.ts";
import { fileOf } from "../../src/git/git.ts";
import { clonedRepo, inSpace } from "../fake-claude.ts";
import { cardAt, handoff, printed } from "./herdr-shared.ts";

const nameOf = (checkout: string) => path.basename(path.dirname(checkout));

test("given two groups of folders that lead to two repos, the panel's reader prints the cards of both, by status and then age, each with its Herdr space's id, its hive space's name and its repo's", (t) => {
  const [api, web] = [clonedRepo(t, { space: false }).checkout, clonedRepo(t, { space: false }).checkout];
  inSpace(t, api, { name: "acme" });
  const beta = inSpace(t, web, { name: "beta" });
  /** A card that began `minutes` ago. */
  const began = (repo: string, title: string, handoffs: Handoff[], minutes: number) => {
    const { folder } = cardAt(repo, title, handoffs);
    const time = new Date(Date.now() - minutes * 60_000);
    utimesSync(fileOf(folder), time, time);
  };
  const asks = [handoff("plan", null, { needsHuman: true })];
  began(api, "Stuck long", [], 40);
  began(api, "Asks since now", asks, 10);
  began(web, "Stuck since now", [], 20);
  began(web, "Asks long", asks, 30);
  const { groups, cards, unread, shared, version } = printed<GroupsOverview>("--group", "s1", api, "", "--group", "s2", beta);
  assert.deepEqual(cards.map(({ title, status, herdrSpace, spaceName, repo }) => [title, status, herdrSpace, spaceName, repo]), [
    ["Stuck since now", "Stuck", "s2", "beta", nameOf(web)],
    ["Stuck long", "Stuck", "s1", "acme", nameOf(api)],
    ["Asks since now", "Asking", "s1", "acme", nameOf(api)],
    ["Asks long", "Asking", "s2", "beta", nameOf(web)],
  ]);
  const start = [...HIVE, "watch"];
  assert.deepEqual(groups, [
    { herdrSpace: "s1", spaceName: "acme", labels: ["Space/acme"], teams: [], folder: api, links: null, watch: { folder: api, start }, empty: false },
    { herdrSpace: "s2", spaceName: "beta", labels: ["Space/beta"], teams: [], folder: web, links: null, watch: { folder: web, start }, empty: false },
  ]);
  assert.deepEqual([unread, shared, typeof version], [[], [], "string"]);
});

test("given a group whose folder git can't open beside one that it can, the panel's reader prints the cards of the second, and the first with why", (t) => {
  const [shut, open] = [clonedRepo(t).checkout, clonedRepo(t).checkout];
  cardAt(shut, "A lost card", []);
  cardAt(open, "A card", []);
  rmSync(path.join(shut, ".git/HEAD"));
  const { cards, unread } = printed<GroupsOverview>("--group", "s1", shut, "--group", "s2", open);
  assert.deepEqual(cards.map(({ title, herdrSpace }) => [title, herdrSpace]), [["A card", "s2"]]);
  assert.deepEqual(unread.map(({ herdrSpace, repo }) => [herdrSpace, repo]), [["s1", null]]);
  assert.match(unread[0]!.why, /^fatal: not a git repository/);
});

test("given folders with no group, the panel's reader prints what it has of one space, and nothing of groups", (t) => {
  const { checkout } = clonedRepo(t);
  assert.deepEqual(Object.keys(printed(checkout)), [
    "repo", "label", "labels", "allLabels", "namesIn", "cards", "closed", "watch", "space", "spaceUnsure", "reposIn", "noRepo", "noGitIn", "repos", "across", "unread", "watches", "did", "didUnread",
    "routines", "dispatcher", "notifier", "remote", "version", "dev", "about",
  ]);
});

/** Each row is what is wrong with the arguments, and the arguments. */
const WRONG: [what: string, args: string[]][] = [
  ["a folder before the first group", ["/x", "--group", "s1", "/y"]],
  ["a group with nothing after it", ["--group", "s1", "/x", "--group"]],
  ["a group whose id is empty", ["--group", "", "/x"]],
  ["a group with another group in the place of its id", ["--group", "--group", "s2", "/x"]],
];
for (const [what, args] of WRONG) {
  test(`given ${what}, the panel's reader prints nothing, and says how groups are given`, () => {
    const { status, stdout, stderr } = spawnSync(process.execPath, [path.join(import.meta.dirname, "../../herdr/mods/hive/cards.ts"), ...args], { encoding: "utf8" });
    assert.deepEqual([status, stdout], [1, ""]);
    assert.equal(stderr.split("\n").find((line) => line.includes("Error")), "Error: cards.ts takes folders, or for each group --group, the Herdr space's id and its folders.");
  });
}
