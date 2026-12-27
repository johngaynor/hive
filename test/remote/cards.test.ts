// Starts hive: remote
// Each test here has spaces in the tests' own home folder, which go when it ends,
// and starts a hive remote there.

import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, symlinkSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import type { TestContext } from "node:test";
import { END } from "../../src/factory/factory.ts";
import { fileOf } from "../../src/git/git.ts";
import { makeWorktree } from "../../src/git/worktree.ts";
import { lockRun, saveRun } from "../../src/card/run-file.ts";
import type { Handoff } from "../../src/card/run-types.ts";
import { test } from "../dispatching.ts";
import { clonedRepo, inSpace, linkSecondRepo, newRun } from "../fake-claude.ts";
import { listCards, remoteFileIn, startRemote } from "./remote-shared.ts";

const handedOff = (step: string, text: string, next: string | null): Handoff => ({ step, text, next, session: "main", answers: [] });

/** A card in the repo of `checkout`, whose worktree is named after `name`, with those hand-offs. Gives back its worktree. */
function newCard(checkout: string, name: string, text = name, handoffs: Handoff[] = []): string {
  const { folder } = makeWorktree(checkout, name);
  saveRun({ ...newRun(text, folder), handoffs });
  return folder;
}

/** A repo in no space but those that the test puts it in, and the name of its link there. */
function aRepo(t: TestContext): { checkout: string; link: string } {
  const { checkout } = clonedRepo(t, { space: false });
  return { checkout, link: path.basename(path.dirname(checkout)) };
}

const ended = "ended after pr. Only hive watch can say how its pull request stands.";

test("list_cards gives the cards of every space, each once, those that need the human first", async (t) => {
  const [one, two] = [aRepo(t), aRepo(t)];
  inSpace(t, one.checkout, { name: "acme" });
  const both = inSpace(t, two.checkout, { name: "beta" });
  const [api] = linkSecondRepo(t, both, two.checkout);
  symlinkSync(one.checkout, path.join(both, "repos/shared")); // The repo of acme, which comes first.
  newCard(one.checkout, "Tidy up", "# Tidy up\n\nAll of it.", [handedOff("pr", "Opened.", END)]);
  newCard(two.checkout, "Working on it", "Working on it", [handedOff("plan", "Text or a number?", null)].map((one) => ({ ...one, needsHuman: true })));
  newCard(api!, "LAB-12 Export orders", "LAB-12 Export orders\n\nLink: https://linear.app/acme/issue/LAB-12\n\nAs a CSV.", [handedOff("plan", "It can't be done.\nSorry.", null)]);

  const { isError, found } = await listCards(await startRemote(t));
  assert.equal(isError, false);
  assert.deepEqual(found, {
    cards: [
      { issue: "LAB-12", name: "lab-12-export-orders", title: "Export orders", repo: "api", space: "beta", status: "Stuck", line: "plan failed: It can't be done." },
      { issue: null, name: "working-on-it", title: "Working on it", repo: two.link, space: "beta", status: "Asking", line: "plan asks: Text or a number?" },
      { issue: null, name: "tidy-up", title: "Tidy up", repo: one.link, space: "acme", status: "On PR", line: ended },
    ],
    unread: [],
  });
});

interface Missed {
  space: string;
  repo: string | null;
  card: string | null;
  why: string | RegExp;
}

/** Each row is what can't be read beside a card in the space acme, what makes it so, and how it is in `unread`. */
const UNREAD: [what: string, spoil: (t: TestContext) => Missed][] = [
  [
    "a repo that git can't open",
    (t) => {
      const { checkout, link } = aRepo(t);
      inSpace(t, checkout, { name: "beta" });
      rmSync(path.join(checkout, ".git/HEAD"));
      return { space: "beta", repo: link, card: null, why: /^fatal: not a git repository/ };
    },
  ],
  [
    "a link of a space that leads to itself",
    (t) => {
      const space = inSpace(t, aRepo(t).checkout, { name: "beta" });
      symlinkSync("round", path.join(space, "repos/round"));
      return { space: "beta", repo: "round", card: null, why: /^ELOOP: .*'<path>'$/ };
    },
  ],
  [
    "a link of a space whose repo isn't there, beside one that is",
    (t) => {
      const space = inSpace(t, aRepo(t).checkout, { name: "beta" });
      symlinkSync("/Volumes/No such/web", path.join(space, "repos/web"));
      return { space: "beta", repo: "web", card: null, why: "It leads to <path>, which isn't there" };
    },
  ],
  [
    "a space whose repos can't be listed",
    (t) => {
      const repos = path.join(inSpace(t, aRepo(t).checkout, { name: "beta" }), "repos");
      rmSync(repos, { recursive: true });
      symlinkSync("repos", repos);
      return { space: "beta", repo: null, card: null, why: /^ELOOP: .*'<path>'$/ };
    },
  ],
  [
    "a space that is a link to where nothing is",
    (t) => {
      const space = path.join(homedir(), ".hive/spaces/beta");
      symlinkSync("/Volumes/No such/beta", space);
      t.after(() => rmSync(space));
      return { space: "beta", repo: null, card: null, why: "It leads to <path>, which isn't there" };
    },
  ],
  [
    "a space that is a link to itself",
    (t) => {
      const space = path.join(homedir(), ".hive/spaces/beta");
      symlinkSync("beta", space);
      t.after(() => rmSync(space));
      return { space: "beta", repo: null, card: null, why: /^ELOOP: .*'<path>'$/ };
    },
  ],
  [
    "a space with no repo",
    (t) => {
      const { checkout, link } = aRepo(t);
      rmSync(path.join(inSpace(t, checkout, { name: "beta" }), "repos", link));
      return { space: "beta", repo: null, card: null, why: "The space <path> has no repo, so hive can't tell which one this is for." };
    },
  ],
  [
    "a worktree that can't be opened, in a space with several repos",
    (t) => {
      let folder: string | null = null;
      t.after(() => folder !== null && chmodSync(folder, 0o700)); // So that it can be removed. The first to be set runs first.
      const { checkout } = aRepo(t);
      const [api] = linkSecondRepo(t, inSpace(t, checkout, { name: "beta" }), checkout);
      folder = newCard(api!, "Shut");
      chmodSync(folder, 0o000);
      return { space: "beta", repo: "api", card: "shut", why: "its worktree can't be opened" };
    },
  ],
];
for (const [what, spoil] of UNREAD) {
  test(`list_cards names ${what}, with why, and still lists the other cards`, async (t) => {
    const { checkout, link } = aRepo(t);
    inSpace(t, checkout, { name: "acme" });
    newCard(checkout, "A card");
    const { why, ...missed } = spoil(t);
    const { found } = await listCards(await startRemote(t));
    assert.deepEqual(found!.cards.map(({ name, repo, space }) => ({ name, repo, space })), [{ name: "a-card", repo: link, space: "acme" }]);
    assert.equal(found!.unread.length, 1, JSON.stringify(found!.unread));
    const { why: said, ...listed } = found!.unread[0];
    assert.deepEqual(listed, missed);
    if (typeof why === "string") assert.equal(said, why);
    else assert.match(said, why);
    assert.ok(!said.includes("\n") && !said.includes(homedir()), said);
  });
}

/** Each row is whether a hive has the card whose run was removed, and its status then. */
for (const [has, status] of [[false, "Stuck"], [true, "Working"]] as const) {
  test(`list_cards gives only the first sentence of why a card's run can't be read, ${has ? "while a hive has it" : "while none has it"}`, async (t) => {
    const { checkout, link } = aRepo(t);
    inSpace(t, checkout, { name: "acme" });
    const folder = newCard(checkout, "A card");
    if (has) t.after(lockRun(folder) ?? assert.fail("it is locked already"));
    rmSync(fileOf(folder));
    const { found } = await listCards(await startRemote(t));
    assert.deepEqual(found, {
      cards: [{ issue: null, name: "a-card", title: "a-card", repo: link, space: "acme", status, line: "The run that hive saved in <path> is gone, so this card can't go on." }],
      unread: [],
    });
  });
}

test("list_cards says why it lists none when hive can't read the spaces", async (t) => {
  const [spaces, aside] = ["spaces", "spaces-aside"].map((name) => path.join(homedir(), ".hive", name)) as [string, string];
  mkdirSync(spaces, { recursive: true });
  renameSync(spaces, aside);
  symlinkSync("spaces", spaces);
  t.after(() => (rmSync(spaces), renameSync(aside, spaces)));
  const { isError, text, found } = await listCards(await startRemote(t));
  assert.deepEqual([isError, found], [true, null]);
  assert.match(text, /^hive can't read your spaces: ELOOP: .*'<path>'$/);
});

test("list_cards hides a token and a path in a card's title, leaves its link whole, and cuts a long one", async (t) => {
  const first = await startRemote(t);
  await first.stop();
  assert.ok(existsSync(remoteFileIn(homedir(), "token")));
  const { checkout } = aRepo(t);
  inSpace(t, checkout, { name: "acme" });
  const link = "https://github.com/acme/api/pull/1";
  const start = `See ${link} in `;
  newCard(checkout, "A card", `${start}${checkout}/src with ${readFileSync(remoteFileIn(homedir(), "token"), "utf8").trim()} ${"x".repeat(5000)}`);
  const { found } = await listCards(await startRemote(t));
  const whole = `${start}<path> with <token> ${"x".repeat(5000)}`;
  assert.deepEqual(found!.cards.map(({ title }) => title), [`${whole.slice(0, 4000)} … (cut, ${whole.length.toLocaleString("en-US")} characters in all)`]);
});
