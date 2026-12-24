// Starts hive: notifier, answer
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { chmodSync, mkdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import type { TestContext } from "node:test";
import { noteEvent } from "../../src/card/events.ts";
import { readRun, saveRun } from "../../src/card/run-file.ts";
import type { Run } from "../../src/card/run-types.ts";
import { makeWorktree } from "../../src/git/worktree.ts";
import { clock } from "../../src/agent/resets.ts";
import { END } from "../../src/factory/factory.ts";
import { lockWatch, saveSeen } from "../../src/watch/file.ts";
import { CLI, LIMIT, dispatchHere, ownHome, test } from "../dispatching.ts";
import { PLAN_GATE, answered, clonedRepo, copyOfFactory, fakeClaude, linkLost, newRun, ownSpaceFolder, setEnv, swap, until, whyRefused } from "../fake-claude.ts";
import { FACTORY, asks } from "../fake-cli.ts";
import { fakeDispatcher } from "../fake-dispatcher.ts";
import { fakeTelegram } from "../fake-telegram.ts";
import type { Asked, FakeTelegram } from "../fake-telegram.ts";
import { kept } from "./notifier-shared.ts";

const PAIRED = 111;
const OTHER = 222;

/** What Claude Code prints when it is asked how much is used, cut to what hive reads, as in test/herdr/limits.test.ts. */
const answer = (response: object, request_id = "limits") => `{"type":"system"}\n${JSON.stringify({ type: "control_response", response: { subtype: "success", request_id, response } })}\n`;
/** That of an account called `email`, which has used `weekly` percent of its weekly limit, which starts again at `resets`. */
const used = (email: string, weekly: number, resets: Date) =>
  answer({ account: { email } }, "who") + answer({ rate_limits_available: true, rate_limits: { seven_day: { utilization: weekly, resets_at: resets.toISOString() } } });

const LATER = new Date(2100, 0, 1);
/** How the brief says when LATER is. */
const later = () => clock(LATER, new Date());

/**
 * Accounts that the claude first on the PATH answers for: the usual one, and one
 * for each folder in ~/.hive/accounts, so that the brief starts no real claude.
 * One without an answer fails, with "no answer".
 */
function signedIn(t: TestContext, usual: string, others: Record<string, string | null>): void {
  const home = homedir();
  const accounts = path.join(home, ".hive/accounts");
  const bin = path.join(home, "claude-bin");
  const clear = () => {
    for (const one of [accounts, bin, path.join(home, "answer")]) rmSync(one, { recursive: true, force: true });
  };
  clear();
  t.after(clear);
  writeFileSync(path.join(home, "answer"), usual);
  for (const [name, output] of Object.entries(others)) {
    mkdirSync(path.join(accounts, name), { recursive: true });
    if (output !== null) writeFileSync(path.join(accounts, name, "answer"), output);
  }
  mkdirSync(bin);
  writeFileSync(path.join(bin, "claude"), '#!/bin/sh\ncat > /dev/null\ncd "${CLAUDE_CONFIG_DIR:-$HOME}"\n[ -e answer ] || { echo "no answer" >&2; exit 1; }\ncat answer\n');
  chmodSync(path.join(bin, "claude"), 0o755);
  setEnv(t, "PATH", `${bin}${path.delimiter}${process.env.PATH}`);
}

/** A group, whose ids Telegram makes negative, and a member of it who didn't pair it. */
const GROUP = -1001234567890;
const MEMBER = 333;

/** The notifier's own folder, fresh for the test, with the chat PAIRED paired, as a hive from before it kept who paired it pairs it, or with `group`, the chat GROUP paired by the user PAIRED, and the fake, with one account signed in, which has used 20% unless `others` or `usual` say otherwise. */
function fresh(t: TestContext, others: Record<string, string | null> = {}, usual = used("me@acme.test", 20, LATER), group = false): FakeTelegram {
  const folder = path.join(homedir(), ".hive/notifier");
  const clear = () => rmSync(folder, { recursive: true, force: true });
  clear();
  t.after(clear);
  mkdirSync(folder, { recursive: true });
  writeFileSync(path.join(folder, "chat"), `${group ? GROUP : PAIRED}\n`);
  if (group) writeFileSync(path.join(folder, "user"), `${PAIRED}\n`);
  signedIn(t, usual, others);
  return fakeTelegram(t);
}

/** The Usage section of the one account that `fresh` signs in by default. */
const usage = () => ["", "Usage:", `me@acme.test: Weekly 20% · ${later()}`];

/** Starts hive notifier on this home folder, with the fake, and waits until it reads the updates. */
async function startNotifier(t: TestContext, telegram: FakeTelegram) {
  const env = { ...process.env, HIVE_TELEGRAM_TOKEN: undefined, NODE_OPTIONS: undefined, ...telegram.env };
  const running = spawn(process.execPath, [CLI, "notifier"], { cwd: homedir(), env, stdio: ["ignore", "pipe", "pipe"] });
  let said = "";
  for (const output of [running.stdout, running.stderr]) output.on("data", (chunk: Buffer) => (said += chunk));
  const ended = once(running, "close").then(([code]) => code as number | null);
  t.after(() => void running.kill("SIGKILL"));
  await until("the notifier reads the updates", () => said.includes("Ctrl-C") || running.exitCode !== null);
  assert.equal(running.exitCode, null, said);
  return { said: () => said, stop: async () => (running.kill("SIGTERM"), await ended) };
}

const sentOf = (telegram: FakeTelegram) => telegram.asked().filter(({ method }) => method === "sendMessage");
const textOf = ({ body }: Asked) => body.text as string;

const editsOf = (telegram: FakeTelegram) => telegram.asked().filter(({ method }) => method === "editMessageText");
/** The rows of buttons under a message. */
const rowsOf = ({ body }: Asked) => (body.reply_markup as { inline_keyboard: Record<string, string>[][] } | undefined)?.inline_keyboard ?? [];

/** A card called `title`, or whose text is `title`, in a worktree of the repo in `checkout`, with these hand-offs, through `factory`. Gives back its worktree. */
function cardIn(checkout: string, title: string, handoffs: Run["handoffs"], factory = FACTORY): string {
  const { folder } = makeWorktree(checkout, title);
  saveRun({ ...newRun(title, folder), factory, handoffs });
  return folder;
}

/** Has the paired chat send /brief, by the user PAIRED, and gives back the brief once it is sent, and, when it lists a card, the notifier has kept it, so that its buttons can be tapped. A brief that lists none has no buttons, and isn't kept. */
async function briefed(telegram: FakeTelegram, chat = PAIRED): Promise<Asked> {
  telegram.send(chat, "/brief", PAIRED);
  await until("the brief is sent", () => sentOf(telegram).length === 1);
  const brief = sentOf(telegram)[0]!;
  if (rowsOf(brief).length > 0) await kept(1);
  return brief;
}

const QUESTION: Run["handoffs"] = [{ step: "plan", text: "Text or a number?", next: null, needsHuman: true, recommends: true, session: "main", answers: [] }];
const FAILED: Run["handoffs"] = [{ step: "plan", text: "No.", next: null, session: "main", answers: [] }];
const PLANNED: Run["handoffs"] = [{ step: "plan", text: "The plan.", next: "build", session: "main", answers: [] }];

/** A factory whose plan step has a gate after it. */
function gated(t: TestContext): string {
  const factory = copyOfFactory(t);
  swap(factory, "factory.yaml", PLAN_GATE, "approval: { prompt: Approve the plan., outputs: Approved. }");
  return factory;
}

/** The block of Tests in a home folder where no dispatcher runs. */
const NO_TESTS = ["", "Tests: no dispatcher runs."];

/** The brief with no cards, and the one account of `fresh`, with no dispatcher unless `tests` says otherwise. */
const nothing = (tests = NO_TESTS) => ["Agents: 0 working, 0 wait for you, 0 stuck or failed", ...usage(), ...tests, "", "Needs you:", "Nothing needs you."].join("\n");

for (const command of ["/brief", " /executive_brief@hive_bot "]) {
  test(`the paired chat that sends ${JSON.stringify(command)} gets one plain brief, with no buttons`, async (t) => {
    const telegram = fresh(t);
    const notifier = await startNotifier(t, telegram);
    telegram.send(PAIRED, command);
    await until("the brief is sent", () => sentOf(telegram).length === 1);
    await wait(1200); // It is sent only once.
    const [brief, ...more] = sentOf(telegram);
    assert.deepEqual(more, []);
    assert.equal(brief!.body.chat_id, PAIRED);
    assert.equal(textOf(brief!), nothing());
    assert.equal(brief!.body.reply_markup, undefined);
    assert.doesNotMatch(textOf(brief!), /[|`]/);
    assert.equal(await notifier.stop(), 130);
  });
}

/** Each row is a dispatcher, which has a home folder of its own, and the line of Tests that the brief has then. */
const DISPATCHERS: [what: string, start: (t: TestContext) => Promise<unknown>, line: string][] = [
  ["runs", (t) => (ownHome(t, "exit 0"), dispatchHere(t, {})), "Tests: 0 of 1 busy, 0 in queue, 0 rented up"],
  ["gives no answer", (t) => fakeDispatcher(t, () => {}), "Tests: The dispatcher gave no answer in 5 seconds."],
];
for (const [what, start, line] of DISPATCHERS) {
  test(`with a dispatcher that ${what}, the notifier sends the whole brief, with ${JSON.stringify(line)}`, async (t) => {
    await start(t); // First, since the rest goes in its home folder.
    const telegram = fresh(t);
    const notifier = await startNotifier(t, telegram);
    telegram.send(PAIRED, "/brief");
    await until("the brief is sent", () => sentOf(telegram).length === 1, 30);
    assert.equal(textOf(sentOf(telegram)[0]!), nothing(["", line]));
    assert.equal(await notifier.stop(), 130);
  });
}

test("a chat that isn't paired gets no brief, and only its id is noted", async (t) => {
  const telegram = fresh(t);
  const notifier = await startNotifier(t, telegram);
  telegram.send(OTHER, "/brief");
  await until("it is taken", () => notifier.said().includes(`Ignored an update from chat ${OTHER}, which isn't paired.`));
  await wait(1200);
  assert.deepEqual(sentOf(telegram), []);
  assert.doesNotMatch(notifier.said(), /brief/);
  assert.equal(await notifier.stop(), 130);
});

/** Each row is what a member of a paired group who didn't pair it does, after the brief that the user who paired it asked for, with `brief`. */
const MEMBERS: [what: string, brief: boolean, does: (telegram: FakeTelegram, brief: Asked | null) => void][] = [
  ["sends /brief", false, (telegram) => telegram.send(GROUP, "/brief", MEMBER)],
  ["taps Help all under the brief", true, (telegram, brief) => telegram.press(GROUP, 1, rowsOf(brief!).flat().find(({ text }) => text === "Help all")!.callback_data!, MEMBER)],
];
for (const [what, brief, does] of MEMBERS) {
  test(`in a paired group, a member who didn't pair it ${what}, which does nothing, and only the user's and the chat's ids are noted`, async (t) => {
    const telegram = fresh(t, {}, used("me@acme.test", 20, LATER), true);
    const { runs } = threeCards(t, []);
    const before = runs();
    const notifier = await startNotifier(t, telegram);
    const sent = brief ? await briefed(telegram, GROUP) : null;
    if (sent !== null) assert.equal(sent.body.chat_id, GROUP);
    does(telegram, sent);
    await until("it is taken", () => notifier.said().includes(`Ignored an update from user ${MEMBER} in chat ${GROUP}, who didn't pair it.`));
    await wait(1200);
    assert.equal(sentOf(telegram).length, brief ? 1 : 0);
    assert.deepEqual(telegram.asked().filter(({ method }) => method === "editMessageText" || method === "answerCallbackQuery"), []);
    assert.equal(runs(), before);
    assert.equal(await notifier.stop(), 130);
  });
}

for (const listing of [false, true]) {
  test(`a reply to the brief${listing ? " that lists a card, which is kept," : ""} does nothing: the brief isn't edited, and nothing more is sent`, async (t) => {
    const telegram = fresh(t);
    if (listing) cardIn(clonedRepo(t).checkout, "Ask me", QUESTION);
    const notifier = await startNotifier(t, telegram);
    const brief = await briefed(telegram);
    assert.equal(rowsOf(brief).length, listing ? 2 : 0); // The card's button, and Help all.
    telegram.reply(PAIRED, 1, "Yes");
    telegram.send(PAIRED, "/brief"); // Taken after the reply, so that once it is sent, the reply has been seen to.
    await until("the second brief is sent", () => sentOf(telegram).length === 2);
    await wait(1200);
    assert.deepEqual(telegram.asked().map(({ method }) => method).filter((method) => method !== "getMe"), ["sendMessage", "sendMessage"]);
    assert.equal(await notifier.stop(), 130);
  });
}

test("the brief counts the cards of every space's repos and lists those that need you, by status, and leaves out a repo in no space", async (t) => {
  const telegram = fresh(t);
  const first = clonedRepo(t).checkout;
  cardIn(first, "Ask me", QUESTION);
  cardIn(first, "Gave up", FAILED);
  cardIn(clonedRepo(t).checkout, "Gate me", PLANNED, gated(t));
  cardIn(clonedRepo(t, { space: false }).checkout, "Not in a space", QUESTION);
  const notifier = await startNotifier(t, telegram);
  telegram.send(PAIRED, "/brief");
  await until("the brief is sent", () => sentOf(telegram).length === 1);
  assert.deepEqual(textOf(sentOf(telegram)[0]!).split("\n"), [
    "Agents: 0 working, 2 wait for you, 1 stuck or failed",
    ...usage(),
    ...NO_TESTS,
    "",
    "Needs you:",
    "gave-up: Gave up, is stuck",
    "gate-me: Gate me, waits at a gate to approve",
    "ask-me: Ask me, asks a question",
  ]);
  assert.equal(await notifier.stop(), 130);
});

test("the brief leaves out a repo that hive runs no git in, though a card there waits for you, and the notifier's output says why, once for each", async (t) => {
  const telegram = fresh(t);
  const [first, second] = [clonedRepo(t).checkout, clonedRepo(t).checkout];
  cardIn(first, "Ask me", QUESTION);
  cardIn(second, "Gate me", PLANNED, gated(t));
  writeFileSync(path.join(first, ".git/commondir"), "");
  const repos = path.join(ownSpaceFolder(second), "repos");
  symlinkSync(first, path.join(repos, "again"));
  linkLost(t, path.join(repos, "lost"));
  const notifier = await startNotifier(t, telegram);
  const brief = await briefed(telegram);
  assert.deepEqual(textOf(brief).split("\n").filter((line) => line.startsWith("Agents: ") || line.includes("-me: ")), ["Agents: 0 working, 1 wait for you, 0 stuck or failed", "gate-me: Gate me, waits at a gate to approve"]);
  assert.equal(await notifier.stop(), 130);
  const left = notifier.said().split("\n").filter((line) => line.includes(" out of the brief: "));
  const lost = realpathSync(path.join(repos, "lost"));
  assert.deepEqual(left.sort(), [first, lost].map((folder) => `Left ${folder} out of the brief: ${whyRefused(folder)}`).sort());
});

test("Usage has a line for each Claude account, the usual one first: its weekly figure, – for one that has started again since, or why it has none", async (t) => {
  const telegram = fresh(t, { b: used("b@acme.test", 70, new Date(2000, 0, 1)), broken: null }, used("me@acme.test", 40.4, LATER));
  const notifier = await startNotifier(t, telegram);
  telegram.send(PAIRED, "/brief");
  await until("the brief is sent", () => sentOf(telegram).length === 1);
  assert.deepEqual(textOf(sentOf(telegram)[0]!).split("\n"), [
    "Agents: 0 working, 0 wait for you, 0 stuck or failed",
    "",
    "Usage:",
    `me@acme.test: Weekly 40% · ${later()}`,
    "b@acme.test: Weekly –",
    "broken: Claude Code can't say how much is used: no answer",
    ...NO_TESTS,
    "",
    "Needs you:",
    "Nothing needs you.",
  ]);
  assert.equal(await notifier.stop(), 130);
});

test("when the spaces can't be read, the paired chat and the notifier's output are told why, in words of the brief", async (t) => {
  const telegram = fresh(t);
  const repos = path.join(ownSpaceFolder(clonedRepo(t).checkout), "repos");
  chmodSync(repos, 0o000);
  try {
    const notifier = await startNotifier(t, telegram);
    telegram.send(PAIRED, "/brief");
    await until("the answer is sent", () => sentOf(telegram).length === 1);
    const said = textOf(sentOf(telegram)[0]!);
    assert.match(said, /^hive can't read your spaces, so it can't brief you on your cards: EACCES: permission denied, scandir '.*\/repos'$/);
    assert.equal(await notifier.stop(), 130); // Before its output is read, since that can arrive here after the message is in what the fake was asked. Once it has stopped, all of it has.
    assert.ok(notifier.said().includes(said), notifier.said());
  } finally {
    chmodSync(repos, 0o755); // So that the space can be cleared away.
  }
});

test("the brief has a button on its own row for each card it lists, by its issue's name or else its card's, in the order of its lines, then Help all, with data of at most 64 bytes", async (t) => {
  const telegram = fresh(t);
  const checkout = clonedRepo(t).checkout;
  cardIn(checkout, "LAB-12 A card\n\nLink: https://linear.app/acme/issue/LAB-12/a-card", QUESTION);
  cardIn(checkout, "Gave up", FAILED);
  const notifier = await startNotifier(t, telegram);
  const brief = await briefed(telegram);
  assert.deepEqual(textOf(brief).split("\n").slice(3 + usage().length + NO_TESTS.length).map((line) => line.split(":")[0]), ["gave-up", "LAB-12"]);
  const rows = rowsOf(brief);
  assert.deepEqual(rows.map((row) => row.map(({ text }) => text)), [["gave-up"], ["LAB-12"], ["Help all"]]);
  for (const { callback_data } of rows.flat()) assert.ok(callback_data !== undefined && Buffer.byteLength(callback_data) <= 64, callback_data);
  assert.equal(await notifier.stop(), 130);
});

test("a tap on a card's button under the brief sends that card's message as it stands now, whose Yes then answers it as an event's message does", async (t) => {
  const telegram = fresh(t);
  // First, so that the hives that the notifier runs have its claude. It answers each in order: the brief's one account first, and then the card's step.
  fakeClaude(t, [used("me@acme.test", 20, LATER), answered("main", { status: "needs-human", handoff: "Again?" })]);
  const folder = cardIn(clonedRepo(t).checkout, "Ask me", QUESTION);
  const notifier = await startNotifier(t, telegram);
  const brief = await briefed(telegram);
  telegram.press(PAIRED, 1, rowsOf(brief)[0]![0]!.callback_data!);
  await until("the card's message is sent", () => sentOf(telegram).length === 2);
  const message = sentOf(telegram)[1]!;
  assert.equal(textOf(message), "ask-me: Ask me\nAsking: plan asks: Text or a number?");
  assert.deepEqual(rowsOf(message).flat().map(({ text }) => text), ["Yes"]);
  assert.deepEqual(editsOf(telegram), [], "the brief isn't edited");
  await kept(2);
  telegram.press(PAIRED, 2, rowsOf(message)[0]![0]!.callback_data!);
  await until("the message is edited", () => editsOf(telegram).length > 0, 30);
  assert.equal(textOf(editsOf(telegram)[0]!), `${textOf(message)}\n\nSent: hive answer yes`, notifier.said());
  assert.equal(editsOf(telegram)[0]!.body.message_id, 2);
  await until("the card is answered", () => readRun(folder)!.handoffs[0]!.answers.includes("yes") && readRun(folder)!.handoffs.length === 2, 30);
  assert.equal(await notifier.stop(), 130);
});

test("an event that is sent while the brief still is gets a number of its own, so that the buttons of each act on their own message", async (t) => {
  const telegram = fresh(t);
  const folder = cardIn(clonedRepo(t).checkout, "Ask me", QUESTION);
  const notifier = await startNotifier(t, telegram);
  telegram.slow(2000);
  telegram.send(PAIRED, "/brief");
  await until("the brief is being sent", () => sentOf(telegram).length === 1);
  noteEvent("needs-human", () => ({ repo: "/repo", card: "ask-me", title: "Ask me", worktree: folder, summary: "plan asks you: Text or a number?", recommends: true }));
  await until("the event is being sent", () => sentOf(telegram).length === 2, 30);
  const numberOf = (message: Asked) => rowsOf(message).flat().map(({ callback_data }) => callback_data!.split(":")[0]);
  const [brief, event] = [sentOf(telegram).find((message) => textOf(message).startsWith("Agents:"))!, sentOf(telegram).find((message) => textOf(message).startsWith("ask-me:"))!];
  assert.deepEqual(numberOf(event), ["2"], JSON.stringify(rowsOf(event)));
  assert.deepEqual(numberOf(brief), ["1", "1"], JSON.stringify(rowsOf(brief))); // Its card's button, and Help all.
  assert.equal(await notifier.stop(), 130);
});

test("a tap on the button of a card that is no longer there sends only that it is no longer there", async (t) => {
  const telegram = fresh(t);
  const folder = cardIn(clonedRepo(t).checkout, "Ask me", QUESTION);
  const notifier = await startNotifier(t, telegram);
  const brief = await briefed(telegram);
  rmSync(folder, { recursive: true, force: true });
  telegram.press(PAIRED, 1, rowsOf(brief)[0]![0]!.callback_data!);
  await until("the answer is sent", () => sentOf(telegram).length === 2);
  await wait(1200); // Nothing more is sent.
  const [, gone, ...more] = sentOf(telegram);
  assert.deepEqual(more, []);
  assert.equal(textOf(gone!), "ask-me is no longer there.");
  assert.equal(gone!.body.reply_markup, undefined);
  assert.deepEqual(editsOf(telegram), []);
  assert.equal(await notifier.stop(), 130);
});

/** The text of each button under a message, by its rows. */
const namesOf = (message: Asked) => rowsOf(message).map((row) => row.map(({ text }) => text));
/** Presses the button named `name` under `message`, which is the message with id `id`. */
const tap = (telegram: FakeTelegram, id: number, message: Asked, name: string) => telegram.press(PAIRED, id, rowsOf(message).flat().find(({ text }) => text === name)!.callback_data!);

/** A card that is stuck, one at a gate and one that asks a question whose step recommends something, in the brief's order, with a claude that prints the usage of the brief's one account, and then `outputs`. */
function threeCards(t: TestContext, outputs: string[]) {
  const claude = fakeClaude(t, [used("me@acme.test", 20, LATER), ...outputs]); // First, so that the hives that the notifier runs have it.
  const checkout = clonedRepo(t).checkout;
  const stuck = cardIn(checkout, "Gave up", FAILED);
  const gate = cardIn(checkout, "Gate me", PLANNED, gated(t));
  const question = cardIn(checkout, "Ask me", QUESTION);
  const runs = () => JSON.stringify([stuck, gate, question].map((folder) => readRun(folder)!.handoffs));
  return { claude, stuck, gate, question, runs };
}

const CARD_ROWS = [["gave-up"], ["gate-me"], ["ask-me"]];

test("the first tap on Help all runs nothing, and asks whether to do each safe action, with Cancel and Help all", async (t) => {
  const telegram = fresh(t);
  const { claude, runs } = threeCards(t, []);
  const before = runs();
  const notifier = await startNotifier(t, telegram);
  const brief = await briefed(telegram);
  const calls = claude.calls().length; // Those that read the brief's usage.
  assert.deepEqual(namesOf(brief), [...CARD_ROWS, ["Help all"]]);
  tap(telegram, 1, brief, "Help all");
  await until("the brief is edited", () => editsOf(telegram).length === 1);
  const [edit] = editsOf(telegram);
  assert.equal(textOf(edit!), `${textOf(brief)}\n\nDo these 3 things?\nResume on gave-up\nApprove on gate-me\nYes on ask-me`);
  assert.deepEqual(namesOf(edit!), [["Cancel", "Help all"]]);
  assert.equal(edit!.body.message_id, 1);
  await wait(1200);
  assert.equal(runs(), before);
  assert.equal(claude.calls().length, calls);
  assert.deepEqual(sentOf(telegram).length, 1);
  assert.equal(await notifier.stop(), 130);
});

test("with one safe action, Help all asks whether to do this 1 thing", async (t) => {
  const telegram = fresh(t);
  cardIn(clonedRepo(t).checkout, "Ask me", QUESTION);
  const notifier = await startNotifier(t, telegram);
  const brief = await briefed(telegram);
  tap(telegram, 1, brief, "Help all");
  await until("the brief is edited", () => editsOf(telegram).length === 1);
  assert.equal(textOf(editsOf(telegram)[0]!), `${textOf(brief)}\n\nDo this 1 thing?\nYes on ask-me`);
  assert.equal(await notifier.stop(), 130);
});

test("Cancel under Help all's question puts the brief back as it was sent, and runs nothing", async (t) => {
  const telegram = fresh(t);
  const { claude, runs } = threeCards(t, []);
  const before = runs();
  const notifier = await startNotifier(t, telegram);
  const brief = await briefed(telegram);
  const calls = claude.calls().length; // Those that read the brief's usage.
  tap(telegram, 1, brief, "Help all");
  await until("the brief asks", () => editsOf(telegram).length === 1);
  tap(telegram, 1, editsOf(telegram)[0]!, "Cancel");
  await until("the brief is put back", () => editsOf(telegram).length === 2);
  const back = editsOf(telegram)[1]!;
  assert.equal(textOf(back), textOf(brief));
  assert.deepEqual(rowsOf(back), rowsOf(brief));
  await wait(1200);
  assert.equal(runs(), before);
  assert.equal(claude.calls().length, calls);
  assert.equal(await notifier.stop(), 130);
});

test("the second tap on Help all runs each action while its card stands as it did, says Not sent of one answered since, and keeps only the cards' buttons", async (t) => {
  const telegram = fresh(t);
  // After the brief's usage: the answer from the terminal, then the steps that hive resume and hive answer approve run.
  const { stuck, gate, question } = threeCards(t, [answered("main", { status: "needs-human", handoff: "Again?" }), asks, asks]);
  const notifier = await startNotifier(t, telegram);
  const brief = await briefed(telegram);
  const answeredHere = spawnSync(process.execPath, [CLI, "answer", "Something else"], { cwd: question, encoding: "utf8", timeout: LIMIT });
  assert.equal(answeredHere.status, 0, answeredHere.stderr);
  const asked = JSON.stringify(readRun(question)!.handoffs);
  tap(telegram, 1, brief, "Help all");
  await until("the brief asks", () => editsOf(telegram).length === 1);
  tap(telegram, 1, editsOf(telegram)[0]!, "Help all");
  await until("the brief says what was sent", () => editsOf(telegram).length === 2, 60);
  const done = editsOf(telegram)[1]!;
  assert.deepEqual(textOf(done).split("\n\n").at(-1)!.split("\n"), [
    "gave-up: Sent: hive resume",
    "gate-me: Sent: hive answer approve",
    "ask-me: Not sent: this was already answered. It is now Asking: plan asks: Again?",
  ], notifier.said());
  assert.equal(textOf(done), `${textOf(brief)}\n\n${textOf(done).split("\n\n").at(-1)}`);
  assert.deepEqual(namesOf(done), CARD_ROWS);
  assert.ok(notifier.said().includes(`Ran hive resume in ${stuck}.`), notifier.said());
  assert.ok(notifier.said().includes(`Ran hive answer in ${gate}.`), notifier.said());
  await until("the cards go on", () => readRun(stuck)!.handoffs.length === 2 && readRun(gate)!.handoffs.length === 2, 30);
  assert.ok(readRun(gate)!.handoffs[0]!.answers.includes("approve"));
  assert.equal(JSON.stringify(readRun(question)!.handoffs), asked);
  tap(telegram, 1, editsOf(telegram)[0]!, "Help all"); // Another tap on the question, as from a stale view: passed over.
  await until("it is passed over", () => notifier.said().includes("Passed over another tap on Help all of the brief, which ran already."));
  assert.equal(editsOf(telegram).length, 2);
  assert.equal(await notifier.stop(), 130);
});

test("the brief has no Help all when it lists only a pull request to merge and a question whose step recommends nothing", async (t) => {
  const telegram = fresh(t);
  const checkout = clonedRepo(t).checkout;
  const { recommends: _, ...recommendsNothing } = QUESTION[0]!;
  cardIn(checkout, "Ask me", [recommendsNothing]);
  const pull = cardIn(checkout, "Merge me", [{ step: "pr", text: "Opened it.", next: END, session: "main", answers: [] }]);
  t.after(lockWatch(checkout)!); // A watch runs, and has seen that its pull request waits for you.
  saveSeen(pull, { pull: "open", text: "ready to merge, https://gh.test/1", needsYou: true, handoffs: 1, url: "https://gh.test/1" });
  const notifier = await startNotifier(t, telegram);
  const brief = await briefed(telegram);
  assert.deepEqual(textOf(brief).split("Needs you:\n")[1]!.split("\n"), ["ask-me: Ask me, asks a question", "merge-me: Merge me, has a pull request to merge"]);
  assert.deepEqual(namesOf(brief), [["ask-me"], ["merge-me"]]);
  assert.equal(await notifier.stop(), 130);
});
