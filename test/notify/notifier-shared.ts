// Helpers that the notifier's tests share.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import type { TestContext } from "node:test";
import type { EventName } from "../../src/card/events.ts";
import { CLI, until } from "../dispatching.ts"; // Which gives the tests a home folder of their own, before NOTIFY below is in it.
import { REPLIES, fakeTelegram } from "../fake-telegram.ts";
import type { Asked, FakeTelegram } from "../fake-telegram.ts";
import { heard } from "../heard.ts";
import { remember } from "../leftovers.ts";

/**
 * Waits until the notifier has kept the message whose Telegram id is `message`.
 * The fake Telegram logs a message before it answers, and the notifier keeps it
 * only once the answer comes, so a press or a reply that comes before then finds
 * no message and is passed over. A test waits for this before it taps or replies.
 */
export async function kept(message: number): Promise<void> {
  const file = path.join(homedir(), ".hive/notifier/sent");
  await until(`the notifier keeps message ${message}`, () => {
    try {
      const { sent } = JSON.parse(readFileSync(file, "utf8")) as { sent: { message: number }[] };
      return sent.some((one) => one.message === message);
    } catch {
      return false; // Not kept yet, or being written.
    }
  });
}

export const PAIRED = 111;

/** Every event, as `~/.hive/notify` names them. */
export const ALL = ["started", "needs-human", "failed", "pr-opened", "waiting-on-you", "limit-wait", "cant-rent", "cant-start", "merged", "routine-ended"] satisfies EventName[];

/** Where the notifier is told which events to send. */
export const NOTIFY = path.join(homedir(), ".hive/notify");

/** Writes `notify` to `~/.hive/notify`: its text, no file with null, or a folder in its place. */
export function writeNotify(notify: string | null | { folder: true }): void {
  rmSync(NOTIFY, { recursive: true, force: true });
  if (typeof notify === "string") writeFileSync(NOTIFY, notify);
  else if (notify !== null) mkdirSync(NOTIFY);
}

/** How a chat is paired: the chat, and the user who paired it, kept in `user`, null for none kept, as by a hive from before it kept them, or "empty" for a `user` file with nothing in it. */
export interface Pairing {
  chat: number;
  user: number | null | "empty";
}

/** The notifier's own folder, the events file and `~/.hive/notify`, each fresh for the test, and gone once it has ended. With `paired`, a chat is paired, the private chat PAIRED by default, as a hive from before `user` pairs it. `notify` is what `~/.hive/notify` holds, as `writeNotify` takes it, which by default switches every event on. */
export function fresh(t: TestContext, { paired = true, notify = ALL.map((name) => `${name}\n`).join("") as string | null | { folder: true }, pairing = { chat: PAIRED, user: null } as Pairing } = {}) {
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
export async function startNotifier(t: TestContext, telegram: FakeTelegram) {
  const env = { ...process.env, HIVE_TELEGRAM_TOKEN: undefined, NODE_OPTIONS: undefined, ...telegram.env };
  const running = spawn(process.execPath, [CLI, "notifier"], { cwd: homedir(), env, stdio: ["ignore", "pipe", "pipe"] });
  const { said, has } = heard("hive notifier", running);
  const ended = once(running, "close").then(([code]) => code as number | null);
  t.after(() => void running.kill("SIGKILL"));
  await has("Ctrl-C", 30);
  assert.equal(running.exitCode, null, said());
  const state = () => (running.exitCode === null && running.signalCode === null ? "it still runs" : `it has ended, with exit code ${running.exitCode} and signal ${running.signalCode}`);
  const ends = (signal: NodeJS.Signals) => async () => (remember(), running.kill(signal), await ended); // The hives of its chats outlive it.
  return { said, state, stop: ends("SIGTERM"), kill: ends("SIGKILL") }; // A kill cuts off what it does for a tap, which a stop waits for.
}

export type Notifier = Awaited<ReturnType<typeof startNotifier>>;

/** The number of the fake's first update. */
export const FIRST_UPDATE = 100;

/** Waits until the notifier has seen to every update so far, and to all that it does for them itself. */
export async function taken({ telegram, saved }: { telegram: FakeTelegram; saved: (name: string) => string | null }): Promise<void> {
  await until("the notifier has taken the updates", () => saved("offset") === String(FIRST_UPDATE + telegram.count()));
}

/** One of the notifier's files. */
export const notifierFile = (...names: string[]) => path.join(homedir(), ".hive/notifier", ...names);

/** The folder of the space called `name`. */
export const spaceFolder = (name: string) => path.join(homedir(), ".hive/spaces", name);

/** Makes the space called `name`, with no repo, and gives its folder. */
export function emptySpace(t: TestContext, name: string): string {
  t.after(() => rmSync(spaceFolder(name), { recursive: true, force: true }));
  mkdirSync(path.join(spaceFolder(name), "repos"), { recursive: true });
  return spaceFolder(name);
}

/** The file or the folder `names` in the folder of the chat with Claude in `thread` of the paired chat. */
export const chatFile = (thread: number, ...names: string[]) => notifierFile("chats", `${PAIRED}-${thread}`, ...names);

/** Keeps a chat with Claude in `thread` of the paired chat, in the space acme but for what `more` says of it, for which each message of `waiting` waits, by the number of its update. */
export function keepChatIn(thread: number, waiting: Record<number, string>, more: { space?: string; session?: string; account?: string } = {}): void {
  mkdirSync(chatFile(thread, "waiting"), { recursive: true });
  for (const [update, message] of Object.entries(waiting)) writeFileSync(chatFile(thread, "waiting", update), message);
  writeFileSync(chatFile(thread, "chat.json"), JSON.stringify({ name: "acme: What is it?", space: spaceFolder("acme"), session: null, account: null, ...more }));
}

/** Each message that the bot sent: its chat, its thread, which is undefined for the main one, and its text, or its Markdown. */
export const messagesOf = (telegram: FakeTelegram) => sentOf(telegram).map((asked) => [asked.body.chat_id, asked.body.message_thread_id, textOf(asked)]);

/** The messages that the fake was asked to send, with Markdown or without. */
export const sentOf = (telegram: FakeTelegram) => telegram.asked().filter(({ method }) => REPLIES.includes(method));
/** What a message or a draft says, in Markdown when it has that. */
export const textOf = ({ body }: Asked) => (body.rich_message === undefined ? body.text : (body.rich_message as { markdown: string }).markdown) as string;
export const buttonsOf = ({ body }: Asked) => ((body.reply_markup as { inline_keyboard: Record<string, string>[][] } | undefined)?.inline_keyboard ?? []).flat();
