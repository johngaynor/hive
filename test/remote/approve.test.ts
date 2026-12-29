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
import { setTimeout as wait } from "node:timers/promises";
import type { TestContext } from "node:test";
import { lockRun, readRun, saveRun } from "../../src/card/run-file.ts";
import type { Run } from "../../src/card/run-types.ts";
import { END } from "../../src/factory/factory.ts";
import { save } from "../../src/files.ts";
import { fileOf } from "../../src/git/git.ts";
import { noteOutcome } from "../../src/remote/acts.ts";
import type { Approval } from "../../src/remote/approvals.ts";
import { CLI, LIMIT, test, until } from "../dispatching.ts";
import { fakeClaude, fakeGhIssue, inSpace, modeOf } from "../fake-claude.ts";
import { asks } from "../fake-cli.ts";
import type { FakeTelegram } from "../fake-telegram.ts";
import { PAIRED, buttonsOf, fresh, kept, notifierFile, sentOf, startNotifier, taken, textOf } from "../notify/notifier-shared.ts";
import { aRepo, acting, actsIn, approveCard, getCard, handedOff, newCard, remoteFileIn, startRemote } from "./remote-shared.ts";
import type { Remote } from "./remote-shared.ts";

const ASKED = "Asked. The approval waits for you to confirm it in Telegram, for 15 minutes.";
const LAPSED = "Not approved: nobody confirmed it within 15 minutes.";
const LATE = "Not approved: the 15 minutes were over before hive could see to your tap.";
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
  const edits = () => editsOf(telegram).filter(({ body }) => body.chat_id === sent.body.chat_id && body.message_id === number);
  return {
    sent,
    text: textOf(sent),
    tap: (name: string, sender?: number) => telegram.press(sent.body.chat_id as number, number, data(name), sender),
    /** The last edit of this very message, once there are that many. */
    edited: async (count = 1) => {
      await until("the message is edited", () => edits().length >= count);
      return edits().at(-1)!;
    },
    /** Waits until this very message says that under its text. */
    says: (outcome: string) => until(`the message says ${outcome}`, () => edits().length > 0 && textOf(edits().at(-1)!) === `${textOf(sent)}\n\n${outcome}`),
  };
}

const editsOf = (telegram: FakeTelegram) => telegram.asked().filter(({ method }) => method === "editMessageText");

/** Waits until what a process has printed, which comes through a pipe, has that. */
const prints = ({ said }: { said: () => string }, what: RegExp) => until(`it prints ${what}`, () => what.test(said()));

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

  const { sent, text, tap, edited } = await message(telegram);
  const at =telegram.times()[telegram.tried().findIndex(({ method }) => method === "sendMessage")]!;
  assert.ok(at - Date.parse(asked) <= 5000, `it was sent after ${at - Date.parse(asked)} ms`);
  assert.deepEqual([sent.body.chat_id, sent.body.disable_notification, text], [PAIRED, undefined, `An AI app asks to approve LAB-12: Export orders\n\n${plan}`]);
  const links = [{ text: "Open PR", url: "https://github.com/acme/api/pull/7" }, { text: "Open in Linear", url: link }];
  assert.deepEqual(buttonsOf(sent).map(({ text, url }) => (url === undefined ? text : { text, url })), ["Confirm", "Refuse", ...links]);
  assert.equal(sentOf(telegram).length, 1, "nothing was sent for the call with the first token");
  assert.equal(readFileSync(fileOf(folder), "utf8"), before, "nothing has run yet");

  tap("Confirm");
  const edit = await edited();
  assert.deepEqual([textOf(edit), buttonsOf(edit)], [`${text}\n\nApproved.`, links], notifier.said());
  await until("the card has gone on", () => readRun(folder)!.handoffs.length === 2);
  assert.deepEqual(readRun(folder)!.handoffs[0]!.answers, ["approve"]);
  assert.deepEqual(lines().slice(2), [{ tool: "approve_card", card, request: id, did: "approved" }]);
  assert.deepEqual([requests(), await waitsOf(remote, card)], [[], null]);

  tap("Refuse"); // As one that was on its way.
  await taken({ telegram, saved });
  assert.equal(textOf(await edited(2)), `${text}\n\nApproved.`, "another tap changes nothing");
  assert.equal(lines().length, 3);
  assert.equal(await notifier.stop(), 130);
});

test("a tap on Refuse runs nothing, only the person who paired the chat can tap, and a long hand-off is cut", async (t) => {
  const { checkout, telegram, saved, remote } = await begin(t, { group: true });
  const notifier = await startNotifier(t, telegram);
  const folder = gatedCard(checkout, "A card", { plan: "x".repeat(6000) });
  const id = await ask(remote, "a-card");
  const { text, tap, edited } = await message(telegram);
  assert.equal(text.length, 4000);
  assert.match(text, /^An AI app asks to approve a-card: A card\n\nx+ … \(cut, 6,000 characters in all\)$/);

  const before = JSON.stringify(readRun(folder));
  tap("Confirm", 222);
  await taken({ telegram, saved });
  assert.deepEqual([editsOf(telegram).length, requests(), JSON.stringify(readRun(folder))], [0, [`${id}.json`], before], "someone else's tap does nothing");
  await prints(notifier, /Ignored an update from user 222/);

  telegram.reply(GROUP, 1, "yes", PAIRED);
  await taken({ telegram, saved });
  assert.deepEqual([editsOf(telegram).length, requests()], [0, [`${id}.json`]], "a reply does nothing");

  tap("Refuse", PAIRED);
  const edit = await edited();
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
    const { text, tap, edited } = await message(telegram);
    make(folder);
    const before = existsSync(folder) && JSON.stringify(readRun(folder));
    tap("Confirm");
    const said = textOf(await edited());
    assert.ok(said.startsWith(`${text}\n\n`), said);
    const outcome = said.slice(text.length + 2);
    assert.match(outcome, says);
    assert.equal(existsSync(folder) && JSON.stringify(readRun(folder)), before);
    assert.deepEqual(lines().slice(1), [{ tool: "approve_card", card: "a-card", request: id, did: "not approved", why: outcome }]);
    assert.deepEqual(requests(), []);
  });
}

test("a tap on Confirm says that the card is approved, and why the command failed, when that fails once the approval is saved", async (t) => {
  fakeGhIssue(t, "", 1, "No access."); // So the card can't be broken down, which comes right after the gate.
  const { checkout, telegram, remote } = await begin(t);
  await startNotifier(t, telegram);
  const folder = gatedCard(checkout, "A card");
  change(folder, { issue: "https://github.com/acme/api/issues/12", handoffs: [{ ...handedOff("plan", "In parts.", END), slices: [{ title: "First part", text: "Do it.", needs: [] }] }] });
  const id = await ask(remote, "a-card");
  const { text, tap, edited } = await message(telegram);
  tap("Confirm");
  const outcome = textOf(await edited()).slice(text.length + 2);
  assert.match(outcome, /^Approved, but hive answer approve failed: [^]*The breakdown isn't finished\./);
  assert.deepEqual(readRun(folder)!.handoffs[0]!.answers, ["approve"]);
  assert.deepEqual(lines().slice(1), [{ tool: "approve_card", card: "a-card", request: id, did: "approved", why: outcome }]);
});

/** Each row is when the notifier was killed after a tap on Confirm, what its message keeps by then, what happens before it starts again, and whether it still has to write down what came of the request. */
const KILLED: [when: string, kept: object, then: (id: string, tap: (name: string) => void) => void, isLeft: boolean][] = [
  ["right after it had approved the card, and the tap comes again", { confirmed: true }, (_, tap) => tap("Confirm"), true],
  ["right after it had approved the card, and the request has lapsed since", { confirmed: true }, (id) => lapse(id), true],
  ["right after it had noted what came of the request", { confirmed: true, ended: "Approved." }, () => {}, false],
];
for (const [when, noted, then, isLeft] of KILLED) {
  test(`the message says that the card is approved when the notifier was killed ${when}`, async (t) => {
    const { checkout, telegram, remote } = await begin(t);
    const first = await startNotifier(t, telegram);
    const folder = gatedCard(checkout, "A card");
    const id = await ask(remote, "a-card");
    const { tap, says } = await message(telegram);
    assert.equal(await first.stop(), 130);
    const all = JSON.parse(readFileSync(notifierFile("sent"), "utf8"));
    save(notifierFile("sent"), JSON.stringify({ ...all, sent: all.sent.map((one: object) => ({ ...one, ...noted })) }));
    change(folder, { handoffs: APPROVED });
    then(id, tap);
    await startNotifier(t, telegram);
    await says("Approved.");
    await until("the request has gone", () => requests().length === 0);
    assert.deepEqual(lines().slice(1), isLeft ? [{ tool: "approve_card", card: "a-card", request: id, did: "approved" }] : []);
  });
}

/** What a run has once its gate was approved, as in Herdr. */
const APPROVED = [{ ...handedOff("plan", "The plan.", "build"), answers: ["approve"] }];

test("a request whose gate was answered another way says so once it lapses, also when Confirm is tapped then", async (t) => {
  const { checkout, telegram, saved, remote } = await begin(t);
  await startNotifier(t, telegram);
  const folder = gatedCard(checkout, "A card");
  const id = await ask(remote, "a-card");
  const { tap, says, edited } = await message(telegram);
  change(folder, { handoffs: APPROVED });
  const answered = "Not approved: this was already answered. It is now Stuck: stopped before build was done.";

  telegram.fail("throws", "editMessageText"); // So that the request is still there for the tap.
  lapse(id);
  await until("it has tried to say so", () => telegram.tried().some(({ failed }) => failed === true));
  telegram.fail(null);
  tap("Confirm");
  await says(answered);
  await taken({ telegram, saved });
  await until("the request has gone", () => requests().length === 0);
  assert.deepEqual(lines().slice(1), [{ tool: "approve_card", card: "a-card", request: id, did: "lapsed" }]);
  assert.ok(textOf(await edited()).endsWith(answered));
});

/** Each row is why hive can't tell whether the gate was answered another way by the time that a request lapses, and what makes it so. */
const UNSURE: [why: string, make: (folder: string) => void][] = [
  ["the card is gone, as once it was broken down", (folder) => rmSync(folder, { recursive: true })],
  ["the card's run can't be read", (folder) => writeFileSync(fileOf(folder), "{")],
  ["the card was started again", (folder) => change(folder, { started: "2026-01-02T00:00:00.000Z" })],
];
for (const [why, make] of UNSURE) {
  test(`a request that lapses doesn't say that nobody confirmed it when ${why}`, async (t) => {
    const { checkout, telegram, remote } = await begin(t);
    await startNotifier(t, telegram);
    const folder = gatedCard(checkout, "A card");
    const id = await ask(remote, "a-card");
    const { says } = await message(telegram);
    make(folder);
    lapse(id);
    await says("Not approved here: the 15 minutes are over, and hive can't tell whether the gate was answered another way.");
    await until("the request has gone", () => requests().length === 0);
    assert.deepEqual(lines().slice(1), [{ tool: "approve_card", card: "a-card", request: id, did: "lapsed" }]);
  });
}

test("a request whose gate was answered another way waits no more, so that the card's next gate can be asked about", async (t) => {
  const { checkout, telegram, remote } = await begin(t);
  await startNotifier(t, telegram);
  const folder = gatedCard(checkout, "A card");
  const id = await ask(remote, "a-card");
  const first = await message(telegram);
  change(folder, { handoffs: APPROVED });
  assert.equal(await waitsOf(remote, "a-card"), null);
  change(folder, { handoffs: [...APPROVED, handedOff("plan", "Another plan.", "build")] });
  assert.equal(await waitsOf(remote, "a-card"), null);

  await ask(remote, "a-card");
  assert.notEqual(await waitsOf(remote, "a-card"), null);
  const { text, tap, says } = await message(telegram, 2);
  assert.ok(text.endsWith("Another plan."), text);
  lapse(id);
  const edit = textOf(await first.edited());
  assert.ok(edit.startsWith(`${first.text}\n\nNot approved: this was already answered. It is now Approve?: `), edit);
  tap("Refuse");
  await says("Refused.");
});

test("a request that waits is sent to the chat that is paired meanwhile too, and can be answered there", async (t) => {
  const { checkout, telegram, remote } = await begin(t);
  await startNotifier(t, telegram);
  gatedCard(checkout, "A card");
  await ask(remote, "a-card");
  await message(telegram);
  save(notifierFile("chat"), "333\n");
  const { sent, tap, says } = await message(telegram, 2);
  assert.equal(sent.body.chat_id, 333);
  tap("Refuse");
  await says("Refused.");
  assert.equal(editsOf(telegram).length, 1, "the chat that isn't paired any more is told nothing");
});

test("a request lapses with nothing told when no chat is paired any more", async (t) => {
  const { checkout, telegram, remote } = await begin(t);
  await startNotifier(t, telegram);
  gatedCard(checkout, "A card");
  const id = await ask(remote, "a-card");
  await message(telegram);
  rmSync(notifierFile("chat"));
  lapse(id);
  await until("the request has gone", () => requests().length === 0);
  assert.equal(editsOf(telegram).length, 0);
  assert.deepEqual(lines().slice(1), [{ tool: "approve_card", card: "a-card", request: id, did: "lapsed" }]);
});

test("a request that couldn't be sent yet isn't sent once no chat is paired any more", async (t) => {
  const { checkout, telegram, remote } = await begin(t);
  await startNotifier(t, telegram);
  gatedCard(checkout, "A card");
  telegram.fail("throws", "sendMessage");
  const id = await ask(remote, "a-card");
  await until("the notifier has tried to send it", () => telegram.tried().some(({ method }) => method === "sendMessage"));
  rmSync(notifierFile("chat"));
  telegram.fail(null);
  await wait(6000); // The notifier tries again after 5 seconds.
  assert.deepEqual([sentOf(telegram), requests()], [[], [`${id}.json`]]);
  lapse(id);
  await until("the request has gone", () => requests().length === 0);
  assert.deepEqual([sentOf(telegram), editsOf(telegram)], [[], []]);
});

test("while hive can't read which chat is paired, the notifier says why, and a request that waits can be answered once it can", async (t) => {
  const { checkout, telegram, remote } = await begin(t);
  const notifier = await startNotifier(t, telegram);
  gatedCard(checkout, "A card");
  const id = await ask(remote, "a-card");
  const { tap, says } = await message(telegram);
  const chat = readFileSync(notifierFile("chat"), "utf8");
  rmSync(notifierFile("chat"));
  mkdirSync(notifierFile("chat"));
  await prints(notifier, /notifier\/chat can't be read: .*\nThe approvals that apps ask for are looked at again every 5 seconds\./);
  assert.deepEqual(requests(), [`${id}.json`]);
  rmSync(notifierFile("chat"), { recursive: true });
  save(notifierFile("chat"), chat);
  tap("Refuse");
  await says("Refused.");
});

test("a request that nobody answers lapses, and its message says so once Telegram can be reached", async (t) => {
  const { checkout, telegram, remote } = await begin(t);
  await startNotifier(t, telegram);
  const folder = gatedCard(checkout, "A card");
  const id = await ask(remote, "a-card");
  const { text, edited } = await message(telegram);
  const before = JSON.stringify(readRun(folder));

  telegram.fail("throws", "editMessageText");
  lapse(id);
  await until("it has tried to say so", () => telegram.tried().some(({ failed }) => failed === true));
  assert.equal(await waitsOf(remote, "a-card"), null, "it waits no more");
  telegram.fail(null);
  const edit = await edited();
  assert.deepEqual([textOf(edit), buttonsOf(edit)], [`${text}\n\n${LAPSED}`, []]);
  await until("the request has gone", () => requests().length === 0);
  assert.equal(JSON.stringify(readRun(folder)), before);
  assert.deepEqual(lines().slice(1), [{ tool: "approve_card", card: "a-card", request: id, did: "lapsed" }]);
});

test("a tap on Confirm that comes once the request has lapsed runs nothing, also when the notifier was off meanwhile", async (t) => {
  const { checkout, telegram, remote } = await begin(t);
  const first = await startNotifier(t, telegram);
  const folder = gatedCard(checkout, "A card");
  const id = await ask(remote, "a-card");
  const { tap, says } = await message(telegram);
  const before = JSON.stringify(readRun(folder));
  assert.equal(await first.stop(), 130);

  lapse(id);
  tap("Confirm");
  await startNotifier(t, telegram);
  await says(LATE); // The tap may have been in time, so the message doesn't go on saying that nobody confirmed it.
  await until("the request has gone", () => requests().length === 0);
  assert.equal(JSON.stringify(readRun(folder)), before);
  assert.deepEqual(lines().slice(1), [{ tool: "approve_card", card: "a-card", request: id, did: "lapsed" }]);
});

test("a tap on Confirm that comes while the message is being told of the lapse isn't lost", async (t) => {
  const { checkout, telegram, remote } = await begin(t);
  await startNotifier(t, telegram);
  const folder = gatedCard(checkout, "A card");
  const id = await ask(remote, "a-card");
  const { tap, says } = await message(telegram);
  const before = JSON.stringify(readRun(folder));
  telegram.hold("editMessageText");
  lapse(id);
  await says(LAPSED); // Telegram has been asked, and hasn't answered yet.
  tap("Confirm");
  await until("the notifier has the tap", () => telegram.asked().some(({ method }) => method === "answerCallbackQuery"));
  await wait(500); // It sees to the tap right after that.
  telegram.hold(null);
  await says(LATE);
  assert.equal(JSON.stringify(readRun(folder)), before);
  assert.deepEqual([requests(), lines().slice(1)], [[], [{ tool: "approve_card", card: "a-card", request: id, did: "lapsed" }]]);
});

test("a request that Telegram refuses to send isn't sent again, and lapses with no message", async (t) => {
  const { checkout, telegram, remote } = await begin(t);
  const notifier = await startNotifier(t, telegram);
  gatedCard(checkout, "A card");
  telegram.fail("rejects", "sendMessage");
  const id = await ask(remote, "a-card");
  await until("the notifier says so", () => notifier.said().includes("isn't sent"));
  telegram.fail(null);
  await wait(2000); // The notifier looks at the requests every half a second.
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
  await until("its line is written, after which the request goes", () => !requests().includes(`${ids[3]}.json`));
  await ask(remote, "card-10");
});

/** Each row is what of the requests hive can't read, and what makes it so. */
const UNREAD: [what: string, make: () => void][] = [
  ["their folder, since a file is in its place", () => writeFileSync(remoteFileIn(homedir(), "approvals"), "")],
  ["one of them, since a folder is in its place", () => mkdirSync(requestFile("one"), { recursive: true })],
];
for (const [what, make] of UNREAD) {
  test(`while hive can't read ${what}, approve_card asks nothing, get_card says that none waits, and the notifier says why and goes on`, async (t) => {
    const { checkout, telegram, remote } = await begin(t);
    make();
    gatedCard(checkout, "A card");
    const notifier = await startNotifier(t, telegram);
    await prints(notifier, /approvals\S* can't be read: .*\nThe approvals that apps ask for are looked at again every 5 seconds\./);
    const given = { card: "a-card", stands: await standsOf(remote, "a-card") };
    assert.equal(await waitsOf(remote, "a-card"), null);
    assert.deepEqual(await approveCard(acting(remote), given), { isError: true, text: "hive couldn't ask to approve the card. What hive remote prints says why.", found: null });
    await prints(remote, /approvals\S* can't be read: /);
    rmSync(remoteFileIn(homedir(), "approvals"), { recursive: true });
    await ask(remote, "a-card");
    await message(telegram);
  });
}

/** Each row is what became of a request's file, what makes it so, what the message says after a tap, and what the notifier prints, if anything. */
const LOST: [what: string, make: (file: string) => void, outcome: string, printed?: RegExp][] = [
  ["can't be read any more", (file) => (rmSync(file), mkdirSync(file)), "Not approved: hive can't read the request. What hive notifier prints says why.", /\.json can't be read: /],
  ["is gone", (file) => rmSync(file), "Not approved: hive has no such request any more."],
];
for (const [what, make, outcome, printed] of LOST) {
  test(`a tap on a request that ${what} approves nothing, and the message says so`, async (t) => {
    const { checkout, telegram, remote } = await begin(t);
    const notifier = await startNotifier(t, telegram);
    const folder = gatedCard(checkout, "A card");
    const id = await ask(remote, "a-card");
    const { tap, says } = await message(telegram);
    const before = JSON.stringify(readRun(folder));
    make(requestFile(id));
    tap("Confirm");
    await says(outcome);
    if (printed !== undefined) await prints(notifier, printed);
    assert.equal(JSON.stringify(readRun(folder)), before);
    assert.equal(lines().length, 1);
  });
}

test("a tap is seen to also when what came of it can't be written down, and the notifier says so", async (t) => {
  const { checkout, telegram, remote } = await begin(t);
  const notifier = await startNotifier(t, telegram);
  gatedCard(checkout, "A card");
  await ask(remote, "a-card");
  const { tap, says } = await message(telegram);
  const record = remoteFileIn(homedir(), "acts.jsonl");
  rmSync(record);
  mkdirSync(record);
  tap("Refuse");
  await says("Refused.");
  await prints(notifier, /The notifier couldn't write to \S+acts\.jsonl what came of the approval of a-card: /);
  assert.deepEqual(requests(), []);
});

test("the line of what came of a request has none of hive's tokens, is cut, and names neither the card nor why while hive can't read a token", async (t) => {
  const { remote } = await begin(t);
  const fails = (text: string) => assert.fail(text);
  const wrote = (card: string, why: string) => {
    noteOutcome({ id: "1", card } as Approval, { did: "not approved", why }, fails);
    return lines().at(-1);
  };
  const line = { tool: "approve_card", request: "1", did: "not approved" };
  for (const token of [remote.token, remote.act]) assert.deepEqual(wrote(`a-${token}`, `Not approved: ${token}.`), { ...line, card: "a-<token>", why: "Not approved: <token>." });
  assert.equal(wrote("a-card", "x".repeat(5000)).why, `${"x".repeat(4000)} … (cut, 5,000 characters in all)`);

  const file = remoteFileIn(homedir(), "token");
  t.after(() => (rmSync(file, { recursive: true }), save(file, remote.token)));
  rmSync(file);
  mkdirSync(file);
  assert.deepEqual(wrote("a-card", `Not approved: ${remote.token}.`), { ...line, card: null, why: null });
});

const NO_PERSON = "Not asked: hive doesn't know who paired its Telegram chat, so nobody can confirm it there. Pair the chat again with hive notifier unpair and hive notifier pair.";

/** Each row is why nobody could confirm a request, what makes it so in the notifier's files, whether the notifier runs, and what is said. */
const NOBODY: [why: string, make: () => void, runs: boolean, says: string][] = [
  ["no chat is paired", () => rmSync(notifierFile("chat")), true, "Not asked: no Telegram chat is paired with hive."],
  ["the notifier doesn't run", () => {}, false, "Not asked: hive's notifier doesn't run."],
  ["a group is paired, and hive doesn't know by whom", () => writeFileSync(notifierFile("chat"), `${GROUP}\n`), true, NO_PERSON],
  ["who paired the chat can't be read", () => mkdirSync(notifierFile("user")), true, NO_PERSON],
  ["who paired the chat is empty", () => writeFileSync(notifierFile("user"), ""), true, NO_PERSON],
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
  const date = (after: number) => new Date(Date.now() + after).toISOString();
  const folder = gatedCard(checkout, "A card");
  // Each is of the gate that the card waits at, so one that counted would keep the card from being asked about.
  const key = [folder, readRun(folder)!.started, 1, 0].join(" ");
  const whole = { asked: date(-1000), lapses: date(QUARTER), card: "a-card", label: "a-card", title: "A card", worktree: folder, key, text: "The plan.", issue: null, pull: null };
  const files = {
    half: '{"id":"half","asked":',
    other: '{"id":"other"}',
    untitled: JSON.stringify({ ...whole, id: "untitled", title: undefined }),
    textless: JSON.stringify({ ...whole, id: "textless", text: undefined, lapses: date(-500) }), // As one that has lapsed, which would be removed.
    dateless: JSON.stringify({ ...whole, id: "dateless", lapses: "soon" }),
    renamed: JSON.stringify({ ...whole, id: "another" }),
  };
  for (const [name, text] of Object.entries(files)) writeFileSync(requestFile(name), text);
  await startNotifier(t, telegram);
  const id = await ask(remote, "a-card");
  assert.equal(JSON.parse(readFileSync(requestFile(id), "utf8")).key, key);
  await message(telegram);
  await wait(1500); // The notifier looks at the requests every half a second.
  assert.equal(sentOf(telegram).length, 1);
  assert.deepEqual(requests().sort(), [...Object.keys(files), id].map((name) => `${name}.json`).sort());
  assert.equal(lines().length, 1);
});
