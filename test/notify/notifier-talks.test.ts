// A chat with Claude that goes on in its thread: its next messages, in turn and
// after a restart, a reply that was cut off, and /end. notifier-chats.test.ts has
// how a /new opens one.
// Starts hive: notifier
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import type { TestContext } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { isGoing, test, until } from "../dispatching.ts";
import { commands, setAccount } from "../fake-claude.ts";
import { FIRST_THREAD } from "../fake-telegram.ts";
import type { FakeTelegram } from "../fake-telegram.ts";
import { remember } from "../leftovers.ts";
import { FIRST_UPDATE, PAIRED, chatFile, emptySpace, fresh, keepChatIn, messagesOf, notifierFile, spaceFolder, startNotifier, taken } from "./notifier-shared.ts";

const CUT_OFF = "This reply was cut off. The next message goes on from there.";
const GONE = "Claude Code no longer has this chat. Start another with /new <message>.";
const ENDED = "This chat has ended.";
const OVER = "This chat has ended. Start another with /new <message>.";

/** One call of the stand-in for claude. */
interface Call {
  pid: number;
  message: string;
  /** The session that it was to go on with, or null for a new one. */
  resumed: string | null;
  /** The folder of the account that it was on, or null for none. */
  account: string | null;
  cwd: string;
  /** Which of the calls before it still went on as it began, by their processes. */
  beside: number[];
}

interface Talking {
  calls: () => Call[];
  /** The messages of the calls that ended by themselves, in that order. */
  ended: () => string[];
  /** Has each call with one of these messages end once it is there, with `Re: <message>` as its reply. With none, each call. */
  letGo: (...messages: string[]) => void;
  /** Has each call from now on say its session only as it ends, or at once again. */
  mute: (isMute: boolean) => void;
  /** Has claude no longer have any session. */
  forget: () => void;
}

/** Puts a claude first on the PATH that says its session at once, which is the one that it goes on with or else s1, s2 and so on, and is then at work until the test lets its message go. */
function talkingClaude(t: TestContext): Talking {
  const folder = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-talking-")));
  t.after(() => rmSync(folder, { recursive: true }));
  const [script, log, go, mute, forgot] = ["claude.cjs", "log.jsonl", "go", "mute", "forgot"].map((name) => path.join(folder, name)) as [string, string, string, string, string];
  writeFileSync(
    script,
    `const fs = require("node:fs");
const [folder, log, go, mute, forgot] = ${JSON.stringify([folder, log, go, mute, forgot])};
const message = fs.readFileSync(0, "utf8");
const resumed = process.argv.find((arg) => arg.startsWith("--resume="))?.slice("--resume=".length) ?? null;
if (resumed !== null && fs.existsSync(forgot)) {
  console.error("No conversation found with session ID: " + resumed);
  process.exit(1);
}
const before = fs.existsSync(log) ? fs.readFileSync(log, "utf8").trim().split("\\n").map((line) => JSON.parse(line)).filter(({ ended }) => ended !== true) : [];
const isGoing = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const call = { pid: process.pid, message, resumed, account: process.env.CLAUDE_CONFIG_DIR ?? null, cwd: process.cwd(), beside: before.map(({ pid }) => pid).filter(isGoing) };
const session = resumed ?? "s" + (before.filter((one) => one.resumed === null).length + 1);
const isMute = fs.existsSync(mute);
const print = (event) => fs.writeSync(1, JSON.stringify({ session_id: session, ...event }) + "\\n");
fs.appendFileSync(log, JSON.stringify(call) + "\\n");
if (!isMute) print({ type: "system", subtype: "init" });
const may = () => fs.existsSync(go) || fs.existsSync(go + "-" + encodeURIComponent(message));
while (fs.existsSync(folder) && !may()) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
if (!fs.existsSync(folder)) process.exit(1);
fs.appendFileSync(log, JSON.stringify({ ...call, ended: true }) + "\\n");
print({ type: "result", is_error: false, result: "Re: " + message });
`,
  );
  commands(t, { claude: `exec "${process.execPath}" "${script}" "$@"` });
  const logged = () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").map((line) => JSON.parse(line) as Call & { ended?: true }) : []);
  return {
    calls: () => logged().filter(({ ended }) => ended !== true),
    ended: () => logged().filter(({ ended }) => ended === true).map(({ message }) => message),
    letGo: (...messages) => (messages.length === 0 ? [go] : messages.map((message) => `${go}-${encodeURIComponent(message)}`)).forEach((file) => writeFileSync(file, "")),
    mute: (isMute) => (isMute ? writeFileSync(mute, "") : rmSync(mute)),
    forget: () => writeFileSync(forgot, ""),
  };
}

/** The process that has the turn in the chat in `thread`. */
const hiveOf = (thread = FIRST_THREAD) => parseInt(readFileSync(chatFile(thread, "lock"), "utf8"));

/** Waits until the chat in `thread` has answered the message of `update`, and nothing waits there, and its process has let go of it. */
async function settled(update: number, thread = FIRST_THREAD): Promise<void> {
  await until(`the chat in thread ${thread} has answered update ${update}`, () => {
    if (!existsSync(chatFile(thread, "turn")) || existsSync(chatFile(thread, "lock"))) return false;
    const turn = JSON.parse(readFileSync(chatFile(thread, "turn"), "utf8")) as { update: number; ended: boolean };
    return turn.update === update && turn.ended && readdirSync(chatFile(thread, "waiting")).length === 0;
  });
}

/** Waits until claude has the message of `update`, by its call number `nth`, and hive knows its session, so that the message waits no more. */
async function atWork(claude: Talking, nth: number, update: number, thread = FIRST_THREAD): Promise<void> {
  await until(`claude is at work on update ${update}`, () => claude.calls().length >= nth && !existsSync(chatFile(thread, "waiting", String(update))));
}

/** Kills the processes at once, as nothing lets them do a last thing, and waits until they have ended. */
async function kill(...pids: number[]): Promise<void> {
  remember(...pids);
  for (const pid of pids) process.kill(pid, "SIGKILL");
  await until("they have ended", () => !pids.some(isGoing));
}

/** What the bot said in the chat's thread. */
const saidIn = (telegram: FakeTelegram, thread = FIRST_THREAD) => messagesOf(telegram).filter(([, one]) => one === thread).map(([, , text]) => text);

const renamed = (telegram: FakeTelegram) => telegram.tried().filter(({ method }) => method === "editForumTopic").map(({ body }) => body);

/** Starts a chat in the space acme, whose first message is `first`, and waits until it is answered. What it gives has a notifier that `restart` starts again, on the updates from `offset` on when that is given. */
async function chatting(t: TestContext, first = "What is it?") {
  const { telegram, saved } = fresh(t);
  const claude = talkingClaude(t);
  emptySpace(t, "acme");
  claude.letGo(first);
  const at = {
    telegram,
    claude,
    notifier: await startNotifier(t, telegram),
    taken: () => taken({ telegram, saved }),
    stop: async () => assert.equal(await at.notifier.stop(), 130),
    start: async (offset?: number) => {
      if (offset !== undefined) writeFileSync(notifierFile("offset"), `${offset}\n`); // As when it was killed before it saved how far it had read.
      at.notifier = await startNotifier(t, telegram);
    },
  };
  telegram.send(PAIRED, `/new ${first}`);
  await until("the first message is answered", () => saidIn(telegram).includes(`Re: ${first}`) && !existsSync(chatFile(FIRST_THREAD, "lock")));
  return at;
}

/** Each row is how a message is sent in the thread: the message that it replies to, or none. */
const MESSAGES: [what: string, to?: number][] = [["a message"], ["a reply", 1]];
for (const [what, to] of MESSAGES) {
  test(`${what} in a chat's thread is answered there by the same session, on the account that the chat started on, also after the notifier has started again`, async (t) => {
    const accounts = setAccount(t, "work\n", "work", "other");
    const { telegram, claude, ...at } = await chatting(t);
    await at.stop();
    setAccount(t, "other\n");
    const notifier = await startNotifier(t, telegram);
    claude.letGo("And why?");
    telegram.sendIn(PAIRED, FIRST_THREAD, "And why?", to);
    await settled(FIRST_UPDATE + 1);
    const both = { account: path.join(accounts, "work"), cwd: realpathSync(spaceFolder("acme")) };
    assert.deepEqual(claude.calls().map(({ message, resumed, account, cwd }) => ({ message, resumed, account, cwd })), [{ message: "What is it?", resumed: null, ...both }, { message: "And why?", resumed: "s1", ...both }]);
    assert.deepEqual(messagesOf(telegram), [[PAIRED, FIRST_THREAD, "Re: What is it?"], [PAIRED, FIRST_THREAD, "Re: And why?"]]);
    assert.equal(await notifier.stop(), 130);
    assert.match(notifier.said(), new RegExp(`\\nWent on with the chat in thread ${FIRST_THREAD}, as process \\d+\\.\\n`));
    assert.ok(!notifier.said().includes("And why?"), notifier.said());
  });
}

test("two chats are answered at the same time, each by its own session and in its own thread", async (t) => {
  const { telegram, claude, ...at } = await chatting(t);
  const second = FIRST_THREAD + 1;
  claude.letGo("Who are you?");
  telegram.send(PAIRED, "/new Who are you?");
  await settled(FIRST_UPDATE + 1, second);
  telegram.sendIn(PAIRED, FIRST_THREAD, "And why?");
  await atWork(claude, 3, FIRST_UPDATE + 2);
  telegram.sendIn(PAIRED, second, "And where?");
  await atWork(claude, 4, FIRST_UPDATE + 3, second);
  const [, , why, where] = claude.calls();
  assert.deepEqual([[why!.message, why!.resumed], [where!.message, where!.resumed]], [["And why?", "s1"], ["And where?", "s2"]]);
  assert.deepEqual(where!.beside, [why!.pid], "both are at work");
  claude.letGo("And where?");
  await settled(FIRST_UPDATE + 3, second);
  assert.ok(isGoing(why!.pid), "the first is still at work");
  claude.letGo("And why?");
  await settled(FIRST_UPDATE + 2);
  assert.deepEqual(messagesOf(telegram), [
    [PAIRED, FIRST_THREAD, "Re: What is it?"],
    [PAIRED, second, "Re: Who are you?"],
    [PAIRED, second, "Re: And where?"],
    [PAIRED, FIRST_THREAD, "Re: And why?"],
  ]);
  await at.stop();
});

test("messages that come while a reply is being written are each answered once after it, one after the other, in the order that they were sent", async (t) => {
  const { telegram, claude, ...at } = await chatting(t);
  const messages = ["Tell me more.", "And why?", "Since when?", "By whom?"];
  telegram.sendIn(PAIRED, FIRST_THREAD, messages[0]!);
  await atWork(claude, 2, FIRST_UPDATE + 1);
  for (const message of messages.slice(1)) telegram.sendIn(PAIRED, FIRST_THREAD, message);
  await at.taken();
  assert.equal(claude.calls().length, 2);
  assert.deepEqual(readdirSync(chatFile(FIRST_THREAD, "waiting")).sort(), ["102", "103", "104"]);
  claude.letGo();
  await settled(FIRST_UPDATE + 4);
  assert.deepEqual(claude.calls().slice(1).map(({ message, resumed, beside }) => ({ message, resumed, beside })), messages.map((message) => ({ message, resumed: "s1", beside: [] })));
  assert.deepEqual(saidIn(telegram), ["What is it?", ...messages].map((message) => `Re: ${message}`));
  await at.stop();
});

test("messages are answered in the order that they were sent also when Telegram has begun to number its updates from lower on", async (t) => {
  const { telegram } = fresh(t);
  const claude = talkingClaude(t);
  claude.letGo();
  emptySpace(t, "acme");
  keepChatIn(FIRST_THREAD, { 900: "And why?", 20: "Since when?" }, { session: "s1" });
  utimesSync(chatFile(FIRST_THREAD, "waiting", "900"), new Date(2026, 0, 1), new Date(2026, 0, 1));
  const notifier = await startNotifier(t, telegram);
  await settled(20);
  assert.deepEqual(saidIn(telegram), ["Re: And why?", "Re: Since when?"]);
  assert.equal(await notifier.stop(), 130);
});

/** Each row is how far a message has come when the notifier, which was killed, reads it again. */
const TWICE: [what: string, reach: (claude: Talking) => Promise<void>][] = [
  ["still waits", (claude) => atWork(claude, 2, FIRST_UPDATE + 1)],
  ["is being answered", async (claude) => (claude.letGo("And why?"), await atWork(claude, 3, FIRST_UPDATE + 2))],
  ["was answered", async (claude) => (claude.letGo(), await settled(FIRST_UPDATE + 2))],
];
for (const [what, reach] of TWICE) {
  test(`a message that ${what} when the notifier reads it again is answered once`, async (t) => {
    const { telegram, claude, ...at } = await chatting(t);
    telegram.sendIn(PAIRED, FIRST_THREAD, "And why?");
    await atWork(claude, 2, FIRST_UPDATE + 1);
    telegram.sendIn(PAIRED, FIRST_THREAD, "Since when?");
    await at.taken();
    await reach(claude);
    await at.stop();
    await at.start(FIRST_UPDATE + 2);
    await at.taken();
    claude.letGo();
    await settled(FIRST_UPDATE + 2);
    claude.letGo("The last one.");
    telegram.sendIn(PAIRED, FIRST_THREAD, "The last one."); // So that one that was asked again would show by now.
    await settled(FIRST_UPDATE + 3);
    const messages = ["What is it?", "And why?", "Since when?", "The last one."];
    assert.deepEqual(claude.calls().map(({ message }) => message), messages);
    assert.deepEqual(saidIn(telegram), messages.map((message) => `Re: ${message}`));
    await at.stop();
  });
}

/** What a reply is cut off in: the chat's process, and its claude, which is at work on the second message. */
interface Cut {
  telegram: FakeTelegram;
  claude: Talking;
  hive: number;
  agent: number;
  stop: () => Promise<void>;
  start: () => Promise<void>;
}

/** The computer is started again: nothing runs any more, and then the notifier does. */
async function restart({ hive, agent, stop, start }: Cut): Promise<void> {
  await stop();
  await kill(hive, agent);
  await start();
}

/** Each row is how a reply is cut off, and whether no other message waits then. */
const CUTS: [what: string, cut: (at: Cut) => Promise<void>, isAlone?: true][] = [
  ["the computer is started again", restart],
  ["the computer is started again, with no message that waits", restart, true],
  ["the chat's process and its claude are killed", ({ hive, agent }) => kill(hive, agent)],
  ["the chat's process is killed, which leaves its claude at work", ({ hive }) => kill(hive)],
  ["its claude is killed", ({ agent }) => kill(agent)],
  [
    "the chat's process is killed while Telegram can't be reached for the reply",
    async ({ telegram, claude, hive }) => {
      telegram.fail("throws", "sendMessage");
      claude.letGo("And why?");
      await until("the reply can't be sent", () => telegram.tried().some(({ failed }) => failed === true));
      await kill(hive);
      telegram.fail(null);
    },
  ],
  [
    "the power is cut, which leaves nothing in the file of the turn",
    async ({ hive, agent, stop, start }) => {
      await stop();
      await kill(hive, agent);
      writeFileSync(chatFile(FIRST_THREAD, "turn"), "");
      await start();
    },
  ],
];
for (const [what, cut, isAlone = false] of CUTS) {
  test(`when ${what}, the thread says once that the reply was cut off, and the same session answers the next message`, async (t) => {
    const at = await chatting(t);
    const { telegram, claude } = at;
    telegram.sendIn(PAIRED, FIRST_THREAD, "And why?");
    await atWork(claude, 2, FIRST_UPDATE + 1);
    claude.letGo("Since when?", "The last one.");
    if (!isAlone) telegram.sendIn(PAIRED, FIRST_THREAD, "Since when?");
    await at.taken();
    await cut({ ...at, hive: hiveOf(), agent: claude.calls()[1]!.pid });
    await until("the thread is told", () => saidIn(telegram).includes(CUT_OFF));
    if (isAlone) telegram.sendIn(PAIRED, FIRST_THREAD, "Since when?");
    await settled(FIRST_UPDATE + 2);
    await at.stop();
    await at.start();
    telegram.sendIn(PAIRED, FIRST_THREAD, "The last one.");
    await settled(FIRST_UPDATE + 3);
    assert.deepEqual(saidIn(telegram), ["Re: What is it?", CUT_OFF, "Re: Since when?", "Re: The last one."]);
    assert.deepEqual(
      claude.calls().map(({ message, resumed, beside }) => [message, resumed, beside]),
      [["What is it?", null, []], ["And why?", "s1", []], ["Since when?", "s1", []], ["The last one.", "s1", []]],
    );
    await at.stop();
  });
}

test("a message whose reply was cut off before Claude Code had said its session is answered after all, and nothing is told of it", async (t) => {
  const { telegram, claude, ...at } = await chatting(t);
  claude.mute(true);
  telegram.sendIn(PAIRED, FIRST_THREAD, "And why?");
  await until("claude has the message", () => claude.calls().length === 2);
  await kill(hiveOf(), claude.calls()[1]!.pid);
  claude.mute(false);
  claude.letGo("And why?");
  await settled(FIRST_UPDATE + 1);
  assert.deepEqual(saidIn(telegram), ["Re: What is it?", "Re: And why?"]);
  assert.deepEqual(claude.calls().map(({ message, resumed }) => [message, resumed]), [["What is it?", null], ["And why?", "s1"], ["And why?", "s1"]]);
  await at.stop();
});

test("a chat whose session Claude Code has cleared away says so to each message, and starts no other session", async (t) => {
  const { telegram, claude, ...at } = await chatting(t);
  claude.forget();
  telegram.sendIn(PAIRED, FIRST_THREAD, "And why?");
  await settled(FIRST_UPDATE + 1);
  telegram.sendIn(PAIRED, FIRST_THREAD, "Are you there?");
  await settled(FIRST_UPDATE + 2);
  assert.deepEqual(saidIn(telegram), ["Re: What is it?", GONE, GONE]);
  assert.deepEqual(claude.calls().map(({ message }) => message), ["What is it?"]);
  await at.stop();
});

test("a reply that Telegram refuses is given up on, and the message after it is answered", async (t) => {
  const { telegram, claude, ...at } = await chatting(t);
  telegram.sendIn(PAIRED, FIRST_THREAD, "And why?");
  await atWork(claude, 2, FIRST_UPDATE + 1);
  telegram.sendIn(PAIRED, FIRST_THREAD, "Since when?");
  await at.taken();
  telegram.fail("rejects", "sendMessage");
  claude.letGo("And why?");
  await atWork(claude, 3, FIRST_UPDATE + 2);
  telegram.fail(null);
  claude.letGo("Since when?");
  await settled(FIRST_UPDATE + 2);
  assert.deepEqual(saidIn(telegram), ["Re: What is it?", "Re: Since when?"]);
  assert.match(readFileSync(chatFile(FIRST_THREAD, "output"), "utf8"), /^Telegram couldn't do sendMessage: .+\nThe rest of the reply isn't sent\.\n$/);
  await at.stop();
});

test("a reply that couldn't be sent since the chat was unpaired is told of as cut off once it is paired again", async (t) => {
  const { telegram, claude, ...at } = await chatting(t);
  telegram.sendIn(PAIRED, FIRST_THREAD, "And why?");
  await atWork(claude, 2, FIRST_UPDATE + 1);
  const hive = hiveOf();
  rmSync(notifierFile("chat"));
  claude.letGo();
  await until("the chat's process has ended", () => !isGoing(hive));
  await wait(5000); // The notifier looks at the chats every 2 seconds.
  assert.deepEqual(saidIn(telegram), ["Re: What is it?"]);
  writeFileSync(notifierFile("chat"), `${PAIRED}\n`);
  await settled(FIRST_UPDATE + 1);
  assert.deepEqual(saidIn(telegram), ["Re: What is it?", CUT_OFF]);
  await at.stop();
});

test("a chat that can't be read holds up no other, and the notifier says why once", async (t) => {
  const { telegram } = fresh(t);
  const claude = talkingClaude(t);
  claude.letGo();
  emptySpace(t, "acme");
  keepChatIn(FIRST_THREAD, { 20: "And why?" });
  keepChatIn(FIRST_THREAD + 1, { 21: "Since when?" }, { session: "s1" });
  writeFileSync(chatFile(FIRST_THREAD, "chat.json"), "");
  const notifier = await startNotifier(t, telegram);
  await settled(21, FIRST_THREAD + 1);
  await wait(5000); // The notifier looks at the chats every 2 seconds.
  assert.equal(await notifier.stop(), 130);
  assert.deepEqual(messagesOf(telegram), [[PAIRED, FIRST_THREAD + 1, "Re: Since when?"]]);
  const why = `Didn't go on with the chat in thread ${FIRST_THREAD}: ${chatFile(FIRST_THREAD, "chat.json")} can't be read: Unexpected end of JSON input\n`;
  assert.equal(notifier.said().split(why).length, 2, notifier.said());
});

test("a chat that is answered already by the time that the look has the bot's token gets no second process, and is gone on with once that one is killed", async (t) => {
  const { telegram } = fresh(t);
  const claude = talkingClaude(t);
  emptySpace(t, "acme");
  const [hold, held, gone] = ["hold", "held", "gone"].map((name) => path.join(homedir(), ".hive", name)) as [string, string, string];
  t.after(() => [hold, held, gone].forEach((file) => rmSync(file, { force: true })));
  commands(t, { security: `if mv "${hold}" "${held}" 2>/dev/null; then while [ -e "${held}" ]; do sleep 0.05; done; touch "${gone}"; fi\necho 987:old` }); // It holds up only the first that asks once hold is there.
  const { HIVE_TELEGRAM_TOKEN: _, ...env } = telegram.env;
  const notifier = await startNotifier(t, { ...telegram, env });
  writeFileSync(hold, "");
  keepChatIn(FIRST_THREAD, {}, { session: "s1" });
  writeFileSync(chatFile(FIRST_THREAD, "turn"), '{"update":20,"ended":false}\n');
  await until("the look waits for the token", () => existsSync(held));
  telegram.sendIn(PAIRED, FIRST_THREAD, "And why?");
  await atWork(claude, 1, FIRST_UPDATE);
  rmSync(held);
  await until("the look has the token", () => existsSync(gone));
  await wait(1000); // Nothing shows that the look has passed the chat over.
  assert.equal(notifier.said().split("Went on with the chat").length, 2, notifier.said());
  await kill(hiveOf(), claude.calls()[0]!.pid);
  await until("the thread is told of both replies", () => saidIn(telegram).length === 2);
  assert.deepEqual(saidIn(telegram), [CUT_OFF, CUT_OFF]);
  assert.equal(await notifier.stop(), 130);
});

test("when the claude of an earlier reply doesn't end, the thread is told so once, and no other goes on with its session", async (t) => {
  const { telegram } = fresh(t);
  const claude = talkingClaude(t);
  emptySpace(t, "acme");
  const left = spawn("sh", ["-c", "trap '' TERM; echo ready; while :; do sleep 0.1; done"], { stdio: ["ignore", "pipe", "inherit"] });
  t.after(() => void left.kill("SIGKILL"));
  await once(left.stdout, "data");
  const since = "Thu Jan  1 00:00:00 2026";
  commands(t, { ps: `case "$*" in *"-p ${left.pid}") echo "S    ${since}" ;; *) PATH="${process.env.PATH}" exec ps "$@" ;; esac` }); // It goes on for ps also once it was killed, since a test can make no process that can't be.
  keepChatIn(FIRST_THREAD, { 20: "And why?" }, { session: "s1" });
  writeFileSync(chatFile(FIRST_THREAD, "claude"), `${left.pid} ${since}`);
  const notifier = await startNotifier(t, telegram);
  await until("the thread is told", () => saidIn(telegram).length > 0, 50); // It has 10 seconds to end after each of two signals.
  await wait(2500); // The notifier looks at the chats every 2 seconds.
  assert.deepEqual(saidIn(telegram), ["Claude couldn't be started: A claude that is left of an earlier reply doesn't end, so this chat can't go on."]);
  assert.equal(left.signalCode, "SIGKILL", "it was killed, since it didn't end when it was asked to");
  assert.deepEqual(claude.calls(), []);
  assert.equal(await notifier.stop(), 130);
});

test("when claude's process can't be noted, the thread says why there is no reply, and claude isn't given the message", async (t) => {
  const { telegram } = fresh(t);
  const claude = talkingClaude(t);
  claude.letGo();
  emptySpace(t, "acme");
  keepChatIn(FIRST_THREAD, { 20: "And why?" }, { session: "s1" });
  symlinkSync(chatFile(FIRST_THREAD, "nowhere", "claude"), chatFile(FIRST_THREAD, "claude")); // No file can be made in a folder that isn't there.
  const notifier = await startNotifier(t, telegram);
  await settled(20);
  assert.equal(saidIn(telegram).length, 1);
  assert.match(String(saidIn(telegram)[0]), /^Claude gave no reply: the session was stopped before it began, since hive couldn't note its process: ENOENT: /);
  assert.deepEqual(claude.calls(), []);
  assert.equal(await notifier.stop(), 130);
});

test("a /new whose thread has the number of an older chat's, as with another bot, starts a chat of its own", async (t) => {
  const { telegram } = fresh(t);
  const claude = talkingClaude(t);
  claude.letGo();
  emptySpace(t, "acme");
  keepChatIn(FIRST_THREAD, { 20: "Since when?" }, { session: "old" });
  writeFileSync(chatFile(FIRST_THREAD, "turn"), '{"update":10,"ended":false}\n');
  writeFileSync(chatFile(FIRST_THREAD, "ended"), "30\n");
  const notifier = await startNotifier(t, telegram);
  telegram.send(PAIRED, "/new What is it?");
  await settled(FIRST_UPDATE);
  assert.deepEqual(saidIn(telegram), ["Re: What is it?"]);
  assert.deepEqual(claude.calls().map(({ message, resumed }) => [message, resumed]), [["What is it?", null]]);
  assert.equal(await notifier.stop(), 130);
});

/** Each row is which file of the chat a folder is in the place of as /end comes, what the thread is told, what the notifier's output says of it, and what the next message there gets. */
const IN_THE_WAY: [what: string, name: string, says: (file: string) => string, output: (file: string) => string | null, then: string][] = [
  ["can't be kept", "ended.new", (file) => `This chat couldn't be ended: EISDIR: illegal operation on a directory, open '${file}'`, (file) => `Didn't end the chat in thread ${FIRST_THREAD}: EISDIR: illegal operation on a directory, open '${file}'`, "Re: And why?"],
  ["was kept, but can't be read,", "ended", () => OVER, () => null, OVER],
];
for (const [what, name, says, output, then] of IN_THE_WAY) {
  test(`an /end whose note ${what} is answered in the thread, and the notifier goes on`, async (t) => {
    const at = await chatting(t);
    at.claude.letGo("And why?");
    const file = chatFile(FIRST_THREAD, name);
    mkdirSync(file);
    at.telegram.sendIn(PAIRED, FIRST_THREAD, "/end");
    await at.taken();
    at.telegram.sendIn(PAIRED, FIRST_THREAD, "And why?");
    await until("the next message is answered", () => saidIn(at.telegram).length === 3);
    assert.deepEqual(saidIn(at.telegram), ["Re: What is it?", says(file), then]);
    assert.deepEqual(renamed(at.telegram), []);
    await at.stop();
    const said = at.notifier.said();
    assert.equal(said.includes("Didn't end the chat"), output(file) !== null, said);
    assert.ok(said.includes(output(file) ?? ""), said);
  });
}

/** Each row is a chat that is ended: its first message, the name that its thread gets, the text that ends it, and what more is so: that Claude is at work with a message that waits, that Telegram refuses the name, or that the notifier reads the /end twice. */
const ENDS: [what: string, first: string, name: string, end: string, more?: { working?: true; refused?: true; twice?: true }][] = [
  ["while Claude answers and a message waits", "What is it?", "Ended: acme: What is it?", "/end", { working: true }],
  ["with nothing to answer", "What is it?", "Ended: acme: What is it?", " /end@hive_test_bot "],
  ["whose thread has the longest name there can be", "a".repeat(122), `Ended: acme: ${"a".repeat(115)}`, "/end"],
  ["whose thread Telegram doesn't rename", "What is it?", "Ended: acme: What is it?", "/end", { refused: true }],
  ["by an /end that the notifier reads twice", "What is it?", "Ended: acme: What is it?", "/end", { twice: true }],
];
for (const [what, first, name, end, { working = false, refused = false, twice = false } = {}] of ENDS) {
  test(`/end in the thread of a chat ${what} ends it, and it takes no more messages`, async (t) => {
    const at = await chatting(t, first);
    const { telegram, claude } = at;
    assert.ok(name.length <= 128, String(name.length));
    let sent = 1;
    const send = async (text: string) => (telegram.sendIn(PAIRED, FIRST_THREAD, text), sent++, await at.taken());
    const going: number[] = [];
    if (working) {
      await send("And why?");
      await atWork(claude, 2, FIRST_UPDATE + 1);
      await send("Since when?");
      going.push(hiveOf(), claude.calls()[1]!.pid);
      assert.ok(going.every(isGoing));
    }
    const calls = claude.calls().length;
    if (refused) telegram.fail("rejects", "editForumTopic");
    await send(end);
    telegram.fail(null);
    await until("the reply is written no more", () => !going.some(isGoing));
    if (twice) {
      await at.stop();
      await at.start(FIRST_UPDATE + sent - 1);
      await at.taken();
    }
    const times = twice ? 2 : 1;
    assert.deepEqual(renamed(telegram), Array(times).fill({ chat_id: PAIRED, message_thread_id: FIRST_THREAD, name }));
    assert.deepEqual(saidIn(telegram), [`Re: ${first}`, ...Array(times).fill(ENDED)]);
    assert.ok(!existsSync(chatFile(FIRST_THREAD, "waiting")), "no message waits");

    claude.letGo();
    await send("Are you there?");
    await send("/end");
    await at.stop();
    const { said } = at.notifier;
    await at.start();
    await send("Hello?");
    await wait(2500); // The notifier looks at the chats every 2 seconds.
    assert.deepEqual(saidIn(telegram).slice(1 + times), [OVER, OVER, OVER]);
    assert.equal(claude.calls().length, calls);
    assert.equal(renamed(telegram).length, times);
    await at.stop();
    assert.ok(said().includes(`\nEnded the chat in thread ${FIRST_THREAD}.\n`), said());
    assert.equal(said().includes("Telegram couldn't do editForumTopic: Bad Request: chat not found"), refused, said());
    for (const text of ["And why?", "Are you there?"]) assert.ok(!said().includes(text), said());
  });
}
