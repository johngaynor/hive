// A chat with Claude that goes on in its thread: its next messages, in turn and
// after a restart, a reply that was cut off, and /end. notifier-chats.test.ts has
// how a /new opens one.
// Starts hive: notifier
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import type { TestContext } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { holder } from "../../src/lock.ts";
import { isGoing, test, until } from "../dispatching.ts";
import { commands, setAccount } from "../fake-claude.ts";
import { FIRST_THREAD, REPLIES, RETRY_AFTER } from "../fake-telegram.ts";
import type { Fails, FakeTelegram } from "../fake-telegram.ts";
import { remember } from "../leftovers.ts";
import { FIRST_UPDATE, PAIRED, chatFile, emptySpace, fresh, keepChatIn, messagesOf, notifierFile, sentOf, spaceFolder, startNotifier, taken, textOf } from "./notifier-shared.ts";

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
  /** Has the call of the process `pid` end with no reply and the exit code 143, as one that hears a SIGTERM can. */
  hear: (pid: number) => void;
  /** Has the call with this message write `text`: more of the piece that it writes, or a new one, which has no text yet with an empty `text`. */
  write: (message: string, text: string, isNew?: boolean) => void;
}

/** Puts a claude first on the PATH that says its session at once, which is the one that it goes on with or else s1, s2 and so on, and is then at work until the test lets its message go. */
function talkingClaude(t: TestContext): Talking {
  const folder = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-talking-")));
  t.after(() => rmSync(folder, { recursive: true }));
  const [script, log, go, mute, forgot, heard, writing] = ["claude.cjs", "log.jsonl", "go", "mute", "forgot", "heard", "writing"].map((name) => path.join(folder, name)) as [string, string, string, string, string, string, string];
  writeFileSync(
    script,
    `const fs = require("node:fs");
const [folder, log, go, mute, forgot, heard, writing] = ${JSON.stringify([folder, log, go, mute, forgot, heard, writing])};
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
const mine = heard + "-" + process.pid;
const writes = writing + "-" + encodeURIComponent(message);
let written = 0;
while (fs.existsSync(folder) && !may() && !fs.existsSync(mine)) {
  const pieces = fs.existsSync(writes) ? fs.readFileSync(writes, "utf8").split("\\n").slice(0, -1).map((line) => JSON.parse(line)) : []; // The last is one that is being written, or empty.
  for (const { text, isNew } of pieces.slice(written)) {
    if (isNew) print({ type: "stream_event", event: { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } }, parent_tool_use_id: null });
    if (text !== "") print({ type: "stream_event", event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } }, parent_tool_use_id: null });
  }
  written = pieces.length;
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
}
if (!fs.existsSync(folder)) process.exit(1);
if (fs.existsSync(mine)) process.exit(143);
fs.appendFileSync(log, JSON.stringify({ ...call, ended: true }) + "\\n");
print({ type: "result", is_error: false, result: "Re: " + message });
`,
  );
  commands(t, { claude: `exec "${process.execPath}" "${script}" "$@"` });
  const logged = () => (existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line) as Call & { ended?: true }) : []); // It is empty for a moment as the first call makes it.
  return {
    calls: () => logged().filter(({ ended }) => ended !== true),
    ended: () => logged().filter(({ ended }) => ended === true).map(({ message }) => message),
    letGo: (...messages) => (messages.length === 0 ? [go] : messages.map((message) => `${go}-${encodeURIComponent(message)}`)).forEach((file) => writeFileSync(file, "")),
    mute: (isMute) => (isMute ? writeFileSync(mute, "") : rmSync(mute)),
    forget: () => writeFileSync(forgot, ""),
    hear: (pid) => writeFileSync(`${heard}-${pid}`, ""),
    write: (message, text, isNew = false) => appendFileSync(`${writing}-${encodeURIComponent(message)}`, `${JSON.stringify({ text, isNew })}\n`),
  };
}

/** Has hearInterrupt wait for as long as the test runs, in each hive of a notifier that is started from now on, so that a machine that stalls can't end that wait before the test has sent the signal. What it gives back waits until the process `pid` is in that wait. */
function hearingAllTheTime(t: TestContext, telegram: FakeTelegram): (pid: number) => Promise<void> {
  const folder = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-hearing-")));
  t.after(() => rmSync(folder, { recursive: true }));
  const module = path.join(folder, "hearing.mjs");
  writeFileSync(
    module,
    `import { existsSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import timers from "node:timers/promises";
const folder = ${JSON.stringify(folder)};
const { setTimeout } = timers;
timers.setTimeout = async (ms, ...rest) => {
  if (ms !== 100) return setTimeout(ms, ...rest); // hearInterrupt waits 100 ms, and nothing else that a chat's process comes to in these tests does.
  writeFileSync(folder + "/" + process.pid, "");
  while (existsSync(folder)) await setTimeout(20);
};
syncBuiltinESMExports(); // So that a module that imports it by name has it too.
`,
  );
  telegram.env.NODE_OPTIONS += ` --import=${pathToFileURL(module)}`;
  return (pid) => until("the chat's process waits to hear a signal", () => existsSync(path.join(folder, String(pid))));
}

/** Has a stand-in for the keychain hold the bot's token, and gives back the fake with no token in its environment. After `hold`, the next ask of the notifier, or of a chat's process, waits until `letGo`, which waits until that ask is answered. */
function holdingKeychain(t: TestContext, telegram: FakeTelegram) {
  const [hold, held, gone] = ["hold", "held", "gone"].map((name) => path.join(homedir(), ".hive", name)) as [string, string, string];
  t.after(() => [`${hold}-notifier`, `${hold}-chat`, held, gone].forEach((file) => rmSync(file, { force: true })));
  commands(t, {
    security: `who=notifier
case "$(ps -ww -o args= -p $PPID)" in *"notifier chat "*) who=chat ;; esac
if mv "${hold}-$who" "${held}" 2>/dev/null; then
  while [ -e "${held}" ]; do sleep 0.05; done
  touch "${gone}"
fi
echo 987:old`,
  });
  const { HIVE_TELEGRAM_TOKEN: _, ...env } = telegram.env;
  return {
    keyless: { ...telegram, env },
    hold: (who: "notifier" | "chat") => writeFileSync(`${hold}-${who}`, ""),
    held: () => until("the token is waited for", () => existsSync(held)),
    letGo: async () => (rmSync(held), await until("the token is there", () => existsSync(gone))),
  };
}

/** What a hive says of a ps that fails, for as long as breakablePs has it so. */
const PS_FAILS = "Couldn't tell whether this chat is being answered, since ps failed: ps: it is broken";

/** Puts a ps first on the PATH that fails for as long as the test has it so. */
function breakablePs(t: TestContext): (isBroken: boolean) => void {
  const broken = path.join(homedir(), ".hive/broken");
  t.after(() => rmSync(broken, { force: true }));
  commands(t, { ps: `if [ -e "${broken}" ]; then echo "ps: it is broken" >&2; exit 2; fi\nPATH="${process.env.PATH}" exec ps "$@"` });
  return (isBroken) => (isBroken ? writeFileSync(broken, "") : rmSync(broken));
}

/** How many processes the notifier has gone on with the chat in FIRST_THREAD with, by what it `said`. */
const goneOn = (said: string): number => said.split(`Went on with the chat in thread ${FIRST_THREAD}, as process `).length - 1;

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
  ["its claude hears a signal, and ends with an exit code of its own", async ({ claude, agent }) => claude.hear(agent)],
  [
    "the chat's process is killed while Telegram can't be reached for the reply",
    async ({ telegram, claude, hive }) => {
      telegram.fail("throws", ...REPLIES);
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

test("when only claude is killed before it has said its session, the thread says why there is no reply, and the next message is answered", async (t) => {
  const { telegram, claude, ...at } = await chatting(t);
  claude.mute(true);
  telegram.sendIn(PAIRED, FIRST_THREAD, "And why?");
  await until("claude has the message", () => claude.calls().length === 2);
  await kill(claude.calls()[1]!.pid);
  claude.mute(false);
  claude.letGo("Since when?");
  telegram.sendIn(PAIRED, FIRST_THREAD, "Since when?");
  await settled(FIRST_UPDATE + 2);
  assert.deepEqual(saidIn(telegram), ["Re: What is it?", "Claude gave no reply: the session ended with no answer: claude was ended by SIGKILL", "Re: Since when?"]);
  assert.deepEqual(claude.calls().map(({ message }) => message), ["What is it?", "And why?", "Since when?"]);
  await at.stop();
});

/** Each row is how far Claude is as the computer shuts down, whether it has yet to say its session then, what the bot says once the notifier runs again, and what claude is asked by then. */
const SHUTDOWNS: [when: string, isMute: boolean, says: string, asks: string[]][] = [
  ["once claude has said its session", false, CUT_OFF, ["And why?"]],
  ["before claude has said its session", true, "Re: And why?", ["And why?", "And why?"]],
];
for (const [when, isMute, says, asks] of SHUTDOWNS) {
  test(`when the computer shuts down ${when}, the chat's process says nothing of it, and the next one goes on`, async (t) => {
    const { telegram, claude, ...at } = await chatting(t);
    await at.stop();
    const hearing = hearingAllTheTime(t, telegram);
    await at.start();
    if (isMute) claude.mute(true);
    telegram.sendIn(PAIRED, FIRST_THREAD, "And why?");
    await until("claude is at work", () => claude.calls().length === 2 && existsSync(chatFile(FIRST_THREAD, "waiting", String(FIRST_UPDATE + 1))) === isMute);
    await at.taken();
    const hive = hiveOf();
    await at.stop();
    claude.hear(claude.calls()[1]!.pid); // Claude hears the shutdown first, and the chat's process sees it end.
    await hearing(hive);
    process.kill(hive, "SIGTERM");
    await until("the chat's process has ended", () => !isGoing(hive));
    assert.deepEqual(saidIn(telegram), ["Re: What is it?"]);
    if (isMute) claude.mute(false);
    claude.letGo();
    await at.start();
    await settled(FIRST_UPDATE + 1);
    assert.deepEqual(saidIn(telegram), ["Re: What is it?", says]);
    assert.deepEqual(claude.calls().slice(1).map(({ message }) => message), asks);
  });
}

test("a message that still waits though it was answered, as when the chat's process was killed right then, isn't asked again", async (t) => {
  const { telegram } = fresh(t);
  const claude = talkingClaude(t);
  claude.letGo();
  emptySpace(t, "acme");
  keepChatIn(FIRST_THREAD, { 20: "And why?", 21: "Since when?" }, { session: "s1" });
  utimesSync(chatFile(FIRST_THREAD, "waiting", "20"), new Date(2026, 0, 1), new Date(2026, 0, 1));
  writeFileSync(chatFile(FIRST_THREAD, "turn"), '{"update":20,"ended":true}\n');
  const notifier = await startNotifier(t, telegram);
  await settled(21);
  assert.deepEqual(saidIn(telegram), ["Re: Since when?"]);
  assert.deepEqual(claude.calls().map(({ message }) => message), ["Since when?"]);
  assert.equal(await notifier.stop(), 130);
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
  telegram.fail("rejects", ...REPLIES);
  claude.letGo("And why?");
  await atWork(claude, 3, FIRST_UPDATE + 2);
  telegram.fail(null);
  claude.letGo("Since when?");
  await settled(FIRST_UPDATE + 2);
  assert.deepEqual(saidIn(telegram), ["Re: What is it?", "Re: Since when?"]);
  assert.match(readFileSync(chatFile(FIRST_THREAD, "output"), "utf8"), /^Telegram couldn't do sendRichMessage: .+\nIt is sent as plain text instead\.\nTelegram couldn't do sendMessage: .+\nThe rest of the reply isn't sent\.\n$/);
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

test("a message that waits as the chat is unpaired while a reply is on its way isn't asked until it is paired again", async (t) => {
  const { telegram, claude, ...at } = await chatting(t);
  telegram.sendIn(PAIRED, FIRST_THREAD, "And why?");
  await atWork(claude, 2, FIRST_UPDATE + 1);
  telegram.sendIn(PAIRED, FIRST_THREAD, "Since when?");
  await at.taken();
  const hive = hiveOf();
  telegram.hold("sendRichMessage");
  claude.letGo();
  await until("the reply is on its way", () => saidIn(telegram).length === 2);
  rmSync(notifierFile("chat"));
  telegram.hold(null);
  await until("the chat's process has ended", () => !isGoing(hive));
  assert.deepEqual(claude.calls().map(({ message }) => message), ["What is it?", "And why?"]);
  writeFileSync(notifierFile("chat"), `${PAIRED}\n`);
  await settled(FIRST_UPDATE + 2);
  assert.deepEqual(saidIn(telegram), ["Re: What is it?", "Re: And why?", "Re: Since when?"]);
  await at.stop();
});

test("a chat that is unpaired before its process began on a message is gone on with once it is paired again", async (t) => {
  const { telegram } = fresh(t);
  const claude = talkingClaude(t);
  claude.letGo();
  emptySpace(t, "acme");
  const keychain = holdingKeychain(t, telegram);
  keychain.hold("chat");
  keepChatIn(FIRST_THREAD, { 20: "And why?" }, { session: "s1" });
  const notifier = await startNotifier(t, keychain.keyless);
  await keychain.held();
  const hive = hiveOf();
  rmSync(notifierFile("chat"));
  await keychain.letGo();
  await until("the chat's process has ended", () => !isGoing(hive));
  await wait(5000); // The notifier looks at the chats every 2 seconds.
  assert.ok(!existsSync(chatFile(FIRST_THREAD, "turn")), "the chat stands as it did");
  assert.equal(goneOn(notifier.said()), 1, notifier.said());
  writeFileSync(notifierFile("chat"), `${PAIRED}\n`);
  await settled(20);
  assert.deepEqual(saidIn(telegram), ["Re: And why?"]);
  assert.equal(await notifier.stop(), 130);
});

test("a chat whose process ended before it began on a message gets no other one until the next message there, and then both are answered", async (t) => {
  const { telegram } = fresh(t);
  const claude = talkingClaude(t);
  claude.letGo();
  emptySpace(t, "acme");
  const keychain = holdingKeychain(t, telegram);
  keychain.hold("chat");
  keepChatIn(FIRST_THREAD, { 20: "And why?" }, { session: "s1" });
  const notifier = await startNotifier(t, keychain.keyless);
  await keychain.held();
  await kill(hiveOf());
  await wait(5000); // The notifier looks at the chats every 2 seconds.
  assert.equal(goneOn(notifier.said()), 1, notifier.said());
  telegram.sendIn(PAIRED, FIRST_THREAD, "Since when?");
  await settled(FIRST_UPDATE);
  assert.deepEqual(saidIn(telegram), ["Re: And why?", "Re: Since when?"]);
  assert.equal(await notifier.stop(), 130);
});

test("a chat with a reply that Telegram refuses the token of gets one more process, which can't tell the thread either, and no third", async (t) => {
  const { telegram, claude, ...at } = await chatting(t);
  telegram.sendIn(PAIRED, FIRST_THREAD, "And why?");
  await atWork(claude, 2, FIRST_UPDATE + 1);
  telegram.fail("refuses", ...REPLIES);
  claude.letGo();
  await until("the second process has tried", () => readFileSync(chatFile(FIRST_THREAD, "output"), "utf8").includes("\nSo the thread isn't told that its reply was cut off.\n"));
  await wait(5000); // The notifier looks at the chats every 2 seconds.
  const { said } = at.notifier;
  assert.equal(goneOn(said()), 2, said());
  await at.stop();
});

const DRAFT = "sendRichMessageDraft";
const TYPING = "sendChatAction";

/** What the drafts in the chat's thread said, in that order. */
const draftsIn = (telegram: FakeTelegram, thread = FIRST_THREAD) => telegram.asked().filter(({ method, body }) => method === DRAFT && body.message_thread_id === thread).map(textOf);

/** Waits until the last draft in the chat's thread says `text`. */
const shows = (telegram: FakeTelegram, text: string) => until(`the thread shows ${JSON.stringify(text)}`, () => draftsIn(telegram).at(-1) === text);

/** Sends "And why?" in the chat that `chatting` gives, as the update after its first, and waits until claude is at work on it. */
async function asksWhy({ telegram, claude }: { telegram: FakeTelegram; claude: Talking }): Promise<void> {
  telegram.sendIn(PAIRED, FIRST_THREAD, "And why?");
  await atWork(claude, 2, FIRST_UPDATE + 1);
}

test("a chat's thread shows typing until Claude's first words, then the piece that it writes, as far as it is, and in the end the whole reply", async (t) => {
  const { telegram, claude, ...at } = await chatting(t);
  const before = telegram.asked().length;
  const since = () => telegram.asked().slice(before);
  await asksWhy({ telegram, claude });
  await until("typing is shown", () => since().some(({ method }) => method === TYPING));
  claude.write("And why?", "# Let me look", true);
  await shows(telegram, "# Let me look");
  claude.write("And why?", " at **it**\n```sh\nls");
  await shows(telegram, "# Let me look at **it**\n\n```sh\nls\n```");
  claude.write("And why?", "", true); // The next piece has begun, and has no word yet.
  claude.write("And why?", "| a |\n|---|\n| <b> |");
  await shows(telegram, "| a |\n|---|\n| &lt;b> |");
  await wait(6000); // Typing would be shown every 4 seconds if there were no draft.
  const standing = since().length;
  claude.letGo("And why?");
  await settled(FIRST_UPDATE + 1);
  await at.stop();
  const methods = since().map(({ method }) => method);
  const [from, to] = [methods.indexOf(DRAFT), methods.lastIndexOf(DRAFT)];
  assert.ok(methods.slice(0, from).includes(TYPING), methods.join());
  assert.ok(methods.slice(from, Math.max(standing, to)).every((method) => method === DRAFT), `typing came over a draft: ${methods.join()}`);
  assert.equal(methods.filter((method) => REPLIES.includes(method)).join(), "sendRichMessage");
  assert.ok(methods.indexOf("sendRichMessage") > to, methods.join());
  for (const { method, body } of since()) if (method === DRAFT) assert.deepEqual({ ...body, rich_message: null }, { chat_id: PAIRED, message_thread_id: FIRST_THREAD, draft_id: FIRST_UPDATE + 1, rich_message: null, can_stop: true, keep_on_stop: true });
  assert.deepEqual(saidIn(telegram), ["Re: What is it?", "Re: And why?"]);
});

/** Each row is how Telegram fails a draft, whether hive then tries nothing for a while, and whether it tries the same text again. */
const NO_DRAFTS: [what: string, fails: Fails, isQuiet: boolean, isTriedAgain: boolean][] = [
  ["Telegram refuses the drafts", "rejects", false, false],
  ["Telegram can't be reached for the drafts", "throws", false, true],
  ["Telegram says to wait with the drafts", "waits", true, true],
];
for (const [what, fails, isQuiet, isTriedAgain] of NO_DRAFTS) {
  test(`when ${what}, ${isQuiet ? "hive shows nothing meanwhile" : "typing is shown again"}, a draft comes ${isTriedAgain ? "once Telegram takes it" : "only once Claude has written more"}, and the reply comes all the same`, async (t) => {
    const { telegram, claude, ...at } = await chatting(t);
    telegram.fail(fails, DRAFT);
    await asksWhy({ telegram, claude });
    claude.write("And why?", "It", true);
    const failedAt = () => telegram.tried().findIndex(({ failed }) => failed === true);
    const after = () => telegram.tried().slice(failedAt() + 1);
    await until("a draft has failed", () => failedAt() >= 0);
    if (isQuiet) await until("a draft is tried again", () => after().some(({ method }) => method === DRAFT), 30);
    else await until("typing is shown again", () => after().some(({ method }) => method === TYPING));
    if (isQuiet) {
      const [said, next] = telegram.times().slice(failedAt());
      assert.ok(next! - said! >= RETRY_AFTER * 1000 - 100, `it asked again after ${next! - said!} ms`); // A timer can end a little early.
    }
    if (isTriedAgain) {
      telegram.fail(null);
      await shows(telegram, "It");
    } else {
      await wait(3000); // So that a few beats go by.
      assert.ok(after().every(({ method }) => method !== DRAFT), "the same text isn't tried again");
      telegram.fail(null);
      claude.write("And why?", " is so.");
      await shows(telegram, "It is so.");
    }
    claude.letGo("And why?");
    await settled(FIRST_UPDATE + 1);
    assert.deepEqual(saidIn(telegram), ["Re: What is it?", "Re: And why?"]);
    assert.equal(readFileSync(chatFile(FIRST_THREAD, "output"), "utf8"), "");
    await at.stop();
  });
}

test("a draft is shown again before Telegram takes it away, though Claude has written no more, also when that fails at first", async (t) => {
  const { telegram, claude, ...at } = await chatting(t);
  await asksWhy({ telegram, claude });
  claude.write("And why?", "It", true);
  await shows(telegram, "It");
  telegram.fail("throws", DRAFT);
  await until("the draft is sent again, and fails", () => telegram.tried().some(({ failed }) => failed === true), 60);
  const drafts = telegram.tried().map(({ method }, nth) => ({ method, at: telegram.times()[nth]! })).filter(({ method }) => method === DRAFT);
  assert.ok(drafts[1]!.at - drafts[0]!.at >= 19_000, `it came again after ${drafts[1]!.at - drafts[0]!.at} ms`);
  telegram.fail(null);
  await until("the draft is shown again", () => draftsIn(telegram).length === 2);
  assert.deepEqual(draftsIn(telegram), ["It", "It"]);
  claude.letGo("And why?");
  await settled(FIRST_UPDATE + 1);
  await at.stop();
});

test("two chats that write at once share one draft a second", async (t) => {
  const { telegram, claude, ...at } = await chatting(t);
  const second = FIRST_THREAD + 1;
  telegram.send(PAIRED, "/new Who are you?");
  await atWork(claude, 2, FIRST_UPDATE + 1, second);
  telegram.sendIn(PAIRED, FIRST_THREAD, "And why?");
  await atWork(claude, 3, FIRST_UPDATE + 2);
  const messages = ["And why?", "Who are you?"];
  for (const message of messages) claude.write(message, "Well", true);
  const threads = [FIRST_THREAD, second];
  await until("both have a draft", () => threads.every((thread) => draftsIn(telegram, thread).length > 0));
  await wait(2000); // So that the beat of each goes by both.
  const calls = () => telegram.asked().filter(({ method }) => method === DRAFT || method === TYPING).length;
  const before = calls();
  const drafts = threads.map((thread) => draftsIn(telegram, thread).length);
  for (const end = Date.now() + 10_000; Date.now() < end; await wait(200)) for (const message of messages) claude.write(message, " and");
  assert.ok(calls() - before <= 13, `${calls() - before} in 10 seconds`);
  for (const [nth, thread] of threads.entries()) assert.ok(draftsIn(telegram, thread).length - drafts[nth]! >= 2, `${thread}: ${draftsIn(telegram, thread).length - drafts[nth]!}`);
  claude.letGo();
  await settled(FIRST_UPDATE + 1, second);
  await settled(FIRST_UPDATE + 2);
  await at.stop();
});

test("each of five chats that write at once gets a draft, though each may ask only every 5 seconds", async (t) => {
  const { telegram, claude, ...at } = await chatting(t);
  const others = [1, 2, 3, 4, 5];
  for (const nth of others) {
    telegram.send(PAIRED, `/new Question ${nth}?`);
    await atWork(claude, nth + 1, FIRST_UPDATE + nth, FIRST_THREAD + nth);
  }
  for (const nth of others) claude.write(`Question ${nth}?`, "Well", true);
  await until("each has a draft", () => others.every((nth) => draftsIn(telegram, FIRST_THREAD + nth).length > 0), 40);
  claude.letGo();
  for (const nth of others) await settled(FIRST_UPDATE + nth, FIRST_THREAD + nth);
  await at.stop();
});

const STOPPED = "Stopped.";

test("Stop ends the reply that is being written, what was written stays, and the same session answers what waits and what comes next", async (t) => {
  const { telegram, claude, ...at } = await chatting(t);
  await asksWhy({ telegram, claude });
  telegram.sendIn(PAIRED, FIRST_THREAD, "Since when?");
  await at.taken();
  const [hive, agent] = [hiveOf(), claude.calls()[1]!.pid];
  claude.write("And why?", "Half a *reply*", true);
  await shows(telegram, "Half a *reply*");
  telegram.stop(PAIRED, FIRST_THREAD, FIRST_UPDATE + 1);
  await atWork(claude, 3, FIRST_UPDATE + 2);
  assert.ok(!isGoing(agent), "its claude has ended");
  assert.equal(hiveOf(), hive, "the chat's process goes on");
  telegram.stop(PAIRED, FIRST_THREAD, FIRST_UPDATE + 1); // As when it is tapped twice.
  await at.taken();
  claude.letGo("Since when?", "The last one.");
  await settled(FIRST_UPDATE + 2);
  telegram.sendIn(PAIRED, FIRST_THREAD, "The last one.");
  await settled(FIRST_UPDATE + 5);
  assert.deepEqual(
    sentOf(telegram).map((asked) => [asked.method, textOf(asked)]),
    [["sendRichMessage", "Re: What is it?"], ["sendRichMessage", "Half a *reply*"], ["sendMessage", STOPPED], ["sendRichMessage", "Re: Since when?"], ["sendRichMessage", "Re: The last one."]],
  );
  assert.deepEqual(claude.calls().map(({ message, resumed }) => [message, resumed]), [["What is it?", null], ["And why?", "s1"], ["Since when?", "s1"], ["The last one.", "s1"]]);
  await at.stop();
  assert.equal(at.notifier.said().split(`\nStopped the reply in thread ${FIRST_THREAD}.\n`).length, 2, at.notifier.said());
});

test("when the chat's process is killed right after a Stop, the thread says that the reply was stopped, and not that it was cut off", async (t) => {
  const { telegram, claude, ...at } = await chatting(t);
  await asksWhy({ telegram, claude });
  const [hive, agent] = [hiveOf(), claude.calls()[1]!.pid];
  claude.write("And why?", "Half a reply", true);
  await shows(telegram, "Half a reply");
  process.kill(hive, "SIGSTOP"); // So that it sees nothing of the Stop before it is killed.
  telegram.stop(PAIRED, FIRST_THREAD, FIRST_UPDATE + 1);
  await at.taken();
  assert.equal(readFileSync(chatFile(FIRST_THREAD, "stopped"), "utf8"), `${FIRST_UPDATE + 1}\n`);
  await kill(hive, agent);
  claude.letGo("Since when?");
  telegram.sendIn(PAIRED, FIRST_THREAD, "Since when?");
  await settled(FIRST_UPDATE + 3);
  assert.deepEqual(saidIn(telegram), ["Re: What is it?", STOPPED, "Re: Since when?"]);
  await at.stop();
});

test("a second Stop while the first one's reply is still on its way takes nothing back: once the chat's process is killed, the thread still says that the reply was stopped", async (t) => {
  const { telegram, claude, ...at } = await chatting(t);
  await asksWhy({ telegram, claude });
  claude.write("And why?", "Half a reply", true);
  await shows(telegram, "Half a reply");
  telegram.fail("throws", ...REPLIES);
  telegram.stop(PAIRED, FIRST_THREAD, FIRST_UPDATE + 1);
  await until("what was written can't be sent", () => telegram.tried().some(({ failed }) => failed === true));
  telegram.stop(PAIRED, FIRST_THREAD, FIRST_UPDATE + 1);
  await at.taken();
  await kill(hiveOf());
  telegram.fail(null);
  await settled(FIRST_UPDATE + 1);
  assert.deepEqual(saidIn(telegram), ["Re: What is it?", STOPPED]);
  await at.stop();
});

/** Each row is a Stop that ends nothing: what it is of, the chat, the thread and the draft that it names, and what the notifier's output says of it. */
const NO_STOPS: [what: string, chat: number, thread: number, draft: number, says?: string][] = [
  ["of an earlier reply", PAIRED, FIRST_THREAD, FIRST_UPDATE],
  ["in a thread that is no chat's", PAIRED, FIRST_THREAD + 5, FIRST_UPDATE + 1],
  ["in a chat that isn't paired", PAIRED + 1, FIRST_THREAD, FIRST_UPDATE + 1, `Ignored an update from chat ${PAIRED + 1}, which isn't paired.`],
  ["in a group", -PAIRED, FIRST_THREAD, FIRST_UPDATE + 1, `Ignored an update from chat -${PAIRED}, which isn't paired.`],
];
for (const [what, chat, thread, draft, says] of NO_STOPS) {
  test(`a Stop ${what} ends nothing, and the reply comes`, async (t) => {
    const { telegram, claude, ...at } = await chatting(t);
    await asksWhy({ telegram, claude });
    claude.write("And why?", "Half a reply", true);
    await shows(telegram, "Half a reply");
    telegram.stop(chat, thread, draft);
    await at.taken();
    assert.ok(isGoing(claude.calls()[1]!.pid), "claude is still at work");
    claude.letGo("And why?");
    await settled(FIRST_UPDATE + 1);
    assert.deepEqual(saidIn(telegram), ["Re: What is it?", "Re: And why?"]);
    await at.stop();
    const said = at.notifier.said();
    assert.ok(!said.includes("the reply in thread"), said);
    if (says !== undefined) assert.ok(said.includes(`\n${says}\n`), said);
  });
}

test("a Stop that comes once the reply was whole changes nothing of it, and nothing is said of the Stop", async (t) => {
  const { telegram, claude, ...at } = await chatting(t);
  await asksWhy({ telegram, claude });
  claude.write("And why?", "Half a reply", true);
  await shows(telegram, "Half a reply");
  telegram.hold("sendRichMessage");
  claude.letGo("And why?");
  await until("the reply is on its way", () => saidIn(telegram).length === 2);
  telegram.stop(PAIRED, FIRST_THREAD, FIRST_UPDATE + 1);
  await at.taken();
  telegram.hold(null);
  await settled(FIRST_UPDATE + 1);
  assert.deepEqual(saidIn(telegram), ["Re: What is it?", "Re: And why?"]);
  await at.stop();
  assert.ok(!at.notifier.said().includes("the reply in thread"), at.notifier.said());
});

/** Has the note of the last Stop be one that can't be read. */
const spoilStopped = () => void mkdirSync(chatFile(FIRST_THREAD, "stopped"));

/** Each row is what keeps a Stop from ending the reply, how that is so until what it gives back is called, and why the notifier's output says that it couldn't. */
const NOT_STOPPED: [what: string, spoil: (breakPs: (isBroken: boolean) => void) => () => void, why: string][] = [
  ["ps fails", (breakPs) => (breakPs(true), () => breakPs(false)), PS_FAILS],
  ["it can't be noted", () => (mkdirSync(chatFile(FIRST_THREAD, "stopped.new")), () => {}), `EISDIR: illegal operation on a directory, open '${chatFile(FIRST_THREAD, "stopped.new")}'`],
  ["the note of the last one can't be read", () => (spoilStopped(), () => {}), `EISDIR: illegal operation on a directory, rename '${chatFile(FIRST_THREAD, "stopped.new")}' -> '${chatFile(FIRST_THREAD, "stopped")}'`],
];
for (const [what, spoil, why] of NOT_STOPPED) {
  test(`when ${what}, a Stop ends nothing, the notifier says why, and the reply comes`, async (t) => {
    const breakPs = breakablePs(t);
    const { telegram, claude, ...at } = await chatting(t);
    await asksWhy({ telegram, claude });
    claude.write("And why?", "Half a reply", true);
    await shows(telegram, "Half a reply");
    const mend = spoil(breakPs);
    telegram.stop(PAIRED, FIRST_THREAD, FIRST_UPDATE + 1);
    await at.taken();
    mend();
    claude.letGo("And why?");
    await settled(FIRST_UPDATE + 1);
    assert.deepEqual(saidIn(telegram), ["Re: What is it?", "Re: And why?"]);
    await at.stop();
    assert.ok(at.notifier.said().includes(`\nCouldn't stop the reply in thread ${FIRST_THREAD}: ${why}\n`), at.notifier.said());
  });
}

/** Each row is a Stop that ended nothing, and how the reply is cut off after it. */
const NOT_BY_STOP: [what: string, cut: (at: { telegram: FakeTelegram; claude: Talking; breakPs: (isBroken: boolean) => void; stopIt: () => Promise<void> }) => Promise<void>, says: string[]][] = [
  [
    "couldn't end claude, which a signal ends later",
    async ({ claude, breakPs, stopIt }) => {
      breakPs(true);
      await stopIt();
      breakPs(false);
      claude.hear(claude.calls()[1]!.pid);
    },
    [CUT_OFF],
  ],
  [
    "came once the reply was whole, whose process is killed before that is there",
    async ({ telegram, claude, stopIt }) => {
      telegram.fail("throws", ...REPLIES);
      claude.letGo("And why?");
      await until("the reply can't be sent", () => telegram.tried().some(({ failed }) => failed === true));
      await stopIt();
      await kill(hiveOf());
      telegram.fail(null);
    },
    [CUT_OFF],
  ],
  [
    "couldn't be noted, with a note there that can't be read, when a signal ends claude later",
    async ({ claude, stopIt }) => {
      spoilStopped();
      await stopIt();
      claude.hear(claude.calls()[1]!.pid);
    },
    [CUT_OFF],
  ],
  [
    "couldn't be noted, with a note there that can't be read, when the chat's process is killed later",
    async ({ claude, stopIt }) => {
      spoilStopped();
      await stopIt();
      const hive = hiveOf();
      process.kill(hive, "SIGSTOP"); // So that it doesn't see claude end first.
      await kill(claude.calls()[1]!.pid, hive);
    },
    [CUT_OFF],
  ],
];
for (const [what, cut, says] of NOT_BY_STOP) {
  test(`the thread says of a reply that it was cut off, and not that it was stopped, after a Stop that ${what}`, async (t) => {
    const breakPs = breakablePs(t);
    const { telegram, claude, ...at } = await chatting(t);
    await asksWhy({ telegram, claude });
    claude.write("And why?", "Half a reply", true);
    await shows(telegram, "Half a reply");
    await cut({ telegram, claude, breakPs, stopIt: async () => (telegram.stop(PAIRED, FIRST_THREAD, FIRST_UPDATE + 1), await at.taken()) });
    await settled(FIRST_UPDATE + 1);
    assert.deepEqual(saidIn(telegram), ["Re: What is it?", ...says]);
    await at.stop();
  });
}

/** Each row is what is wrong with the chat's folder as a message comes: a file there, which is `text`, or a folder with null, and why Claude can't be started for the message. */
const SPOILED: [what: string, names: string[], text: string | null, why: (file: string) => string][] = [
  ["can't be read", ["chat.json"], "", (file) => `${file} can't be read: Unexpected end of JSON input`],
  ["can't keep the message", ["waiting", `${FIRST_UPDATE + 1}.new`], null, (file) => `EISDIR: illegal operation on a directory, open '${file}'`],
  ["can't have a process", ["output"], null, (file) => `EISDIR: illegal operation on a directory, open '${file}'`],
];
for (const [what, names, text, why] of SPOILED) {
  test(`a message in the thread of a chat that ${what} is told why there, and isn't answered later on, and the next one is`, async (t) => {
    const { telegram, claude, ...at } = await chatting(t);
    const file = chatFile(FIRST_THREAD, ...names);
    const was = existsSync(file) ? readFileSync(file) : null;
    rmSync(file, { force: true });
    if (text === null) mkdirSync(file);
    else writeFileSync(file, text);
    telegram.sendIn(PAIRED, FIRST_THREAD, "And why?");
    await at.taken();
    rmSync(file, { recursive: true });
    if (was !== null) writeFileSync(file, was);
    claude.letGo();
    telegram.sendIn(PAIRED, FIRST_THREAD, "Since when?");
    await settled(FIRST_UPDATE + 2);
    assert.deepEqual(saidIn(telegram), ["Re: What is it?", `Claude couldn't be started: ${why(file)}`, "Re: Since when?"]);
    assert.deepEqual(claude.calls().map(({ message }) => message), ["What is it?", "Since when?"]);
    const { said } = at.notifier;
    assert.ok(said().includes(`\nDidn't go on with the chat in thread ${FIRST_THREAD}: ${why(file)}\n`), said());
    await at.stop();
  });
}

test("while ps can't say whether a chat is being answered, the notifier says so once, and a message there is told so and isn't answered later on", async (t) => {
  const breakPs = breakablePs(t);
  const { telegram, claude, ...at } = await chatting(t);
  const { said } = at.notifier;
  const times = () => said().split(`Didn't go on with the chat in thread ${FIRST_THREAD}: ${PS_FAILS}\n`).length - 1;
  telegram.sendIn(PAIRED, FIRST_THREAD, "And why?");
  await atWork(claude, 2, FIRST_UPDATE + 1);
  breakPs(true);
  await until("the notifier says so", () => times() > 0);
  await wait(5000); // It looks at the chats every 2 seconds.
  assert.equal(times(), 1, said());
  telegram.sendIn(PAIRED, FIRST_THREAD, "Since when?");
  await at.taken();
  breakPs(false);
  assert.equal(times(), 2, said());
  claude.letGo();
  await settled(FIRST_UPDATE + 1);
  assert.deepEqual(saidIn(telegram), ["Re: What is it?", `Claude couldn't be started: ${PS_FAILS}`, "Re: And why?"]);
  assert.deepEqual(claude.calls().map(({ message }) => message), ["What is it?", "And why?"]);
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
  const keychain = holdingKeychain(t, telegram);
  const notifier = await startNotifier(t, keychain.keyless);
  keychain.hold("notifier");
  keepChatIn(FIRST_THREAD, {}, { session: "s1" });
  writeFileSync(chatFile(FIRST_THREAD, "turn"), '{"update":20,"ended":false}\n');
  await keychain.held(); // By the look.
  telegram.sendIn(PAIRED, FIRST_THREAD, "And why?");
  await atWork(claude, 1, FIRST_UPDATE);
  await keychain.letGo();
  await wait(1000); // Nothing shows that the look has passed the chat over.
  assert.equal(goneOn(notifier.said()), 1, notifier.said());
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
  assert.equal(goneOn(notifier.said()), 1, notifier.said()); // A second process would find that claude gone, and so say nothing of it.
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

test("/end in the thread of a chat whose process is gone stops the claude that it left at work", async (t) => {
  const { telegram } = fresh(t);
  emptySpace(t, "acme");
  const left = spawn("sleep", ["100"], { stdio: "ignore" });
  t.after(() => void left.kill("SIGKILL"));
  keepChatIn(FIRST_THREAD, {}, { session: "s1" });
  writeFileSync(chatFile(FIRST_THREAD, "turn"), '{"update":20,"ended":true}\n'); // So that the notifier starts no process, which would stop it too.
  writeFileSync(chatFile(FIRST_THREAD, "claude"), holder(left.pid!));
  const notifier = await startNotifier(t, telegram);
  telegram.sendIn(PAIRED, FIRST_THREAD, "/end");
  await until("the claude has ended", () => left.exitCode !== null || left.signalCode !== null);
  assert.equal(left.signalCode, "SIGTERM");
  await until("the thread is told", () => saidIn(telegram).length > 0);
  assert.deepEqual(saidIn(telegram), [ENDED]);
  assert.equal(await notifier.stop(), 130);
  assert.equal(goneOn(notifier.said()), 0, notifier.said());
});

/** Each row is a chat that is ended: its first message, the name that its thread gets, or null when hive can't tell it, the text that ends it, what more is so, and what the notifier's output says that it couldn't do. What more can be so is that Claude is at work with a message that waits, that Telegram refuses the name, that the notifier reads the /end twice, that chat.json can't be read, or that ps fails, so that nothing can be stopped. */
const ENDS: [what: string, first: string, name: string | null, end: string, more?: { working?: true; refused?: true; twice?: true; unread?: true; unstopped?: true }, couldnt?: string[]][] = [
  ["while Claude answers and a message waits", "What is it?", "Ended: acme: What is it?", "/end", { working: true }],
  ["with nothing to answer", "What is it?", "Ended: acme: What is it?", " /end@hive_test_bot "],
  ["whose thread has the longest name there can be", "a".repeat(122), `Ended: acme: ${"a".repeat(115)}`, "/end"],
  ["whose thread Telegram doesn't rename", "What is it?", "Ended: acme: What is it?", "/end", { refused: true }, ["rename the thread of the chat in thread 7000: Telegram couldn't do editForumTopic: Bad Request: chat not found"]],
  ["by an /end that the notifier reads twice", "What is it?", "Ended: acme: What is it?", "/end", { twice: true }],
  ["whose chat.json can't be read", "What is it?", null, "/end", { unread: true }, [`rename the thread of the chat in thread 7000: ${chatFile(FIRST_THREAD, "chat.json")} can't be read: Unexpected end of JSON input`]],
  [
    "while Claude answers and ps fails, so that it can't be stopped,",
    "What is it?",
    "Ended: acme: What is it?",
    "/end",
    { working: true, unstopped: true },
    [`stop the hive that answers the chat in thread 7000: ${PS_FAILS}`, `stop the claude of the chat in thread 7000: ${PS_FAILS}`],
  ],
];
for (const [what, first, name, end, { working = false, refused = false, twice = false, unread = false, unstopped = false } = {}, couldnt = []] of ENDS) {
  test(`/end in the thread of a chat ${what} ends it, and it takes no more messages`, async (t) => {
    const breakPs = unstopped ? breakablePs(t) : () => {};
    const at = await chatting(t, first);
    const { telegram, claude } = at;
    assert.ok((name ?? "").length <= 128, String(name?.length));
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
    if (unread) writeFileSync(chatFile(FIRST_THREAD, "chat.json"), "");
    breakPs(true);
    await send(end);
    breakPs(false);
    telegram.fail(null);
    if (unstopped) {
      assert.ok(going.every(isGoing));
      claude.letGo("And why?"); // Its reply is there then, and isn't sent.
    }
    await until("the reply is written no more", () => !going.some(isGoing));
    if (twice) {
      await at.stop();
      await at.start(FIRST_UPDATE + sent - 1);
      await at.taken();
    }
    const times = twice ? 2 : 1;
    const names = name === null ? [] : Array(times).fill({ chat_id: PAIRED, message_thread_id: FIRST_THREAD, name });
    assert.deepEqual(renamed(telegram), names);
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
    assert.deepEqual(renamed(telegram), names);
    await at.stop();
    assert.ok(said().includes(`\nEnded the chat in thread ${FIRST_THREAD}.\n`), said());
    assert.deepEqual([...said().matchAll(/^Couldn't (.*)$/gm)].map(([, one]) => one), couldnt);
    for (const text of ["And why?", "Are you there?"]) assert.ok(!said().includes(text), said());
  });
}
