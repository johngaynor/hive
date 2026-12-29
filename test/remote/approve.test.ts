// The tool approve_card of hive remote, and what the notifier does with what it
// asks: the message, its two buttons, and a request that lapses.
// Starts hive: remote, notifier, answer
// Each test here has spaces, the notifier's files and those of hive remote in the
// tests' own home folder, which go when it ends, and starts a hive remote there.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import type { TestContext } from "node:test";
import { lockRun, readRun, saveRun } from "../../src/card/run-file.ts";
import type { Run } from "../../src/card/run-types.ts";
import { save } from "../../src/files.ts";
import { fileOf } from "../../src/git/git.ts";
import { CLI, LIMIT, test, until } from "../dispatching.ts";
import { fakeClaude, inSpace, modeOf } from "../fake-claude.ts";
import { asks } from "../fake-cli.ts";
import type { FakeTelegram } from "../fake-telegram.ts";
import { PAIRED, buttonsOf, fresh, kept, notifierFile, sentOf, startNotifier, taken, textOf } from "../notify/notifier-shared.ts";
import { aRepo, acting, actsIn, approveCard, getCard, handedOff, newCard, remoteFileIn, startRemote } from "./remote-shared.ts";
import type { Remote } from "./remote-shared.ts";

const ASKED = "Asked. The approval waits for you to confirm it in Telegram, for 15 minutes.";
const LAPSED = "Not approved: nobody confirmed it within 15 minutes.";
const QUARTER = 15 * 60 * 1000;

const change = (folder: string, more: Partial<Run>) => saveRun({ ...readRun(folder)!, ...more });
const AT_GATE: Partial<Run> = { handoffs: [handedOff("plan", "The plan.", "build")], labels: ["Flow/approve-plan"] };

/** A card that waits at the gate after its plan, and what the plan says. Gives back its worktree. */
function gatedCard(checkout: string, name: string, { text = name, plan = "The plan." } = {}): string {
  const folder = newCard(checkout, name, text);
  change(folder, { ...AT_GATE, handoffs: [handedOff("plan", plan, "build")] });
  return folder;
}

/** What hive remote keeps for the notifier, each file by its name. */
const requests = () => (existsSync(remoteFileIn(homedir(), "approvals")) ? readdirSync(remoteFileIn(homedir(), "approvals")).filter((name) => name.endsWith(".json")) : []);
const requestFile = (id: string) => remoteFileIn(homedir(), `approvals/${id}.json`);
/** Has the request have been asked so long ago that it has lapsed. */
const lapse = (id: string) => save(requestFile(id), JSON.stringify({ ...JSON.parse(readFileSync(requestFile(id), "utf8")), lapses: new Date(Date.now() - 1000).toISOString() }));

/** A hive remote in a home folder where nothing was asked before, a repo in the space acme, and a fake Telegram, with a chat paired unless `paired` is false. Every event is switched off. */
async function begin(t: TestContext, { paired = true, group = false } = {}) {
  const clear = () => ["approvals", "acts.jsonl"].forEach((name) => rmSync(remoteFileIn(homedir(), name), { recursive: true, force: true }));
  clear();
  t.after(clear);
  const { checkout } = aRepo(t);
  inSpace(t, checkout, { name: "acme" });
  const { telegram, saved } = fresh(t, { paired, notify: "", ...(group && { pairing: { chat: GROUP, user: PAIRED } }) });
  return { checkout, telegram, saved, remote: await startRemote(t) };
}

const GROUP = -500;

const standsOf = async (remote: Remote, card: string): Promise<string> => (await getCard(remote, { card })).found.stands;
const waitsOf = async (remote: Remote, card: string) => (await getCard(remote, { card })).found.waits_for_you;

/** The lines of the record, without their times, once each time is seen to be in UTC. */
const lines = () =>
  actsIn(homedir()).map(({ time, ...line }) => {
    assert.equal(new Date(time).toISOString(), time);
    return line;
  });

/** Asks to approve the card, and gives the id of the request, once it is seen to be asked. */
async function ask(remote: Remote, card: string): Promise<string> {
  const given = { card, stands: await standsOf(remote, card) };
  assert.deepEqual(await approveCard(acting(remote), given), { isError: false, text: ASKED, found: null });
  const { request, ...line } = lines().at(-1);
  assert.deepEqual(line, { tool: "approve_card", card, given, did: "asked" });
  assert.equal(modeOf(requestFile(request)), 0o600);
  return request;
}

/** The message with that number, once it was sent and the notifier has kept it. */
async function message(telegram: FakeTelegram, number = 1) {
  await until("the message is sent", () => sentOf(telegram).length >= number);
  await kept(number);
  const sent = sentOf(telegram)[number - 1]!;
  const data = (name: string) => buttonsOf(sent).find(({ text }) => text === name)?.callback_data ?? assert.fail(`no ${name}`);
  return { sent, text: textOf(sent), tap: (name: string, sender?: number) => telegram.press(sent.body.chat_id as number, number, data(name), sender) };
}

const editsOf = (telegram: FakeTelegram) => telegram.asked().filter(({ method }) => method === "editMessageText");

/** The last edit of a message, once there are that many. */
async function edited(telegram: FakeTelegram, count = 1) {
  await until("the message is edited", () => editsOf(telegram).length >= count);
  return editsOf(telegram).at(-1)!;
}

test("an approval that an app asks for is sent to the paired chat, and only a tap on Confirm there approves the card", async (t) => {
  fakeClaude(t, [asks]);
  const { checkout, telegram, saved, remote } = await begin(t);
  const notifier = await startNotifier(t, telegram);
  const link = "https://linear.app/acme/issue/LAB-12";
  const plan = "The plan.\n\nIt goes on from https://github.com/acme/api/pull/7";
  const folder = gatedCard(checkout, "LAB-12 Export orders", { text: `LAB-12 Export orders\n\nLink: ${link}`, plan });
  const card = "lab-12-export-orders";
  const before = readFileSync(fileOf(folder), "utf8");
  assert.equal(await waitsOf(remote, card), null);

  const given = { card, stands: await standsOf(remote, card) };
  const why = "approve_card needs the act token.";
  assert.deepEqual(await approveCard(remote, given), { isError: true, text: why, found: null });
  assert.deepEqual(lines(), [{ tool: "approve_card", card, given, did: "refused", why }]);
  assert.deepEqual(requests(), []);

  const start = Date.now();
  const id = await ask(remote, card);
  assert.deepEqual(requests(), [`${id}.json`]);
  const { asked, lapses } = JSON.parse(readFileSync(requestFile(id), "utf8"));
  assert.equal(Date.parse(lapses) - Date.parse(asked), QUARTER);
  assert.ok(Date.parse(asked) >= start && Date.parse(asked) <= Date.now());
  assert.deepEqual(await waitsOf(remote, card), { lapses });

  const { sent, text, tap } = await message(telegram);
  const at = telegram.times()[telegram.tried().findIndex(({ method }) => method === "sendMessage")]!;
  assert.ok(at - Date.parse(asked) <= 5000, `it was sent after ${at - Date.parse(asked)} ms`);
  assert.deepEqual([sent.body.chat_id, sent.body.disable_notification, text], [PAIRED, undefined, `An AI app asks to approve LAB-12: Export orders\n\n${plan}`]);
  const links = [{ text: "Open PR", url: "https://github.com/acme/api/pull/7" }, { text: "Open in Linear", url: link }];
  assert.deepEqual(buttonsOf(sent).map(({ text, url }) => (url === undefined ? text : { text, url })), ["Confirm", "Refuse", ...links]);
  assert.equal(sentOf(telegram).length, 1, "nothing was sent for the call with the first token");
  assert.equal(readFileSync(fileOf(folder), "utf8"), before, "nothing has run yet");

  tap("Confirm");
  const edit = await edited(telegram);
  assert.deepEqual([textOf(edit), buttonsOf(edit)], [`${text}\n\nApproved.`, links], notifier.said());
  await until("the card has gone on", () => readRun(folder)!.handoffs.length === 2);
  assert.deepEqual(readRun(folder)!.handoffs[0]!.answers, ["approve"]);
  assert.deepEqual(lines().slice(2), [{ tool: "approve_card", card, request: id, did: "approved" }]);
  assert.deepEqual([requests(), await waitsOf(remote, card)], [[], null]);

  tap("Refuse"); // As one that was on its way.
  await taken({ telegram, saved });
  assert.equal(textOf(await edited(telegram, 2)), `${text}\n\nApproved.`, "another tap changes nothing");
  assert.equal(lines().length, 3);
  assert.equal(await notifier.stop(), 130);
});

test("a tap on Refuse runs nothing, only the person who paired the chat can tap, and a long hand-off is cut", async (t) => {
  const { checkout, telegram, saved, remote } = await begin(t, { group: true });
  const notifier = await startNotifier(t, telegram);
  const folder = gatedCard(checkout, "A card", { plan: "x".repeat(6000) });
  const id = await ask(remote, "a-card");
  const { text, tap } = await message(telegram);
  assert.equal(text.length, 4000);
  assert.match(text, /^An AI app asks to approve a-card: A card\n\nx+ … \(cut, 6,000 characters in all\)$/);

  const before = JSON.stringify(readRun(folder));
  tap("Confirm", 222);
  await taken({ telegram, saved });
  assert.deepEqual([editsOf(telegram).length, requests(), JSON.stringify(readRun(folder))], [0, [`${id}.json`], before], "someone else's tap does nothing");
  assert.match(notifier.said(), /Ignored an update from user 222/);

  telegram.reply(GROUP, 1, "yes", PAIRED);
  await taken({ telegram, saved });
  assert.deepEqual([editsOf(telegram).length, requests()], [0, [`${id}.json`]], "a reply does nothing");

  tap("Refuse", PAIRED);
  const edit = await edited(telegram);
  assert.deepEqual([textOf(edit), buttonsOf(edit)], [`${text}\n\nRefused.`, []]);
  await until("the request has gone", () => requests().length === 0);
  assert.equal(JSON.stringify(readRun(folder)), before);
  assert.deepEqual(lines().at(-1), { tool: "approve_card", card: "a-card", request: id, did: "refused by you" });
  assert.equal(lines().length, 2);
});

/** Each row is why a tap on Confirm approves nothing, what makes it so once the message is there, and what the message then says. */
const NOT_APPROVED: [why: string, make: (folder: string) => void, says: RegExp][] = [
  [
    "the gate was approved already",
    (folder) => void spawnSync(process.execPath, [CLI, "answer", "approve"], { cwd: folder, timeout: LIMIT }),
    /^Not approved: this was already answered\. It is now Asking: build asks: Text or a number\?$/,
  ],
  ["the card is gone", (folder) => rmSync(folder, { recursive: true }), /^Not approved: the card is no longer there\.$/],
  ["hive answer fails", (folder) => rmSync(path.join(folder, "../../origin.git"), { recursive: true }), /^Not approved: hive answer approve failed: ./],
];
for (const [why, make, says] of NOT_APPROVED) {
  test(`a tap on Confirm approves nothing when ${why}, and the message and the record say so`, async (t) => {
    fakeClaude(t, [asks]);
    const { checkout, telegram, remote } = await begin(t);
    await startNotifier(t, telegram);
    const folder = gatedCard(checkout, "A card");
    const id = await ask(remote, "a-card");
    const { text, tap } = await message(telegram);
    make(folder);
    const before = existsSync(folder) && JSON.stringify(readRun(folder));
    tap("Confirm");
    const said = textOf(await edited(telegram));
    assert.ok(said.startsWith(`${text}\n\n`), said);
    const outcome = said.slice(text.length + 2);
    assert.match(outcome, says);
    assert.equal(existsSync(folder) && JSON.stringify(readRun(folder)), before);
    assert.deepEqual(lines().slice(1), [{ tool: "approve_card", card: "a-card", request: id, did: "not approved", why: outcome }]);
    assert.deepEqual(requests(), []);
  });
}

test("a request that nobody answers lapses, and its message says so once Telegram can be reached", async (t) => {
  const { checkout, telegram, remote } = await begin(t);
  await startNotifier(t, telegram);
  const folder = gatedCard(checkout, "A card");
  const id = await ask(remote, "a-card");
  const { text } = await message(telegram);
  const before = JSON.stringify(readRun(folder));

  telegram.fail("throws", "editMessageText");
  lapse(id);
  await until("it has tried to say so", () => telegram.tried().some(({ failed }) => failed === true));
  assert.equal(await waitsOf(remote, "a-card"), null, "it waits no more");
  telegram.fail(null);
  const edit = await edited(telegram);
  assert.deepEqual([textOf(edit), buttonsOf(edit)], [`${text}\n\n${LAPSED}`, []]);
  await until("the request has gone", () => requests().length === 0);
  assert.equal(JSON.stringify(readRun(folder)), before);
  assert.deepEqual(lines().slice(1), [{ tool: "approve_card", card: "a-card", request: id, did: "lapsed" }]);
});

test("a tap on Confirm that comes once the request has lapsed runs nothing, also when the notifier was off meanwhile", async (t) => {
  const { checkout, telegram, saved, remote } = await begin(t);
  const first = await startNotifier(t, telegram);
  const folder = gatedCard(checkout, "A card");
  const id = await ask(remote, "a-card");
  const { text, tap } = await message(telegram);
  const before = JSON.stringify(readRun(folder));
  assert.equal(await first.stop(), 130);

  lapse(id);
  tap("Confirm");
  await startNotifier(t, telegram);
  await taken({ telegram, saved });
  await until("the request has gone", () => requests().length === 0);
  assert.equal(textOf(await edited(telegram)), `${text}\n\n${LAPSED}`);
  assert.equal(JSON.stringify(readRun(folder)), before);
  assert.deepEqual(lines().slice(1), [{ tool: "approve_card", card: "a-card", request: id, did: "lapsed" }]);
});

test("a request that Telegram refuses to send isn't sent again, and lapses with no message", async (t) => {
  const { checkout, telegram, remote } = await begin(t);
  const notifier = await startNotifier(t, telegram);
  gatedCard(checkout, "A card");
  telegram.fail("rejects", "sendMessage");
  const id = await ask(remote, "a-card");
  await until("the notifier says so", () => notifier.said().includes("isn't sent"));
  telegram.fail(null);
  lapse(id);
  await until("the request has gone", () => requests().length === 0);
  assert.equal(telegram.tried().filter(({ method }) => method === "sendMessage").length, 1);
  assert.equal(editsOf(telegram).length, 0);
  assert.deepEqual(lines().slice(1), [{ tool: "approve_card", card: "a-card", request: id, did: "lapsed" }]);
});

test("at most one request waits for a card, and 10 in all, until one lapses", async (t) => {
  const { checkout, telegram, remote } = await begin(t);
  await startNotifier(t, telegram);
  const refused = async (card: string, why: string) => {
    const given = { card, stands: await standsOf(remote, card) };
    const before = requests();
    assert.deepEqual(await approveCard(acting(remote), given), { isError: true, text: why, found: null });
    assert.deepEqual(lines().at(-1), { tool: "approve_card", card, given, did: "refused", why });
    assert.deepEqual(requests(), before);
  };
  const ids: string[] = [];
  for (let i = 0; i < 11; i++) gatedCard(checkout, `Card ${i}`);
  ids.push(await ask(remote, "card-0"));
  await refused("card-0", "Not asked: an approval of this card already waits for you.");
  for (let i = 1; i < 10; i++) ids.push(await ask(remote, `card-${i}`));
  await refused("card-10", "Not asked: 10 requests already wait for you.");
  lapse(ids[3]!);
  await ask(remote, "card-10");
});

/** Each row is why nobody could confirm a request, what makes it so in the notifier's files, whether the notifier runs, and what is said. */
const NOBODY: [why: string, make: () => void, runs: boolean, says: string][] = [
  ["no chat is paired", () => rmSync(notifierFile("chat")), true, "Not asked: no Telegram chat is paired with hive."],
  ["the notifier doesn't run", () => {}, false, "Not asked: hive's notifier doesn't run."],
  [
    "a group is paired, and hive doesn't know by whom",
    () => writeFileSync(notifierFile("chat"), `${GROUP}\n`),
    true,
    "Not asked: hive doesn't know who paired its Telegram chat, so nobody can confirm it there. Pair the chat again with hive notifier unpair and hive notifier pair.",
  ],
  ["hive can't read which chat is paired", () => (rmSync(notifierFile("chat")), mkdirSync(notifierFile("chat"))), true, "hive couldn't ask to approve the card. What hive remote prints says why."],
];
for (const [what, make, runs, why] of NOBODY) {
  test(`approve_card asks nothing when ${what}, and says so`, async (t) => {
    const { checkout, telegram, remote } = await begin(t);
    if (runs) await startNotifier(t, telegram);
    make();
    gatedCard(checkout, "A card");
    const given = { card: "a-card", stands: await standsOf(remote, "a-card") };
    assert.deepEqual(await approveCard(acting(remote), given), { isError: true, text: why, found: null });
    assert.deepEqual([requests(), lines()], [[], [{ tool: "approve_card", card: "a-card", given, did: "refused", why }]]);
  });
}

const NO_CARD = "approve_card needs card as text: an issue such as LAB-123 or #12, or the name of a card's worktree.";
const NO_STANDS = "approve_card needs stands as text: what get_card gave as stands of the card.";

/** Each row is what approve_card is given that it can't take, what it says, and the card that the record names. */
const ARGUMENTS: [given: unknown, says: string, card?: string][] = [
  [{ card: "another", stands: "0" }, "No card has that issue or worktree name.", "another"],
  [{ stands: "0" }, NO_CARD],
  [{ card: 12, stands: "0" }, NO_CARD],
  [{ card: "a-card" }, NO_STANDS, "a-card"],
  [{ card: "a-card", stands: 1 }, NO_STANDS, "a-card"],
  [{ card: "a-card", stands: "0", confirm: true }, "approve_card takes only card and stands, and was given confirm.", "a-card"],
];

const NO_GATE = "Not asked: the card doesn't wait at a gate.";

/** Each row is a card whose approval isn't asked for: what happens to one at a gate once the app has read it, and what is said. */
const REFUSED: [what: string, move: (folder: string, t: TestContext) => void, says: string][] = [
  ["that asks a question", (folder) => change(folder, { handoffs: [{ ...handedOff("plan", "Which?", null), needsHuman: true }] }), `${NO_GATE} It is now Asking: plan.`],
  ["that works", (folder, t) => t.after(lockRun(folder) ?? assert.fail("it is locked already")), `${NO_GATE} It is now Working: plan.`],
  ["whose plan is another by now", (folder) => change(folder, { handoffs: [handedOff("plan", "Another plan.", "build")] }), "Not asked: the card no longer stands as it did. It is now Approve?: plan."],
  ["whose factory can't be read", (folder) => change(folder, { factory: path.join(folder, "gone") }), "Not asked: hive can't read the card, so it can't tell whether it waits at a gate. It is now Stuck."],
];

test("approve_card asks nothing, and says why and how the card stands, for a card that doesn't wait at a gate as the app read it", async (t) => {
  const { checkout, telegram, remote } = await begin(t);
  await startNotifier(t, telegram);
  const refused = async (given: unknown, card: string | null, why: string, what: string) => {
    assert.deepEqual(await approveCard(acting(remote), given), { isError: true, text: why, found: null }, what);
    assert.deepEqual(lines().at(-1), { tool: "approve_card", card, given, did: "refused", why }, what);
  };
  for (const [given, says, card = null] of ARGUMENTS) await refused(given, card, says, JSON.stringify(given));
  for (const [i, [what, move, says]] of REFUSED.entries()) {
    const folder = gatedCard(checkout, `Card ${i}`);
    const stands = await standsOf(remote, `card-${i}`);
    move(folder, t);
    await refused({ card: `card-${i}`, stands }, `card-${i}`, says, `a card ${what}`);
  }
  assert.equal(lines().length, ARGUMENTS.length + REFUSED.length);
  assert.deepEqual([requests(), sentOf(telegram)], [[], []]);
});

test("a file among the requests that is none is passed over", async (t) => {
  const { checkout, telegram, remote } = await begin(t);
  mkdirSync(remoteFileIn(homedir(), "approvals"), { recursive: true });
  writeFileSync(requestFile("half"), '{"id":"half","asked":');
  writeFileSync(requestFile("other"), '{"id":"other"}');
  await startNotifier(t, telegram);
  gatedCard(checkout, "A card");
  await ask(remote, "a-card");
  await message(telegram);
  assert.equal(sentOf(telegram).length, 1);
});
