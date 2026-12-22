// Starts hive: notifier, run
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import type { TestContext } from "node:test";
import { cardsOf } from "../../herdr/mods/hive/cards.ts";
import type { Card as DashboardCard } from "../../herdr/mods/hive/cards.ts";
import { messageOf, wayOf } from "../../src/notify/cards.ts";
import type { Sent } from "../../src/notify/cards.ts";
import { noteEvent } from "../../src/card/events.ts";
import type { EventFields, EventName } from "../../src/card/events.ts";
import { holdOf, outputOf, readRun, saveRun } from "../../src/card/run-file.ts";
import type { Run } from "../../src/card/run-types.ts";
import { fileOf } from "../../src/git/git.ts";
import { makeWorktree } from "../../src/git/worktree.ts";
import { CLI, LIMIT, test } from "../dispatching.ts";
import { PLAN_GATE, answered, clonedRepo, copyOfFactory, fakeClaude, newRun, swap, until } from "../fake-claude.ts";
import { FACTORY, asks, leftSliced, workingClaude } from "../fake-cli.ts";
import { fakeTelegram } from "../fake-telegram.ts";
import type { Asked, FakeTelegram, Sender } from "../fake-telegram.ts";
import { remember } from "../leftovers.ts";
import { kept } from "./notifier-shared.ts";

const PAIRED = 111;
const OTHER = 222;

/** Every event, as `~/.hive/notify` names them. */
const ALL = ["started", "needs-human", "failed", "pr-opened", "waiting-on-you", "limit-wait", "merged", "routine-ended"] satisfies EventName[];

/** Where the notifier is told which events to send. */
const NOTIFY = path.join(homedir(), ".hive/notify");

/** Writes `notify` to `~/.hive/notify`: its text, no file with null, or a folder in its place. */
function writeNotify(notify: string | null | { folder: true }): void {
  rmSync(NOTIFY, { recursive: true, force: true });
  if (typeof notify === "string") writeFileSync(NOTIFY, notify);
  else if (notify !== null) mkdirSync(NOTIFY);
}

/** How a chat is paired: the chat, and the user who paired it, kept in `user`, null for none kept, as by a hive from before it kept them, or "empty" for a `user` file with nothing in it. */
interface Pairing {
  chat: number;
  user: number | null | "empty";
}

/** The notifier's own folder, the events file and `~/.hive/notify`, each fresh for the test, and gone once it has ended. With `paired`, a chat is paired, the private chat PAIRED by default, as a hive from before `user` pairs it. `notify` is what `~/.hive/notify` holds, as `writeNotify` takes it, which by default switches every event on. */
function fresh(t: TestContext, { paired = true, notify = ALL.map((name) => `${name}\n`).join("") as string | null | { folder: true }, pairing = { chat: PAIRED, user: null } as Pairing } = {}) {
  const folder = path.join(homedir(), ".hive/notifier");
  const events = path.join(homedir(), ".hive/events.jsonl");
  const clear = () => {
    rmSync(folder, { recursive: true, force: true });
    rmSync(events, { force: true });
    rmSync(NOTIFY, { recursive: true, force: true });
  };
  clear();
  t.after(clear);
  mkdirSync(path.dirname(NOTIFY), { recursive: true });
  writeNotify(notify);
  if (paired) {
    mkdirSync(folder, { recursive: true });
    writeFileSync(path.join(folder, "chat"), `${pairing.chat}\n`);
    if (pairing.user !== null) writeFileSync(path.join(folder, "user"), pairing.user === "empty" ? "" : `${pairing.user}\n`);
  }
  const telegram = fakeTelegram(t);
  return { telegram, saved: (name: string) => (existsSync(path.join(folder, name)) ? readFileSync(path.join(folder, name), "utf8").trim() : null) };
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
  const state = () => (running.exitCode === null && running.signalCode === null ? "it still runs" : `it has ended, with exit code ${running.exitCode} and signal ${running.signalCode}`);
  return { said: () => said, state, stop: async () => (running.kill("SIGTERM"), await ended) };
}

type Notifier = Awaited<ReturnType<typeof startNotifier>>;

/** Gives what `read` gives, or why it couldn't, so that what a failed wait says is never lost to it. */
function partOf(read: () => string): string {
  try {
    return read();
  } catch (error) {
    return `can't be read: ${error instanceof Error ? error.message : String(error)}`;
  }
}

/** All that tells why a wait on the card at `folder` failed: the notifier, the fake Telegram, the card's run and what its hive kept. */
function whyNot(telegram: FakeTelegram, notifier: Notifier, folder: string): string {
  const run = (read: Run | null) => (read === null ? "no run" : JSON.stringify(read));
  const kept = (file: string) => (existsSync(file) ? readFileSync(file, "utf8").split("\n").slice(-100).join("\n") : `no kept output at ${file}`);
  return [
    `The notifier: ${partOf(notifier.state)}. It printed:\n${partOf(notifier.said)}`,
    `The fake Telegram was asked: ${partOf(() => telegram.asked().map(({ method }) => method).join(", ") || "nothing")}`,
    `The card's run: ${partOf(() => run(readRun(folder)))}`,
    `The last 100 lines that its hive kept: ${partOf(() => kept(outputOf(folder)))}`,
  ].join("\n\n");
}

/** Waits as `until` does, and on a timeout fails with what `why` gives after its message. */
async function waitOr(what: string, isSo: () => boolean, seconds: number, why: () => string): Promise<void> {
  try {
    await until(what, isSo, seconds);
  } catch (error) {
    assert.fail(`${error instanceof Error ? error.message : String(error)}\n\n${why()}`);
  }
}

/** The messages that the fake was asked to send, and the edits. */
const sentOf = (telegram: FakeTelegram) => telegram.asked().filter(({ method }) => method === "sendMessage");
const editsOf = (telegram: FakeTelegram) => telegram.asked().filter(({ method }) => method === "editMessageText");
const textOf = ({ body }: Asked) => body.text as string;
const buttonsOf = ({ body }: Asked) => ((body.reply_markup as { inline_keyboard: Record<string, string>[][] } | undefined)?.inline_keyboard ?? []).flat();

const CARD = { repo: "/repo", card: "lab-12-a-card", title: "A card" };
const PULL = "https://github.com/acme/api/pull/7";
const LINEAR = "https://linear.app/acme/issue/LAB-12/a-card";
const GITHUB = "https://github.com/acme/api/issues/12";

/** Each row is an event, its fields, the head of its message, whether it comes with no sound, and its links. */
const EVENTS: [event: EventName, fields: EventFields, head: string, silent: boolean, links: [string, string][]][] = [
  ["needs-human", { ...CARD, summary: "plan asks you: Text or a number?", issue: LINEAR, question: "Text or a number?", recommends: true }, "lab-12-a-card: A card", false, [["Open in Linear", LINEAR]]],
  ["failed", { ...CARD, summary: "build failed: No.", issue: GITHUB }, "lab-12-a-card: A card", false, [["Open issue", GITHUB]]],
  ["waiting-on-you", { ...CARD, summary: "Needs you: held back", pull: PULL, issue: LINEAR }, "lab-12-a-card: A card", false, [["Open PR", PULL], ["Open in Linear", LINEAR]]],
  ["limit-wait", { ...CARD, summary: "build waits for the weekly limit, until Mon 6am", issue: LINEAR }, "lab-12-a-card: A card", true, [["Open in Linear", LINEAR]]],
  ["started", { ...CARD, summary: "Started, at plan" }, "lab-12-a-card: A card", true, []],
  ["pr-opened", { ...CARD, summary: `pr opened its pull request, ${PULL}`, pull: PULL }, "lab-12-a-card: A card", true, [["Open PR", PULL]]],
  ["merged", { ...CARD, summary: `Merged, ${PULL}`, pull: PULL }, "lab-12-a-card: A card", true, [["Open PR", PULL]]],
  ["routine-ended", { repo: "/repo", routine: "flaky-tests", summary: "flaky-tests ended: none flaky" }, "Routine flaky-tests", true, []],
];
for (const [event, fields, head, silent, links] of EVENTS) {
  test(`a ${event} event is sent to the paired chat once, ${silent ? "with no sound" : "with sound"}, with its card, why, and links`, async (t) => {
    const { telegram } = fresh(t);
    const notifier = await startNotifier(t, telegram);
    noteEvent(event, () => fields);
    await until("the message is sent", () => sentOf(telegram).length === 1);
    await wait(1200); // It is sent only once.
    const [sent, ...more] = sentOf(telegram);
    assert.deepEqual(more, []);
    assert.deepEqual([sent!.body.chat_id, textOf(sent!), sent!.body.disable_notification ?? false], [PAIRED, `${head}\n${fields.summary}`, silent]);
    assert.deepEqual(buttonsOf(sent!).map(({ text, url }) => [text, url]), links);
    assert.equal(await notifier.stop(), 130);
  });
}

/** The id of the last line of the events file. */
const lastEventId = () => (JSON.parse(readFileSync(path.join(homedir(), ".hive/events.jsonl"), "utf8").trim().split("\n").at(-1)!) as { id: string }).id;

/** Waits until the notifier has seen to the last event written, sent or not, and a few passes more. */
async function seenToLast(saved: (name: string) => string | null) {
  const last = lastEventId();
  await until("the notifier has seen to the last event", () => (JSON.parse(saved("events") ?? "null") as { id: string } | null)?.id === last);
  await wait(1200); // Several passes, so that nothing more is sent, and nothing is said again.
}

const DEFAULTS = ["needs-human", "failed", "waiting-on-you", "limit-wait"];

/** Each row is how `~/.hive/notify` is, the events that are then sent, and what the notifier's output says once of it, if anything. */
const SWITCHES: [name: string, notify: string | null | { folder: true }, sent: string[], says: RegExp | null][] = [
  ["no file", null, DEFAULTS, null],
  ["a file that names merged, with a note and a blank line", "  merged  \n\n# a note\n", ["merged"], null],
  ["an empty file", "", [], null],
  ["a file with a line that names no event", "needs-human\nbogus\n", DEFAULTS, /has a line that names no event: "bogus"/],
  ["a folder in place of the file", { folder: true }, DEFAULTS, /can't be read: EISDIR/],
];
for (const [name, notify, sent, says] of SWITCHES) {
  test(`with ${name} at ~/.hive/notify, the notifier sends ${sent.join(", ") || "no event"}, and passes over the others`, async (t) => {
    const { telegram, saved } = fresh(t, { notify });
    const notifier = await startNotifier(t, telegram);
    for (const [event, fields] of EVENTS) noteEvent(event, () => fields);
    await seenToLast(saved);
    const summaries = new Map(EVENTS.map(([event, fields]) => [fields.summary, event]));
    assert.deepEqual(sentOf(telegram).map((message) => summaries.get(textOf(message).split("\n")[1]!)), EVENTS.map(([event]) => event).filter((event) => sent.includes(event)));
    const problems = notifier.said().split("\n").filter((line) => line.includes(NOTIFY));
    if (says === null) assert.deepEqual(problems, [], notifier.said());
    else {
      assert.equal(problems.length, 1, notifier.said());
      assert.match(problems[0]!, says);
      assert.match(problems[0]!, /so the notifier sends the defaults: needs-human, failed, waiting-on-you, limit-wait\./);
      for (const event of ALL) assert.ok(problems[0]!.includes(event), `${event} isn't in ${problems[0]}`);
    }
    assert.equal(await notifier.stop(), 130);
  });
}

test("a change to ~/.hive/notify applies from the next event, with no restart of the notifier", async (t) => {
  const { telegram, saved } = fresh(t, { notify: "" });
  const notifier = await startNotifier(t, telegram);
  noteEvent("failed", () => ({ ...CARD, summary: "Before" }));
  await seenToLast(saved);
  assert.deepEqual(sentOf(telegram), []);
  writeFileSync(NOTIFY, "failed\n");
  noteEvent("failed", () => ({ ...CARD, summary: "After" }));
  await seenToLast(saved);
  assert.deepEqual(sentOf(telegram).map((message) => textOf(message).split("\n")[1]), ["After"]);
  assert.equal(await notifier.stop(), 130);
});

test("with no chat paired, the events are passed over and nothing is sent", async (t) => {
  const { telegram, saved } = fresh(t, { paired: false });
  const notifier = await startNotifier(t, telegram);
  noteEvent("failed", () => ({ ...CARD, summary: "build failed: No." }));
  await until("the event is passed over", () => saved("events")?.includes('"id"') === true && JSON.parse(saved("events")!).id !== "");
  assert.deepEqual(sentOf(telegram), []);
  assert.equal(await notifier.stop(), 130);
});

test("across a restart of the notifier, no event is sent twice and none written while it was off is lost", async (t) => {
  const { telegram } = fresh(t);
  const note = (n: number) => noteEvent("started", () => ({ ...CARD, summary: `Event ${n}` }));
  let notifier = await startNotifier(t, telegram);
  note(1);
  note(2);
  await until("two are sent", () => sentOf(telegram).length === 2);
  assert.equal(await notifier.stop(), 130);
  note(3);
  note(4);
  notifier = await startNotifier(t, telegram);
  await until("four are sent", () => sentOf(telegram).length >= 4);
  await wait(1200);
  assert.deepEqual(sentOf(telegram).map((sent) => textOf(sent).split("\n")[1]), ["Event 1", "Event 2", "Event 3", "Event 4"]);
  assert.equal(await notifier.stop(), 130);
});

test("a notifier that has never read the events sends none from before it started", async (t) => {
  const { telegram } = fresh(t);
  noteEvent("started", () => ({ ...CARD, summary: "Before" }));
  noteEvent("started", () => ({ ...CARD, summary: "Also before" }));
  const notifier = await startNotifier(t, telegram);
  noteEvent("started", () => ({ ...CARD, summary: "After" }));
  await until("one is sent", () => sentOf(telegram).length === 1);
  await wait(1200);
  assert.deepEqual(sentOf(telegram).map((sent) => textOf(sent).split("\n")[1]), ["After"]);
  assert.equal(await notifier.stop(), 130);
});

/** Each row is when the line that the notifier last saw to was written, now that trimming has taken it away, and the lines that are then sent. The file has lines written at 10:00, 10:01 and 10:02. */
const TRIMMED: [what: string, time: string, sent: string[]][] = [
  ["between two lines", "2026-12-19T10:00:30.000Z", ["At 10:01", "At 10:02"]],
  ["at the same time as the next line, written by another hive", "2026-12-19T10:01:00.000Z", ["At 10:01", "At 10:02"]],
];
for (const [what, time, sent] of TRIMMED) {
  test(`once the line it last saw to was trimmed away, written ${what}, the notifier goes on from that line's time`, async (t) => {
    const { telegram } = fresh(t);
    const lines = ["10:00", "10:01", "10:02"].map((at, i) => ({ id: `kept-${i}`, time: `2026-12-19T${at}:00.000Z`, event: "started", ...CARD, summary: `At ${at}` }));
    writeFileSync(path.join(homedir(), ".hive/events.jsonl"), lines.map((line) => `${JSON.stringify(line)}\n`).join(""));
    writeFileSync(path.join(homedir(), ".hive/notifier/events"), `${JSON.stringify({ id: "trimmed", time })}\n`);
    const notifier = await startNotifier(t, telegram);
    await until("they are sent", () => sentOf(telegram).length >= sent.length);
    await wait(1200);
    assert.deepEqual(sentOf(telegram).map((message) => textOf(message).split("\n")[1]), sent);
    assert.equal(await notifier.stop(), 130);
  });
}

/** A card in a worktree of a new repo, with these hand-offs, through `factory`. */
function cardWith(t: TestContext, handoffs: Run["handoffs"], factory = FACTORY): string {
  const { checkout } = clonedRepo(t);
  const { folder } = makeWorktree(checkout, "A card");
  saveRun({ ...newRun("A card", folder), factory, handoffs });
  return folder;
}

const QUESTION: Run["handoffs"] = [{ step: "plan", text: "Text or a number?", next: null, needsHuman: true, recommends: true, session: "main", answers: [] }];

/** A factory whose plan step has a gate after it. */
function gated(t: TestContext): string {
  const factory = copyOfFactory(t);
  swap(factory, "factory.yaml", PLAN_GATE, "approval: { prompt: Approve the plan., outputs: Approved. }");
  return factory;
}

/** A card that has been set up at a stand, and what was noted of it. */
interface Card {
  folder: string;
  /** What has happened to it so far, which a stale press leaves as it is. */
  state: () => unknown;
}

/** Each way to act on a card: its name, the button it presses or the reply, how the card is set up, the event that is noted of it, what has happened once the command ran, what the message then says, what moves the card on before the press, and why a stale press is refused. */
interface Way {
  name: string;
  /** A letter of a button, or the text of a reply. */
  does: { button: string } | { reply: string };
  setUp: (t: TestContext) => Promise<Card & { finish?: () => void }>;
  event: EventName;
  done: (card: Card) => boolean;
  says: string;
  moveOn: (folder: string) => void;
  stale: RegExp;
}

const hiveIn = (folder: string, ...args: string[]) => spawnSync(process.execPath, [CLI, ...args], { cwd: folder, encoding: "utf8", timeout: LIMIT });
const answersOf = (folder: string) => readRun(folder)!.handoffs[0]!.answers;

const WAYS: Way[] = [
  {
    name: "Yes, on a question whose step recommends something",
    does: { button: "Yes" },
    setUp: async (t) => {
      fakeClaude(t, [answered("main", { status: "needs-human", handoff: "Again?" })]);
      const folder = cardWith(t, QUESTION);
      return { folder, state: () => readRun(folder)!.handoffs };
    },
    event: "needs-human",
    done: ({ folder }) => answersOf(folder).includes("yes") && readRun(folder)!.handoffs.length === 2,
    says: "Sent: hive answer yes",
    moveOn: (folder) => hiveIn(folder, "answer", "Something else"),
    stale: /^Not sent: this was already answered\. It is now Asking: plan asks: Again\?$/,
  },
  {
    name: "Approve, at a gate",
    does: { button: "Approve" },
    setUp: async (t) => {
      fakeClaude(t, [asks]);
      const folder = cardWith(t, [{ step: "plan", text: "The plan.", next: "build", session: "main", answers: [] }], gated(t));
      return { folder, state: () => readRun(folder)!.handoffs };
    },
    event: "needs-human",
    done: ({ folder }) => answersOf(folder).includes("approve") && readRun(folder)!.handoffs.length === 2,
    says: "Sent: hive answer approve",
    moveOn: (folder) => hiveIn(folder, "answer", "approve"),
    stale: /^Not sent: this was already answered\. It is now Asking: build asks: Text or a number\?$/,
  },
  {
    name: "a reply, to a question",
    does: { reply: "Make it a number." },
    setUp: async (t) => {
      fakeClaude(t, [answered("main", { status: "needs-human", handoff: "Again?" })]);
      const folder = cardWith(t, QUESTION);
      return { folder, state: () => readRun(folder)!.handoffs };
    },
    event: "needs-human",
    done: ({ folder }) => answersOf(folder).includes("Make it a number.") && readRun(folder)!.handoffs.length === 2,
    says: 'Sent: hive answer "Make it a number."',
    moveOn: (folder) => hiveIn(folder, "answer", "Something else"),
    stale: /^Not sent: this was already answered\. It is now Asking: plan asks: Again\?$/,
  },
  {
    name: "Resume, on a failed card",
    does: { button: "Resume" },
    setUp: async (t) => {
      const claude = fakeClaude(t, [asks]);
      const folder = cardWith(t, [{ step: "plan", text: "No.", next: null, session: "main", answers: [] }]);
      return { folder, state: () => [readRun(folder)!.handoffs, claude.calls().length] };
    },
    event: "failed",
    done: ({ folder }) => readRun(folder)!.handoffs.length === 2,
    says: "Sent: hive resume",
    moveOn: (folder) => hiveIn(folder, "resume"),
    stale: /^Not sent: the card is no longer stuck where it was\. It is now Asking: plan asks: Text or a number\?$/,
  },
  {
    name: "Stop, on a working card",
    does: { button: "Stop" },
    setUp: async (t) => {
      const { started, finish } = workingClaude(t);
      const { checkout } = clonedRepo(t);
      const folder = path.join(`${checkout}-worktrees`, "a-card");
      // It has a process group of its own, as in a terminal.
      const running = spawn(process.execPath, [CLI, "run", FACTORY, "A card"], { cwd: checkout, stdio: "ignore", detached: true });
      t.after(() => {
        try {
          process.kill(-running.pid!, "SIGKILL");
        } catch {} // It has ended.
      });
      await until("the card is working", () => existsSync(started));
      remember();
      return { folder, state: () => [holdOf(folder).isOn(), cardsOf([folder]).cards[0]!.status], finish };
    },
    event: "started",
    done: ({ folder }) => holdOf(folder).isOn() && cardsOf([folder]).cards[0]!.status === "Stuck",
    says: "Sent: hive stop",
    moveOn: (folder) => hiveIn(folder, "stop"),
    stale: /^Not sent: the card is no longer working where it was\. It is now Stuck: stopped before plan was done\.$/,
  },
];

/** Sets the card up, notes its event, and gives back the message that was sent of it, and how to act on it from a chat, as a user who is the chat by default. With `pairing`, that chat is paired so. */
async function sentFor(t: TestContext, way: Way, pairing?: Pairing) {
  const { telegram } = fresh(t, pairing === undefined ? {} : { pairing });
  const card = await way.setUp(t); // First, so that the hives that the notifier runs have its claude.
  const notifier = await startNotifier(t, telegram);
  noteEvent(way.event, () => ({ repo: "/repo", card: "a-card", title: "A card", worktree: card.folder, summary: "What happened", recommends: true }));
  await until("the message is sent", () => sentOf(telegram).length >= 1);
  const message = sentOf(telegram).length; // Its id, as the fake gives it.
  const sent = sentOf(telegram).at(-1)!;
  await kept(message);
  const data = (name: string) => buttonsOf(sent).find(({ text }) => text === name)?.callback_data ?? assert.fail(`no ${name} in ${JSON.stringify(buttonsOf(sent))}`);
  /** Acts on the message from `chat`, as `sender`, which is the chat's own id by default. Only a reply can be sent as the chat, as an anonymous admin's is. */
  const act = (chat: number, sender: Sender = chat) => ("button" in way.does ? telegram.press(chat, message, data(way.does.button), sender === "anonymous" ? assert.fail("a press is always by a user") : sender) : telegram.reply(chat, message, way.does.reply, sender));
  return { telegram, notifier, card, sent, act };
}

/** The text that the message was edited to say, once it was. */
async function editedTo(telegram: FakeTelegram, notifier: Notifier, folder: string): Promise<string> {
  await waitOr("the message is edited", () => editsOf(telegram).length > 0, 30, () => whyNot(telegram, notifier, folder));
  const [edit] = editsOf(telegram);
  return textOf(edit!);
}

for (const way of WAYS) {
  test(`${way.name} runs the Dashboard's command in the card's worktree, and the message says what was sent`, async (t) => {
    const { telegram, notifier, card, sent, act } = await sentFor(t, way);
    act(PAIRED);
    const edited = await editedTo(telegram, notifier, card.folder);
    assert.equal(edited, `${textOf(sent)}\n\n${way.says}`, notifier.said());
    await waitOr("the command has run", () => way.done(card), 30, () => whyNot(telegram, notifier, card.folder));
    const [edit] = editsOf(telegram);
    assert.deepEqual(buttonsOf(edit!).filter(({ callback_data }) => callback_data !== undefined), [], "its action buttons are gone");
    for (const { callback_data } of telegram.asked().flatMap(buttonsOf)) if (callback_data !== undefined) assert.ok(Buffer.byteLength(callback_data) <= 64, callback_data);
    if ("button" in way.does) assert.equal(telegram.asked().filter(({ method }) => method === "answerCallbackQuery").length, 1);
    await until("the run has settled", () => way.done(card));
    assert.equal(await notifier.stop(), 130);
  });

  test(`${way.name} runs nothing once the card no longer stands as it did, and the message says so`, async (t) => {
    const { telegram, notifier, card, act } = await sentFor(t, way);
    way.moveOn(card.folder);
    const before = JSON.stringify(card.state());
    act(PAIRED);
    assert.match((await editedTo(telegram, notifier, card.folder)).split("\n\n").at(-1)!, way.stale);
    await wait(500);
    assert.equal(JSON.stringify(card.state()), before);
    assert.equal(await notifier.stop(), 130);
  });
}

test("Yes on a message already sent still runs the Dashboard's command once every event is switched off", async (t) => {
  const way = WAYS.find(({ does }) => "button" in does && does.button === "Yes")!;
  const { telegram, notifier, card, sent, act } = await sentFor(t, way);
  writeNotify("");
  await wait(1200); // Several passes of the notifier, which read the switches.
  act(PAIRED);
  assert.equal(await editedTo(telegram, notifier, card.folder), `${textOf(sent)}\n\n${way.says}`, notifier.said());
  await waitOr("the command has run", () => way.done(card), 30, () => whyNot(telegram, notifier, card.folder));
  assert.equal(await notifier.stop(), 130);
});

test("a Stop sent as a card worked doesn't stop it once a step has handed off and it works again", async (t) => {
  fakeClaude(t, [asks]);
  const folder = cardWith(t, []);
  const working = { folder, status: "Working", text: "plan", asks: null, answer: null, resume: null, stop: { key: folder, command: ["node", CLI, "stop"] } } as unknown as DashboardCard;
  const event = { id: "1", time: new Date().toISOString(), event: "started", repo: "/repo", card: "a-card", title: "A card", worktree: folder, summary: "Started, at plan" } as const;
  const { keys } = messageOf(event, working, 1);
  const sent: Sent = { n: 1, chat: String(PAIRED), message: 1, at: Date.now(), text: "", links: [], worktree: folder, keys };
  assert.deepEqual(wayOf(sent, { letter: "s" }, working), { command: ["node", CLI, "stop"], shown: "hive stop" });
  const run = readRun(folder)!;
  appendFileSync(fileOf(folder), "\n");
  assert.deepEqual(wayOf(sent, { letter: "s" }, working), { command: ["node", CLI, "stop"], shown: "hive stop" }, "also once something else has changed its run");
  saveRun({ ...run, handoffs: [{ step: "plan", text: "The plan.", next: "build", session: "main", answers: [] }] });
  assert.deepEqual(wayOf(sent, { letter: "s" }, { ...working, text: "build" }), { not: "Not sent: the card is no longer working where it was. It is now Working: build." });
});

test("a press whose card still stands as it did, but whose command refuses, runs nothing, and the message says what the command said", async (t) => {
  // A card whose breakdown isn't finished: the Dashboard offers Resume, and hive resume fails, since GitHub refuses to read its issue.
  const resume = WAYS.find(({ name }) => name.startsWith("Resume"))!;
  const broken: Way = {
    ...resume,
    setUp: async (inner) => {
      const { gh, folder } = leftSliced(inner);
      gh.answers = [new Error("No access.")];
      return { folder, state: () => readRun(folder)!.handoffs[0]!.slices }; // hive resume notes that it was asked, as it does from a terminal, and makes no sub-issue.
    },
  };
  const { telegram, notifier, card, act } = await sentFor(t, broken);
  assert.equal(cardsOf([card.folder]).cards[0]!.text, "its breakdown into sub-issues isn't finished");
  const before = JSON.stringify(card.state());
  act(PAIRED);
  const outcome = (await editedTo(telegram, notifier, card.folder)).split("\n\n").slice(1).join("\n\n");
  assert.ok(outcome.startsWith("Not sent: hive resume failed: "), outcome);
  assert.ok(outcome.includes("The breakdown isn't finished."), outcome);
  assert.equal(JSON.stringify(card.state()), before);
  assert.equal(await notifier.stop(), 130);
});

test("a press and a reply from a chat that isn't paired do nothing, and only that chat's id is noted", async (t) => {
  const way = WAYS[0]!;
  const { telegram, notifier, card, sent } = await sentFor(t, way);
  const before = JSON.stringify(card.state());
  const data = buttonsOf(sent).find(({ text }) => text === "Yes")!.callback_data!;
  telegram.press(OTHER, sentOf(telegram).length, data);
  telegram.reply(OTHER, sentOf(telegram).length, "my secret words");
  await until("both are taken", () => notifier.said().split(`Ignored an update from chat ${OTHER}, which isn't paired.`).length === 3);
  await wait(500);
  assert.equal(JSON.stringify(card.state()), before);
  assert.deepEqual(telegram.asked().filter(({ method }) => method === "editMessageText" || method === "answerCallbackQuery"), []);
  assert.ok(!notifier.said().includes("my secret words"));
  assert.equal(await notifier.stop(), 130);
});

/** A group, whose ids Telegram makes negative, and a member of it who didn't pair it. */
const GROUP = -1001234567890;
const MEMBER = 333;

const notPaired = (user: number) => `Ignored an update from user ${user} in chat ${GROUP}, who didn't pair it.`;
const pairAgain = "To act from it, pair it again:\n  hive notifier unpair\n  hive notifier pair";
const older = (user: number) => `Ignored an update from user ${user} in chat ${GROUP}, which an older hive paired without keeping who paired it. ${pairAgain}`;
const unreadable = (user: number) => `Ignored an update from user ${user} in chat ${GROUP}, since who paired it can't be read from ~/.hive/notifier/user. ${pairAgain}`;

/** Each row is who acts in the group, how, the user that the notifier keeps as who paired it, null for none kept, as by an older hive, or "empty" for a `user` file with nothing in it, and the line it notes in place of running the command, or null when it runs it. */
const MEMBERS: [what: string, way: Way, user: Pairing["user"], sender: Sender, line: string | null][] = [
  ["the member who paired the group presses Yes, which runs", WAYS[0]!, PAIRED, PAIRED, null],
  ["another member presses Yes", WAYS[0]!, PAIRED, MEMBER, notPaired(MEMBER)],
  ["another member replies", WAYS[2]!, PAIRED, MEMBER, notPaired(MEMBER)],
  ["an anonymous admin replies, as the group and not as one person", WAYS[2]!, PAIRED, "anonymous", `Ignored an update in chat ${GROUP} that no one person sent.`],
  ["the member who paired the group with an older hive, which kept no user, presses Yes", WAYS[0]!, null, PAIRED, older(PAIRED)],
  ["the member who paired the group presses Yes while the user file is empty", WAYS[0]!, "empty", PAIRED, unreadable(PAIRED)],
];
for (const [what, way, user, sender, line] of MEMBERS) {
  test(`in a paired group, ${what}${line === null ? "" : ", which does nothing, and only the user's and the chat's ids are noted"}`, async (t) => {
    const { telegram, notifier, card, sent, act } = await sentFor(t, way, { chat: GROUP, user });
    assert.equal(sent.body.chat_id, GROUP);
    if (line === null) {
      act(GROUP, sender);
      assert.equal(await editedTo(telegram, notifier, card.folder), `${textOf(sent)}\n\n${way.says}`, notifier.said());
      await waitOr("the command has run", () => way.done(card), 30, () => whyNot(telegram, notifier, card.folder));
      await until("the run has settled", () => way.done(card));
    } else {
      const before = JSON.stringify(card.state());
      act(GROUP, sender);
      await until("it is taken", () => notifier.said().includes(line));
      await wait(500);
      assert.equal(JSON.stringify(card.state()), before);
      assert.deepEqual(telegram.asked().filter(({ method }) => method === "editMessageText" || method === "answerCallbackQuery"), []);
      assert.equal(sentOf(telegram).length, 1);
      if ("reply" in way.does) assert.ok(!notifier.said().includes(way.does.reply));
    }
    assert.equal(await notifier.stop(), 130);
  });
}

test("when Telegram can't be reached, the notifier tries the event again until it is sent once, and noting it waits for nothing", async (t) => {
  const { telegram } = fresh(t);
  const notifier = await startNotifier(t, telegram);
  telegram.fail("throws");
  const begun = Date.now();
  noteEvent("failed", () => ({ ...CARD, summary: "build failed: No." }));
  assert.ok(Date.now() - begun < 500, "noting the event waits for nothing");
  await until("the notifier says it tries again", () => /Telegram couldn't be reached for sendMessage\. .*\nIt tries again in 5 seconds\./.test(notifier.said()));
  telegram.fail(null);
  await until("the message is sent", () => sentOf(telegram).length === 1, 20);
  await wait(1200);
  assert.equal(sentOf(telegram).length, 1);
  assert.equal(await notifier.stop(), 130);
});

test("a message that Telegram refuses is passed over, and the next event is sent", async (t) => {
  const { telegram } = fresh(t);
  const notifier = await startNotifier(t, telegram);
  telegram.fail("rejects");
  noteEvent("failed", () => ({ ...CARD, summary: "Refused" }));
  await until("the notifier says why", () => notifier.said().includes("Telegram couldn't do sendMessage: Bad Request: chat not found\nThe failed event of lab-12-a-card isn't sent."));
  telegram.fail(null);
  noteEvent("failed", () => ({ ...CARD, summary: "Sent" }));
  await until("the next is sent", () => sentOf(telegram).length === 1);
  await wait(1200);
  assert.deepEqual(sentOf(telegram).map((sent) => textOf(sent).split("\n")[1]), ["Sent"]);
  assert.equal(await notifier.stop(), 130);
});
