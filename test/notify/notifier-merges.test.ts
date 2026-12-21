// Starts hive: notifier
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import type { TestContext } from "node:test";
import { noteEvent } from "../../src/card/events.ts";
import type { Event, EventName } from "../../src/card/events.ts";
import { readPull } from "../../src/git/pulls.ts";
import { messageOf } from "../../src/notify/cards.ts";
import { heldLines, offerOf, whyUnmergeable } from "../../src/notify/merge.ts";
import { saveRun } from "../../src/card/run-file.ts";
import { makeWorktree } from "../../src/git/worktree.ts";
import { CLI, test, until } from "../dispatching.ts";
import { clonedRepo, fakeGh, ghPull, newRun } from "../fake-claude.ts";
import { fakeTelegram } from "../fake-telegram.ts";
import type { Asked, FakeTelegram } from "../fake-telegram.ts";
import { commitFiles } from "../fake-watch.ts";
import { kept } from "./notifier-shared.ts";

const PAIRED = 111;
const URL = "https://gh.test/1";
const LINEAR = "https://linear.app/acme/issue/LAB-12/a-card";
const CARD = `LAB-12 A card\n\nLink: ${LINEAR}`;

/** A group, whose ids Telegram makes negative, and a member of it who didn't pair it. */
const GROUP = -1001234567890;
const MEMBER = 333;

/** The notifier's own folder and the events file, each fresh for the test, with a chat paired, and the fake Telegram. With `group`, the chat GROUP is paired, by the user PAIRED, and else the private chat PAIRED, as a hive from before it kept who paired it pairs it. */
function fresh(t: TestContext, group = false): FakeTelegram {
  const folder = path.join(homedir(), ".hive/notifier");
  const clear = () => {
    rmSync(folder, { recursive: true, force: true });
    rmSync(path.join(homedir(), ".hive/events.jsonl"), { force: true });
  };
  clear();
  t.after(clear);
  mkdirSync(folder, { recursive: true });
  writeFileSync(path.join(folder, "chat"), `${group ? GROUP : PAIRED}\n`);
  if (group) writeFileSync(path.join(folder, "user"), `${PAIRED}\n`);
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

/**
 * A card of the issue LAB-12 whose pull request waits for the human: its
 * worktree has a commit that changes hive.yaml and README.md, and the fake gh
 * has its pull request, open and ready to merge, with that commit. `pull` sets
 * what GitHub says of it, with `change` on top of that.
 */
function waiting(t: TestContext) {
  const gh = fakeGh(t);
  const { checkout } = clonedRepo(t);
  const { folder, branch } = makeWorktree(checkout, "A card");
  const commit = commitFiles(folder, "hive.yaml", "README.md");
  saveRun({ ...newRun(CARD, folder), handoffs: [] });
  const pull = (change: object = {}) => gh.set({ [branch]: ghPull({ headRefOid: commit, ...change }) });
  pull();
  const event = (name: EventName = "waiting-on-you"): Event => ({ id: randomUUID(), time: new Date().toISOString(), event: name, repo: checkout, card: "a-card", title: "A card", worktree: folder, summary: "Needs you: it changes hive.yaml, so it waits for you to merge it", pull: URL, issue: LINEAR });
  return { checkout, folder, branch, commit, gh, pull, event };
}

const sentOf = (telegram: FakeTelegram) => telegram.asked().filter(({ method }) => method === "sendMessage");
const editsOf = (telegram: FakeTelegram) => telegram.asked().filter(({ method }) => method === "editMessageText");
const textOf = ({ body }: Asked) => body.text as string;
const buttonsOf = ({ body }: Asked) => ((body.reply_markup as { inline_keyboard: Record<string, string>[][] } | undefined)?.inline_keyboard ?? []).flat();
const actionsOf = (asked: Asked) => buttonsOf(asked).filter(({ callback_data }) => callback_data !== undefined).map(({ text }) => text);
const linksOf = (asked: Asked) => buttonsOf(asked).filter(({ url }) => url !== undefined);

const FAILURE = { checks: [{ name: "tests", state: "FAILURE" }] };
const RUNNING = { checks: [{ name: "tests", state: "IN_PROGRESS" }] };

/** Each row is the event, what GitHub says of its pull request beside a ready one, why that can't merge now, or null when it can, and whether the message offers Merge. */
const OFFERS: [what: string, event: EventName, change: object, why: string | null, shown: boolean][] = [
  ["a ready pull request", "waiting-on-you", {}, null, true],
  ["a failed check", "waiting-on-you", FAILURE, "its check tests failed", false],
  ["checks that run", "waiting-on-you", RUNNING, "its checks are running", false],
  ["no check", "waiting-on-you", { checks: [] }, "no check has run on it", false],
  ["a conflict", "waiting-on-you", { mergeable: "CONFLICTING" }, "it conflicts with main", false],
  ["a conflict GitHub doesn't know of yet", "waiting-on-you", { mergeable: "UNKNOWN" }, "GitHub doesn't know yet whether it conflicts with main", false],
  ["GitHub's rules blocking it", "waiting-on-you", { mergeStateStatus: "BLOCKED" }, "GitHub's rules block it", false],
  ["a branch behind its base", "waiting-on-you", { mergeStateStatus: "BEHIND" }, "its branch is behind main", false],
  ["a merged pull request", "waiting-on-you", { state: "MERGED" }, "it has merged already", false],
  ["a closed pull request", "waiting-on-you", { state: "CLOSED" }, "it is closed", false],
  ["a ready pull request, on a question", "needs-human", {}, null, false],
];
for (const [what, name, change, why, shown] of OFFERS) {
  test(`with ${what}, the message ${shown ? "offers" : "doesn't offer"} Merge`, async (t) => {
    const card = waiting(t);
    card.pull(change);
    assert.equal(whyUnmergeable((await readPull({ folder: card.folder, branch: card.branch }, "2026-01-01T00:00:00.000Z"))!), why);
    const event = card.event(name);
    const offer = await offerOf(event, null);
    const { sending, merge } = messageOf(event, null, 1, offer);
    const merges = (sending.buttons ?? []).flat().filter((button) => button.text === "Merge");
    assert.deepEqual(merges, shown ? [{ text: "Merge", data: "1:m" }] : []);
    assert.deepEqual(merge, shown ? { url: URL, commit: card.commit, base: "main", name: "a-card" } : undefined);
  });
}

const many = Array.from({ length: 12 }, (_, i) => `.github/workflows/${i}.yml`);
/** Each row is the held-back files that a pull request changes, and the lines that its message has of them. */
const HELD: [what: string, held: string[], lines: string][] = [
  ["none", [], `Changes no held-back path.\nDiff: ${URL}/files`],
  ["one", ["hive.yaml"], `Changes these held-back paths:\nhive.yaml\nDiff: ${URL}/files`],
  ["twelve", many, `Changes these held-back paths:\n${many.slice(0, 10).join("\n")}\nand 2 more\nDiff: ${URL}/files`],
];
for (const [what, held, lines] of HELD) {
  test(`a message that offers Merge of a pull request that changes ${what} of the held-back paths names at most 10, with the link to the diff`, async () => {
    assert.equal(heldLines({ url: URL, commit: "c1", base: "main", name: "LAB-12", held }), lines);
  });
}

/** Sends the message of a card whose pull request waits for the human, and gives back how to press its buttons, as the user who paired the chat by default. With `group`, the chat is a group, as `fresh` has it. */
async function sent(t: TestContext, group = false) {
  const telegram = fresh(t, group);
  const card = waiting(t); // First, so that the notifier has its gh.
  const notifier = await startNotifier(t, telegram);
  telegram.slow(500); // As on a busy machine: the notifier keeps the message well after the fake has it.
  const { id: _id, time: _time, event: name, ...fields } = card.event(); // noteEvent gives it an id and a time of its own.
  noteEvent(name, () => fields);
  await until("the message is sent", () => sentOf(telegram).length === 1);
  const message = sentOf(telegram)[0]!;
  await kept(1);
  const press = (letter: string, sender = PAIRED) => telegram.press(group ? GROUP : PAIRED, 1, `1:${letter}`, sender);
  const edited = async (count: number) => {
    await until(`the message is edited ${count} times`, () => editsOf(telegram).length >= count, 30);
    return editsOf(telegram)[count - 1]!;
  };
  return { telegram, notifier, card, message, press, edited };
}

/** Each row is the letter of a Merge button: the one that messages have, and the one under the question that older messages may still show. */
const MERGES: [what: string, letter: string][] = [
  ["Merge", "m"],
  ["the Merge under an older message's question", "g"],
];
for (const [what, letter] of MERGES) {
  test(`a pull request that waits for you is merged in one tap on ${what}`, async (t) => {
    const { telegram, notifier, card, message, press, edited } = await sent(t);
    const text = textOf(message);
    assert.ok(text.endsWith(`\n\nChanges these held-back paths:\nhive.yaml\nDiff: ${URL}/files`), text);
    assert.ok(!text.includes("README.md"), text);
    assert.deepEqual(actionsOf(message).filter((action) => action === "Merge" || action === "Cancel"), ["Merge"], JSON.stringify(buttonsOf(message)));

    press(letter);
    const merged = await edited(1);
    assert.equal(textOf(merged), `${text}\n\nMerged into main.`, notifier.said());
    assert.deepEqual(actionsOf(merged), []);
    assert.deepEqual(linksOf(merged), linksOf(message));
    assert.deepEqual(card.gh.merges().map(({ asked }) => asked), [`${URL} --squash --match-head-commit ${card.commit}`]);
    assert.equal(await notifier.stop(), 130);
    assert.equal(editsOf(telegram).length, 1);
  });
}

test("in a paired group, a tap on Merge by a member who didn't pair it merges nothing, and only the user's and the chat's ids are noted", async (t) => {
  const { telegram, notifier, card, message, press } = await sent(t, true);
  assert.equal(message.body.chat_id, GROUP);
  assert.deepEqual(actionsOf(message).filter((action) => action === "Merge"), ["Merge"]);
  press("m", MEMBER);
  await until("the tap is taken", () => notifier.said().includes(`Ignored an update from user ${MEMBER} in chat ${GROUP}, who didn't pair it.`));
  await new Promise((resolve) => setTimeout(resolve, 500));
  assert.deepEqual(card.gh.merges(), []);
  assert.deepEqual(telegram.asked().filter(({ method }) => method === "editMessageText" || method === "answerCallbackQuery"), []);
  assert.equal(sentOf(telegram).length, 1);
  assert.equal(await notifier.stop(), 130);
});

test("Cancel under an older message's question puts the message back, and its Merge then merges in one tap", async (t) => {
  const { notifier, card, message, press, edited } = await sent(t);
  press("x");
  const back = await edited(1);
  assert.equal(textOf(back), textOf(message));
  assert.deepEqual(buttonsOf(back), buttonsOf(message));
  assert.deepEqual(card.gh.merges(), []);

  press("m");
  const merged = await edited(2);
  assert.equal(textOf(merged), `${textOf(message)}\n\nMerged into main.`, notifier.said());
  assert.deepEqual(card.gh.merges().map(({ asked }) => asked), [`${URL} --squash --match-head-commit ${card.commit}`]);
  assert.equal(await notifier.stop(), 130);
});

test("a second tap on Merge merges nothing more, and leaves the message saying that it merged", async (t) => {
  const { telegram, notifier, card, message, press, edited } = await sent(t);
  press("m");
  press("g");
  await until("the second tap is passed over", () => notifier.said().includes(`Passed over another tap on Merge of ${URL}, which merged already.`), 30);
  const merged = await edited(1);
  assert.equal(textOf(merged), `${textOf(message)}\n\nMerged into main.`, notifier.said());
  assert.equal(editsOf(telegram).length, 1, notifier.said());
  assert.deepEqual(card.gh.merges().map(({ asked }) => asked), [`${URL} --squash --match-head-commit ${card.commit}`]);
  assert.equal(await notifier.stop(), 130);
});

/** Each row is what changed after the message was sent, before the tap, why it then isn't merged, and whether gh was asked to merge it. */
const CHANGES: [what: string, change: (card: ReturnType<typeof waiting>) => void, why: (commit: string) => string, asked: boolean][] = [
  ["its head moved", ({ pull }) => pull({ headRefOid: "c2c2c2c2c2" }), (commit) => `its newest commit is now c2c2c2c, not ${commit.slice(0, 7)} as this message showed`, false],
  ["a check failed", ({ pull }) => pull(FAILURE), () => "its check tests failed", false],
  ["its checks run again", ({ pull }) => pull(RUNNING), () => "its checks are running", false],
  ["it merged", ({ pull }) => pull({ state: "MERGED" }), () => "it has merged already", false],
  ["it was closed", ({ pull }) => pull({ state: "CLOSED" }), () => "it is closed", false],
  ["it conflicts", ({ pull }) => pull({ mergeable: "CONFLICTING" }), () => "it conflicts with main", false],
  ["GitHub's rules block it", ({ pull }) => pull({ mergeStateStatus: "BLOCKED" }), () => "GitHub's rules block it", false],
  ["the worktree is gone", ({ folder }) => rmSync(folder, { recursive: true, force: true }), () => "the card's worktree is gone", false],
  ["the card has another pull request", ({ pull }) => pull({ url: "https://gh.test/2" }), () => "it is no longer the card's pull request", false],
  ["GitHub refuses the merge", ({ pull }) => pull({ refuses: "Head branch was modified. Review and try the merge again." }), () => "hive couldn't merge it: Head branch was modified. Review and try the merge again", true],
];
for (const [what, change, why, asked] of CHANGES) {
  test(`when ${what} after the message was sent, a tap on Merge merges nothing, and the message says why`, async (t) => {
    const { notifier, card, message, press, edited } = await sent(t);
    change(card);
    press("m");
    const outcome = await edited(1);
    assert.equal(textOf(outcome), `${textOf(message)}\n\nNot merged: ${why(card.commit)}.`, notifier.said());
    assert.deepEqual(actionsOf(outcome), []);
    assert.deepEqual(card.gh.merges().map(({ asked }) => asked), asked ? [`${URL} --squash --match-head-commit ${card.commit}`] : []);
    assert.equal(await notifier.stop(), 130);
  });
}
