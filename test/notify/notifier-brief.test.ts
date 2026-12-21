// Starts hive: notifier
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { chmodSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import type { TestContext } from "node:test";
import { saveRun } from "../../src/card/run-file.ts";
import type { Run } from "../../src/card/run-types.ts";
import { makeWorktree } from "../../src/git/worktree.ts";
import { CLI, test } from "../dispatching.ts";
import { clonedRepo, copyOfDefault, newRun, ownSpaceFolder, swap, until } from "../fake-claude.ts";
import { FACTORY } from "../fake-cli.ts";
import { fakeTelegram } from "../fake-telegram.ts";
import type { Asked, FakeTelegram } from "../fake-telegram.ts";

const PAIRED = 111;
const OTHER = 222;

/** The notifier's own folder, fresh for the test, with the chat PAIRED paired, and the fake. */
function fresh(t: TestContext): FakeTelegram {
  const folder = path.join(homedir(), ".hive/notifier");
  const clear = () => rmSync(folder, { recursive: true, force: true });
  clear();
  t.after(clear);
  mkdirSync(folder, { recursive: true });
  writeFileSync(path.join(folder, "chat"), `${PAIRED}\n`);
  return fakeTelegram(t);
}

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

/** A card called `title` in a worktree of the repo in `checkout`, with these hand-offs, through `factory`. */
function cardIn(checkout: string, title: string, handoffs: Run["handoffs"], factory = FACTORY): void {
  const { folder } = makeWorktree(checkout, title);
  saveRun({ ...newRun(title, folder), factory, handoffs });
}

const QUESTION: Run["handoffs"] = [{ step: "plan", text: "Text or a number?", next: null, needsHuman: true, recommends: true, session: "main", answers: [] }];
const FAILED: Run["handoffs"] = [{ step: "plan", text: "No.", next: null, session: "main", answers: [] }];
const PLANNED: Run["handoffs"] = [{ step: "plan", text: "The plan.", next: "build", session: "main", answers: [] }];

/** A factory whose plan step has a gate after it. */
function gated(t: TestContext): string {
  const factory = copyOfDefault(t);
  swap(factory, "factory.yaml", "      to: build\n", "      to: build\n      gates:\n        approval: { prompt: Approve the plan., outputs: Approved. }\n");
  return factory;
}

const NOTHING = "Agents: 0 working, 0 wait for you, 0 stuck or failed\n\nNeeds you:\nNothing needs you.";

for (const command of ["/brief", "/executive_brief", "/brief@hive_bot", " /executive_brief@hive_bot "]) {
  test(`the paired chat that sends ${JSON.stringify(command)} gets one plain brief, with no buttons`, async (t) => {
    const telegram = fresh(t);
    const notifier = await startNotifier(t, telegram);
    telegram.send(PAIRED, command);
    await until("the brief is sent", () => sentOf(telegram).length === 1);
    await wait(1200); // It is sent only once.
    const [brief, ...more] = sentOf(telegram);
    assert.deepEqual(more, []);
    assert.equal(brief!.body.chat_id, PAIRED);
    assert.equal(textOf(brief!), NOTHING);
    assert.equal(brief!.body.reply_markup, undefined);
    assert.doesNotMatch(textOf(brief!), /[|`]/);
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

test("a reply to the brief does nothing: the brief isn't edited, and nothing more is sent", async (t) => {
  const telegram = fresh(t);
  const notifier = await startNotifier(t, telegram);
  telegram.send(PAIRED, "/brief");
  await until("the brief is sent", () => sentOf(telegram).length === 1);
  telegram.reply(PAIRED, 1, "Yes");
  telegram.send(PAIRED, "/brief"); // Taken after the reply, so that once it is sent, the reply has been seen to.
  await until("the second brief is sent", () => sentOf(telegram).length === 2);
  await wait(1200);
  assert.deepEqual(telegram.asked().map(({ method }) => method).filter((method) => method !== "getMe"), ["sendMessage", "sendMessage"]);
  assert.equal(await notifier.stop(), 130);
});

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
    "",
    "Needs you:",
    "gave-up: Gave up, is stuck",
    "gate-me: Gate me, waits at a gate to approve",
    "ask-me: Ask me, asks a question",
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
    assert.ok(notifier.said().includes(said), notifier.said());
    assert.equal(await notifier.stop(), 130);
  } finally {
    chmodSync(repos, 0o755); // So that the space can be cleared away.
  }
});
