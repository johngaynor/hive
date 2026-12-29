// The tool start_card of hive remote, and what the notifier does with what it asks:
// the message, a card that Confirm starts, and a request that lapses. What it shares
// with approve_card, such as a chat that is paired meanwhile, is in approve.test.ts.
// Starts hive: remote, notifier, run
// Each test here has spaces, the notifier's files and those of hive remote in the
// tests' own home folder, which go when it ends, and starts a hive remote there.

import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import type { TestContext } from "node:test";
import { readRun, runnerOf } from "../../src/card/run-file.ts";
import { worktreesOf } from "../../src/git/worktree.ts";
import { test, until } from "../dispatching.ts";
import { fakeClaude, fakeGhIssue, fakeGhIssues, ghIssue, ghLink, linearIssue, linkSecondRepo, standInForLinear } from "../fake-claude.ts";
import { asks, workingClaude } from "../fake-cli.ts";
import { PAIRED, buttonsOf, sentOf, startNotifier, taken, textOf } from "../notify/notifier-shared.ts";
import { NOBODY, QUARTER, ask, askedFor, begin, editsOf, gatedCard, lapse, lines, message, noteSent, prints, requestFile, requests, sentAt } from "./asks-shared.ts";
import type { InAcme } from "./asks-shared.ts";
import { acting, approveCard, newCard, onGitHub, smallIsFor, standsOf, startCard } from "./remote-shared.ts";
import type { Remote } from "./remote-shared.ts";

const LAPSED = "Not started: nobody confirmed it within 15 minutes.";
const LATE = "Not started: the 15 minutes were over before hive could see to your tap.";

const ISSUE = { number: 12, title: "Export orders" };
const LINKS = [{ text: "Open issue", url: ghLink(12) }];

/** The worktree of the card of ISSUE in the repo of `checkout`. */
const folderIn = (checkout: string) => path.join(`${checkout}-worktrees`, "12-export-orders");

/** A card of ISSUE in the repo of `checkout`, as one that was started in Herdr. */
const cardOfIssue = (checkout: string) => newCard(checkout, "#12 Export orders", `#12 Export orders\n\nLink: ${ghLink(12)}`);

/** Asks to start the issue in the space acme, and gives the id of the request, once it is seen to be asked. */
async function askToStart(remote: Remote, issue = "#12", card = issue): Promise<string> {
  const given = { issue, space: "acme" };
  assert.deepEqual(await startCard(acting(remote), given), { isError: false, text: "Asked. The start waits for you to confirm it in Telegram, for 15 minutes.", found: null });
  return askedFor({ tool: "start_card", card, given });
}

/** Waits until the card in `folder` has been through its first step, and no hive runs it any more. */
const settled = (folder: string) => until("the card's first step has ended", () => readRun(folder)?.handoffs.length === 1 && runnerOf(folder) === null);

test("a start that an app asks for is sent to the paired chat, and only a tap on Confirm there starts the card, which outlives the notifier", async (t) => {
  const { started, finish, calls } = workingClaude(t);
  const gh = fakeGhIssue(t, ghIssue(ISSUE));
  const { checkout, link, telegram, saved, remote } = await begin(t);
  const notifier = await startNotifier(t, telegram);
  const folder = folderIn(checkout);

  const given = { issue: "#12", space: "acme" };
  const why = "start_card needs the act token.";
  assert.deepEqual(await startCard(remote, given), { isError: true, text: why, found: null });
  assert.deepEqual([lines(), requests(), gh.calls()], [[{ tool: "start_card", card: "#12", given, did: "refused", why }], [], []]);

  const id = await askToStart(remote);
  assert.deepEqual(requests(), [`${id}.json`]);
  const { asked, lapses } = JSON.parse(readFileSync(requestFile(id), "utf8"));
  assert.equal(Date.parse(lapses) - Date.parse(asked), QUARTER);
  assert.deepEqual(gh.calls().map(({ cwd }) => cwd), [checkout], "gh reads the issue of the repo that it is run in");

  const { sent, text, tap, edited } = await message(telegram);
  const at = sentAt(telegram);
  assert.ok(at - Date.parse(asked) <= 5000, `it was sent after ${at - Date.parse(asked)} ms`);
  assert.deepEqual([sent.body.chat_id, sent.body.disable_notification, text], [PAIRED, undefined, `An AI app asks to start #12 in acme: Export orders\n\nIt would start in the repo ${link}.`]);
  assert.deepEqual(buttonsOf(sent).map(({ text, url }) => (url === undefined ? text : { text, url })), ["Confirm", "Refuse", ...LINKS]);
  assert.deepEqual([sentOf(telegram).length, worktreesOf(checkout).worktrees], [1, []], "nothing was started yet");

  tap("Confirm");
  const edit = await edited();
  assert.deepEqual([textOf(edit), buttonsOf(edit)], [`${text}\n\nStarted.`, LINKS], notifier.said());
  assert.deepEqual(worktreesOf(checkout).worktrees, [{ folder, branch: "card/12-export-orders" }]);
  assert.deepEqual(lines().slice(2), [{ tool: "start_card", card: "#12", request: id, did: "started" }]);
  assert.deepEqual(requests(), []);

  tap("Refuse"); // As one that was on its way.
  await taken({ telegram, saved });
  assert.equal(textOf(await edited(2)), `${text}\n\nStarted.`, "another tap changes nothing");
  assert.equal(lines().length, 3);

  await until("the agent is at work", () => existsSync(started));
  assert.equal(await notifier.stop(), 130);
  finish();
  await settled(folder);
  assert.deepEqual(calls().map(({ cwd, askedBy, chat, hadBotToken }) => ({ cwd, askedBy, chat, hadBotToken })), [{ cwd: folder, askedBy: null, chat: null, hadBotToken: false }], "the agent isn't told who asked for its card");
});

test("a tap on Refuse starts nothing, and a request that nobody answers lapses, also when Confirm is tapped after that", async (t) => {
  fakeGhIssue(t, ghIssue({ ...ISSUE, title: "x".repeat(300) }));
  const { checkout, link, telegram, remote } = await begin(t);
  const first = await startNotifier(t, telegram);
  const ids = [await askToStart(remote)];
  const refused = await message(telegram);
  assert.equal(refused.text, `An AI app asks to start #12 in acme: ${"x".repeat(199)}…\n\nIt would start in the repo ${link}.`, "a long title is cut");
  refused.tap("Refuse");
  await refused.says("Refused.");
  assert.deepEqual(buttonsOf(await refused.edited()), LINKS);
  await until("the request has gone", () => requests().length === 0);

  ids.push(await askToStart(remote));
  const left = await message(telegram, 2);
  lapse(ids[1]!);
  await left.says(LAPSED);
  assert.deepEqual(buttonsOf(await left.edited()), LINKS);
  await until("the request has gone", () => requests().length === 0);
  left.tap("Confirm");
  await left.says(LATE);

  ids.push(await askToStart(remote));
  const late = await message(telegram, 3);
  assert.equal(await first.stop(), 130);
  lapse(ids[2]!);
  late.tap("Confirm");
  await startNotifier(t, telegram);
  await late.says(LATE);
  await until("the request has gone", () => requests().length === 0);

  assert.deepEqual(worktreesOf(checkout).worktrees, []);
  const ends = lines().filter(({ did }) => did !== "asked");
  assert.deepEqual(ends, ["refused by you", "lapsed", "lapsed"].map((did, i) => ({ tool: "start_card", card: "#12", request: ids[i], did })));
});

const LONG = "x".repeat(5000);

/** Each row is why a tap on Confirm starts nothing, what gh says of the issue by then, what else makes it so once the message is there, and what the message then says came of it. */
const NOT_STARTED: [why: string, then: typeof ISSUE & { closed?: boolean }, make: (checkout: string) => void, says: string][] = [
  ["the issue was closed, whose title is so long that what hive says is cut", { ...ISSUE, title: LONG, closed: true }, () => {}, `Not started: #12 ${LONG}`.slice(0, 4000)],
  ["there is a card of the issue by now", ISSUE, cardOfIssue, "Not started: there is a card of #12 already: 12-export-orders."],
];
for (const [why, then, make, says] of NOT_STARTED) {
  test(`a tap on Confirm starts nothing when ${why}, and the message and the record say so`, async (t) => {
    fakeGhIssues(t, [ghIssue(ISSUE), ghIssue(then)]);
    const claude = fakeClaude(t, [asks]);
    const { checkout, telegram, remote } = await begin(t);
    await startNotifier(t, telegram);
    const id = await askToStart(remote);
    const { text, tap, edited } = await message(telegram);
    make(checkout);
    const before = worktreesOf(checkout).worktrees;
    tap("Confirm");
    const edit = await edited();
    assert.deepEqual([textOf(edit), buttonsOf(edit)], [`${text.slice(0, 4096 - 2 - says.length)}\n\n${says}`, LINKS]);
    assert.deepEqual([worktreesOf(checkout).worktrees, claude.calls(), requests()], [before, [], []]);
    assert.deepEqual(lines().slice(1), [{ tool: "start_card", card: "#12", request: id, did: "not started", why: says }]);
  });
}

const STOPPED = "Not started: the notifier stopped right after you confirmed it, and there is no card of #12.";

/** Each row is how things stand once the notifier was killed right after a tap on Confirm: whether the card is there, and whether the request lapses or the tap comes again, and then what the message says and what the record has. */
const KILLED: [when: string, isThere: boolean, then: "lapses" | "tap", says: string, did: object][] = [
  ["with the card there, and the tap comes again", true, "tap", "Started.", { did: "started" }],
  ["with the card there, and the request has lapsed since", true, "lapses", "Started.", { did: "started" }],
  ["with no card there, and the tap comes again", false, "tap", "Started.", { did: "started" }],
  ["with no card there, and the request has lapsed since", false, "lapses", STOPPED, { did: "not started", why: STOPPED }],
];
for (const [when, isThere, then, says, did] of KILLED) {
  test(`the message says what came of a start when the notifier was killed right after Confirm, ${when}`, async (t) => {
    fakeGhIssue(t, ghIssue(ISSUE));
    const claude = fakeClaude(t, [asks]);
    const { checkout, telegram, remote } = await begin(t);
    const first = await startNotifier(t, telegram);
    const id = await askToStart(remote);
    const sent = await message(telegram);
    assert.equal(await first.stop(), 130);
    noteSent({ confirmed: true });
    if (isThere) cardOfIssue(checkout);
    if (then === "tap") sent.tap("Confirm");
    else lapse(id);
    await startNotifier(t, telegram);
    await sent.says(says);
    await until("the request has gone", () => requests().length === 0);
    assert.deepEqual(lines().slice(1), [{ tool: "start_card", card: "#12", request: id, ...did }]);
    const starts = !isThere && then === "tap";
    if (starts) await settled(folderIn(checkout));
    assert.equal(claude.calls().length, starts ? 1 : 0, "a card that is there isn't started again");
  });
}

/** Each row is what became of a request's file, what makes it so, what the message says after a tap, and what the notifier prints, if anything. */
const LOST: [what: string, make: (file: string) => void, outcome: string, printed?: RegExp][] = [
  ["can't be read any more", (file) => (rmSync(file), mkdirSync(file)), "Not started: hive can't read the request. What hive notifier prints says why.", /\.json can't be read: /],
  ["is gone", (file) => rmSync(file), "Not started: hive has no such request any more."],
];
for (const [what, make, outcome, printed] of LOST) {
  test(`a tap on a start whose request ${what} starts nothing, and the message says so`, async (t) => {
    fakeGhIssue(t, ghIssue(ISSUE));
    const { checkout, telegram, remote } = await begin(t);
    const notifier = await startNotifier(t, telegram);
    const id = await askToStart(remote);
    const { tap, says } = await message(telegram);
    make(requestFile(id));
    tap("Confirm");
    await says(outcome);
    if (printed !== undefined) await prints(notifier, printed);
    assert.deepEqual([worktreesOf(checkout).worktrees, lines().length], [[], 1]);
  });
}

test("one start of an issue waits at most, and 10 requests of both tools together", async (t) => {
  const numbers = [1, 2, 3, 4, 5];
  fakeGhIssues(t, [1, 1, 2, 3, 4, 5, 6].map((number) => ghIssue({ number, title: `Issue ${number}` })));
  const { checkout, telegram, remote } = await begin(t);
  await startNotifier(t, telegram);
  const refused = async (issue: string, why: string) => {
    const given = { issue, space: "acme" };
    const before = requests();
    assert.deepEqual(await startCard(acting(remote), given), { isError: true, text: why, found: null });
    assert.deepEqual(lines().at(-1), { tool: "start_card", card: issue, given, did: "refused", why });
    assert.deepEqual(requests(), before);
  };
  for (const number of [0, ...numbers]) gatedCard(checkout, `Card ${number}`);
  await askToStart(remote, "#1");
  await refused("#1", "Not asked: a start of this issue already waits for you.");
  for (const number of numbers.slice(1)) await askToStart(remote, `#${number}`);
  for (const number of numbers) await ask(remote, `card-${number}`);
  assert.equal(requests().length, 10);

  const full = "Not asked: 10 requests already wait for you.";
  await refused("#6", full);
  assert.deepEqual(await approveCard(acting(remote), { card: "card-0", stands: await standsOf(remote, "card-0") }), { isError: true, text: full, found: null });
  assert.equal(requests().length, 10);
});

for (const [what, make, runs, says] of NOBODY) {
  test(`start_card asks nothing when ${what}, and says so`, async (t) => {
    fakeGhIssue(t, ghIssue(ISSUE));
    const { telegram, remote } = await begin(t);
    if (runs) await startNotifier(t, telegram);
    make();
    const [given, why] = [{ issue: "#12", space: "acme" }, says("start the card")];
    assert.deepEqual(await startCard(acting(remote), given), { isError: true, text: why, found: null });
    assert.deepEqual([requests(), lines()], [[], [{ tool: "start_card", card: "#12", given, did: "refused", why }]]);
  });
}

/** Has Linear give LAB-12 with that Repo label, or with none for null. */
const labelled = (t: TestContext, checkout: string, name: string | null) => void standInForLinear(t, checkout, linearIssue({ ...ISSUE, state: "unstarted", labels: name === null ? [] : [{ name, group: "Repo" }] }));

/** Each row is why no start of an issue is asked for, the issue, what makes it so before hive remote starts, what is said, and what the space acme has, when its hive.yaml isn't the one that inSpace writes. */
const NOT_STARTABLE: [why: string, issue: string, make: (t: TestContext, made: InAcme) => void, says: string, acme?: { file: string; factories?: string[] }][] = [
  ["the space's hive.yaml names a factory that nobody has", "#12", () => {}, "No card starts in the space acme: <path> names the factory nosuch, which neither the space nor hive has.", { file: "factory: nosuch\n" }],
  ["the space has no repo that hive can use", "#12", (_, { space, link }) => rmSync(path.join(space, "repos", link)), "No card starts in the space acme: The space has no repo that hive can use."],
  [
    "the factory isn't for the space's one repo",
    "#12",
    (_, { checkout, space }) => (onGitHub(checkout, "web"), smallIsFor(space, "app")),
    "No card starts in the space acme: <path> is for acme/app, not for acme/web",
    { file: "factory: small\n", factories: ["small"] },
  ],
  [
    "the factory isn't for the one of two repos that the issue is for",
    "LAB-12",
    (t, { checkout, space }) => {
      onGitHub(checkout, "web");
      onGitHub(linkSecondRepo(t, space, checkout)[0]!, "api");
      smallIsFor(space, "web");
      labelled(t, checkout, "api");
    },
    "No card starts in the repo api of the space acme: <path> is for acme/web, not for acme/api",
    { file: "factory: small\n", factories: ["small"] },
  ],
  ["gh can't read the issue", "#12", (t) => void fakeGhIssue(t, "", 1, "No access."), "gh couldn't read the issue: No access."],
  ["the issue is closed", "#12", (t) => void fakeGhIssue(t, ghIssue({ number: 12, title: "Export. As a CSV", closed: true })), `#12 Export. As a CSV is closed, so hive doesn't start it: ${ghLink(12)}`],
  ["the space has several repos, and GitHub has no Repo labels", "#12", (t, { checkout, space }) => void linkSecondRepo(t, space, checkout), "The space acme has several repos, so hive can't tell which one this card is for."],
  [
    "the space has several repos, and the issue has no Repo label",
    "LAB-12",
    (t, { checkout, space }) => (linkSecondRepo(t, space, checkout), labelled(t, checkout, null)),
    "LAB-12 has no Repo label, and the space acme has several repos, so hive can't tell which one it is for.",
  ],
  [
    "the space has several repos, and the issue's label names none of them",
    "LAB-12",
    (t, { checkout, space }) => (linkSecondRepo(t, space, checkout), labelled(t, checkout, "shop")),
    "LAB-12 has the label Repo/shop, and the space acme has no repo of that name.",
  ],
  ["the issue's label names another repo than the space's one", "LAB-12", (t, { checkout }) => labelled(t, checkout, "shop"), "LAB-12 has the label Repo/shop, and the space acme has no repo of that name."],
  ["a card of the issue is under way", "#12", (t, { checkout }) => (fakeGhIssue(t, ghIssue(ISSUE)), void cardOfIssue(checkout)), "There is a card of #12 already: 12-export-orders."],
];
for (const [what, issue, make, why, acme = {}] of NOT_STARTABLE) {
  test(`start_card asks nothing when ${what}, and says so`, async (t) => {
    const { remote } = await begin(t, { acme, before: (made) => make(t, made) });
    const given = { issue, space: "acme" };
    assert.deepEqual(await startCard(acting(remote), given), { isError: true, text: why, found: null }, remote.said());
    assert.deepEqual([requests(), lines()], [[], [{ tool: "start_card", card: issue, given, did: "refused", why }]]);
    for (const hidden of [homedir(), tmpdir()]) assert.ok(!why.includes(hidden), why);
  });
}

test("start_card asks to start an issue in the one of several repos that its label names", async (t) => {
  const { telegram, remote } = await begin(t, { before: ({ checkout, space }) => (linkSecondRepo(t, space, checkout), labelled(t, checkout, "api")) });
  await startNotifier(t, telegram);
  const id = await askToStart(remote, "lab-12", "LAB-12");
  const { issue, title, link, repo } = JSON.parse(readFileSync(requestFile(id), "utf8"));
  assert.deepEqual({ issue, title, link, repo }, { issue: "LAB-12", title: "Export orders", link: "https://linear.app/acme/issue/LAB-12", repo: "api" });
  const { sent, text } = await message(telegram);
  assert.equal(text, "An AI app asks to start LAB-12 in acme: Export orders\n\nIt would start in the repo api.");
  assert.deepEqual(buttonsOf(sent).slice(2), [{ text: "Open in Linear", url: link }]);
});

const NO_ISSUE = "start_card needs issue as text: the name of an issue, such as LAB-123 or #12.";

/** Each row is what start_card is given that it can't take, and what it says. */
const ARGUMENTS: [given: Record<string, unknown>, says: string][] = [
  [{ space: "acme" }, NO_ISSUE],
  [{ issue: 12, space: "acme" }, NO_ISSUE],
  [{ issue: "", space: "acme" }, NO_ISSUE],
  [{ issue: ghLink(12), space: "acme" }, NO_ISSUE],
  [{ issue: "Export orders as a CSV", space: "acme" }, NO_ISSUE],
  [{ issue: "#12\nOnly the first part.", space: "acme" }, NO_ISSUE],
  [{ issue: "#12" }, "space is to be the name of a space, as text. The spaces are: acme."],
  [{ issue: "#12", space: 1 }, "space is to be the name of a space, as text. The spaces are: acme."],
  [{ issue: "#12", space: "shop" }, 'There is no space "shop". The spaces are: acme.'],
  [{ issue: "#12", space: "acme", text: "Do it." }, "start_card takes only issue and space, and was given text."],
];

test("start_card takes only the name of an issue and of a space, and reads no issue for anything else", async (t) => {
  const gh = fakeGhIssue(t, ghIssue(ISSUE));
  const { telegram, remote } = await begin(t);
  await startNotifier(t, telegram);
  for (const [given, why] of ARGUMENTS) {
    assert.deepEqual(await startCard(acting(remote), given), { isError: true, text: why, found: null }, JSON.stringify(given));
    assert.deepEqual(lines().at(-1), { tool: "start_card", card: typeof given.issue === "string" ? given.issue : null, given, did: "refused", why });
  }
  assert.deepEqual([lines().length, requests(), gh.calls(), editsOf(telegram), sentOf(telegram)], [ARGUMENTS.length, [], [], [], []]);
});
