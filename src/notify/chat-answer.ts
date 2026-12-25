// The hive of one chat with Claude in Telegram, which the notifier starts for a
// /new and doesn't wait for. It has Claude answer the message, shows meanwhile
// that it is typing, and sends the reply to the chat's thread itself.

import { existsSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { runChat } from "../agent/chat.ts";
import { HiveError, saidBy } from "../error.ts";
import { read } from "../files.ts";
import { notifierFile } from "../runner/reach.ts";
import { MESSAGE, fileOf, readChat, reposIn, saveChat } from "./chats.ts";
import type { Chat } from "./chats.ts";
import { NOTIFIERS } from "./index.ts";
import { Refused, TokenRefused, cutTo, findToken } from "./notifier.ts";
import type { Notifier } from "./notifier.ts";

/** How long it waits before it tries again to send what couldn't be sent for now, in milliseconds, as the notifier does with an event. */
const AGAIN = 5000;

/** How often typing is shown again, in milliseconds. Telegram shows it for 5 seconds. */
const TYPING = 4000;

/** What the chat is told of where it is, after what a chat in Herdr is told. */
const ON_A_PHONE =
  "This chat is in Telegram, and the user reads it on a phone, so keep your replies short. Here you can only read files and run commands that only read: you can change nothing, reach no host and run no hive. For anything else, say what to run at the computer.";

/** Has Claude answer the message of the chat called `id`, and sends its reply, or why there is none, to the chat's thread. Does nothing when another hive has taken the message. `says` is told what goes wrong. Throws a HiveError when the reply can't be sent, or the chat isn't paired any more, and when there is no token, so that the thread can't be told anything. The notifier starts no chat then, so that only happens when the token goes just after it looked. */
export async function answerChat(id: string, says: (line: string) => void): Promise<void> {
  const [chat, thread] = id.split("-") as [string, string];
  const service = NOTIFIERS[0]!; // As the notifier has it.
  const token = await findToken(service);
  checkPaired(chat);
  let message: string | null;
  try {
    message = takeMessage(id);
  } catch (error) {
    return sendPart(service, token, chat, Number(thread), notStarted(error), says);
  }
  if (message === null) return;
  const sent = new AbortController();
  const typing = showTyping(service, token, chat, Number(thread), sent.signal);
  try {
    const reply = await replyTo(id, message, says);
    for (const part of partsOf(reply, service.longest)) await sendPart(service, token, chat, Number(thread), part, says);
  } finally {
    sent.abort();
    await typing;
  }
}

/** Throws a HiveError when `chat` isn't the one that is paired, as once the human has run hive notifier unpair since the notifier looked. */
function checkPaired(chat: string): void {
  if (read(notifierFile("chat"))?.trim() !== chat) throw new HiveError(`The chat ${chat} isn't paired any more, so hive sends it nothing.`);
}

/** The message of the chat called `id`, which is taken away, so that Claude is asked once at most, or null when another hive has taken it. */
function takeMessage(id: string): string | null {
  const message = read(fileOf(id, MESSAGE));
  if (message === null) return null;
  try {
    rmSync(fileOf(id, MESSAGE));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return null; // The other one took it since it was read here.
  }
  return message;
}

/** What the thread is told when `error` comes before claude is started. */
const notStarted = (error: unknown) => `Claude couldn't be started: ${saidBy(error)}`;

/** What Claude replies to `message` in the chat called `id`, or why it doesn't. */
async function replyTo(id: string, message: string, says: (line: string) => void): Promise<string> {
  let kept: Chat;
  let repos: string[];
  let prompt: string;
  try {
    kept = readChat(id);
    if (!existsSync(kept.space)) throw new HiveError(`the space's folder ${kept.space} isn't there any more.`);
    repos = reposIn(kept.space); // Read again, since a link may have changed since the notifier looked.
    prompt = await promptFor(kept.space);
  } catch (error) {
    return notStarted(error);
  }
  const keepSession = (session: string) => {
    try {
      saveChat(id, { ...kept, session });
    } catch (error) {
      says(`The chat's session isn't kept: ${saidBy(error)}`); // The reply comes all the same.
    }
  };
  try {
    return await runChat({ folder: kept.space, repos, prompt, message, account: kept.account, session: keepSession });
  } catch (error) {
    return `Claude gave no reply: ${saidBy(error)}`;
  }
}

/** What Claude is told of the chat: what a chat in Herdr is told of itself and of the space in `folder`, and ON_A_PHONE. */
async function promptFor(folder: string): Promise<string> {
  const herdr = path.join(import.meta.dirname, "../../herdr/mods/hive");
  const { oneRepoOf } = await import("../../herdr/mods/hive/cards.ts");
  const { aboutSpace } = await import("../../herdr/mods/hive/chats.js");
  const about = aboutSpace({ space: folder, ...oneRepoOf(folder) });
  return [readFileSync(path.join(herdr, "chat.md"), "utf8").trim(), ...(about === null ? [] : [about]), ON_A_PHONE].join("\n\n");
}

/** Shows in the thread that the bot is typing, until `sent`, but never while the chat isn't paired. That it can't be shown is no reason to stop, and is told nowhere. */
async function showTyping(service: Notifier, token: string, chat: string, thread: number, sent: AbortSignal): Promise<void> {
  while (!sent.aborted) {
    try {
      checkPaired(chat);
      await service.showTyping?.(token, chat, thread);
    } catch {
      // The reply still comes, or its own sending says why not.
    }
    await wait(TYPING, undefined, { signal: sent }).catch(() => {});
  }
}

/**
 * The messages that `text` is sent in, each of at most `longest` characters. One
 * ends at the last line break in its second half, or else at the last space there,
 * or else where it is full. One that would be blank is left out, since no service
 * takes it.
 */
function partsOf(text: string, longest: number): string[] {
  const parts: string[] = [];
  let rest = text;
  while (rest.length > longest) {
    const full = cutTo(rest, longest);
    const end = ["\n", " "].map((mark) => full.lastIndexOf(mark) + 1).find((at) => at > longest / 2) ?? full.length;
    parts.push(rest.slice(0, end));
    rest = rest.slice(end);
  }
  return [...parts, rest].filter((part) => part.trim() !== "");
}

/**
 * Sends `part` to the thread, and tries again for as long as the service can't
 * take it for now, which `says` is told once for each reason. The token may have
 * been replaced since `token` was found, so it is looked up again for each try.
 * Throws a HiveError when the service refuses the part or the token, and once the
 * chat isn't paired any more, since it would otherwise try for ever.
 */
async function sendPart(service: Notifier, token: string, chat: string, thread: number, part: string, says: (line: string) => void): Promise<void> {
  for (let said = ""; ; await wait(AGAIN)) {
    const newest = await findToken(service).catch(() => token);
    checkPaired(chat);
    try {
      await service.send(newest, chat, part, { thread });
      return;
    } catch (error) {
      if (!(error instanceof HiveError)) throw error;
      if (error instanceof Refused || error instanceof TokenRefused) throw new HiveError(`${error.message}\nThe rest of the reply isn't sent.`);
      if (error.message !== said) says(`${error.message}\nIt tries again every ${AGAIN / 1000} seconds.`);
      said = error.message;
    }
  }
}
