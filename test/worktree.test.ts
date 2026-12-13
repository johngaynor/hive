import assert from "node:assert/strict";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { HiveError } from "../src/error.ts";
import { git } from "../src/store.ts";
import { cardName, makeWorktree } from "../src/worktree.ts";
import { clonedRepo } from "./fake-claude.ts";

const CARD = "Add a --json flag";
const BRANCH = "card/add-a-json-flag";

test("a card starts from the latest of origin's default branch, and leaves the checkout alone", (t) => {
  const { checkout, commitToOrigin } = clonedRepo(t);
  git(checkout, "switch", "--quiet", "--create", "mine");
  writeFileSync(path.join(checkout, "notes.txt"), "Not committed");
  const state = () => [git(checkout, "branch", "--show-current"), git(checkout, "rev-parse", "HEAD"), git(checkout, "status", "--porcelain")];
  const before = state();
  const latest = commitToOrigin();

  const { folder, branch } = makeWorktree(checkout, CARD);
  assert.equal(folder, path.join(`${checkout}-worktrees`, "add-a-json-flag"));
  assert.equal(branch, BRANCH);
  assert.equal(git(folder, "branch", "--show-current"), BRANCH);
  assert.equal(git(folder, "rev-parse", "HEAD"), latest);
  assert.equal(git(folder, "status", "--porcelain"), "");
  assert.deepEqual(state(), before);

  const beside = path.join(`${checkout}-worktrees`, "another-card");
  assert.equal(makeWorktree(folder, "Another card").folder, beside, "a card started from a card's worktree goes beside it");
});

/** Each row is a repo that a worktree can't be made in: what is wrong, how it got so, and the reason given. */
const REFUSED: [what: string, spoil: (checkout: string, origin: string) => void, reason: RegExp][] = [
  ["the branch is taken", (checkout) => git(checkout, "branch", BRANCH), /a branch card\/add-a-json-flag already/],
  ["the folder is taken", (checkout) => mkdirSync(`${checkout}-worktrees/add-a-json-flag`, { recursive: true }), /a folder .*add-a-json-flag already/],
  ["there is no origin", (checkout) => git(checkout, "remote", "remove", "origin"), /no remote called origin/],
  ["origin can't be reached", (checkout) => git(checkout, "remote", "set-url", "origin", `${checkout}-gone`), /^Couldn't fetch from origin: ./],
  [
    "origin's default branch is unknown",
    (checkout, origin) => {
      git(origin, "symbolic-ref", "HEAD", "refs/heads/gone"); // Otherwise a fetch can find it out.
      git(checkout, "remote", "set-head", "origin", "--delete");
    },
    /which branch is origin's default/,
  ],
  ["git can't make the folder", (checkout) => writeFileSync(`${checkout}-worktrees`, "A file"), /^Couldn't make a worktree at .*: ./],
];

for (const [what, spoil, reason] of REFUSED) {
  test(`when ${what}, the card is refused and nothing is left behind`, (t) => {
    const { checkout, origin } = clonedRepo(t);
    spoil(checkout, origin);
    const state = () => [git(checkout, "branch", "--list"), git(checkout, "worktree", "list"), existsSync(`${checkout}-worktrees/add-a-json-flag`)];
    const before = state();
    assert.throws(() => makeWorktree(checkout, CARD), (error) => {
      assert.ok(error instanceof HiveError);
      assert.match(error.message, reason);
      return true;
    });
    assert.deepEqual(state(), before);
  });
}

test("a card is named after its first line", () => {
  const names: [card: string, name: string][] = [
    ["  Café: don't crash!\nIt does today.", "cafe-don-t-crash"],
    [`${"a".repeat(49)} word`, "a".repeat(49)],
    ["日本語", "card"],
  ];
  for (const [card, name] of names) assert.equal(cardName(card), name);
});
