// A command, or a change to a file, that Claude asks for in a chat's thread: the
// buttons under it, what a tap on each does, and all that takes the buttons away.
// The stand-in for claude runs the real hook, from the settings that it is given,
// and goes by what that says. test/agent/chat-guard.test.ts has what the hook says
// of which command and which change.
// Starts hive: notifier
// Starts file: src/agent/chat-guard.ts
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync,renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { TestContext } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { isGoing, test, until } from "../dispatching.ts";
import { clonedRepo, commands, inSpace } from "../fake-claude.ts";
import { FIRST_THREAD } from "../fake-telegram.ts";
import type { FakeTelegram } from "../fake-telegram.ts";
import { remember } from "../leftovers.ts";
import { FIRST_UPDATE, PAIRED, buttonsOf, chatFile, emptySpace, fresh, sentOf, spaceFolder, startNotifier, taken, textOf } from "./notifier-shared.ts";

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

/** A call of a tool that the stand-in for claude asks for: Bash, outside the sandbox, Edit or Write. */
interface Asks {
  name: string;
  input: Record<string, unknown>;
}

/** Puts a claude first on the PATH that asks for the call that `asks` has for a message, and says `says` before that. With no message, it goes on with the call that it asked for last, as Claude Code does. A message with no call gets `Re: <message>`. */
function askingClaude(t: TestContext, asks: Record<string, Asks>, says = SAYS): () => Call[] {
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
  call = { id: "toolu_" + nth, ...asks[message] };
  print({ type: "assistant", message: { content: [{ type: "text", text: "I look at it first." }] } });
  print({ type: "user", message: { content: [{ type: "tool_result", content: "a file" }] } });
  for (const text of says) print({ type: "assistant", message: { content: [{ type: "text", text }] } });
  print({ type: "assistant", message: { content: [{ type: "tool_use", ...call }] } });
}
fs.rmSync(pending, { force: true });
if (call === null) end({ result: "Re: " + message });
const [hook] = (JSON.parse(given("--settings")).hooks?.PreToolUse ?? []).flatMap(({ hooks }) => hooks);
const ran = spawnSync("sh", ["-c", hook?.command ?? "exit 1"], { encoding: "utf8", input: JSON.stringify({ hook_event_name: "PreToolUse", tool_name: call.name, tool_input: call.input, tool_use_id: call.id }) });
const { permissionDecision: decision, permissionDecisionReason: why } = ran.stdout.trim() === "" ? { permissionDecisionReason: "no hook answered" } : JSON.parse(ran.stdout).hookSpecificOutput;
if (decision === "defer") {
  fs.writeFileSync(pending, JSON.stringify(call));
  end({ stop_reason: "tool_deferred", result: "", deferred_tool_use: call });
}
if (decision !== "allow") end({ result: "It was refused: " + why });
if (call.name !== "Bash") {
  const { file_path: file, content, old_string: from, new_string: to } = call.input;
  fs.writeFileSync(file, call.name === "Write" ? content : fs.readFileSync(file, "utf8").split(from).join(to));
  end({ result: "It said: done" });
}
end({ result: "It said: " + spawnSync("sh", ["-c", call.input.command], { encoding: "utf8" }).stdout });
`,
  );
  commands(t, { claude: `exec "${process.execPath}" "${script}" "$@"` });
  return () => (existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line) as Call) : []);
}

/** What the first message of the chat is. */
const FIRST = "Add a line.";

/** A change that Claude asks for in a repo: the tool, the file's name there, the rest of the tool's input, what the thread gets under the file's path, and what the file has after it. */
interface Change {
  name: "Edit" | "Write";
  file: string;
  rest: Record<string, unknown>;
  shown: string;
  after: string;
}

/** What the repo that a change is made in has at first. */
const FILES = { "README.md": "# App\nTeh app runs.\n", "beside.md": "Teh other.\n" };

const FIX: Change = { name: "Edit", file: "README.md", rest: { old_string: "Teh app", new_string: "The app" }, shown: "\n\nLine 2:\n-Teh app runs.\n+The app runs.", after: "# App\nThe app runs.\n" };
const REWRITE: Change = { name: "Write", file: "README.md", rest: { content: "# App\nIt runs.\nFast.\n" }, shown: "\n\nLine 2:\n-Teh app runs.\n+It runs.\n+Fast.", after: "# App\nIt runs.\nFast.\n" };
const NEW_LINES = Array.from({ length: 500 }, (_, at) => `line ${at + 1000}`);
/** A new file that takes two messages. */
const LONG_FILE: Change = { name: "Write", file: "new.md", rest: { content: `${NEW_LINES.join("\n")}\n` }, shown: ` (new file)\n\nLine 1:\n${NEW_LINES.map((line) => `+${line}`).join("\n")}`, after: `${NEW_LINES.join("\n")}\n` };

/** What Claude can be made to ask for, as asking takes it. */
interface Options {
  command?: (file: string) => string;
  change?: Change;
  says?: string[];
  keyless?: boolean;
}

/** Starts a notifier on a chat whose first message has Claude ask for `command`, or for the one that it makes of the file that it adds a line to, and says `says` before it. With `change`, it asks for that in place of a command, in the repo of its space. With `keyless`, the notifier has the bot's token only from the keychain. */
async function asking(t: TestContext, { command = (file: string) => `echo a line >> "${file}"; echo done`, change, says = SAYS, keyless = false }: Options = {}) {
  const { telegram: fake, saved } = fresh(t);
  const { HIVE_TELEGRAM_TOKEN: _, ...env } = fake.env;
  const telegram = keyless ? { ...fake, env } : fake;
  const folder = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-asked-")));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const file = path.join(folder, "lines");
  const repo = change === undefined ? emptySpace(t, "acme") : clonedRepo(t, { space: false }).checkout;
  if (change !== undefined) {
    inSpace(t, repo);
    for (const [name, text] of Object.entries(FILES)) writeFileSync(path.join(repo, name), text);
  }
  const [asked, asks] =
    change === undefined
      ? [command(file), { name: "Bash", input: { command: command(file), dangerouslyDisableSandbox: true } }]
      : [`${path.join(repo, change.file)}${change.shown}`, { name: change.name, input: { file_path: path.join(repo, change.file), ...change.rest } }];
  const calls = askingClaude(t, { [FIRST]: asks }, says);
  /** What each file at the top of the repo has. */
  const files = () => Object.fromEntries(readdirSync(repo, { withFileTypes: true }).flatMap((one) => (one.isFile() ? [[one.name, readFileSync(path.join(repo, one.name), "utf8")]] : [])));
  const at = {
    telegram,
    calls,
    folder,
    files,
    /** What the thread is to get of the command or the change. */
    command: asked,
    /** How often the command ran, or the change was made. */
    runs: () => (change !== undefined ? (files()[change.file] === change.after ? 1 : 0) : existsSync(file) ? readFileSync(file, "utf8").split("\n").length - 1 : 0),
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

/** What Claude goes on with once the user has tapped Deny on what `options` has it ask for. */
const deniedOf = ({ change }: Options) => `It was refused: ${change === undefined ? DENIED : "The user tapped Deny, so this change wasn't made."}`;

/** Each row is what Claude asks for, and how many messages that takes. */
const ASKS: [what: string, options: Options, parts: number][] = [
  ["a short command", {}, 1],
  ["a command longer than a message", { command: longCommand }, 2],
  ["an Edit", { change: FIX }, 1],
  ["a Write over a file that is there", { change: REWRITE }, 1],
  ["a Write of a new file longer than a message", { change: LONG_FILE }, 2],
];
/** Each row is the button that is tapped, then those of ASKS, what the message says then, how often it ran, and what Claude goes on with. */
const TAPS = ASKS.flatMap(([what, options, parts]) => [
  ["approve", what, options, parts, "Approved", 1, "It said: done"] as const,
  ["deny", what, options, parts, "Denied", 0, deniedOf(options)] as const,
]);
for (const [button, what, options, parts, outcome, runs, reply] of TAPS) {
  test(`${what} comes whole with two buttons, and a tap on ${button} has it run ${runs === 1 ? "once" : "never"}, and Claude goes on with that in the thread`, async (t) => {
    const { telegram, ...at } = await asking(t, options);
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
    const { change } = options;
    if (change !== undefined) assert.deepEqual(at.files(), { ...FILES, ...(runs === 1 && { [change.file]: change.after }) }, "that change and no other");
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

// A control character, a zero-width space, a soft hyphen, a letter among the tags, a variation selector, a filler, and a carriage return, which has the \ before it not join the lines. Then a line separator, a paragraph separator, a blank of braille and a space that doesn't break, which no shell takes for a line break or a space.
const UNSEEN = ["echo a\u202Eb\u001B[2K c\u200Bd\u00ADe\u{E0041}f\u{E0101}g\u3164h \\\r", "echo i", "j\u2028k\u2029l\u2800m\u00A0n\to"];
const SIGNS = ["echo a�b␛[2K c�d�e�f�g�h \\␍", "echo i", "j�k�l�m�n\to"];
/** Each row is what has those characters, and what the thread gets of them, given what it would get without the signs. */
const SIGNED: [what: string, options: Options, text: (whole: string) => string][] = [
  ["command", { command: () => UNSEEN.join("\n") }, () => SIGNS.join("\n")],
  ["change", { change: { ...REWRITE, rest: { content: `${UNSEEN.join("\n")}\n` }, shown: "" } }, (file) => `${file}\n\nLine 1:\n-# App\n-Teh app runs.\n${SIGNS.map((line) => `+${line}`).join("\n")}`],
];
for (const [what, options, text] of SIGNED) {
  test(`each character that a phone wouldn't show, or that turns the text around, shows as a sign in the ${what} that the buttons are under`, async (t) => {
    const at = await asking(t, options);
    assert.equal((await at.open()).text, text(at.command));
    await at.stop();
  });
}

/** Kills the chat's process, with whatever else `more` names, as when the computer goes down. */
function killHive(...more: number[]): void {
  const pids = [parseInt(readFileSync(chatFile(FIRST_THREAD, "lock"), "utf8")), ...more];
  remember(...pids);
  for (const pid of pids) process.kill(pid, "SIGKILL");
}

/** What the chat's processes printed. */
const outputOf = () => readFileSync(chatFile(FIRST_THREAD, "output"), "utf8");

test("a command that was approved and is cut off as it runs isn't run again, and the thread says that the reply was cut off", async (t) => {
  const { telegram, ...at } = await asking(t, { command: (file) => `echo a line >> "${file}"; while [ -e "${path.dirname(file)}" ]; do sleep 0.05; done` });
  const { message, text, approve } = await at.open();
  telegram.press(PAIRED, message, approve);
  await until("the command runs", () => at.runs() === 1);
  killHive(at.calls()[1]!.pid);
  await says(telegram, CUT_OFF);
  await wait(2500); // The notifier looks at the chats every 2 seconds.
  assert.equal(at.runs(), 1);
  assert.equal(at.calls().length, 2);
  assert.deepEqual(saidIn(telegram), [SAID, text, CUT_OFF]);
  assert.deepEqual(editsOf(telegram), [[message, `${text}\n\nApproved`, []]]);
  await at.stop();
});

/** Each row is what ends the reply while an approved command runs, how, and what the thread says of it. */
const WHILE_IT_RUNS: [what: string, end: (telegram: FakeTelegram, claude: number) => void, told: string][] = [
  ["a Stop", (telegram) => telegram.stop(PAIRED, FIRST_THREAD, FIRST_UPDATE), "Stopped."],
  ["the end of its process", (_telegram, claude) => killHive(claude), CUT_OFF],
];
for (const [what, end, told] of WHILE_IT_RUNS) {
  test(`after ${what} while an approved command runs, the thread says ${told} whatever Stop was noted before the tap, and the next message is answered`, async (t) => {
    const { telegram, ...at } = await asking(t, { command: (file) => `echo a line >> "${file}"; while [ -e "${path.dirname(file)}" ]; do sleep 0.05; done` });
    const { message, text, approve } = await at.open();
    writeFileSync(chatFile(FIRST_THREAD, "stopped"), `${FIRST_UPDATE}\n`); // As of a Stop that came just as Claude asked for the command.
    telegram.press(PAIRED, message, approve);
    await until("the command runs", () => at.runs() === 1);
    end(telegram, at.calls()[1]!.pid);
    await says(telegram, told);
    telegram.sendIn(PAIRED, FIRST_THREAD, "Go on.");
    await says(telegram, "Re: Go on.");
    assert.deepEqual(saidIn(telegram), [SAID, text, told, "Re: Go on."]);
    assert.equal(at.runs(), 1);
    await at.stop();
  });
}

test("a command whose message says Approved as the chat's process is killed, before it was run, is run once when the notifier starts again", async (t) => {
  const { telegram, ...at } = await asking(t);
  const { message, approve } = await at.open();
  telegram.hold("editMessageText");
  telegram.press(PAIRED, message, approve);
  await until("the message is being changed", () => editsOf(telegram).length === 1);
  killHive();
  telegram.hold(null);
  await at.stop();
  await at.start();
  await says(telegram, "It said: done");
  assert.equal(at.runs(), 1);
  const approved = [message, `${at.command}\n\nApproved`, []];
  assert.deepEqual(editsOf(telegram), [approved, approved]);
  await at.stop();
});

test("buttons that were on their way as the chat's process was killed do nothing, and the thread says that the reply was cut off", async (t) => {
  const { telegram, ...at } = await asking(t, { says: [] });
  telegram.hold("sendMessage");
  telegram.send(PAIRED, `/new ${FIRST}`);
  await until("the buttons are on their way", () => saidIn(telegram).length === 1);
  const [approve] = buttonsOf(sentOf(telegram)[0]!).map((button) => button.callback_data!) as [string];
  killHive();
  telegram.hold(null);
  await says(telegram, CUT_OFF);
  telegram.press(PAIRED, 1, approve);
  await at.taken();
  await wait(2500); // The notifier looks at the chats every 2 seconds.
  assert.deepEqual([at.runs(), at.calls().length, editsOf(telegram)], [0, 1, []]);
  assert.deepEqual(saidIn(telegram), [at.command, CUT_OFF]);
  await at.stop();
});

test("buttons that came right before the chat's process was killed go on working, and the thread isn't told that the reply was cut off", async (t) => {
  const { telegram, ...at } = await asking(t);
  const { message, approve } = await at.open();
  await at.stop();
  const turn = chatFile(FIRST_THREAD, "turn");
  const read = () => JSON.parse(readFileSync(turn, "utf8")) as { ended: boolean };
  writeFileSync(turn, JSON.stringify({ ...read(), ended: false })); // As that process leaves it.
  await at.start();
  await until("the turn is noted as ended", () => read().ended && isFree());
  assert.deepEqual(saidIn(telegram), [SAID, at.command]);
  telegram.press(PAIRED, message, approve);
  await says(telegram, "It said: done");
  assert.equal(at.runs(), 1);
  await at.stop();
});

/** What the buttons can be under. */
const KINDS: [kind: string, options: Options][] = [["a command", {}], ["a change", { change: FIX }]];

for (const [kind, options] of KINDS) {
  test(`while a tap on ${kind} is awaited no process of the chat runs and nothing is run, and the buttons still work after the notifier has started again`, async (t) => {
    const { telegram, ...at } = await asking(t, options);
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
}

/** Each row is what takes the buttons away, what the message with the command says then, how often the command ran, what the thread gets after it, and what claude is asked. */
const GONE = KINDS.flatMap(([kind, options]): [what: string, options: Options, act: (telegram: FakeTelegram, buttons: Buttons) => void, outcome: string, runs: number, reply: string, asks: string[]][] => [
  [`a tap on Approve under ${kind}`, options, (telegram, { message, approve }) => telegram.press(PAIRED, message, approve), "Approved", 1, "It said: done", [FIRST, ""]],
  [`a tap on Deny under ${kind}`, options, (telegram, { message, deny }) => telegram.press(PAIRED, message, deny), "Denied", 0, deniedOf(options), [FIRST, ""]],
  [`a message in the thread after ${kind}`, options, (telegram) => telegram.sendIn(PAIRED, FIRST_THREAD, "Which file is it?"), WROTE, 0, "Re: Which file is it?", [FIRST, "Which file is it?"]],
  [`/end after ${kind}`, options, (telegram) => telegram.sendIn(PAIRED, FIRST_THREAD, "/end"), OVER, 0, ENDED, [FIRST]],
]);
for (const [what, options, act, outcome, runs, reply, asks] of GONE) {
  test(`${what} takes the buttons away, and another tap on Approve after that does nothing`, async (t) => {
    const { telegram, ...at } = await asking(t, options);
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
    telegram.hold("sendRichMessage");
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

/** Gives a function that does `act` and waits until the process that the notifier starts for it has ended before it took anything, since ps fails for it. */
function stalling(t: TestContext): (act: () => void) => Promise<void> {
  const folder = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-broken-")));
  t.after(() => rmSync(folder, { recursive: true }));
  const broken = path.join(folder, "broken");
  const real = `PATH="${process.env.PATH}"`;
  commands(t, { ps: `if [ -e "${broken}" ]; then case "$(${real} ps -ww -o args= -p $PPID)" in *"notifier chat "*) echo "ps: it is broken" >&2; exit 2 ;; esac; fi\n${real} exec ps "$@"` });
  return async (act) => {
    writeFileSync(broken, "");
    act();
    await until("the process has ended", () => outputOf().includes("ps: it is broken"));
    rmSync(broken);
  };
}

/** What the user can do once the buttons are there. */
const ACTS = {
  "a tap on Approve": (telegram: FakeTelegram, { message, approve }: Buttons) => telegram.press(PAIRED, message, approve),
  "a tap on Deny": (telegram: FakeTelegram, { message, deny }: Buttons) => telegram.press(PAIRED, message, deny),
  "a message": (telegram: FakeTelegram) => telegram.sendIn(PAIRED, FIRST_THREAD, "Leave it."),
};
type Act = keyof typeof ACTS;

/** Each row is what the user did, which the process that was started for it ended before it took, what they do then, what the message with the command says after that, how often the command ran, and what the thread gets. */
const KEPT: [first: Act, then: Act, outcome: string, runs: number, reply: string][] = [
  ["a tap on Approve", "a tap on Approve", "Approved", 1, "It said: done"],
  ["a tap on Approve", "a tap on Deny", "Denied", 0, `It was refused: ${DENIED}`],
  ["a tap on Approve", "a message", WROTE, 0, "Re: Leave it."],
  ["a tap on Deny", "a tap on Approve", "Denied", 0, `It was refused: ${DENIED}`],
  ["a message", "a tap on Approve", WROTE, 0, "Re: Leave it."],
];
for (const [first, then, outcome, runs, reply] of KEPT) {
  test(`after ${first} whose process ended before it took that, ${then} has the command ${runs === 1 ? "run once" : "not run"}`, async (t) => {
    const stall = stalling(t);
    const { telegram, ...at } = await asking(t);
    const buttons = await at.open();
    await stall(() => ACTS[first](telegram, buttons));
    await wait(2500); // The notifier looks at the chats every 2 seconds.
    assert.deepEqual([at.runs(), editsOf(telegram)], [0, []]);
    ACTS[then](telegram, buttons);
    await says(telegram, reply);
    assert.equal(at.runs(), runs);
    assert.deepEqual(editsOf(telegram), [[buttons.message, `${at.command}\n\n${outcome}`, []]]);
    await at.stop();
  });
}

/** Each row is what the user does while the message is being changed to say Approved, what it says at last, and what the thread gets. */
const RECONSIDERED: [act: Act, outcome: string, reply: string][] = [
  ["a tap on Deny", "Denied", `It was refused: ${DENIED}`],
  ["a message", WROTE, "Re: Leave it."],
];
for (const [act, outcome, reply] of RECONSIDERED) {
  test(`${act} while the message is being changed to say Approved has the command not run, and the message says so`, async (t) => {
    const { telegram, ...at } = await asking(t);
    const buttons = await at.open();
    telegram.hold("editMessageText");
    telegram.press(PAIRED, buttons.message, buttons.approve);
    await until("the message is being changed", () => editsOf(telegram).length === 1);
    ACTS[act](telegram, buttons);
    await at.taken();
    telegram.hold(null);
    await says(telegram, reply);
    assert.equal(at.runs(), 0);
    assert.deepEqual(editsOf(telegram).map(([, text]) => text), [`${at.command}\n\nApproved`, `${at.command}\n\n${outcome}`]);
    await at.stop();
  });
}

const ASKED_LOST = "hive can't read what it kept of what Claude last asked for, so that isn't done and its buttons do nothing. Ask Claude for it again.";
const TAP_LOST = "Your tap can't be read, so nothing was done. Tap Approve or Deny again.";

/** Each row is a file that can't be read, how it came to be so, what the thread is told, what a tap on Approve does after that, and the change that waits, if it isn't a command. */
const SPOILED: [name: "asked" | "tap", how: string, spoil: (file: string) => void, told: string, runs: number, change?: Change][] = [
  ["asked", "has half of its text", (file) => writeFileSync(file, '{"key":"'), ASKED_LOST, 0],
  ["asked", "has no key in it", (file) => writeFileSync(file, "{}"), ASKED_LOST, 0],
  ["asked", "is a folder", (file) => (rmSync(file), mkdirSync(file)), ASKED_LOST, 0],
  ["asked", "has half of its text, and so has that of its turn", (file) => (writeFileSync(chatFile(FIRST_THREAD, "turn"), '{"upd'), writeFileSync(file, '{"key":"')), ASKED_LOST, 0],
  ["tap", "has half of its text", (file) => writeFileSync(file, '{"key":"'), TAP_LOST, 1],
  ["tap", "is a folder", (file) => mkdirSync(file), TAP_LOST, 1],
  ["asked", "has half of its text", (file) => writeFileSync(file, '{"key":"'), ASKED_LOST, 0, FIX],
  ["tap", "has half of its text", (file) => writeFileSync(file, '{"key":"'), TAP_LOST, 1, FIX],
];
for (const [name, how, spoil, told, runs, change] of SPOILED) {
  const kind = change === undefined ? "command" : "change";
  test(`when the file ${name} of a ${kind} that waits ${how}, the thread is told once, and a tap on Approve then ${runs === 1 ? `goes on with the ${kind}` : "does nothing"}`, async (t) => {
    const { telegram, ...at } = await asking(t, { change });
    const { message, approve } = await at.open();
    spoil(chatFile(FIRST_THREAD, name));
    await says(telegram, told);
    telegram.press(PAIRED, message, approve);
    if (runs === 0) telegram.sendIn(PAIRED, FIRST_THREAD, "Go on.");
    const reply = runs === 0 ? "Re: Go on." : "It said: done";
    await says(telegram, reply);
    assert.deepEqual([at.runs(), editsOf(telegram).length], [runs, runs]);
    assert.deepEqual(saidIn(telegram), [SAID, at.command, told, reply]);
    await at.stop();
  });
}

test("a command that can't be read, and that no process can tell the thread of, has the notifier's output say so at a tap and at /end", async (t) => {
  const stall = stalling(t);
  const { telegram, ...at } = await asking(t);
  const { message, approve } = await at.open();
  const file = chatFile(FIRST_THREAD, "asked");
  await stall(() => writeFileSync(file, "{"));
  telegram.press(PAIRED, message, approve);
  await at.taken();
  telegram.sendIn(PAIRED, FIRST_THREAD, "/end");
  await says(telegram, ENDED);
  await at.taken();
  const said = at.notifier.said();
  assert.ok(said.includes(`Didn't take a tap in the chat in thread ${FIRST_THREAD}: ${file} can't be read.`), said);
  assert.ok(said.includes(`Couldn't take the buttons away in the chat in thread ${FIRST_THREAD}: ${file} can't be read.`), said);
  assert.equal(at.runs(), 0);
  await at.stop();
});

/** Each row is which part of a command or a change Telegram refuses while it takes the others, and which of the two it is. */
const REFUSED: [what: string, options: Options, kind: string][] = [
  ["the first part of a long command", { command: longCommand }, "command"],
  ["the message with the buttons", {}, "command"],
  ["the first part of a long change", { change: LONG_FILE }, "change"],
];
for (const [what, options, kind] of REFUSED) {
  test(`when Telegram refuses ${what}, no buttons come, the chat's output says so, and the chat goes on`, async (t) => {
    const { telegram, ...at } = await asking(t, { says: [], ...options });
    telegram.hold("sendMessage");
    telegram.fail("rejects", "sendMessage");
    telegram.send(PAIRED, `/new ${FIRST}`);
    await until("the first message is on its way", () => telegram.tried().some(({ method, failed }) => method === "sendMessage" && failed));
    telegram.fail(null); // So that only the one on its way is refused.
    telegram.hold(null);
    await until("the chat's process has ended", isFree);
    assert.deepEqual(saidIn(telegram), []);
    assert.ok(!existsSync(chatFile(FIRST_THREAD, "asked")));
    assert.equal(outputOf(), `Telegram couldn't do sendMessage: Bad Request: chat not found\nThe ${kind} that Claude asks for isn't sent in full, so it can't be approved.\n`);
    telegram.sendIn(PAIRED, FIRST_THREAD, "Leave it.");
    await says(telegram, "Re: Leave it.");
    assert.equal(at.runs(), 0);
    await at.stop();
  });
}

test("an approved command runs also when Telegram refuses to change its message, which the chat's output says", async (t) => {
  const { telegram, ...at } = await asking(t);
  const { message, approve } = await at.open();
  telegram.fail("rejects", "editMessageText");
  telegram.press(PAIRED, message, approve);
  await says(telegram, "It said: done");
  assert.deepEqual([at.runs(), editsOf(telegram)], [1, []]);
  assert.equal(outputOf(), "Telegram couldn't do editMessageText: Bad Request: chat not found\nSo the message with what Claude asked for doesn't say what became of it.\n");
  await at.stop();
});

test("a command whose message couldn't be changed at /end has it say so at the next tap, and never runs", async (t) => {
  const { telegram, ...at } = await asking(t);
  const { message, approve } = await at.open();
  telegram.fail("throws", "editMessageText");
  telegram.sendIn(PAIRED, FIRST_THREAD, "/end");
  await says(telegram, ENDED);
  await at.taken();
  assert.match(at.notifier.said(), /^Couldn't take the buttons away in the chat in thread \d+: Telegram couldn't be reached for editMessageText\./m);
  telegram.fail(null);
  telegram.press(PAIRED, message, approve);
  await until("the message says so", () => editsOf(telegram).length > 0);
  await at.taken();
  assert.deepEqual(editsOf(telegram), [[message, `${at.command}\n\n${OVER}`, []]]);
  assert.deepEqual([at.runs(), at.calls().length], [0, 1]);
  await at.stop();
});

/** Keeps a tap on Approve, as a notifier does that is killed before it has started the chat's process. */
const keepTap = ({ approve }: Buttons) => writeFileSync(chatFile(FIRST_THREAD, "tap"), JSON.stringify({ key: approve.split(":")[2], approved: true }));

const NO_TOKEN = /^Claude couldn't be started: HIVE_TELEGRAM_TOKEN isn't set, /;

/** Each row is what keeps a tap on Approve from being taken, how that comes to be, with the file that has the bot's token and what stalling gives, why the thread is told, and how it is put right. */
const UNTAKEN: [what: string, spoil: (telegram: FakeTelegram, buttons: Buttons, token: string, stall: (act: () => void) => Promise<void>) => unknown, why: RegExp, mend: (token: string) => void][] = [
  [
    "whether an earlier claude is still at work can't be told",
    (telegram, { message, approve }) => (rmSync(chatFile(FIRST_THREAD, "claude"), { force: true }), mkdirSync(chatFile(FIRST_THREAD, "claude")), telegram.press(PAIRED, message, approve)),
    /^Claude couldn't be started: EISDIR: /,
    () => rmSync(chatFile(FIRST_THREAD, "claude"), { recursive: true }),
  ],
  [
    "the bot's token is gone as the notifier looks for what is left to do",
    (_telegram, buttons, token) => (rmSync(token), keepTap(buttons)),
    NO_TOKEN,
    (token) => writeFileSync(token, "987:old\n"),
  ],
  [
    "the bot's token is gone as the button is pressed again, after a process that ended before it took the first tap",
    async (telegram, { message, approve }, token, stall) => {
      await stall(() => telegram.press(PAIRED, message, approve));
      rmSync(token);
      telegram.press(PAIRED, message, approve);
    },
    NO_TOKEN,
    (token) => writeFileSync(token, "987:old\n"),
  ],
  [
    "the chat's process can't be started",
    (telegram, { message, approve }) => (rmSync(chatFile(FIRST_THREAD, "output")), mkdirSync(chatFile(FIRST_THREAD, "output")), telegram.press(PAIRED, message, approve)),
    /^Claude couldn't be started: EISDIR: /,
    () => rmSync(chatFile(FIRST_THREAD, "output"), { recursive: true }),
  ],
  [
    "its process ended before that, and the bot's token is gone as a message is typed in its place",
    async (telegram, { message, approve }, token, stall) => {
      await stall(() => telegram.press(PAIRED, message, approve));
      rmSync(token);
      telegram.sendIn(PAIRED, FIRST_THREAD, "Never mind.");
    },
    NO_TOKEN,
    (token) => writeFileSync(token, "987:old\n"),
  ],
  [
    "its process ended before that, and none can be started for a message that is typed in its place",
    async (telegram, { message, approve }, _token, stall) => {
      await stall(() => telegram.press(PAIRED, message, approve));
      rmSync(chatFile(FIRST_THREAD, "output"));
      mkdirSync(chatFile(FIRST_THREAD, "output"));
      telegram.sendIn(PAIRED, FIRST_THREAD, "Never mind.");
    },
    /^Claude couldn't be started: EISDIR: /,
    () => rmSync(chatFile(FIRST_THREAD, "output"), { recursive: true }),
  ],
];
/** Puts a keychain first on the PATH that has the bot's token for as long as the file that this gives is there. */
function keychain(t: TestContext): string {
  const token = path.join(realpathSync(mkdtempSync(path.join(tmpdir(), "hive-token-"))), "token");
  t.after(() => rmSync(path.dirname(token), { recursive: true }));
  writeFileSync(token, "987:old\n");
  commands(t, { security: `cat "${token}"` });
  return token;
}

/** Each row is what becomes of a tap on Approve while the message is being changed to say Approved, how, with the file that has the bot's token, and what the thread is told. */
const LOST: [what: string, lose: (telegram: FakeTelegram, buttons: Buttons, token: string) => void, told: RegExp][] = [
  ["is forgotten, since the notifier can't go on with a tap on Deny after it", (telegram, { message, deny }, token) => (rmSync(token), telegram.press(PAIRED, message, deny)), NO_TOKEN],
  ["can't be read any more", () => writeFileSync(chatFile(FIRST_THREAD, "tap"), "{"), /^Your tap can't be read, so nothing was done\. Tap Approve or Deny again\.$/],
];
for (const [what, lose, told] of LOST) {
  test(`when a tap on Approve ${what} while the message is being changed to say Approved, the command isn't run, and its buttons come back and work`, async (t) => {
    const token = keychain(t);
    const { telegram, ...at } = await asking(t, { keyless: true });
    const buttons = await at.open();
    telegram.hold("editMessageText");
    telegram.press(PAIRED, buttons.message, buttons.approve);
    await until("the message is being changed", () => editsOf(telegram).length === 1);
    lose(telegram, buttons, token);
    await at.taken();
    telegram.hold(null);
    await until("the thread is told, and the buttons are back", () => told.test(saidIn(telegram).at(-1)!) && editsOf(telegram).length === 2 && isFree());
    const [, back] = telegram.asked().filter(({ method }) => method === "editMessageText");
    assert.equal(textOf(back!), at.command);
    assert.deepEqual(buttonsOf(back!).map((button) => button.callback_data), [buttons.approve, buttons.deny]);
    assert.equal(at.runs(), 0);
    writeFileSync(token, "987:old\n");
    telegram.press(PAIRED, buttons.message, buttons.approve);
    await says(telegram, "It said: done");
    assert.equal(at.runs(), 1);
    await at.stop();
  });
}

for (const [what, spoil, why, mend] of UNTAKEN) {
  test(`a tap on Approve that isn't taken since ${what} is forgotten once the thread is told so, and a message typed after that has the command not run`, async (t) => {
    const token = keychain(t);
    const stall = stalling(t);
    const { telegram, ...at } = await asking(t, { keyless: true });
    const buttons = await at.open();
    await spoil(telegram, buttons, token, stall);
    await until("the thread is told, and the tap is forgotten", () => why.test(saidIn(telegram).at(-1)!) && !existsSync(chatFile(FIRST_THREAD, "tap")) && isFree());
    mend(token);
    telegram.sendIn(PAIRED, FIRST_THREAD, "Leave it.");
    await says(telegram, "Re: Leave it.");
    assert.equal(at.runs(), 0);
    assert.deepEqual(editsOf(telegram), [[buttons.message, `${at.command}\n\n${WROTE}`, []]]);
    await at.stop();
  });
}

/** Each row is what no chat may do, and why, as Claude is told it. */
const NEVER: [what: string, options: Options, why: RegExp][] = [
  ["a command that no chat may run", { command: () => "hive notifier pair" }, /^It was refused: No chat may run hive notifier, /],
  ["a change to a file with keys", { change: { ...REWRITE, file: ".env" } }, /^It was refused: This file can have keys in it, /],
];
for (const [what, options, why] of NEVER) {
  test(`${what} comes with no buttons, and Claude says why it wasn't run`, async (t) => {
    const { telegram, ...at } = await asking(t, options);
    const before = at.files();
    telegram.send(PAIRED, `/new ${FIRST}`);
    await until("the reply is there", () => saidIn(telegram).length > 0 && isFree());
    const [reply, ...more] = sentOf(telegram);
    assert.match(textOf(reply!), why);
    assert.deepEqual([more, buttonsOf(reply!)], [[], []]);
    assert.deepEqual(at.files(), before);
    await at.stop();
  });
}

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
