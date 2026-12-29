// Chats with Claude in threads of the paired chat: which /new opens one, what
// its claude is given, and that the rest of the chat goes on meanwhile.
// notifier-acts.test.ts has how a card is acted on from the chat.
// Starts hive: notifier
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import type { TestContext } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { chatFolder } from "../../src/agent/billing.ts";
import { aboutSpace } from "../../src/agent/chat-prompt.ts";
import { hidden } from "../../src/agent/hidden.ts";
import { clock } from "../../src/agent/resets.ts";
import { noteEvent } from "../../src/card/events.ts";
import { readRun, saveRun } from "../../src/card/run-file.ts";
import { git } from "../../src/git/git.ts";
import { makeWorktree } from "../../src/git/worktree.ts";
import { thisProcess } from "../../src/lock.ts";
import { SECRETS, settingsIn } from "../card/step-shared.ts";
import { CLI, isGoing, test, until } from "../dispatching.ts";
import { clonedRepo, commands, fakeClaude, inSpace, linkSecondRepo, newRun, setAccount, setBilling, setEnv } from "../fake-claude.ts";
import { FACTORY, QUESTION, workingClaude } from "../fake-cli.ts";
import { FIRST_THREAD, REPLIES, RETRY_AFTER } from "../fake-telegram.ts";
import type { Asked, Fails, FakeTelegram } from "../fake-telegram.ts";
import { remember } from "../leftovers.ts";
import { FIRST_UPDATE, PAIRED, buttonsOf, chatFile, emptySpace, fresh, keepChatIn, kept, messagesOf, notifierFile, sentOf, spaceFolder, startNotifier, taken, textOf } from "./notifier-shared.ts";
import type { Notifier, Pairing } from "./notifier-shared.ts";

const OTHER = 222;
/** A group, whose ids Telegram makes negative, and a member of it who didn't pair it. */
const GROUP = -1001234567890;
const MEMBER = 333;

/** A thread of the paired chat that the fake didn't make. */
const THREAD = 7;

/** The id of the message of a card that was sent before. */
const CARDS = 50;

const REPLY = "It is a web app.";

/** What claude prints when its session ends with `reply`, and with `more` in the event that says so. */
const replies = (reply: string, more: object = {}) =>
  [{ type: "system", subtype: "init", session_id: "s1" }, { type: "result", session_id: "s1", is_error: false, result: reply, ...more }].map((event) => `${JSON.stringify(event)}\n`).join("");

/** Where the message of the fake's first update waits in the chat in THREAD. */
const messageFile = chatFile(THREAD, "waiting", String(FIRST_UPDATE));

/** Keeps a chat in THREAD of the paired chat, whose message, of the fake's first update, is `message`, or null when a process has taken that. */
function keepChat(message: string | null, more: Parameters<typeof keepChatIn>[2] = {}): void {
  keepChatIn(THREAD, message === null ? {} : { [FIRST_UPDATE]: message }, more);
}

/** What is kept of the question which space a /new is for, which came before the fake's first update. */
const ASKED = { update: FIRST_UPDATE - 1, message: "Since when?", spaces: ["acme", "beta"] };

/** Keeps that the bot sent `chat` the message CARDS, which is of a card, or is the brief when `more` has the cards that it lists, or the question which space a /new is for when it has that. */
function keepSent(chat: number, more: { cards?: []; question?: typeof ASKED } = {}): void {
  writeFileSync(notifierFile("sent"), JSON.stringify({ next: 2, sent: [{ n: 1, chat: String(chat), message: CARDS, at: Date.now(), text: "a-card: A card", links: [], worktree: null, keys: {}, ...more }] }));
}

/** What the notifier says as it starts the process of a chat, for a /new or for one that is kept. */
const STARTED = /^(?:Started a chat in thread \d+ for the space .*|Went on with the chat in thread \d+), as process (\d+)\.$/gm;

/** Waits until the notifier has started the process of its chat number `nth`, and gives back its id. It ends with the test. */
async function started(notifier: Notifier, nth = 1): Promise<number> {
  const pid = () => Number([...notifier.said().matchAll(STARTED)][nth - 1]?.[1] ?? 0);
  await until("a chat is started", () => pid() !== 0);
  remember(pid());
  return pid();
}

/** Waits until the process of the chat number `nth` that the notifier started has ended. */
async function answered(notifier: Notifier, nth = 1): Promise<void> {
  const pid = await started(notifier, nth);
  await until("the chat's process has ended", () => !isGoing(pid));
}

/** Has a stand-in for the keychain hold the bot's token, and gives back the file that it is in there, and the fake with no token in its environment. While the file `locked` is there, the keychain gives no answer, and makes the file `asked` when it is asked. */
function inKeychain(t: TestContext, telegram: FakeTelegram): { token: string; locked: string; asked: string; keyless: FakeTelegram } {
  const [token, locked, asked] = ["token", "locked", "asked"].map((name) => path.join(homedir(), ".hive", name)) as [string, string, string]; // They go with the tests' home folder.
  t.after(() => [token, locked, asked].forEach((file) => rmSync(file, { force: true })));
  writeFileSync(token, "987:old\n");
  commands(t, { security: `while [ -e "${locked}" ]; do touch "${asked}"; sleep 0.05; done\ncat "${token}"` });
  const { HIVE_TELEGRAM_TOKEN: _, ...env } = telegram.env;
  return { token, locked, asked, keyless: { ...telegram, env } };
}

const threadsOf = (telegram: FakeTelegram) => telegram.asked().filter(({ method }) => method === "createForumTopic").map(({ body }) => body);
const typingIn = (asked: Asked[]) => asked.filter(({ method }) => method === "sendChatAction");

/** Each row is the names of the spaces, what is sent, the thread's name, the message that claude gets, its space, and how it is sent, when that isn't as a plain message in the main thread. */
const TEXTS: [what: string, spaces: string[], text: string, name: string, message: string, space: string, send?: (telegram: FakeTelegram, text: string) => void][] = [
  ["a message, with one space", ["acme"], "/new What is it?\nIn short.", "acme: What is it?", "What is it?\nIn short.", "acme"],
  ["a message that starts with the name of the one space", ["acme"], "/new acme What is it?", "acme: acme What is it?", "acme What is it?", "acme"],
  ["the bot's name after it", ["acme"], " /new@hive_test_bot What is it? ", "acme: What is it?", "What is it?", "acme"],
  ["the name of one of several spaces", ["acme", "beta"], "/new beta What is it?", "beta: What is it?", "What is it?", "beta"],
  ["a space's name in other capitals", ["acme", "beta"], "/new BETA What is it?", "beta: What is it?", "What is it?", "beta"],
  ["a line break after the space's name", ["acme", "beta"], "/new beta\nWhat is it?", "beta: What is it?", "What is it?", "beta"],
  ["the longer of two spaces' names", ["acme", "acme web"], "/new acme web What is it?", "acme web: What is it?", "What is it?", "acme web"],
  ["a word that only starts like the longer of two spaces' names", ["acme", "acme web"], "/new acme website? What is it?", "acme: website? What is it?", "website? What is it?", "acme"],
  ["a space's name whose accent is written in another way", ["acme", "cafe\u0301"], "/new caf\u00e9 What is it?", "cafe\u0301: What is it?", "What is it?", "cafe\u0301"],
  ["a first line that is too long, with an emoji where it is cut", ["acme"], `/new What is it? ${"a".repeat(109)}😀😀`, `acme: What is it? ${"a".repeat(109)}`, `What is it? ${"a".repeat(109)}😀😀`, "acme"],
  ["a thread that is no chat's to come from", ["acme"], "/new What is it?", "acme: What is it?", "What is it?", "acme", (telegram, text) => telegram.sendIn(PAIRED, THREAD + 1, text)],
  ["another chat's thread to come from", ["acme"], "/new What is it?", "acme: What is it?", "What is it?", "acme", (telegram, text) => telegram.sendIn(PAIRED, THREAD, text)],
  ["another chat's reply to answer", ["acme"], "/new What is it?", "acme: What is it?", "What is it?", "acme", (telegram, text) => telegram.sendIn(PAIRED, THREAD, text, 1)],
  ["a message of no card to answer", ["acme"], "/new What is it?", "acme: What is it?", "What is it?", "acme", (telegram, text) => telegram.reply(PAIRED, 1, text)],
  ["the brief to answer", ["acme"], "/new What is it?", "acme: What is it?", "What is it?", "acme", (telegram, text) => (keepSent(PAIRED, { cards: [] }), telegram.reply(PAIRED, CARDS, text))],
  ["the question which space another is for to answer", ["acme"], "/new What is it?", "acme: What is it?", "What is it?", "acme", (telegram, text) => (keepSent(PAIRED, { question: ASKED }), telegram.reply(PAIRED, CARDS, text))],
];
for (const [what, spaces, text, name, message, space, send = (telegram: FakeTelegram, text: string) => telegram.send(PAIRED, text)] of TEXTS) {
  test(`/new with ${what} opens a thread, where Claude answers from the space's folder`, async (t) => {
    const { telegram } = fresh(t);
    const claude = fakeClaude(t, [replies(REPLY)]);
    for (const one of spaces) emptySpace(t, one);
    keepChat(null);
    const notifier = await startNotifier(t, telegram);
    send(telegram, text);
    await answered(notifier);
    assert.deepEqual(threadsOf(telegram), [{ chat_id: PAIRED, name }]);
    assert.ok(name.length <= 128, String(name.length));
    assert.deepEqual(claude.calls().map((call) => [call.message, call.cwd.normalize()]), [[message, spaceFolder(space).normalize()]]);
    assert.deepEqual(messagesOf(telegram), [[PAIRED, FIRST_THREAD, REPLY]]);
    assert.deepEqual(JSON.parse(readFileSync(chatFile(FIRST_THREAD, "chat.json"), "utf8")), { name, space: spaceFolder(space), session: "s1", account: null });
    assert.deepEqual(readdirSync(chatFile(FIRST_THREAD)).sort(), ["chat.json", "claude", "output", "turn", "waiting"]);
    assert.deepEqual(readdirSync(chatFile(FIRST_THREAD, "waiting")), [], "the message is kept only until Claude has it");
    assert.equal(await notifier.stop(), 130);
    assert.ok(!notifier.said().includes("What is it?"), notifier.said());
  });
}

test("a chat's thread shows typing until the whole reply is there, in parts that Telegram takes as plain text when it refuses the Markdown, also when the notifier has stopped and Telegram can't be reached at first", async (t) => {
  const { telegram } = fresh(t);
  // Its parts end at a line break, at a space since the last line break is in the first half, before an emoji that the cut would split, and at the end of what is only line breaks from there on, which is no part.
  const parts = [`${"a".repeat(2999)}\n`, `${"b".repeat(1500)}\n${"b".repeat(1500)} `, "c".repeat(4095), `😀${"\n".repeat(4094)}`, "\n".repeat(4096), `${"\n".repeat(100)}The end.`];
  const claude = workingClaude(t, [replies(parts.join(""))]);
  emptySpace(t, "acme");
  const notifier = await startNotifier(t, telegram);
  telegram.send(PAIRED, "/new What is it?");
  const pid = await started(notifier);
  await until("typing is shown again", () => typingIn(telegram.asked()).length >= 2);
  assert.deepEqual(typingIn(telegram.asked()).map(({ body }) => body), typingIn(telegram.asked()).map(() => ({ chat_id: PAIRED, message_thread_id: FIRST_THREAD, action: "typing" })));
  assert.deepEqual(sentOf(telegram), []);
  await until("claude is at work", () => existsSync(claude.started));
  assert.equal(await notifier.stop(), 130);
  telegram.fail("throws", ...REPLIES);
  claude.finish();
  const failed = () => telegram.tried().findIndex((asked) => asked.failed === true);
  await until("the reply can't be sent", () => failed() >= 0);
  await until("typing is still shown", () => typingIn(telegram.tried().slice(failed())).length > 0);
  telegram.fail("rejects", "sendRichMessage");
  await until("the chat's process has ended", () => !isGoing(pid));
  assert.deepEqual(messagesOf(telegram), parts.filter((part) => part.trim() !== "").map((part) => [PAIRED, FIRST_THREAD, part]));
  assert.ok(sentOf(telegram).every(({ method }) => method === "sendMessage"));
  const output = readFileSync(chatFile(FIRST_THREAD, "output"), "utf8");
  assert.ok(output.endsWith("\nTelegram couldn't do sendRichMessage: Bad Request: chat not found\nIt is sent as plain text instead.\n"), output);
});

test("only the message whose Markdown Telegram refuses comes as plain text, as Claude wrote it, and when Telegram says to wait, each comes once after that", async (t) => {
  const { telegram } = fresh(t);
  const [first, second] = [`Costs $5.\n${"a".repeat(20000)}\n\n`, `See ![it](https://b.test).\n${"b".repeat(20000)}`];
  const claude = workingClaude(t, [replies(first + second), replies(first + second)]);
  emptySpace(t, "acme");
  const notifier = await startNotifier(t, telegram);
  telegram.send(PAIRED, "/new What is it?");
  const pid = await started(notifier);
  await until("claude is at work", () => existsSync(claude.started));
  telegram.fail("waits", "sendRichMessage");
  claude.finish();
  const refused = () => telegram.tried().filter(({ method, failed }) => method === "sendRichMessage" && failed === true).length;
  await until("Telegram has said to wait", () => refused() === 1);
  telegram.fail(null);
  await until("the first message is sent", () => sentOf(telegram).length > 0, 30);
  const [said, sent] = telegram.tried().flatMap(({ method }, nth) => (method === "sendRichMessage" ? [telegram.times()[nth]!] : []));
  assert.ok(sent! - said! >= RETRY_AFTER * 1000 - 100, `it came after ${sent! - said!} ms`); // A timer can end a little early.
  await until("the chat's process has ended", () => !isGoing(pid));
  assert.deepEqual(sentOf(telegram).map((asked) => [asked.method, textOf(asked)]), [["sendRichMessage", first.replace("$", "\\$").trimEnd()], ["sendRichMessage", second.replace("!", "")]]);
  assert.equal(readFileSync(chatFile(FIRST_THREAD, "output"), "utf8"), `Telegram couldn't do sendRichMessage: Too Many Requests: retry after ${RETRY_AFTER}\nIt tries again in ${RETRY_AFTER} seconds.\n`);

  telegram.fail("rejects", "sendRichMessage");
  telegram.hold("sendMessage");
  telegram.sendIn(PAIRED, FIRST_THREAD, "Again?"); // Claude answers it at once, with the same.
  await until("the first message comes as plain text", () => sentOf(telegram).some(({ method }) => method === "sendMessage"));
  telegram.fail(null);
  telegram.hold(null);
  await answered(notifier, 2);
  const [last, ...plain] = sentOf(telegram).slice(2).reverse();
  assert.deepEqual([last!.method, textOf(last!)], ["sendRichMessage", second.replace("!", "")]);
  assert.ok(plain.every(({ method }) => method === "sendMessage"));
  assert.equal(plain.reverse().map(textOf).join(""), first);
  assert.equal(await notifier.stop(), 130);
});

test("a second /new opens a thread of its own, and Claude answers each in its own", async (t) => {
  const { telegram } = fresh(t);
  const claude = fakeClaude(t, [replies(REPLY), replies("There are two.")]);
  emptySpace(t, "acme");
  const notifier = await startNotifier(t, telegram);
  telegram.send(PAIRED, "/new What is it?");
  await answered(notifier);
  telegram.send(PAIRED, "/new How many are there?");
  await answered(notifier, 2);
  assert.deepEqual(threadsOf(telegram).map(({ name }) => name), ["acme: What is it?", "acme: How many are there?"]);
  assert.deepEqual(claude.calls().map(({ message }) => message), ["What is it?", "How many are there?"]);
  assert.deepEqual(messagesOf(telegram), [[PAIRED, FIRST_THREAD, REPLY], [PAIRED, FIRST_THREAD + 1, "There are two."]]);
  assert.equal(await notifier.stop(), 130);
});

test("a reply comes also when typing can't be shown", async (t) => {
  const { telegram } = fresh(t);
  fakeClaude(t, [replies(REPLY)]);
  emptySpace(t, "acme");
  const notifier = await startNotifier(t, telegram);
  telegram.fail("throws", "sendChatAction");
  telegram.send(PAIRED, "/new What is it?");
  await answered(notifier);
  assert.ok(typingIn(telegram.tried()).length > 0);
  assert.deepEqual(typingIn(telegram.asked()), []);
  assert.deepEqual(messagesOf(telegram), [[PAIRED, FIRST_THREAD, REPLY]]);
  assert.equal(await notifier.stop(), 130);
});

test("a reply comes also when the id of Claude's session can't be kept, which the chat's output says", async (t) => {
  const { telegram } = fresh(t);
  const claude = workingClaude(t, [replies(REPLY)]);
  emptySpace(t, "acme");
  const notifier = await startNotifier(t, telegram);
  telegram.send(PAIRED, "/new What is it?");
  const pid = await started(notifier);
  await until("claude is at work", () => existsSync(claude.started));
  const chat = (name: string) => notifierFile("chats", `${PAIRED}-${FIRST_THREAD}`, name);
  rmSync(chat("chat.json"));
  mkdirSync(chat("chat.json")); // No file can take the place of a folder.
  claude.finish();
  await until("the chat's process has ended", () => !isGoing(pid));
  assert.deepEqual(messagesOf(telegram), [[PAIRED, FIRST_THREAD, REPLY]]);
  assert.match(readFileSync(chat("output"), "utf8"), /^The chat's session isn't kept: .+\n$/);
  assert.equal(await notifier.stop(), 130);
});

/** Each row is what is kept of the update when it comes again, the messages that claude then gets, and what the bot sends, in which thread. */
const REPEATED: [what: string, keep: () => void, asks: string[], sends: [thread: number | undefined, text: string][]][] = [
  ["with no thread noted", () => noteNew(null), [], [[undefined, "This /new may not have started a chat. If no thread came, send it again."]]],
  ["with its thread noted and no chat kept", () => noteNew(THREAD), ["What is it?"], [[THREAD, REPLY]]],
  ["whose message still waits", () => (noteNew(THREAD), keepChat("What is it?")), ["What is it?"], [[THREAD, REPLY]]],
  ["whose message was taken", () => (noteNew(THREAD), keepChat(null)), [], []],
  [
    "whose chat can't be read",
    () => (noteNew(THREAD), keepChat("What is it?"), writeFileSync(notifierFile("chats", `${PAIRED}-${THREAD}`, "chat.json"), "")),
    [],
    [[THREAD, `Claude couldn't be started: ${notifierFile("chats", `${PAIRED}-${THREAD}`, "chat.json")} can't be read: Unexpected end of JSON input`]],
  ],
];
/** Keeps that the fake's first update was a /new, for which the thread `thread` was made, or none that is noted. */
function noteNew(thread: number | null): void {
  writeFileSync(notifierFile("new"), JSON.stringify({ update: FIRST_UPDATE, chat: String(PAIRED), thread, name: "acme: What is it?" }));
}
for (const [what, keep, asks, sends] of REPEATED) {
  test(`a /new that comes twice, ${what}, opens no second thread, and claude is asked ${asks.length === 0 ? "nothing" : "once"}`, async (t) => {
    const { telegram, saved } = fresh(t);
    const claude = fakeClaude(t, [replies(REPLY)]);
    emptySpace(t, "acme");
    keep();
    const notifier = await startNotifier(t, telegram);
    telegram.send(PAIRED, "/new What is it?");
    await taken({ telegram, saved });
    if (asks.length > 0) await answered(notifier);
    assert.deepEqual(threadsOf(telegram), []);
    assert.deepEqual(claude.calls().map(({ message }) => message), asks);
    assert.deepEqual(messagesOf(telegram), sends.map(([thread, text]) => [PAIRED, thread, text]));
    assert.equal(await notifier.stop(), 130);
    assert.equal([...notifier.said().matchAll(STARTED)].length, asks.length, notifier.said());
  });
}

test("a /new that was answered opens no second thread when it comes again after a restart, and claude isn't asked again", async (t) => {
  const { telegram, saved } = fresh(t);
  const claude = fakeClaude(t, [replies(REPLY)]);
  emptySpace(t, "acme");
  let notifier = await startNotifier(t, telegram);
  telegram.send(PAIRED, "/new What is it?");
  await answered(notifier);
  await taken({ telegram, saved });
  assert.equal(await notifier.stop(), 130);
  writeFileSync(notifierFile("offset"), `${FIRST_UPDATE}\n`); // As when it was killed before it saved how far it had read.
  notifier = await startNotifier(t, telegram);
  await taken({ telegram, saved });
  assert.equal(await notifier.stop(), 130);
  assert.deepEqual([threadsOf(telegram).length, claude.calls().length], [1, 1]);
  assert.deepEqual(messagesOf(telegram), [[PAIRED, FIRST_THREAD, REPLY]]);
});

for (const [what, text] of [["is empty", ""], ["was cut off", '{"update":100,"ch']] as const) {
  test(`a /new opens a thread also when what was kept of the last one ${what}`, async (t) => {
    const { telegram, saved } = fresh(t);
    fakeClaude(t, [replies(REPLY)]);
    emptySpace(t, "acme");
    writeFileSync(notifierFile("new"), text);
    const notifier = await startNotifier(t, telegram);
    telegram.send(PAIRED, "/new What is it?");
    await answered(notifier);
    await taken({ telegram, saved });
    assert.deepEqual(messagesOf(telegram), [[PAIRED, FIRST_THREAD, REPLY]]);
    assert.deepEqual(JSON.parse(saved("new")!), { update: FIRST_UPDATE, chat: String(PAIRED), thread: FIRST_THREAD, name: "acme: What is it?" });
    assert.equal(await notifier.stop(), 130);
  });
}

/** Why `read` fails. */
function whyOf(read: () => unknown): string {
  try {
    read();
  } catch (error) {
    return (error as Error).message;
  }
  return assert.fail("it doesn't fail");
}

/** Has `file` be a link to itself, which nothing can read. */
function linkToItself(t: TestContext, file: string): void {
  rmSync(file, { recursive: true, force: true });
  symlinkSync(path.basename(file), file);
  t.after(() => rmSync(file, { force: true }));
}

/** Where the folder of the space acme is when the one in ~/.hive/spaces is a link. */
const ELSEWHERE = path.join(homedir(), "elsewhere");

/** Makes the repo `code` in the folder `space`, and has the space link to it there. */
function repoInside(space: string): void {
  git(space, "init", "--quiet", path.join(space, "code"));
  symlinkSync(path.join(space, "code"), path.join(space, "repos/code"));
}

/** Why the space acme, whose folder is really `space`, starts no chat with that repo. */
const isInside = (space: string) => `${space}/code is in the space's own folder, where its key files can't be hidden from Claude. Move it out, and link to it in ${spaceFolder("acme")}/repos.`;

/** Each row is a /new that starts no chat: how things are, what is sent, why none is started, and how Telegram fails to make the thread, or the group that is paired, if any. */
const REFUSED: [what: string, setUp: (t: TestContext) => void, text: string, why: string | (() => string), more?: { fails?: Fails; pairing?: Pairing }][] = [
  ["no message", (t) => emptySpace(t, "acme"), "/new", "Say what to ask after /new, as in /new What does this repo do?"],
  ["a space's name and no message", (t) => ["acme", "beta"].forEach((name) => emptySpace(t, name)), "/new beta ", "Say what to ask after the space's name, as in /new beta What does this repo do?"],
  ["no space there", () => {}, "/new What is it?", "There is no space on this computer. Make one with hive space new."],
  ["several spaces and no message", (t) => ["acme", "beta"].forEach((name) => emptySpace(t, name)), "/new", "Say what to ask after /new, as in /new What does this repo do?"],
  [
    "a group paired",
    (t) => emptySpace(t, "acme"),
    "/new What is it?",
    "/new works only in your private chat with the bot, and a group is paired. To pair that chat instead, run hive notifier unpair and then hive notifier pair on the computer.",
    { pairing: { chat: GROUP, user: PAIRED } },
  ],
  ["spaces that can't be read", (t) => linkToItself(t, path.join(homedir(), ".hive/spaces")), "/new What is it?", () => `hive can't read your spaces: ${whyOf(() => readdirSync(path.join(homedir(), ".hive/spaces")))}`],
  ["a space whose repos can't be read", (t) => linkToItself(t, path.join(emptySpace(t, "acme"), "repos")), "/new What is it?", () => `hive can't read your spaces: ${whyOf(() => readdirSync(path.join(spaceFolder("acme"), "repos")))}`],
  ["a repo in the space's own folder", (t) => repoInside(emptySpace(t, "acme")), "/new What is it?", () => isInside(spaceFolder("acme"))],
  [
    "a repo in the folder that the space's own is a link to",
    (t) => {
      t.after(() => rmSync(ELSEWHERE, { recursive: true, force: true }));
      renameSync(emptySpace(t, "acme"), ELSEWHERE);
      symlinkSync(ELSEWHERE, spaceFolder("acme"));
      repoInside(ELSEWHERE);
    },
    "/new What is it?",
    () => isInside(ELSEWHERE),
  ],
  ["an account that has no folder", (t) => (emptySpace(t, "acme"), setAccount(t, "gone\n")), "/new What is it?", () => whyOf(chatFolder)],
  ["a thread that Telegram refuses", (t) => emptySpace(t, "acme"), "/new What is it?", "Telegram couldn't do createForumTopic: Bad Request: chat not found. If threads are off for the bot, run this on the computer: hive notifier threads on", { fails: "rejects" }],
  ["a thread that Telegram can't be asked for", (t) => emptySpace(t, "acme"), "/new What is it?", "Telegram couldn't be reached for createForumTopic. Check that this computer is online.", { fails: "throws" }],
];
for (const [what, setUp, text, why, { fails, pairing } = {}] of REFUSED) {
  test(`/new with ${what} opens no thread, starts no claude and says why in the main thread`, async (t) => {
    const { telegram, saved } = fresh(t, pairing === undefined ? {} : { pairing });
    const claude = fakeClaude(t, [replies(REPLY)]);
    setUp(t);
    const reason = typeof why === "string" ? why : why();
    const notifier = await startNotifier(t, telegram);
    if (fails !== undefined) telegram.fail(fails, "createForumTopic");
    const chat = pairing?.chat ?? PAIRED;
    telegram.send(chat, text, PAIRED);
    await taken({ telegram, saved });
    assert.deepEqual(messagesOf(telegram), [[chat, undefined, `No chat was started. ${reason}`]]);
    assert.deepEqual(threadsOf(telegram), []);
    assert.equal(telegram.tried().filter(({ failed }) => failed === true).length, fails === undefined ? 0 : 1, "it isn't tried again");
    assert.equal(await notifier.stop(), 130);
    assert.ok(notifier.said().includes(`\nStarted no chat: ${reason.split("\n")[0]}\n`), notifier.said());
    assert.deepEqual(claude.calls(), []);
    assert.ok(!existsSync(notifierFile("chats")));
    assert.ok(!notifier.said().includes("What is it?"), notifier.said());
    // Noted before Telegram is asked for the thread, so that a notifier killed right after that asks for no second one.
    assert.deepEqual(JSON.parse(saved("new") ?? "null"), fails === undefined ? null : { update: FIRST_UPDATE, chat: String(chat), thread: null });
  });
}

const WHICH = "Which space is this chat for?";
const CHANGED = "what changed this week?";
/** Each edit of a message: its id, what it says then, and its rows of buttons. */
const editsOf = (telegram: FakeTelegram) => telegram.asked().filter(({ method }) => method === "editMessageText").map(({ body }) => [body.message_id, body.text, (body.reply_markup as { inline_keyboard: object[][] }).inline_keyboard]);
/** Taps the button called `name` under the question, which is the first message that the bot sent. */
const pick = (telegram: FakeTelegram, name: string) => telegram.press(PAIRED, 1, buttonsOf(sentOf(telegram)[0]!).find(({ text }) => text === name)!.callback_data!);

test("/new with several spaces and none named asks which in the main thread, a tap on one starts the chat there, and a second tap starts nothing", async (t) => {
  const { telegram, saved } = fresh(t);
  const claude = fakeClaude(t, [replies(REPLY), replies("A second one.")]);
  for (const name of ["acme", "beta"]) emptySpace(t, name);
  const notifier = await startNotifier(t, telegram);
  telegram.sendIn(PAIRED, THREAD + 1, `/new ${CHANGED}`);
  await taken({ telegram, saved });
  assert.deepEqual(messagesOf(telegram), [[PAIRED, undefined, WHICH]]);
  const rows = (sentOf(telegram)[0]!.body.reply_markup as { inline_keyboard: { text: string; callback_data: string }[][] }).inline_keyboard;
  assert.deepEqual(rows.map((row) => row.map(({ text }) => text)), [["acme"], ["beta"]]);
  for (const { callback_data } of rows.flat()) assert.ok(Buffer.byteLength(callback_data) <= 64, callback_data);
  assert.deepEqual([threadsOf(telegram), claude.calls()], [[], []]);

  pick(telegram, "beta");
  await answered(notifier);
  await taken({ telegram, saved });
  const started = () => {
    assert.deepEqual(threadsOf(telegram), [{ chat_id: PAIRED, name: `beta: ${CHANGED}` }]);
    assert.deepEqual(claude.calls().map(({ message, cwd }) => [message, cwd]), [[CHANGED, spaceFolder("beta")]]);
    assert.deepEqual(messagesOf(telegram).slice(1), [[PAIRED, FIRST_THREAD, REPLY]]);
  };
  started();
  assert.deepEqual(editsOf(telegram), [[1, "Started in beta.", []]]);

  pick(telegram, "acme");
  await taken({ telegram, saved });
  assert.equal(await notifier.stop(), 130);
  started();
  assert.equal([...notifier.said().matchAll(STARTED)].length, 1, notifier.said());
  assert.deepEqual(editsOf(telegram).at(-1), [1, "Started in beta.", []]);
  assert.ok(!notifier.said().includes(CHANGED), notifier.said());
});

for (const [what, isNoted] of [["once the question was noted as answered", true], ["before the question was noted as answered", false]] as const) {
  test(`a /new and a tap on a space that each come twice, the tap ${what}, get one question, one thread and one claude`, async (t) => {
    const { telegram, saved } = fresh(t);
    const claude = fakeClaude(t, [replies(REPLY), replies("A second one.")]);
    for (const name of ["acme", "beta"]) emptySpace(t, name);
    let notifier = await startNotifier(t, telegram);
    /** Has the notifier read the update `update` again, as when it was killed before it saved how far it had read. */
    const again = async (update: number) => {
      assert.equal(await notifier.stop(), 130);
      writeFileSync(notifierFile("offset"), `${update}\n`);
      notifier = await startNotifier(t, telegram);
      await taken({ telegram, saved });
    };
    telegram.send(PAIRED, `/new ${CHANGED}`);
    await taken({ telegram, saved });
    await again(FIRST_UPDATE);
    assert.deepEqual(messagesOf(telegram), [[PAIRED, undefined, WHICH]]);
    pick(telegram, "beta");
    await answered(notifier);
    await taken({ telegram, saved });
    if (!isNoted) {
      const all = JSON.parse(saved("sent")!) as { sent: { started?: string }[] };
      assert.equal(all.sent[0]!.started, "beta");
      delete all.sent[0]!.started;
      writeFileSync(notifierFile("sent"), JSON.stringify(all));
    }
    await again(FIRST_UPDATE + 1);
    assert.equal(await notifier.stop(), 130);
    assert.deepEqual([threadsOf(telegram).length, claude.calls().length], [1, 1]);
    assert.deepEqual(messagesOf(telegram), [[PAIRED, undefined, WHICH], [PAIRED, FIRST_THREAD, REPLY]]);
    assert.deepEqual(editsOf(telegram), Array(2).fill([1, "Started in beta.", []]));
  });
}

/** Two spaces with a tab in their names. What the bot says of a space, that its chat has started or that it is gone, has a sign in place of the tab. A button and a thread have the name as it is. */
const [ACME, BETA] = ["acme\tweb", "beta\tweb"];

/** Each row is a tap on BETA that starts no chat: how things are by then, what the bot says, in which thread, and how things are put right after it. */
const TAPS: [what: string, before: (telegram: FakeTelegram) => void, thread: number | undefined, says: string | (() => string), after?: (telegram: FakeTelegram) => void][] = [
  ["a space that is no longer there", () => rmSync(spaceFolder(BETA), { recursive: true }), undefined, "No chat was started. The space beta␉web is no longer there."],
  [
    "a space whose thread Telegram refuses",
    (telegram) => telegram.fail("rejects", "createForumTopic"),
    undefined,
    "No chat was started. Telegram couldn't do createForumTopic: Bad Request: chat not found. If threads are off for the bot, run this on the computer: hive notifier threads on",
    (telegram) => telegram.fail(null),
  ],
  [
    "a space whose chat can't be kept",
    () => writeFileSync(notifierFile("chats"), ""), // No folder can be made in a file.
    FIRST_THREAD,
    () => `Claude couldn't be started: ${whyOf(() => mkdirSync(chatFile(FIRST_THREAD, "waiting"), { recursive: true }))}`,
    () => rmSync(notifierFile("chats")),
  ],
  [
    "a space that comes again, with no thread noted",
    () => writeFileSync(notifierFile("new"), JSON.stringify({ update: FIRST_UPDATE + 1, chat: String(PAIRED), thread: null })),
    undefined,
    "This tap may not have started a chat. If no thread came, tap again.",
  ],
];
for (const [what, before, thread, says, after = () => {}] of TAPS) {
  test(`a tap on ${what} says why and starts no claude, and a tap on another space then starts the chat`, async (t) => {
    const { telegram, saved } = fresh(t);
    const claude = fakeClaude(t, [replies(REPLY)]);
    for (const name of [ACME, BETA]) emptySpace(t, name);
    const notifier = await startNotifier(t, telegram);
    telegram.send(PAIRED, `/new ${CHANGED}`);
    await taken({ telegram, saved });
    before(telegram);
    const why = typeof says === "string" ? says : says();
    pick(telegram, BETA);
    await taken({ telegram, saved });
    assert.deepEqual(messagesOf(telegram), [[PAIRED, undefined, WHICH], [PAIRED, thread, why]]);
    assert.deepEqual([editsOf(telegram), claude.calls()], [[], []]);
    after(telegram);
    pick(telegram, ACME);
    await answered(notifier);
    await taken({ telegram, saved });
    assert.equal(await notifier.stop(), 130);
    assert.equal(threadsOf(telegram).at(-1)!.name, `${ACME}: ${CHANGED}`);
    assert.deepEqual(claude.calls().map(({ message, cwd }) => [message, cwd]), [[CHANGED, spaceFolder(ACME)]]);
    assert.deepEqual(editsOf(telegram), [[1, "Started in acme␉web.", []]]);
    assert.ok(!notifier.said().includes(CHANGED), notifier.said());
  });
}

test("when the question which space a /new is for can't be sent, the notifier says so, and the next /new is asked about", async (t) => {
  const { telegram, saved } = fresh(t);
  for (const name of ["acme", "beta"]) emptySpace(t, name);
  const notifier = await startNotifier(t, telegram);
  telegram.fail("rejects", "sendMessage");
  telegram.send(PAIRED, `/new ${CHANGED}`);
  await taken({ telegram, saved });
  telegram.fail(null);
  telegram.send(PAIRED, `/new ${CHANGED}`);
  await taken({ telegram, saved });
  assert.deepEqual(messagesOf(telegram), [[PAIRED, undefined, WHICH]]);
  assert.equal(await notifier.stop(), 130);
  assert.ok(notifier.said().endsWith("\nTelegram couldn't do sendMessage: Bad Request: chat not found\n"), notifier.said());
});

const sendsNew = (telegram: FakeTelegram) => telegram.send(PAIRED, "/new What is it?");
const saysMore = (telegram: FakeTelegram) => telegram.sendIn(PAIRED, THREAD, "And why?");

/** Each row is a message that comes once the keychain has the bot's token no more: what is kept from before, how the message is sent, what the bot sends, in which thread, and whether the chat's message waits then. */
const NO_TOKEN: [what: string, keep: () => void, send: (telegram: FakeTelegram) => void, sends: [thread: number | undefined, text: RegExp][], waits: boolean][] = [
  ["a /new opens no thread, and the main one is told why", () => {}, sendsNew, [[undefined, /^No chat was started\. HIVE_TELEGRAM_TOKEN isn't set, and hive found no token in the macOS keychain either, /]], false],
  ["a /new that has its thread already is told why there", () => (noteNew(THREAD), keepChat("What is it?")), sendsNew, [[THREAD, /^Claude couldn't be started: HIVE_TELEGRAM_TOKEN isn't set, and hive found no token in the macOS keychain either, /]], true],
  ["a /new that is being answered already is told nothing", () => (noteNew(THREAD), keepChat(null)), sendsNew, [], false],
  ["a message in a chat's thread is told why there, and isn't kept", () => keepChat(null), saysMore, [[THREAD, /^Claude couldn't be started: HIVE_TELEGRAM_TOKEN isn't set, and hive found no token in the macOS keychain either, /]], false],
];
for (const [what, keep, send, sends, waits] of NO_TOKEN) {
  test(`once the bot's token was removed, ${what}, and claude isn't asked`, async (t) => {
    const { telegram, saved } = fresh(t);
    const { token, keyless } = inKeychain(t, telegram);
    const claude = fakeClaude(t, [replies(REPLY)]);
    emptySpace(t, "acme");
    const notifier = await startNotifier(t, keyless);
    rmSync(token);
    keep(); // Only now, since the notifier goes on with a chat that waits as soon as it sees it.
    send(telegram);
    await taken({ telegram, saved });
    await until("the bot has said why", () => sentOf(telegram).length >= sends.length);
    await wait(2500); // The notifier looks at the chats every 2 seconds, and is to say it once.
    assert.equal(await notifier.stop(), 130);
    assert.deepEqual(threadsOf(telegram), []);
    assert.deepEqual(sentOf(telegram).map(({ token, body }) => [token, body.message_thread_id]), sends.map(([thread]) => ["987:old", thread]));
    for (const [i, [, text]] of sends.entries()) assert.match(textOf(sentOf(telegram)[i]!), text);
    assert.doesNotMatch(notifier.said(), new RegExp(STARTED.source, "m"));
    assert.deepEqual(claude.calls(), []);
    assert.equal(existsSync(messageFile), waits);
  });
}

test("a /new whose chat can't be kept says why in its thread, and the notifier goes on", async (t) => {
  const { telegram, saved } = fresh(t);
  const claude = fakeClaude(t, [replies(REPLY)]);
  emptySpace(t, "acme");
  writeFileSync(notifierFile("chats"), ""); // No folder can be made in a file.
  const why = whyOf(() => mkdirSync(chatFile(FIRST_THREAD, "waiting"), { recursive: true }));
  const notifier = await startNotifier(t, telegram);
  telegram.send(PAIRED, "/new What is it?");
  await taken({ telegram, saved });
  assert.deepEqual(messagesOf(telegram), [[PAIRED, FIRST_THREAD, `Claude couldn't be started: ${why}`]]);
  assert.deepEqual(claude.calls(), []);
  assert.equal(await notifier.stop(), 130);
  assert.ok(notifier.said().includes(`\nStarted no chat: ${why}\n`), notifier.said());
  assert.equal(notifier.said().split(`Couldn't look for chats with Claude: ${whyOf(() => readdirSync(notifierFile("chats")))}\n`).length, 2, notifier.said());
});

test("when the chat can't be told why a /new started none, the notifier says so, and goes on", async (t) => {
  const { telegram, saved } = fresh(t);
  emptySpace(t, "acme");
  const why = "Say what to ask after /new, as in /new What does this repo do?";
  const notifier = await startNotifier(t, telegram);
  telegram.fail("rejects", "sendMessage");
  telegram.send(PAIRED, "/new");
  await taken({ telegram, saved });
  telegram.fail(null);
  telegram.send(PAIRED, "/new");
  await taken({ telegram, saved });
  assert.deepEqual(messagesOf(telegram), [[PAIRED, undefined, `No chat was started. ${why}`]]);
  assert.equal(await notifier.stop(), 130);
  const none = `Started no chat: ${why}\n`;
  assert.ok(notifier.said().endsWith(`\n${none}Telegram couldn't do sendMessage: Bad Request: chat not found\n${none}`), notifier.said());
});

const RESETS = new Date(2100, 0, 1);
const LIMIT_REACHED = "You've hit your weekly limit";
/** What claude prints when it stops at the weekly limit. */
const limited = [
  { type: "system", subtype: "init", session_id: "s1" },
  { type: "rate_limit_event", rate_limit_info: { status: "rejected", resetsAt: RESETS.getTime() / 1000, rateLimitType: "seven_day" } },
  { type: "assistant", error: "rate_limit", message: { content: [{ type: "text", text: LIMIT_REACHED }] } },
  { type: "result", session_id: "s1", is_error: true, result: LIMIT_REACHED },
].map((event) => `${JSON.stringify(event)}\n`).join("");

/** Each row is how claude ends with no reply: what it prints, or null when there is no claude, its exit code, what the chat's thread is told, and what else is set up. */
const NO_REPLY: [what: string, output: string | Error | null, code: number, says: string | (() => string), setUp?: (t: TestContext) => void][] = [
  ["fails before its session starts", new Error("Not logged in"), 1, "Claude gave no reply: the session ended with no answer: Not logged in"],
  [
    "fails on an account",
    new Error("Not logged in"),
    1,
    "Claude gave no reply: the session on ~/.hive/accounts/work ended with no answer: Not logged in\nIf that account is signed out, sign in to it with:\n  CLAUDE_CONFIG_DIR=~/.hive/accounts/work claude auth login",
    (t) => setAccount(t, "work\n", "work"),
  ],
  ["ends with an error for a reply", replies("API Error: Overloaded", { is_error: true }), 0, "Claude gave no reply: the session ended with no answer: API Error: Overloaded"],
  ["ends with a reply and an exit code of 1", replies("Half a reply"), 1, "Claude gave no reply: the session ended with no answer: Half a reply"],
  ["ends with no word of a reply", "{}\n", 0, "Claude gave no reply: the session ended with no answer: claude exited with 0"],
  ["ends with a blank reply", replies(" \n "), 0, "Claude gave no reply: the session ended with no answer: claude gave no reason"],
  ["stops at the weekly limit", limited, 1, () => `Claude gave no reply: the session stopped at the weekly limit, which resets ${clock(RESETS, new Date())}\nthe session ended with no answer: ${LIMIT_REACHED}`],
  ["isn't there", null, 0, "Claude gave no reply: claude isn't installed, or isn't on your PATH"],
];
for (const [what, output, code, says, setUp = () => {}] of NO_REPLY) {
  test(`when claude ${what}, the chat's thread says why there is no reply`, async (t) => {
    const { telegram } = fresh(t);
    setUp(t);
    if (output === null) setEnv(t, "PATH", [path.join(homedir(), "bin"), "/usr/bin", "/bin"].join(path.delimiter));
    else fakeClaude(t, [output], code);
    emptySpace(t, "acme");
    const notifier = await startNotifier(t, telegram);
    telegram.send(PAIRED, "/new What is it?");
    await answered(notifier);
    assert.deepEqual(messagesOf(telegram), [[PAIRED, FIRST_THREAD, typeof says === "string" ? says : says()]]);
    assert.equal(await notifier.stop(), 130);
  });
}

/** Each row is what the process of a chat can't go on from, how that is kept, and why claude isn't started. */
const NOT_STARTED: [what: string, keep: () => void, why: () => string][] = [
  ["space is gone", () => keepChat("What is it?", { space: spaceFolder("gone") }), () => `the space's folder ${spaceFolder("gone")} isn't there any more.`],
  ["account is gone", () => keepChat("What is it?", { account: path.join(homedir(), ".hive/accounts/gone") }), () => `the account's folder ${path.join(homedir(), ".hive/accounts/gone")} isn't there any more.`],
  ["message can't be read", () => (keepChat(null), mkdirSync(messageFile)), () => whyOf(() => readFileSync(messageFile, "utf8"))],
];
for (const [what, keep, why] of NOT_STARTED) {
  test(`a chat whose ${what} by the time that its process starts says in its thread that claude couldn't be started`, async (t) => {
    const { telegram } = fresh(t);
    const claude = fakeClaude(t, [replies(REPLY)]);
    emptySpace(t, "acme");
    noteNew(THREAD);
    keep();
    const reason = why(); // Before the message is taken away.
    const notifier = await startNotifier(t, telegram);
    telegram.send(PAIRED, "/new What is it?");
    await answered(notifier);
    assert.deepEqual(messagesOf(telegram), [[PAIRED, THREAD, `Claude couldn't be started: ${reason}`]]);
    assert.deepEqual(claude.calls(), []);
    assert.ok(!existsSync(messageFile), "it isn't tried again");
    assert.equal(await notifier.stop(), 130);
  });
}

const NOT_PAIRED = `The chat ${PAIRED} isn't paired any more, so hive sends it nothing.\n`;
const unpaired = () => rmSync(notifierFile("chat"));
const anotherPaired = () => writeFileSync(notifierFile("chat"), `${OTHER}\n`);

const NOT_GONE_ON = `Didn't go on with the chat in thread ${THREAD}: `;

/** Each row is what happens while the keychain keeps the notifier waiting for the token of a message, what the notifier's output then says of why no chat was started or gone on with, what is kept from before, and how the message is sent, when it is no /new. */
const WHILE_LOCKED: [what: string, meanwhile: (token: string) => void, says: string, keep?: () => void, send?: (telegram: FakeTelegram) => void][] = [
  ["the chat is unpaired", unpaired, `Started no chat: ${NOT_PAIRED}`],
  ["another chat is paired", anotherPaired, `Started no chat: ${NOT_PAIRED}`],
  ["the file of the paired chat becomes one that can't be read", () => (unpaired(), mkdirSync(notifierFile("chat"))), `Started no chat: ${notifierFile("chat")} can't be read: EISDIR: illegal operation on a directory, read\n`],
  ["the chat is unpaired and the token removed", (token) => (unpaired(), rmSync(token)), "Started no chat: HIVE_TELEGRAM_TOKEN isn't set, and hive found no token in the macOS keychain either, "],
  ["the chat is unpaired, with the thread there already", unpaired, `${NOT_GONE_ON}${NOT_PAIRED}`, () => (noteNew(THREAD), keepChat("What is it?"))],
  ["the chat is unpaired and the token removed, with the thread there already", (token) => (unpaired(), rmSync(token)), `${NOT_GONE_ON}${NOT_PAIRED}`, () => (noteNew(THREAD), keepChat("What is it?"))],
  ["the chat is unpaired, and the message is one in a chat's thread", unpaired, `${NOT_GONE_ON}${NOT_PAIRED}`, () => keepChat(null), saysMore],
];
for (const [what, meanwhile, says, keep = () => {}, send = sendsNew] of WHILE_LOCKED) {
  test(`when, while the notifier waits for the token for a message, ${what}, it opens no thread, starts no chat and sends nothing`, async (t) => {
    const { telegram, saved } = fresh(t);
    const { token, locked, asked, keyless } = inKeychain(t, telegram);
    const claude = fakeClaude(t, [replies(REPLY)]);
    emptySpace(t, "acme");
    const notifier = await startNotifier(t, keyless);
    writeFileSync(locked, "");
    keep(); // Only now, since the notifier goes on with a chat that waits as soon as it sees it.
    send(telegram);
    await until("the keychain is asked for the token", () => existsSync(asked));
    meanwhile(token);
    rmSync(locked);
    await taken({ telegram, saved });
    await until("the notifier says why", () => notifier.said().includes(`\n${says}`));
    assert.equal(await notifier.stop(), 130);
    assert.deepEqual(telegram.tried().map(({ method }) => method), ["getMe", "setMyCommands"]);
    assert.doesNotMatch(notifier.said(), new RegExp(STARTED.source, "m"));
    assert.deepEqual(claude.calls(), []);
  });
}

/** Each row is what Telegram answers when it is asked for the thread of a /new, whose chat was unpaired meanwhile, and what the notifier's output then says of why no chat was started. */
const WHILE_OPENING: [what: string, fails: Fails, why: string][] = [
  ["makes the thread", null, NOT_PAIRED],
  ["refuses the thread", "rejects", "Telegram couldn't do createForumTopic: Bad Request: chat not found. "],
];
for (const [what, fails, why] of WHILE_OPENING) {
  test(`when the chat is unpaired before Telegram ${what} of a /new, no chat is started and nothing is sent`, async (t) => {
    const { telegram, saved } = fresh(t);
    const claude = fakeClaude(t, [replies(REPLY)]);
    emptySpace(t, "acme");
    const notifier = await startNotifier(t, telegram);
    if (fails !== null) telegram.fail(fails, "createForumTopic");
    telegram.hold("createForumTopic");
    telegram.send(PAIRED, "/new What is it?");
    await until("Telegram is asked for the thread", () => telegram.tried().some(({ method }) => method === "createForumTopic"));
    unpaired();
    telegram.hold(null);
    await taken({ telegram, saved });
    assert.equal(await notifier.stop(), 130);
    assert.deepEqual(telegram.tried().map(({ method }) => method), ["getMe", "setMyCommands", "createForumTopic"]);
    assert.ok(notifier.said().includes(`\nStarted no chat: ${why}`), notifier.said());
    assert.ok(!notifier.said().includes("Started a chat"), notifier.said());
    assert.ok(!existsSync(notifierFile("chats")), "the message isn't kept");
    assert.deepEqual(claude.calls(), []);
  });
}

test("once the chat is unpaired while Claude works, typing is shown there no more", async (t) => {
  const { telegram } = fresh(t);
  const claude = workingClaude(t, [replies(REPLY)]);
  emptySpace(t, "acme");
  const notifier = await startNotifier(t, telegram);
  telegram.send(PAIRED, "/new What is it?");
  const pid = await started(notifier);
  await until("claude is at work", () => existsSync(claude.started));
  await until("typing is shown", () => typingIn(telegram.asked()).length > 0);
  unpaired();
  await wait(1000); // For one that was on its way.
  const shown = typingIn(telegram.asked()).length;
  await wait(5000); // It is shown every 4 seconds.
  assert.ok(isGoing(pid), "Claude still works");
  assert.equal(typingIn(telegram.asked()).length, shown);
  claude.finish();
  await until("the chat's process has ended", () => !isGoing(pid));
  assert.equal(await notifier.stop(), 130);
});

/** Each row is why a reply can't come any more: what happens while Claude answers, what happens once the reply couldn't be sent, if it is tried at all, and what the chat's process then prints last. */
const GIVEN_UP: [what: string, meanwhile: (telegram: FakeTelegram) => void, then: (() => void) | null, says: string][] = [
  ["the chat is unpaired while Claude answers", unpaired, null, NOT_PAIRED],
  ["another chat is paired while Claude answers", anotherPaired, null, NOT_PAIRED],
  ["the chat is unpaired while Telegram can't be reached", (telegram) => telegram.fail("throws", ...REPLIES), unpaired, NOT_PAIRED],
  ["Telegram refuses the reply", (telegram) => telegram.fail("rejects", ...REPLIES), null, "Telegram couldn't do sendMessage: Bad Request: chat not found\nThe rest of the reply isn't sent.\n"],
  ["Telegram no longer takes the bot's token", (telegram) => telegram.fail("refuses", ...REPLIES), null, "Make a new one with @BotFather, and save it in place of the old one.\nThe rest of the reply isn't sent.\n"],
];
for (const [what, meanwhile, then, says] of GIVEN_UP) {
  test(`when ${what}, the reply isn't sent, and the chat's process ends`, async (t) => {
    const { telegram } = fresh(t);
    const claude = workingClaude(t, [replies(REPLY)]);
    emptySpace(t, "acme");
    const notifier = await startNotifier(t, telegram);
    telegram.send(PAIRED, "/new What is it?");
    const pid = await started(notifier);
    await until("claude is at work", () => existsSync(claude.started));
    meanwhile(telegram);
    claude.finish();
    if (then !== null) {
      await until("the reply can't be sent", () => telegram.tried().some(({ failed }) => failed === true));
      then();
      telegram.fail(null);
    }
    await until("the chat's process has ended", () => !isGoing(pid));
    assert.deepEqual(messagesOf(telegram), []);
    const output = readFileSync(notifierFile("chats", `${PAIRED}-${FIRST_THREAD}`, "output"), "utf8");
    assert.ok(output.includes(says), output); // When the token is refused, a second process may have added to it by now, as notifier-talks.test.ts has it.
    assert.equal(await notifier.stop(), 130);
  });
}

/** Each row is a chat that its hive has nothing to do for as it starts, or can do nothing for, what happened before that, how the hive ends, and what more it has in its environment. */
const NOTHING_TO_DO: [what: string, before: (t: TestContext) => void, status: number, stderr: string, env?: NodeJS.ProcessEnv][] = [
  ["isn't paired any more", unpaired, 1, NOT_PAIRED],
  ["another one is paired in place of", anotherPaired, 1, NOT_PAIRED],
  ["another hive took the message of", () => rmSync(messageFile), 0, ""],
  ["another hive is answering", () => writeFileSync(chatFile(THREAD, "lock"), thisProcess()), 0, ""],
  [
    "the bot's token is gone for",
    () => {},
    1,
    "HIVE_TELEGRAM_TOKEN isn't set, and hive found no token in the macOS keychain either, in an item called hive-telegram. Make a bot with @BotFather in Telegram, then save its token in the keychain with this, which asks for it:\n  security add-generic-password -U -s hive-telegram -a \"$USER\" -w\n",
    { HIVE_TELEGRAM_TOKEN: "" },
  ],
  ["ps fails for", (t) => commands(t, { ps: 'echo "ps: it is broken" >&2\nexit 2' }), 1, "Couldn't note that this chat is being answered, since ps failed: ps: it is broken\n"],
];
for (const [what, before, status, stderr, env = {}] of NOTHING_TO_DO) {
  test(`the hive of a chat that ${what} as it starts asks Claude nothing, sends nothing, and leaves the message as it was`, async (t) => {
    const { telegram } = fresh(t);
    const claude = fakeClaude(t, [replies(REPLY)]);
    emptySpace(t, "acme");
    keepChat("What is it?");
    before(t);
    const waits = existsSync(messageFile);
    const ended = spawnSync(process.execPath, [CLI, "notifier", "chat", `${PAIRED}-${THREAD}`], { encoding: "utf8", env: { ...process.env, ...telegram.env, ...env } });
    assert.deepEqual([ended.status, ended.stderr], [status, stderr]);
    assert.deepEqual([claude.calls(), telegram.tried()], [[], []]);
    assert.equal(existsSync(messageFile), waits);
  });
}

/** Each row is what happens to the token in the keychain while Claude answers, and the one that the reply is sent with. */
const TOKENS: [what: string, change: (token: string) => void, sentWith: string][] = [
  ["with the token that the keychain has by then", (token) => writeFileSync(token, "987:new\n"), "987:new"],
  ["with the token from before when the keychain has none by then", (token) => rmSync(token), "987:old"],
];
for (const [what, change, sentWith] of TOKENS) {
  test(`a reply is sent ${what}`, async (t) => {
    const { telegram } = fresh(t);
    const { token, keyless } = inKeychain(t, telegram);
    const claude = workingClaude(t, [replies(REPLY)]);
    emptySpace(t, "acme");
    const notifier = await startNotifier(t, keyless);
    telegram.send(PAIRED, "/new What is it?");
    const pid = await started(notifier);
    await until("claude is at work", () => existsSync(claude.started));
    change(token);
    claude.finish();
    await until("the chat's process has ended", () => !isGoing(pid));
    assert.deepEqual(sentOf(telegram).map((asked) => [asked.token, textOf(asked)]), [[sentWith, REPLY]]);
    assert.equal(await notifier.stop(), 130);
  });
}

/** Each row is who sends a /new, the chat that they send it in, how a chat is paired, and what the notifier notes. */
const STRANGERS: [who: string, sender: number, chat: number, pairing: Pairing, says: string][] = [
  ["a chat that isn't paired", OTHER, OTHER, { chat: PAIRED, user: PAIRED }, `Ignored an update from chat ${OTHER}, which isn't paired.`],
  ["a member of the paired group who didn't pair it", MEMBER, GROUP, { chat: GROUP, user: PAIRED }, `Ignored an update from user ${MEMBER} in chat ${GROUP}, who didn't pair it.`],
];
for (const [who, sender, chat, pairing, says] of STRANGERS) {
  test(`a /new from ${who} gets no answer, no thread and no claude`, async (t) => {
    const { telegram, saved } = fresh(t, { pairing });
    const claude = fakeClaude(t, [replies(REPLY)]);
    emptySpace(t, "acme");
    const notifier = await startNotifier(t, telegram);
    telegram.send(chat, "/new What is it?", sender);
    await taken({ telegram, saved });
    assert.equal(await notifier.stop(), 130);
    assert.deepEqual(telegram.tried().map(({ method }) => method), pairing.chat === GROUP ? ["getMe"] : ["getMe", "setMyCommands"]);
    assert.ok(notifier.said().endsWith(`\n${says}\n`), notifier.said());
    assert.deepEqual(claude.calls(), []);
  });
}

/** What hive hides from a chat in each repo of its space, at any depth. */
const KEY_FILES = [".env", ".env.*", "*.pem", "*.key", "*.p12", ".npmrc", ".claude/settings.local.json"];

/** The settings of the session of a chat in a space whose folder is each of `space`, which are two when it is a link, the link first, and whose repos have their main folders in `mains`. `gitDirs` has the git folders of those that aren't called .git, by the repo's main folder. */
const settingsFor = (space: string[], mains: string[], gitDirs: Record<string, string> = {}) => ({
  permissions: {
    deny: [
      ...SECRETS,
      ...space.flatMap((folder) => [`Edit(/${folder}/**)`, ...KEY_FILES.map((file) => `Read(/${folder}/**/${file})`)]),
      ...mains.flatMap((folder) => [
        ...[...KEY_FILES, ".git/**", ".git"].map((file) => `Edit(/${folder}/**/${file})`),
        ...(gitDirs[folder] === undefined ? [] : [`Edit(/${gitDirs[folder]}/**)`]),
        ...KEY_FILES.map((file) => `Read(/${folder}/**/${file})`),
      ]),
    ],
    additionalDirectories: mains,
  },
  sandbox: {
    enabled: true,
    failIfUnavailable: true,
    autoAllowBashIfSandboxed: false,
    allowUnsandboxedCommands: true,
    excludedCommands: [],
    filesystem: { denyRead: [...hidden({}), ...mains.flatMap((folder) => KEY_FILES.map((file) => `${folder}/**/${file}`))], allowRead: space, denyWrite: [...space, ...mains] },
  },
  hooks: {
    PreToolUse: [
      {
        matcher: "Bash|Monitor|Edit|Write",
        hooks: [
          {
            type: "command",
            command: [process.execPath, path.join(import.meta.dirname, "../../src/agent/chat-guard.ts"), ...space.map((folder) => `--space=${folder}`), ...mains.map((folder) => `--repo=${folder}`)].map((arg) => `'${arg}'`).join(" "),
            onFailure: "block",
          },
        ],
      },
    ],
  },
});

const ON_A_PHONE =
  "This chat is in Telegram, and the user reads it on a phone, so keep your replies short. Your Markdown is shown there, with its headings, lists, tables and code blocks, but no images and no HTML. You can read files and run commands that only read. A change to a repo goes through a card, so propose one. Only once the user has said yes to a change in the checkout, by the rules above, make it with Edit or Write, in the repo's main folder and by its full path there. The user then gets the whole change with the buttons Approve and Deny, and it is made only once they have tapped Approve. That tap comes after their typed yes, and doesn't replace it. Make one change at a time. When the user taps Deny, don't make it in another form, and ask what they want instead. A command that needs more, such as `hive run`, `hive answer` or a call to Linear, has to leave the sandbox: run it with Bash and `dangerouslyDisableSandbox` set to true. The user then gets the whole command with the buttons Approve and Deny, and it runs only once they have tapped Approve. Right before each such command, say in a line or two what it does and why, such as which card it starts and what that asks for. That tap is the yes that the rules above ask for, so don't ask for a typed one too. Run one such command at a time, and write it plainly. When the user taps Deny, don't run it in another form, and ask what they want instead. A few commands that only look at cards and pull requests have to leave the sandbox too, so set `dangerouslyDisableSandbox` for them as well, but they run with no tap and need no word before them: `hive log`, `hive log --repo <name>`, `hive watching`, `hive factories`, `hive factories --json`, `git fetch origin`, `gh pr view` and `gh pr checks`. The last two can have the number of a pull request or a branch, and flags such as `--comments` for `gh pr view`, and `--json` and `--jq` for both. Run each as the whole command, on its own or as `cd \"<main folder>\" && <command>`, with the main folder of a repo of the space. In the worktree of a card, run it only as `cd \"<worktree>\" && hive log > /dev/null && <command>`, with one of `gh pr view` and `gh pr checks` as above, `git branch --show-current`, `git rev-parse --path-format=absolute --git-path hive-run.json`, the same with `hive-pull.json`, and `git rev-parse --path-format=absolute --git-common-dir`. `git worktree list` in a repo's main folder gives its worktrees. Write each folder out in full, just as this prompt or git gives it. In any other form, such as with a pipe, a redirection, a variable or another command beside it, the user is asked. For Linear, call https://api.linear.app/graphql with curl in such a command, which reads the key itself and gives it to curl on stdin, since any program can read a command's arguments, as in `printf 'Authorization: %s\\n' \"$(security find-generic-password -s hive-linear -w)\" | curl -sS -H @- -H 'Content-Type: application/json' --data '{\"query\":\"{ viewer { name } }\"}' https://api.linear.app/graphql`. Never print the key. A command that has to do with the bot's token or its pairing, or that runs `hive notifier`, is refused, and the user isn't asked.";

/** Each row is the account that agents run on, or null in API mode, how the space gets its repos, which gives their main folders, their git folders as settingsFor takes them, and what a chat in Herdr is told of them, and the tokens of the user's own that claude still has. */
const SESSIONS: [what: string, account: string | null, repos: (t: TestContext) => { mains: string[]; gitDirs?: Record<string, string>; about: Parameters<typeof aboutSpace>[0] }, tokens: string[]][] = [
  [
    "one repo, on an account",
    "work",
    (t) => {
      const { checkout } = clonedRepo(t, { space: false });
      return { mains: [checkout], about: { space: inSpace(t, checkout), repo: checkout } };
    },
    [],
  ],
  [
    "several repos, one with two links, one that git can't open and one that is gone, and a link to a folder that is no repo, in API mode",
    null,
    (t) => {
      const { checkout } = clonedRepo(t, { space: false });
      const broken = clonedRepo(t, { space: false }).checkout;
      const space = inSpace(t, checkout);
      const [api] = linkSecondRepo(t, space, checkout) as [string];
      writeFileSync(path.join(broken, ".git/config"), "[broken");
      const notes = path.join(path.dirname(broken), "notes"); // It goes with the repo.
      mkdirSync(notes);
      for (const [name, main] of [["again", checkout], ["broken", broken], ["gone", path.join(broken, "gone")], ["notes", notes]] as const) symlinkSync(main, path.join(space, "repos", name));
      return { mains: [checkout, api, broken], about: { space, repos: [{ name: "again", folder: checkout }, { name: "api", folder: api }] } };
    },
    ["CLAUDE_CODE_OAUTH_TOKEN", "ANTHROPIC_AUTH_TOKEN"],
  ],
  [
    "one repo, whose git folder isn't called .git",
    "work",
    (t) => {
      const { checkout } = clonedRepo(t, { space: false });
      const gitDir = path.join(path.dirname(checkout), "kept"); // As git init --separate-git-dir makes it.
      renameSync(path.join(checkout, ".git"), gitDir);
      writeFileSync(path.join(checkout, ".git"), `gitdir: ${gitDir}\n`);
      return { mains: [checkout], gitDirs: { [checkout]: gitDir }, about: { space: inSpace(t, checkout), repo: checkout } };
    },
    [],
  ],
  [
    "one repo, whose folder is a link to somewhere else",
    "work",
    (t) => {
      const { origin, checkout } = clonedRepo(t, { space: false });
      const space = inSpace(t, checkout);
      const elsewhere = path.join(path.dirname(origin), "space"); // It goes with the repo.
      renameSync(space, elsewhere);
      symlinkSync(elsewhere, space);
      return { mains: [checkout], about: { space, repo: checkout } };
    },
    [],
  ],
];
for (const [what, account, repos, tokens] of SESSIONS) {
  test(`the claude of a chat in a space with ${what}, can read the repos there but for their keys, change nothing by itself and reach no host, and is billed to no API key`, async (t) => {
    const { telegram } = fresh(t);
    const accounts = setAccount(t, account, ...(account === null ? [] : [account]));
    setBilling(t, account === null ? "api\n" : null);
    for (const name of ["LINEAR_API_KEY", "ANTHROPIC_API_KEY", "CLAUDE_CODE_RETRY_WATCHDOG", "CLAUDE_CODE_OAUTH_TOKEN", "ANTHROPIC_AUTH_TOKEN", "HIVE_SECRET_MADE_UP"]) setEnv(t, name, "1");
    const claude = fakeClaude(t, [replies(REPLY)]);
    const { mains, gitDirs, about } = repos(t);
    const notifier = await startNotifier(t, telegram);
    telegram.send(PAIRED, "/new What is it?");
    await answered(notifier);
    assert.equal(await notifier.stop(), 130);
    const [call, ...more] = claude.calls();
    assert.equal(more.length, 0);
    const { args, message, cwd, at: _, ...marks } = call!;
    const space = realpathSync(about.space!);
    assert.deepEqual([message, cwd], ["What is it?", space]);
    const prompt = [readFileSync(path.join(import.meta.dirname, "../../src/agent/chat-prompt.md"), "utf8").trim(), aboutSpace(about), ON_A_PHONE].join("\n\n");
    assert.deepEqual(args.filter((arg) => !arg.startsWith("--settings=")), [
      "--print",
      "--output-format=stream-json",
      "--verbose",
      "--include-partial-messages",
      `--append-system-prompt=${prompt}`,
      "--setting-sources=",
      "--strict-mcp-config",
      "--permission-prompts=none",
      "--permission-mode=manual",
      "--disallowedTools=NotebookEdit,ScheduleWakeup,Grep,Glob,Agent,Workflow,Skill,WebSearch,WebFetch",
    ]);
    assert.deepEqual(settingsIn(args), settingsFor([...new Set([about.space!, space])], mains, gitDirs));
    assert.deepEqual(marks, {
      hadKey: false,
      billedTo: null,
      configDir: account === null ? null : path.join(accounts, account),
      ownConfigDir: null,
      tokens,
      watchdog: null,
      scrub: null,
      effortLevel: null,
      chat: "1",
      askedBy: null,
      hadBotToken: false,
      secrets: [],
    });
  });
}

test("while Claude answers, an event is sent, a press of its button is answered and /brief is answered, all in the main thread", async (t) => {
  const { telegram } = fresh(t);
  const claude = workingClaude(t, [replies(REPLY)], "/acme"); // The brief asks claude how much of an account is used, which is to answer at once.
  emptySpace(t, "acme");
  const { folder } = makeWorktree(clonedRepo(t).checkout, "A card");
  saveRun({ ...newRun("A card", folder), factory: FACTORY, handoffs: QUESTION });
  const notifier = await startNotifier(t, telegram);
  telegram.send(PAIRED, "/new acme What is it?");
  const pid = await started(notifier);
  await until("claude is at work", () => existsSync(claude.started));

  noteEvent("needs-human", () => ({ repo: "/repo", card: "a-card", title: "A card", worktree: folder, summary: "plan asks you: Two?", recommends: true }));
  await until("the event is sent", () => sentOf(telegram).length === 1);
  await kept(1);
  const yes = buttonsOf(sentOf(telegram)[0]!).find(({ text }) => text === "Yes")!;
  saveRun({ ...readRun(folder)!, handoffs: [{ ...QUESTION[0]!, needsHuman: false, text: "No." }] }); // So that the press runs nothing, and says so.
  telegram.press(PAIRED, 1, yes.callback_data!);
  await until("the message of the event is edited", () => telegram.asked().some(({ method }) => method === "editMessageText"));
  telegram.send(PAIRED, "/brief");
  await until("the brief is sent", () => sentOf(telegram).length === 2);

  assert.ok(isGoing(pid), "Claude still answers");
  const [event, brief] = sentOf(telegram).map(textOf) as [string, string];
  assert.equal(event, "a-card: A card\nplan asks you: Two?");
  assert.match(brief, /^Agents: /);
  const edit = telegram.asked().find(({ method }) => method === "editMessageText")!;
  assert.deepEqual([edit.body.chat_id, edit.body.message_id], [PAIRED, 1]);
  assert.match(textOf(edit), /\n\nNot sent: this was already answered\./);
  assert.equal(telegram.asked().filter(({ method }) => method === "answerCallbackQuery").length, 1);
  for (const { method, body } of telegram.asked()) assert.equal(body.message_thread_id, method === "sendChatAction" ? FIRST_THREAD : undefined, method);

  claude.finish();
  await until("the chat's process has ended", () => !isGoing(pid));
  assert.deepEqual(messagesOf(telegram).at(-1), [PAIRED, FIRST_THREAD, REPLY]);
  assert.equal(await notifier.stop(), 130);
});

const WHERE_TO_END = /^Send \/end in the thread of the chat that it is to end\.$/;
const OF_NO_CARD = /^a-card: A card\n\nNot sent: this message is of no card\.$/;

/** Each row is a message or a press while a chat is kept in THREAD, and what the bot is asked for then, but for the answer to the press: the method, the thread, which is undefined for the main one, and the text. */
const IN_THREADS: [what: string, send: (telegram: FakeTelegram) => void, asks: [method: string, thread: number | undefined, text: RegExp][], pairing?: Pairing][] = [
  ["/brief in a thread that is no chat's is answered in the main thread", (telegram) => telegram.sendIn(PAIRED, THREAD + 1, "/brief"), [["sendMessage", undefined, /^Agents: /]]],
  ["/brief in a chat's thread is answered in the main thread", (telegram) => telegram.sendIn(PAIRED, THREAD, "/brief"), [["sendMessage", undefined, /^Agents: /]]],
  ["/brief as a reply in a chat's thread is answered in the main thread", (telegram) => telegram.sendIn(PAIRED, THREAD, "/brief", 1), [["sendMessage", undefined, /^Agents: /]]],
  ["a reply to a card's message that starts with /new acts on the card, and starts no chat", (telegram) => telegram.reply(PAIRED, CARDS, "/new or /start, both do"), [["editMessageText", undefined, OF_NO_CARD]]],
  ["a reply to a card's message in a thread that is no chat's acts on the card", (telegram) => telegram.sendIn(PAIRED, THREAD + 1, "yes", CARDS), [["editMessageText", undefined, OF_NO_CARD]]],
  ["any other text in a thread that is no chat's is passed over", (telegram) => telegram.sendIn(PAIRED, THREAD + 1, "And why?"), []],
  ["/end in the main thread is told where to send it", (telegram) => telegram.send(PAIRED, "/end"), [["sendMessage", undefined, WHERE_TO_END]]],
  ["/end in a thread that is no chat's is told in the main thread where to send it", (telegram) => telegram.sendIn(PAIRED, THREAD + 1, "/end@hive_test_bot"), [["sendMessage", undefined, WHERE_TO_END]]],
  ["/end as a reply to a card's message is told where to send it, and doesn't act on the card", (telegram) => telegram.reply(PAIRED, CARDS, "/end"), [["sendMessage", undefined, WHERE_TO_END]]],
  ["a reply to the question which space a /new is for is passed over", (telegram) => (keepSent(PAIRED, { question: ASKED }), telegram.reply(PAIRED, CARDS, "beta")), []],
  ["a press under that question of a button that it doesn't have is passed over", (telegram) => (keepSent(PAIRED, { question: ASKED }), [..."yarsmgxhd", "c0", "p2"].forEach((button) => telegram.press(PAIRED, CARDS, `1:${button}`))), []],
  ["a message with no text in a chat's thread is passed over", (telegram) => telegram.sendIn(PAIRED, THREAD, null), []],
  ["a reply to a card's message in a group with no threads acts on the card", (telegram) => telegram.reply(GROUP, CARDS, "yes", PAIRED), [["editMessageText", undefined, OF_NO_CARD]], { chat: GROUP, user: PAIRED }],
];
for (const [what, send, asks, pairing] of IN_THREADS) {
  test(what, async (t) => {
    const { telegram, saved } = fresh(t, pairing === undefined ? {} : { pairing });
    const claude = fakeClaude(t, [replies(REPLY)]);
    keepChat(null);
    keepSent(pairing?.chat ?? PAIRED);
    const notifier = await startNotifier(t, telegram);
    send(telegram);
    await taken({ telegram, saved });
    assert.equal(await notifier.stop(), 130);
    const asked = telegram.asked().filter(({ method }) => method !== "getMe" && method !== "setMyCommands" && method !== "answerCallbackQuery");
    assert.deepEqual(asked.map(({ method, body }) => [method, body.message_thread_id]), asks.map(([method, thread]) => [method, thread]));
    for (const [i, [, , text]] of asks.entries()) assert.match(textOf(asked[i]!), text);
    assert.ok(!notifier.said().includes("And why?"), notifier.said());
    assert.deepEqual(claude.calls().filter(({ message }) => message.includes("And why?")), []);
  });
}
