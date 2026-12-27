// Starts hive: remote
// Each test here has spaces in the tests' own home folder, which go when it ends,
// and starts a hive remote there.

import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import type { TestContext } from "node:test";
import { END } from "../../src/factory/factory.ts";
import { fileOf } from "../../src/git/git.ts";
import { makeWorktree } from "../../src/git/worktree.ts";
import { lockRun, saveRun } from "../../src/card/run-file.ts";
import type { Handoff } from "../../src/card/run-types.ts";
import { lockWatch, saveSeen } from "../../src/watch/file.ts";
import { test } from "../dispatching.ts";
import { inSpace, linkSecondRepo, newRun } from "../fake-claude.ts";
import { aRepo, listCards, listSpaces, remoteFileIn, spaced, startRemote } from "./remote-shared.ts";

const handedOff = (step: string, text: string, next: string | null): Handoff => ({ step, text, next, session: "main", answers: [] });

/** A card in the repo of `checkout`, whose worktree is named after `name`, with those hand-offs. Gives back its worktree. */
function newCard(checkout: string, name: string, text = name, handoffs: Handoff[] = []): string {
  const { folder } = makeWorktree(checkout, name);
  saveRun({ ...newRun(text, folder), handoffs });
  return folder;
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

test("list_cards with a space gives the cards and what couldn't be read of that space alone, also of a repo that is in another one too", async (t) => {
  const shared = aRepo(t);
  const acme = inSpace(t, shared.checkout, { name: "acme" });
  symlinkSync("/Volumes/No such/web", path.join(acme, "repos/web"));
  const beta = inSpace(t, shared.checkout, { name: "beta" });
  const [api] = linkSecondRepo(t, beta, shared.checkout);
  const gone = path.join(path.dirname(beta), "gone");
  symlinkSync("/Volumes/No such/gone", gone);
  t.after(() => rmSync(gone));
  newCard(shared.checkout, "Shared");
  newCard(api!, "Own");
  const remote = await startRemote(t);
  const given = async (space: string) => {
    const { found } = await listCards(remote, { space });
    return { cards: found!.cards.map(({ name, repo, space }) => ({ name, repo, space })).sort((a, b) => (a.name < b.name ? -1 : 1)), unread: found!.unread };
  };
  assert.deepEqual(await given("beta"), { cards: [{ name: "own", repo: "api", space: "beta" }, { name: "shared", repo: shared.link, space: "beta" }], unread: [] });
  assert.deepEqual(await given("acme"), { cards: [{ name: "shared", repo: shared.link, space: "acme" }], unread: [{ space: "acme", repo: "web", card: null, why: "It leads to <path>, which isn't there" }] });
  assert.deepEqual(await given("gone"), { cards: [], unread: [{ space: "gone", repo: null, card: null, why: "It leads to <path>, which isn't there" }] });
});

test("list_cards with a space gives its cards while the repos of another space can't be listed", async (t) => {
  const { checkout } = aRepo(t);
  inSpace(t, checkout, { name: "acme" });
  newCard(checkout, "A card");
  const repos = path.join(inSpace(t, aRepo(t).checkout, { name: "beta" }), "repos");
  rmSync(repos, { recursive: true });
  symlinkSync("repos", repos);
  const { isError, found } = await listCards(await startRemote(t), { space: "acme" });
  assert.equal(isError, false);
  assert.deepEqual([found!.cards.map(({ name, space }) => [name, space]), found!.unread], [[["a-card", "acme"]], []]);
});

test("list_cards with a space hides the path of another space's repo in a card's title whole", async (t) => {
  const [one, other] = [aRepo(t), aRepo(t)];
  inSpace(t, one.checkout, { name: "acme" });
  const folder = spaced(other.checkout);
  inSpace(t, folder, { name: "beta" });
  newCard(one.checkout, "A card", `As in ${folder}/src and ${newCard(folder, "Other")}`);
  const { found } = await listCards(await startRemote(t), { space: "acme" });
  assert.deepEqual(found!.cards.map(({ title }) => title), ["As in <path> and <path>"]);
});

/** Each row is a `space` that list_cards can't take, and how what it says starts. */
const NO_SPACE: [given: unknown, says: string][] = [
  ["nosuch", 'There is no space "nosuch".'],
  ["", 'There is no space "".'],
  ["ACME", 'There is no space "ACME".'],
  [5, "space is to be the name of a space, as text."],
  [null, "space is to be the name of a space, as text."],
];

test("list_cards says so, and names the spaces that there are, when it is given a space that is none", async (t) => {
  for (const name of ["beta", "acme"]) inSpace(t, aRepo(t).checkout, { name });
  const remote = await startRemote(t);
  for (const [space, says] of NO_SPACE) assert.deepEqual(await listCards(remote, { space }), { isError: true, text: `${says} The spaces are: acme, beta.`, found: null });
});

/** Has `folder` not be opened until the test ends. It is to be called before the repo is made, since what is set first runs first, and the repo's folder couldn't be removed otherwise. */
function shutter(t: TestContext): (folder: string) => void {
  const shut: string[] = [];
  t.after(() => shut.forEach((folder) => chmodSync(folder, 0o700)));
  return (folder) => (shut.push(folder), chmodSync(folder, 0o000));
}

test("list_cards gives each card once, and each worktree that can't be opened, when a space links to a card's worktree and to its repo", async (t) => {
  const shut = shutter(t);
  const main = spaced(aRepo(t).checkout);
  const linked = newCard(main, "Linked", `Linked, from ${main}/src`);
  const space = inSpace(t, linked, { name: "acme" });
  symlinkSync(main, path.join(space, "repos/zz-main")); // The links are read by name, so this one comes last.
  newCard(main, "Other");
  shut(newCard(main, "Shut"));
  const { found } = await listCards(await startRemote(t));
  const repo = path.basename(path.dirname(linked));
  assert.deepEqual(found!.cards.map(({ name, title, repo, space }) => ({ name, title, repo, space })).sort((a, b) => (a.name < b.name ? -1 : 1)), [
    { name: "linked", title: "Linked, from <path>", repo, space: "acme" },
    { name: "other", title: "Other", repo, space: "acme" },
  ]);
  assert.deepEqual(found!.unread, [{ space: "acme", repo, card: "shut", why: "its worktree can't be opened" }]);
});

test("list_cards names no command that hive ran and that failed, but leaves what a step said of one", async (t) => {
  const { checkout } = aRepo(t);
  inSpace(t, checkout, { name: "acme" });
  newCard(checkout, "By a step", "By a step", [handedOff("plan", "Command failed: npm test", null)]);
  t.after(lockWatch(checkout) ?? assert.fail("it is locked already")); // What a watch saw counts while it runs.
  const pull = "https://github.com/acme/api/pull/1";
  const saw = (name: string, said: string, text: string) => saveSeen(newCard(checkout, name, name, [handedOff("pr", said, END)]), { pull: null, text, needsYou: true, handoffs: 1 });
  saw("By hive", "Opened.", `hive couldn't read its review: Command failed: gh api graphql -f id=1, ${pull}`);
  saw("By both", "Command failed: npm test, so I left it.\nSorry.", `its pull request still has a failed check, ${pull}, and Command failed: gh pr update-branch ${pull}. pr said: Command failed: npm test, so I left it.`);
  const { found } = await listCards(await startRemote(t));
  assert.deepEqual(found!.cards.map(({ name, line }) => [name, line]).sort(), [
    ["by-a-step", "plan failed: Command failed: npm test"],
    ["by-both", `its pull request still has a failed check, ${pull}, and a command failed. pr said: Command failed: npm test, so I left it.`],
    ["by-hive", `hive couldn't read its review: a command failed, ${pull}`],
  ]);
});

test("list_cards takes a file and a folder whose name starts with a dot in the folder of the spaces for no space", async (t) => {
  const { checkout, link } = aRepo(t);
  const space = inSpace(t, checkout, { name: "acme" });
  inSpace(t, aRepo(t).checkout, { name: ".acme.new-1" });
  const file = path.join(path.dirname(space), "notes.txt");
  writeFileSync(file, "");
  t.after(() => rmSync(file));
  newCard(checkout, "A card");
  const { found } = await listCards(await startRemote(t));
  assert.deepEqual(found!.cards.map(({ name, repo, space }) => ({ name, repo, space })), [{ name: "a-card", repo: link, space: "acme" }]);
  assert.deepEqual(found!.unread, []);
});

interface Missed {
  space: string;
  repo: string | null;
  card: string | null;
  why: string | RegExp;
  /** The repo of the same space that has a card, `also`, which is still listed. */
  beside?: string;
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
      const { checkout, link } = aRepo(t);
      const space = inSpace(t, checkout, { name: "beta" });
      newCard(checkout, "Also");
      symlinkSync("/Volumes/No such/web", path.join(space, "repos/web"));
      return { space: "beta", repo: "web", card: null, why: "It leads to <path>, which isn't there", beside: link };
    },
  ],
  [
    "a link of a space to a folder that is no git checkout",
    (t) => {
      const { checkout, link } = aRepo(t);
      const space = inSpace(t, checkout, { name: "beta" });
      newCard(checkout, "Also");
      mkdirSync(path.join(space, "my notes"));
      symlinkSync(path.join(space, "my notes"), path.join(space, "repos/notes"));
      return { space: "beta", repo: "notes", card: null, why: "It leads to <path>, which is no git checkout", beside: link };
    },
  ],
  [
    "a repo that git opens but whose cards can't be read",
    (t) => {
      const { checkout, link } = aRepo(t);
      const [api] = linkSecondRepo(t, inSpace(t, checkout, { name: "beta" }), checkout); // It is read before the other.
      newCard(checkout, "Also");
      mkdirSync(path.join(api!, ".git/hive-watch.lock")); // No file, so it can't be read.
      return { space: "beta", repo: "api", card: null, why: /^EISDIR: /, beside: link };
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
      const shut = shutter(t);
      const { checkout } = aRepo(t);
      const [api] = linkSecondRepo(t, inSpace(t, checkout, { name: "beta" }), checkout);
      shut(newCard(api!, "Shut"));
      return { space: "beta", repo: "api", card: "shut", why: "its worktree can't be opened" };
    },
  ],
];
for (const [what, spoil] of UNREAD) {
  test(`list_cards names ${what}, with why, and still lists the other cards`, async (t) => {
    const { checkout, link } = aRepo(t);
    inSpace(t, checkout, { name: "acme" });
    newCard(checkout, "A card");
    const { why, beside, ...missed } = spoil(t);
    const { found } = await listCards(await startRemote(t));
    const listedCards = found!.cards.map(({ name, repo, space }) => ({ name, repo, space })).sort((a, b) => (a.name < b.name ? -1 : 1));
    assert.deepEqual(listedCards, [{ name: "a-card", repo: link, space: "acme" }, ...(beside === undefined ? [] : [{ name: "also", repo: beside, space: "beta" }])]);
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

/** Each row is what is at ~/.hive/spaces in place of the folder, what puts it there, and what the tool says, or null when there are just no spaces. */
const NO_SPACES: [what: string, put: (spaces: string) => void, says: RegExp | null][] = [
  ["a link to itself", (spaces) => symlinkSync("spaces", spaces), /^hive can't read your spaces: ELOOP: .*'<path>'$/],
  ["a link to where nothing is", (spaces) => symlinkSync("/Volumes/No such/spaces", spaces), /^hive can't read your spaces: <path> leads to <path>, which isn't there$/],
  ["a file", (spaces) => writeFileSync(spaces, ""), /^hive can't read your spaces: <path> is no folder$/],
  ["nothing", () => {}, null],
];
for (const [what, put, says] of NO_SPACES) {
  test(`each tool ${says === null ? "lists none" : "says why it lists none"} when ${what} is where the spaces are to be`, async (t) => {
    const [spaces, aside] = ["spaces", "spaces-aside"].map((name) => path.join(homedir(), ".hive", name)) as [string, string];
    mkdirSync(spaces, { recursive: true });
    renameSync(spaces, aside);
    t.after(() => (rmSync(spaces, { force: true }), renameSync(aside, spaces)));
    put(spaces);
    const remote = await startRemote(t);
    for (const [tool, none] of [[listCards, { cards: [], unread: [] }], [listSpaces, { spaces: [] }]] as const) {
      const { isError, text, found } = await tool(remote);
      assert.deepEqual([isError, found], says === null ? [false, none] : [true, null]);
      if (says !== null) assert.match(text, says);
    }
  });
}

/** Each row is what ~/.hive becomes while hive remote runs, what makes it so, and what the tool says. With a file there, hive can't tell first whether it has tokens. */
const NO_HIVE: [what: string, put: (hive: string) => void, says: RegExp][] = [
  ["a link to where nothing is", (hive) => symlinkSync("/Volumes/No such/hive", hive), /^hive can't read your spaces: <path> leads to <path>, which isn't there$/],
  ["a file", (hive) => writeFileSync(hive, ""), /^hive can't read one of its own tokens, so it can't keep it out of an answer\.$/],
];
for (const [what, put, says] of NO_HIVE) {
  test(`each tool says why it lists none when ~/.hive becomes ${what} while hive remote runs`, async (t) => {
    const remote = await startRemote(t);
    const hive = path.join(homedir(), ".hive");
    renameSync(hive, `${hive}-aside`);
    const given: Awaited<ReturnType<typeof listCards | typeof listSpaces>>[] = [];
    try {
      put(hive);
      for (const tool of [listCards, listSpaces]) given.push(await tool(remote));
    } finally { // At once, since hive remote removes its lock there as it ends.
      rmSync(hive, { force: true });
      renameSync(`${hive}-aside`, hive);
    }
    assert.equal(given.length, 2);
    for (const { isError, text, found } of given) {
      assert.deepEqual([isError, found], [true, null]);
      assert.match(text, says);
    }
  });
}

test("list_cards hides a token and a path in a card's title, leaves its link whole, and cuts a long one", async (t) => {
  const first = await startRemote(t);
  await first.stop();
  assert.ok(existsSync(remoteFileIn(homedir(), "token")));
  const checkout = spaced(aRepo(t).checkout);
  inSpace(t, checkout, { name: "acme" });
  const link = "https://github.com/acme/api/pull/1";
  const start = `See ${link} in `;
  newCard(checkout, "A card", `${start}${checkout}/src with ${readFileSync(remoteFileIn(homedir(), "token"), "utf8").trim()} ${"x".repeat(5000)}`);
  const { found } = await listCards(await startRemote(t));
  const whole = `${start}<path> with <token> ${"x".repeat(5000)}`;
  assert.deepEqual(found!.cards.map(({ title }) => title), [`${whole.slice(0, 4000)} … (cut, ${whole.length.toLocaleString("en-US")} characters in all)`]);
});
