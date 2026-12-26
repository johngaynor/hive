// A command that Claude asks for in a chat's thread: the buttons under it, what a
// tap on each does, and all that takes the buttons away. The stand-in for claude
// runs the real hook, from the settings that it is given, and goes by what that
// says. test/agent/chat-guard.test.ts has what the hook says of which command.
// Starts hive: notifier
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { TestContext } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { isGoing, test, until } from "../dispatching.ts";
import { commands } from "../fake-claude.ts";
import { FIRST_THREAD } from "../fake-telegram.ts";
import type { FakeTelegram } from "../fake-telegram.ts";
import { remember } from "../leftovers.ts";
import { PAIRED, buttonsOf, chatFile, emptySpace, fresh, sentOf, spaceFolder, startNotifier, taken, textOf } from "./notifier-shared.ts";

/** A user who didn't pair the chat. */
const OTHER = 222;

const CUT_OFF = "This reply was cut off. The next message goes on from there.";
const ENDED = "This chat has ended.";
const WROTE = "Not run: you wrote instead.";
const OVER = "Not run: the chat has ended.";
const DENIED = "The user tapped Deny, so this command wasn't run.";

/** The most characters that a message in Telegram can have. */
const LONGEST = 4096;

/** What the stand-in says right before it asks for a command, in two parts, and what the thread gets of that. */
const SAYS = ["This adds a line.", "It asks for nothing else."];
const SAID = SAYS.join("\n\n");

/** One call of the stand-in for claude. */
interface Call {
  pid: number;
  message: string;
  resumed: string | null;
  /** The HIVE_CHAT in its environment. */
  chat: string | null;
  /** The first folder of its PATH. */
  bin: string;
}

/** Puts a claude first on the PATH that asks to run the command that `asks` has for a message, outside the sandbox, and says `says` before that. With no message, it goes on with the command that it asked for last, as Claude Code does. A message with no command gets `Re: <message>`. */
function askingClaude(t: TestContext, asks: Record<string, string>, says = SAYS): () => Call[] {
  const folder = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-asking-")));
  t.after(() => rmSync(folder, { recursive: true }));
  const [script, log, pending] = ["claude.cjs", "log.jsonl", "pending.json"].map((name) => path.join(folder, name)) as [string, string, string];
  writeFileSync(
    script,
    `const fs = require("node:fs");
const { spawnSync } = require("node:child_process");
const [log, pending, asks, says] = ${JSON.stringify([log, pending, asks, says])};
const given = (name) => process.argv.find((arg) => arg.startsWith(name + "="))?.slice(name.length + 1) ?? null;
const message = fs.readFileSync(0, "utf8");
fs.appendFileSync(log, JSON.stringify({ pid: process.pid, message, resumed: given("--resume"), chat: process.env.HIVE_CHAT ?? null, bin: process.env.PATH.split(":")[0] }) + "\\n");
const nth = fs.readFileSync(log, "utf8").split("\\n").length - 1;
const print = (event) => fs.writeSync(1, JSON.stringify({ session_id: "s1", ...event }) + "\\n");
const end = (event) => { print({ type: "result", is_error: false, ...event }); process.exit(0); };
print({ type: "system", subtype: "init" });
let call = null;
if (message === "") {
  if (!fs.existsSync(pending)) { console.error("Input must be provided"); process.exit(1); }
  call = JSON.parse(fs.readFileSync(pending, "utf8"));
} else if (asks[message] !== undefined) {
  call = { id: "toolu_" + nth, name: "Bash", input: { command: asks[message], dangerouslyDisableSandbox: true } };
  print({ type: "assistant", message: { content: [{ type: "text", text: "I look at it first." }] } });
  print({ type: "user", message: { content: [{ type: "tool_result", content: "a file" }] } });
  for (const text of says) print({ type: "assistant", message: { content: [{ type: "text", text }] } });
  print({ type: "assistant", message: { content: [{ type: "tool_use", ...call }] } });
}
fs.rmSync(pending, { force: true });
if (call === null) end({ result: "Re: " + message });
const [hook] = (JSON.parse(given("--settings")).hooks?.PreToolUse ?? []).flatMap(({ hooks }) => hooks);
const ran = spawnSync("sh", ["-c", hook?.command ?? "exit 1"], { encoding: "utf8", input: JSON.stringify({ hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: call.input, tool_use_id: call.id }) });
const { permissionDecision: decision, permissionDecisionReason: why } = ran.stdout.trim() === "" ? { permissionDecisionReason: "no hook answered" } : JSON.parse(ran.stdout).hookSpecificOutput;
if (decision === "defer") {
  fs.writeFileSync(pending, JSON.stringify(call));
  end({ stop_reason: "tool_deferred", result: "", deferred_tool_use: call });
}
if (decision !== "allow") end({ result: "It was refused: " + why });
end({ result: "It said: " + spawnSync("sh", ["-c", call.input.command], { encoding: "utf8" }).stdout });
`,
  );
  commands(t, { claude: `exec "${process.execPath}" "${script}" "$@"` });
  return () => (existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line) as Call) : []);
}

/** What the first message of the chat is. */
const FIRST = "Add a line.";

/** Starts a notifier on a chat whose first message has Claude ask for `command`, or for the one that it makes of the file that it adds a line to, and says `says` before it. With `keyless`, the notifier has the bot's token only from the keychain. */
async function asking(t: TestContext, { command = (file: string) => `echo a line >> "${file}"; echo done`, says = SAYS, keyless = false } = {}) {
  const { telegram: fake, saved } = fresh(t);
  const { HIVE_TELEGRAM_TOKEN: _, ...env } = fake.env;
  const telegram = keyless ? { ...fake, env } : fake;
  const folder = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-asked-")));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const file = path.join(folder, "lines");
  const asked = command(file);
  const calls = askingClaude(t, { [FIRST]: asked }, says);
  emptySpace(t, "acme");
  const at = {
    telegram,
    calls,
    folder,
    command: asked,
    /** How often the command ran. */
    runs: () => (existsSync(file) ? readFileSync(file, "utf8").split("\n").length - 1 : 0),
    notifier: await startNotifier(t, telegram),
    taken: () => taken({ telegram, saved }),
    stop: async () => assert.equal(await at.notifier.stop(), 130),
    start: async () => void (at.notifier = await startNotifier(t, telegram)),
    /** Sends the first message, and waits for the buttons. */
    open: async () => {
      telegram.send(PAIRED, `/new ${FIRST}`);
      return buttonsUnder(telegram);
    },
  };
  return at;
}

/** The chat's process has let go of the chat. */
const isFree = () => existsSync(chatFile(FIRST_THREAD, "turn")) && !existsSync(chatFile(FIRST_THREAD, "lock"));

/** A message with buttons: its id, its text, and what a tap on each sends. */
interface Buttons {
  message: number;
  text: string;
  approve: string;
  deny: string;
}

/** Waits until the bot's message number `nth` with buttons is there, and the chat's process has ended, and gives it. */
async function buttonsUnder(telegram: FakeTelegram, nth = 1): Promise<Buttons> {
  const withButtons = () => sentOf(telegram).flatMap((asked, at) => (buttonsOf(asked).length > 0 ? [{ message: at + 1, asked }] : []));
  await until("the buttons are there", () => withButtons().length >= nth && isFree());
  const { message, asked } = withButtons()[nth - 1]!;
  assert.deepEqual(buttonsOf(asked).map(({ text }) => text), ["Approve", "Deny"]);
  const [approve, deny] = buttonsOf(asked).map((button) => button.callback_data!) as [string, string];
  return { message, text: textOf(asked), approve, deny };
}

/** What the bot said in the chat's thread. */
const saidIn = (telegram: FakeTelegram) => sentOf(telegram).filter(({ body }) => body.message_thread_id === FIRST_THREAD).map(textOf);

/** What each message was made into: its id, its text and its buttons. */
const editsOf = (telegram: FakeTelegram) => telegram.asked().filter(({ method }) => method === "editMessageText").map((asked) => [asked.body.message_id, textOf(asked), buttonsOf(asked)]);

/** Waits until the thread's last message is `text`, and the chat's process has ended. */
const says = (telegram: FakeTelegram, text: string) => until(`the thread says ${text}`, () => saidIn(telegram).at(-1) === text && isFree());

/** Two whole messages of a command, the second with no more room than the longest line that can come under it. */
const longCommand = (file: string) => {
  const start = `echo a line >> "${file}"; echo done #`;
  return start + "a".repeat(2 * (LONGEST - `\n\n${OVER}`.length) - start.length);
};

/** Each row is the button that is tapped, how long the command is, what its message says then, how often it ran, and what Claude goes on with. */
const TAPS: [button: "approve" | "deny", what: string, command: undefined | typeof longCommand, parts: number, outcome: string, runs: number, reply: string][] = [
  ["approve", "a short command", undefined, 1, "Approved", 1, "It said: done"],
  ["approve", "a command longer than a message", longCommand, 2, "Approved", 1, "It said: done"],
  ["deny", "a short command", undefined, 1, "Denied", 0, `It was refused: ${DENIED}`],
  ["deny", "a command longer than a message", longCommand, 2, "Denied", 0, `It was refused: ${DENIED}`],
];
for (const [button, what, command, parts, outcome, runs, reply] of TAPS) {
  test(`${what} comes whole with two buttons, and a tap on ${button} has it run ${runs === 1 ? "once" : "never"}, and Claude goes on with that in the thread`, async (t) => {
    const { telegram, ...at } = await asking(t, { ...(command !== undefined && { command }) });
    const buttons = await at.open();
    const shown = saidIn(telegram);
    assert.equal(shown[0], SAID);
    assert.equal(shown.slice(1).join(""), at.command);
    assert.equal(shown.length, 1 + parts);
    assert.equal(buttons.message, shown.length, "the buttons are under the last message");
    assert.ok(`${buttons.text}\n\n${OVER}`.length <= LONGEST, "there is room for whatever becomes of it");
    assert.equal(at.runs(), 0);

    telegram.press(PAIRED, buttons.message, buttons[button]);
    await says(telegram, reply);
    assert.equal(at.runs(), runs);
    assert.deepEqual(saidIn(telegram), [...shown, reply]);
    assert.deepEqual(editsOf(telegram), [[buttons.message, `${buttons.text}\n\n${outcome}`, []]]);
    const bin = path.join(import.meta.dirname, "../../bin");
    assert.deepEqual(at.calls().map(({ pid: _, ...call }) => call), [
      { message: FIRST, resumed: null, chat: "1", bin },
      { message: "", resumed: "s1", chat: "1", bin },
    ]);
    await at.stop();
  });
}

test("each character that a phone wouldn't show, or that turns the text around, shows as a sign in the command that the buttons are under", async (t) => {
  // A control character, a zero-width space, a soft hyphen, a letter among the tags, a variation selector and a filler.
  const { telegram, ...at } = await asking(t, { command: () => "echo a\u202Eb\u001B[2K c\u200Bd\u00ADe\u{E0041}f\u{E0101}g\u3164h" });
  assert.equal((await at.open()).text, "echo a�b␛[2K c�d�e�f�g�h");
  await at.stop();
});

test("a command that was approved and is cut off as it runs isn't run again, and the thread says that the reply was cut off", async (t) => {
  const { telegram, ...at } = await asking(t, { command: (file) => `echo a line >> "${file}"; while [ -e "${path.dirname(file)}" ]; do sleep 0.05; done` });
  const { message, text, approve } = await at.open();
  telegram.press(PAIRED, message, approve);
  await until("the command runs", () => at.runs() === 1);
  const pids = [parseInt(readFileSync(chatFile(FIRST_THREAD, "lock"), "utf8")), at.calls()[1]!.pid];
  remember(...pids);
  for (const pid of pids) process.kill(pid, "SIGKILL");
  await says(telegram, CUT_OFF);
  await wait(2500); // The notifier looks at the chats every 2 seconds.
  assert.equal(at.runs(), 1);
  assert.equal(at.calls().length, 2);
  assert.deepEqual(saidIn(telegram), [SAID, text, CUT_OFF]);
  assert.deepEqual(editsOf(telegram), [[message, `${text}\n\nApproved`, []]]);
  await at.stop();
});

test("while a tap is awaited no process of the chat runs and nothing is run, and the buttons still work after the notifier has started again", async (t) => {
  const { telegram, ...at } = await asking(t);
  const { message, approve } = await at.open();
  const hive = Number(/^Started a chat in thread \d+ .* as process (\d+)\.$/m.exec(at.notifier.said())![1]);
  await until("the chat's process has ended", () => !isGoing(hive));
  assert.ok(!isGoing(at.calls()[0]!.pid));
  await wait(5000); // The notifier looks at the chats every 2 seconds.
  assert.deepEqual([at.calls().length, at.runs(), isFree()], [1, 0, true]);
  await at.stop();
  await at.start();
  telegram.press(PAIRED, message, approve);
  await says(telegram, "It said: done");
  assert.equal(at.runs(), 1);
  await at.stop();
});

/** Each row is what takes the buttons away, what the message with the command says then, how often the command ran, what the thread gets after it, and what claude is asked. */
const GONE: [what: string, act: (telegram: FakeTelegram, buttons: Buttons) => void, outcome: string, runs: number, reply: string, asks: string[]][] = [
  ["a tap on Approve", (telegram, { message, approve }) => telegram.press(PAIRED, message, approve), "Approved", 1, "It said: done", [FIRST, ""]],
  ["a tap on Deny", (telegram, { message, deny }) => telegram.press(PAIRED, message, deny), "Denied", 0, `It was refused: ${DENIED}`, [FIRST, ""]],
  ["a message in the thread", (telegram) => telegram.sendIn(PAIRED, FIRST_THREAD, "Which file is it?"), WROTE, 0, "Re: Which file is it?", [FIRST, "Which file is it?"]],
  ["/end", (telegram) => telegram.sendIn(PAIRED, FIRST_THREAD, "/end"), OVER, 0, ENDED, [FIRST]],
];
for (const [what, act, outcome, runs, reply, asks] of GONE) {
  test(`${what} takes the buttons away, and another tap on Approve after that does nothing`, async (t) => {
    const { telegram, ...at } = await asking(t);
    const buttons = await at.open();
    act(telegram, buttons);
    await says(telegram, reply);
    const stands = () => ({ runs: at.runs(), said: saidIn(telegram), edits: editsOf(telegram), asks: at.calls().map(({ message }) => message) });
    const expected = { runs, said: [SAID, at.command, reply], edits: [[buttons.message, `${at.command}\n\n${outcome}`, []]], asks };
    assert.deepEqual(stands(), expected);
    telegram.press(PAIRED, buttons.message, buttons.approve);
    await at.taken();
    await wait(2500); // The notifier looks at the chats every 2 seconds.
    assert.deepEqual(stands(), expected);
    await at.stop();
  });
}

/** Each row is what follows the buttons that came while a message waited, what the message with the command says then, what the thread gets after it, and what claude is asked. */
const WAITED: [what: string, act: (telegram: FakeTelegram, buttons: Buttons) => void, outcome: string, replies: string[], asks: string[]][] = [
  ["is answered after the tap", (telegram, { message, approve }) => telegram.press(PAIRED, message, approve), "Approved", ["It said: done", "Re: And why?"], ["", "And why?"]],
  ["is answered in one turn with the message that is typed in the tap's place", (telegram) => telegram.sendIn(PAIRED, FIRST_THREAD, "Leave it."), WROTE, ["Re: And why?\n\nLeave it."], ["And why?\n\nLeave it."]],
];
for (const [what, act, outcome, replies, asks] of WAITED) {
  test(`a message that waited from before the buttons came ${what}`, async (t) => {
    const { telegram, ...at } = await asking(t);
    telegram.hold("sendMessage");
    telegram.send(PAIRED, `/new ${FIRST}`);
    await until("what Claude said is on its way", () => saidIn(telegram).length === 1);
    telegram.sendIn(PAIRED, FIRST_THREAD, "And why?");
    await at.taken();
    telegram.hold(null);
    const buttons = await buttonsUnder(telegram);
    await wait(2500); // The notifier looks at the chats every 2 seconds.
    assert.deepEqual(at.calls().map(({ message }) => message), [FIRST], "it waits for the tap");
    act(telegram, buttons);
    await says(telegram, replies.at(-1)!);
    assert.deepEqual(saidIn(telegram), [SAID, at.command, ...replies]);
    assert.deepEqual(at.calls().map(({ message }) => message), [FIRST, ...asks]);
    assert.deepEqual(editsOf(telegram), [[buttons.message, `${at.command}\n\n${outcome}`, []]]);
    await at.stop();
  });
}

test("a tap on buttons that were on their way as /end came runs nothing, and the message then says that the chat has ended", async (t) => {
  const { telegram, ...at } = await asking(t, { says: [] });
  telegram.hold("sendMessage");
  telegram.send(PAIRED, `/new ${FIRST}`);
  await until("the buttons are on their way", () => saidIn(telegram).length === 1);
  const [approve] = buttonsOf(sentOf(telegram)[0]!).map((button) => button.callback_data!) as [string];
  const hive = parseInt(readFileSync(chatFile(FIRST_THREAD, "lock"), "utf8"));
  telegram.sendIn(PAIRED, FIRST_THREAD, "/end");
  await until("the chat's process has ended", () => !isGoing(hive));
  telegram.hold(null);
  await at.taken();
  assert.deepEqual(editsOf(telegram), []);
  telegram.press(PAIRED, 1, approve);
  await at.taken();
  assert.deepEqual(editsOf(telegram), [[1, `${at.command}\n\n${OVER}`, []]]);
  assert.deepEqual([at.runs(), at.calls().length], [0, 1]);
  assert.deepEqual(saidIn(telegram), [at.command, ENDED]);
  await at.stop();
});

test("a tap that Claude can't be started for is told why, and the buttons go on working", async (t) => {
  const { telegram, ...at } = await asking(t);
  const { message, approve } = await at.open();
  const [space, aside] = [spaceFolder("acme"), path.join(at.folder, "aside")];
  renameSync(space, aside);
  telegram.press(PAIRED, message, approve);
  await says(telegram, `Claude couldn't be started: the space's folder ${space} isn't there any more.`);
  assert.deepEqual([at.runs(), editsOf(telegram)], [0, []]);
  renameSync(aside, space);
  telegram.press(PAIRED, message, approve);
  await says(telegram, "It said: done");
  assert.equal(at.runs(), 1);
  await at.stop();
});

/** Keeps a tap on Approve, as a notifier does that is killed before it has started the chat's process. */
const keepTap = ({ approve }: Buttons) => writeFileSync(chatFile(FIRST_THREAD, "tap"), JSON.stringify({ key: approve.split(":")[2], approved: true }));

/** Each row is what keeps a tap on Approve from being taken, how that comes to be, with the file that has the bot's token, why the thread is told, and how it is put right. */
const UNTAKEN: [what: string, spoil: (telegram: FakeTelegram, buttons: Buttons, token: string) => void, why: RegExp, mend: (token: string) => void][] = [
  [
    "whether an earlier claude is still at work can't be told",
    (telegram, { message, approve }) => (rmSync(chatFile(FIRST_THREAD, "claude"), { force: true }), mkdirSync(chatFile(FIRST_THREAD, "claude")), telegram.press(PAIRED, message, approve)),
    /^Claude couldn't be started: EISDIR: /,
    () => rmSync(chatFile(FIRST_THREAD, "claude"), { recursive: true }),
  ],
  [
    "the bot's token is gone as the notifier looks for what is left to do",
    (_telegram, buttons, token) => (rmSync(token), keepTap(buttons)),
    /^Claude couldn't be started: HIVE_TELEGRAM_TOKEN isn't set, /,
    (token) => writeFileSync(token, "987:old\n"),
  ],
];
for (const [what, spoil, why, mend] of UNTAKEN) {
  test(`a tap on Approve that isn't taken since ${what} is forgotten once the thread is told so, and a message typed after that has the command not run`, async (t) => {
    const token = path.join(realpathSync(mkdtempSync(path.join(tmpdir(), "hive-token-"))), "token");
    t.after(() => rmSync(path.dirname(token), { recursive: true }));
    writeFileSync(token, "987:old\n");
    commands(t, { security: `cat "${token}"` });
    const { telegram, ...at } = await asking(t, { keyless: true });
    const buttons = await at.open();
    spoil(telegram, buttons, token);
    await until("the thread is told, and the tap is forgotten", () => why.test(saidIn(telegram).at(-1)!) && !existsSync(chatFile(FIRST_THREAD, "tap")) && isFree());
    mend(token);
    telegram.sendIn(PAIRED, FIRST_THREAD, "Leave it.");
    await says(telegram, "Re: Leave it.");
    assert.equal(at.runs(), 0);
    assert.deepEqual(editsOf(telegram), [[buttons.message, `${at.command}\n\n${WROTE}`, []]]);
    await at.stop();
  });
}

test("a tap whose process ended before it took it is taken after another tap", async (t) => {
  const folder = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-broken-")));
  t.after(() => rmSync(folder, { recursive: true }));
  const broken = path.join(folder, "broken");
  const real = `PATH="${process.env.PATH}"`;
  commands(t, { ps: `if [ -e "${broken}" ]; then case "$(${real} ps -ww -o args= -p $PPID)" in *"notifier chat "*) echo "ps: it is broken" >&2; exit 2 ;; esac; fi\n${real} exec ps "$@"` });
  const { telegram, ...at } = await asking(t);
  const { message, approve } = await at.open();
  writeFileSync(broken, "");
  telegram.press(PAIRED, message, approve);
  await until("the process has ended", () => readFileSync(chatFile(FIRST_THREAD, "output"), "utf8").includes("ps: it is broken"));
  rmSync(broken);
  await wait(2500); // The notifier looks at the chats every 2 seconds.
  assert.deepEqual([at.runs(), editsOf(telegram)], [0, []]);
  telegram.press(PAIRED, message, approve);
  await says(telegram, "It said: done");
  assert.equal(at.runs(), 1);
  await at.stop();
});

test("a command that no chat may run comes with no buttons, and Claude says why it wasn't run", async (t) => {
  const { telegram, ...at } = await asking(t, { command: () => "hive notifier pair" });
  telegram.send(PAIRED, `/new ${FIRST}`);
  await until("the reply is there", () => saidIn(telegram).length > 0 && isFree());
  const [reply, ...more] = sentOf(telegram);
  assert.match(textOf(reply!), /^It was refused: No chat may run hive notifier, /);
  assert.deepEqual([more, buttonsOf(reply!)], [[], []]);
  await at.stop();
});

test("a tap by someone who didn't pair the chat does nothing, and the buttons go on working", async (t) => {
  const { telegram, ...at } = await asking(t);
  const { message, approve } = await at.open();
  telegram.press(PAIRED, message, approve, OTHER);
  await at.taken();
  await wait(2500); // The notifier looks at the chats every 2 seconds.
  assert.deepEqual([at.runs(), at.calls().length, editsOf(telegram)], [0, 1, []]);
  telegram.press(PAIRED, message, approve);
  await says(telegram, "It said: done");
  assert.equal(at.runs(), 1);
  await at.stop();
});
