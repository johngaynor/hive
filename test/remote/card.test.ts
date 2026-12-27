// Starts hive: remote
// Each test here has spaces in the tests' own home folder, which go when it ends,
// and starts a hive remote there.

import assert from "node:assert/strict";
import { rmSync, symlinkSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { END } from "../../src/factory/factory.ts";
import { appendLine, logOf } from "../../src/card/log.ts";
import type { Entry } from "../../src/card/log.ts";
import { readRun, saveRun } from "../../src/card/run-file.ts";
import type { Run } from "../../src/card/run-types.ts";
import { fileOf } from "../../src/git/git.ts";
import { makeWorktree } from "../../src/git/worktree.ts";
import { lockWatch, saveSeen } from "../../src/watch/file.ts";
import { test } from "../dispatching.ts";
import { inSpace, minutesAgo } from "../fake-claude.ts";
import { aRepo, getCard, handedOff, newCard, shutter, startRemote } from "./remote-shared.ts";

/** Adds to the run that is saved in `folder`. */
const change = (folder: string, more: Partial<Run>) => saveRun({ ...readRun(folder)!, ...more });

/** Logs how a step of the card in `folder` ended. */
const logs = (folder: string, step: string, event: Entry["event"], more: Partial<Entry> = {}) =>
  appendLine(logOf(folder), { time: minutesAgo(1).toISOString(), card: path.basename(folder), run: readRun(folder)!.started, step, event, session: "main", ...more });

const asked = (text: string) => ({ ...handedOff("plan", text, null), needsHuman: true });

const PULL = "https://github.com/acme/api/pull/1";
const NOTHING = { issue: null, step: null, asks: null, stuck: null, cost: null, issueLink: null, pullLink: null };

/** Each row is a kind of card, what makes one, what it is asked by, and all that is given of it but for its repo and space. The watch of the repo runs. */
const CARDS: [what: string, make: (checkout: string) => void, by: string, given: object][] = [
  [
    "that asks something",
    (checkout) => newCard(checkout, "Working on it", "Working on it", [asked("Text or a number?\n\nI recommend text.")]),
    "working-on-it",
    { ...NOTHING, name: "working-on-it", title: "Working on it", status: "Asking", line: "plan asks: Text or a number?", step: "plan", asks: "Text or a number?\n\nI recommend text." },
  ],
  [
    "that failed, by its issue in small letters",
    (checkout) => {
      const folder = newCard(checkout, "LAB-12 Export orders", "LAB-12 Export orders\n\nLink: https://linear.app/acme/issue/LAB-12\n\nAs a CSV.", [handedOff("plan", "It can't be done.\nSorry.", null)]);
      logs(folder, "plan", "needs-human", { cost: 0.25 });
      logs(folder, "plan", "failed", { cost: 0.5 });
    },
    "lab-12",
    {
      ...NOTHING, issue: "LAB-12", name: "lab-12-export-orders", title: "Export orders", status: "Stuck", line: "plan failed: It can't be done.", step: "plan",
      stuck: "plan failed: It can't be done.\n\nIt can't be done.\nSorry.", cost: 0.75, issueLink: "https://linear.app/acme/issue/LAB-12",
    },
  ],
  [
    "that waits at a gate, by its number",
    (checkout) => change(newCard(checkout, "#12 Import orders", "#12 Import orders\n\nLink: https://github.com/acme/api/issues/12", [handedOff("plan", "The plan.\nIn two parts.", "build")]), { labels: ["Flow/approve-plan"] }),
    "#12",
    {
      ...NOTHING, issue: "#12", name: "12-import-orders", title: "Import orders", status: "Approve?", line: "after plan: Approve the plan, or say what to change.", step: "plan",
      asks: "The plan.\nIn two parts.\n\nApprove the plan, or say what to change.\nThis is asked when: The card has the label approve-plan of the group Flow.", issueLink: "https://github.com/acme/api/issues/12",
    },
  ],
  [
    "that waits on its pull request",
    (checkout) => saveSeen(newCard(checkout, "On its way", "On its way", [handedOff("pr", "Opened.", END)]), { pull: "open", text: `its checks run, ${PULL}`, needsYou: false, handoffs: 1, url: PULL }),
    "on-its-way",
    { ...NOTHING, name: "on-its-way", title: "On its way", status: "On PR", line: `its checks run, ${PULL}`, pullLink: PULL },
  ],
  [
    "that ended with no pull request",
    (checkout) => saveSeen(newCard(checkout, "Never opened", "Never opened", [handedOff("pr", "Done.", END)]), { pull: "none", text: "ended after pr, with no pull request", needsYou: true, handoffs: 1, url: null }),
    "never-opened",
    { ...NOTHING, name: "never-opened", title: "Never opened", status: "No PR", line: "ended after pr, with no pull request", stuck: "ended after pr, with no pull request" },
  ],
  [
    "that was broken down and stands on no step",
    (checkout) => newCard(checkout, "Too big", "Too big", [{ ...handedOff("plan", "In parts.", END), slices: [{ title: "First part", text: "Do it.", needs: [], linked: true }] }]),
    "too-big",
    { ...NOTHING, name: "too-big", title: "Too big", status: "Stuck", line: "broken down, but its worktree is still there", stuck: "broken down, but its worktree is still there\n\nIn parts." },
  ],
  [
    "that has merged with a step left, and stands on none",
    (checkout) => saveSeen(newCard(checkout, "Merged early", "Merged early", [handedOff("build", "Built.", "review")]), { pull: "merged", text: "merged, but it has changes", needsYou: false, handoffs: 1, url: PULL }),
    "merged-early",
    { ...NOTHING, name: "merged-early", title: "Merged early", status: "Finished", line: "merged, but it has changes" },
  ],
];

test("get_card gives all of how one card stands, and nothing else", async (t) => {
  const { checkout, link } = aRepo(t);
  inSpace(t, checkout, { name: "acme" });
  t.after(lockWatch(checkout) ?? assert.fail("it is locked already")); // What a watch saw counts while it runs.
  for (const [, make] of CARDS) make(checkout);
  const remote = await startRemote(t);
  for (const [what, , by, given] of CARDS) {
    const { isError, found } = await getCard(remote, { card: by });
    assert.deepEqual([isError, found], [false, { ...given, repo: link, space: "acme" }], `a card ${what}`);
  }
});

const NO_TEXT = "get_card needs card as text: an issue such as LAB-123 or #12, or the name of a card's worktree.";
const NONE = "No card has that issue or worktree name.";

/** Each row is what get_card is given that is no card, and what it says. */
const NO_CARD: [given: unknown, says: string][] = [
  [{ card: "LAB-13" }, NONE],
  [{ card: "A-CARD" }, NONE], // Only of an issue do capitals not count.
  [{ card: "" }, NONE],
  [{ card: 12 }, NO_TEXT],
  [{ card: null }, NO_TEXT],
  [{}, NO_TEXT],
  [undefined, NO_TEXT],
  [["a-card"], NO_TEXT],
  [{ card: "a-card", space: "acme" }, "get_card takes only card, and was also given space."],
];

test("get_card says so as its own failure when no card is what it is given", async (t) => {
  const { checkout } = aRepo(t);
  inSpace(t, checkout, { name: "acme" });
  newCard(checkout, "A card");
  const remote = await startRemote(t);
  for (const [given, text] of NO_CARD) assert.deepEqual(await getCard(remote, given), { isError: true, text, found: null }, JSON.stringify(given));
});

test("get_card lists the cards that have the same name or issue, those that need the human first", async (t) => {
  const [one, two] = [aRepo(t), aRepo(t)];
  inSpace(t, one.checkout, { name: "acme" });
  inSpace(t, two.checkout, { name: "beta" });
  const issue = (repo: string) => `#12 In ${repo}\n\nLink: https://github.com/acme/${repo}/issues/12`;
  newCard(one.checkout, "A card", "A card", [asked("Which?")]);
  newCard(two.checkout, "A card", "A card", [handedOff("plan", "No.", null)]);
  newCard(one.checkout, "#12 In one", issue("one"), [asked("Which?")]);
  newCard(two.checkout, "#12 In two", issue("two"), [handedOff("plan", "No.", null)]);
  const remote = await startRemote(t);
  const many = (first: string, second: string) => ({ isError: true, text: `2 cards have that issue or worktree name:\n- ${first} in the repo ${two.link} of the space beta\n- ${second} in the repo ${one.link} of the space acme`, found: null });
  assert.deepEqual(await getCard(remote, { card: "a-card" }), many("no issue, a-card,", "no issue, a-card,"));
  assert.deepEqual(await getCard(remote, { card: "#12" }), many("#12, 12-in-two,", "#12, 12-in-one,"));
});

test("get_card names what couldn't be read when it finds no card, and still gives one that is elsewhere", async (t) => {
  const shut = shutter(t);
  const [one, two] = [aRepo(t), aRepo(t)];
  inSpace(t, one.checkout, { name: "acme" });
  inSpace(t, two.checkout, { name: "beta" });
  const gone = path.join(homedir(), ".hive/spaces/gamma");
  symlinkSync("/Volumes/No such/gamma", gone);
  t.after(() => rmSync(gone));
  newCard(one.checkout, "A card");
  shut(newCard(one.checkout, "Shut"));
  rmSync(path.join(two.checkout, ".git/HEAD"));
  const remote = await startRemote(t);
  const { isError, text } = await getCard(remote, { card: "LAB-13" });
  assert.equal(isError, true);
  const [none, may, card, repo, space, ...more] = text.split("\n");
  assert.deepEqual([none, may, card], [NONE, "It may be in what hive can't read:", `- the card shut in the repo ${one.link} of the space acme: its worktree can't be opened`]);
  assert.ok(repo!.startsWith(`- the repo ${two.link} of the space beta: fatal: not a git repository`), repo);
  assert.deepEqual([space, more], ["- the space gamma: It leads to <path>, which isn't there", []]);
  assert.equal((await getCard(remote, { card: "a-card" })).found.name, "a-card");
});

/** Each row is why hive can't tell the issue of a card, what makes it so of a new one, and the start of how that stands. */
const NO_ISSUE: [why: string, make: (checkout: string, name: string) => void, stands: RegExp][] = [
  ["its run is gone", (checkout, name) => rmSync(fileOf(newCard(checkout, name))), /^The run that hive saved in <path> is gone/],
  ["its start was cut off", (checkout, name) => makeWorktree(checkout, name), /it has no run/],
];
for (const [why, make, stands] of NO_ISSUE) {
  test(`get_card names a card whose issue hive can't tell, since ${why}, when it finds none of that issue, and gives it by its name`, async (t) => {
    const { checkout, link } = aRepo(t);
    inSpace(t, checkout, { name: "acme" });
    newCard(checkout, "By hand"); // Its run says that it has no issue.
    make(checkout, "LAB-12 Export orders");
    const remote = await startRemote(t);
    const { found } = await getCard(remote, { card: "lab-12-export-orders" });
    assert.match(found.line, stands);
    assert.deepEqual([found.issue, found.step, found.stuck], [null, null, found.line]);
    const text = `${NONE}\nIt may be in what hive can't read:\n- the card lab-12-export-orders in the repo ${link} of the space acme: ${found.line}`;
    assert.deepEqual(await getCard(remote, { card: "LAB-12" }), { isError: true, text, found: null });
  });
}

test("get_card hides a token and a path in what a card asks and in why it is stuck, cuts each once, and names no command of hive's", async (t) => {
  const { checkout } = aRepo(t);
  inSpace(t, checkout, { name: "acme" });
  const remote = await startRemote(t);
  const long = "x".repeat(5000);
  const said = `Not in ${checkout}/src.\nIt is ${remote.token} ${long}`;
  newCard(checkout, "Asks", "Asks", [asked(said)]);
  newCard(checkout, "Failed", "Failed", [handedOff("plan", said, null)]);
  const crashed = newCard(checkout, "Crashed", "Crashed", [handedOff("plan", "The plan.", "build")]);
  logs(crashed, "build", "crashed", { why: "Command failed: ps -o stat= -p 4711\nIf that account is signed out, sign in to it with:\n  claude auth login" });

  const given = `Not in <path>.\nIt is <token> ${long}`;
  const cut = (whole: string) => `${whole.slice(0, 4000)} … (cut, ${whole.length.toLocaleString("en-US")} characters in all)`;
  assert.equal((await getCard(remote, { card: "asks" })).found.asks, cut(given));
  assert.equal((await getCard(remote, { card: "failed" })).found.stuck, cut(`plan failed: Not in <path>.\n\n${given}`));
  const { found } = await getCard(remote, { card: "crashed" });
  assert.deepEqual([found.step, found.line, found.stuck], ["build", "build stopped: a command failed", "build stopped: a command failed"]);
});
