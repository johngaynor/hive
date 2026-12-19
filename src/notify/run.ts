// The notifier: the one process on a computer that reads what is sent to hive's
// bot, since a service such as Telegram lets only one program read a bot's
// updates at a time. It is kept to one by a lock, as the dispatcher is. Pairing,
// unpairing and the test message need no update, so they only read and write the
// notifier's files, whether or not it runs.

import { randomInt } from "node:crypto";
import { readFileSync, rmSync } from "node:fs";
import { setTimeout as wait } from "node:timers/promises";
import { AlreadyRuns } from "../dispatcher.ts";
import { HiveError } from "../error.ts";
import { NOTIFYING, notifierFile } from "../reach.ts";
import { hiveFolder, save } from "../files.ts";
import { lock } from "../lock.ts";
import { NOTIFIERS } from "./index.ts";
import { findToken } from "./notifier.ts";
import type { Notifier, Update } from "./notifier.ts";

/** What pairs a chat, and what its sender is told then. */
export const PAIRED = "Paired with hive";

/** What the test message says. */
export const TEST_MESSAGE = "This is a test message from hive.";

/** What a code is made of: letters and digits, but for those that look alike. */
const CODE_CHARACTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const CODE_LENGTH = 8;

/** How long the notifier waits after it couldn't read the updates, before it tries again, in milliseconds. */
const AGAIN = 5000;

/** What is told of a notifier while it runs. */
export interface Told {
  /** It reads the updates of the bot called `bot`. */
  listening?: (bot: string) => void;
  /** What it did, or what went wrong, which it tries again. */
  says: (text: string) => void;
}

/** The service that hive tells the human through. There is only Telegram yet. */
const notifier = (): Notifier => NOTIFIERS[0]!;

/** Reads the bot's updates until `stop`, and pairs the first chat that sends the code. Throws AlreadyRuns when another notifier runs on this computer. */
export async function notify(on: Told, stop: AbortSignal, { again = AGAIN } = {}): Promise<void> {
  hiveFolder("notifier");
  const free = lock(notifierFile("lock"), NOTIFYING);
  if (free === null) throw new AlreadyRuns("A notifier is running already on this computer, and only one can read the bot's updates. To run it here instead, stop that one first.");
  try {
    const service = notifier();
    const token = await findToken(service);
    on.listening?.(await service.check(token));
    let offset = Number(read("offset") ?? 0) || 0;
    while (!stop.aborted) {
      let updates: Update[];
      try {
        updates = await service.updates(token, offset, stop);
      } catch (error) {
        if (stop.aborted) break;
        if (!(error instanceof HiveError)) throw error;
        on.says(`${error.message}\nIt tries again in ${again / 1000} seconds.`);
        await wait(again, undefined, { signal: stop }).catch(() => {});
        continue;
      }
      for (const update of updates) {
        await take(service, token, update, on);
        offset = update.id + 1;
        save(notifierFile("offset"), `${offset}\n`);
      }
    }
  } finally {
    free();
  }
}

/** Pairs the chat of `update` when it sends the code and no chat is paired yet. Any other chat gets no answer, and is noted by its id alone, since its text can be anything. */
async function take(service: Notifier, token: string, update: Update, on: Told): Promise<void> {
  if (update.chat === null) return;
  const chat = read("chat");
  if (update.chat === chat) return; // Nothing is asked of the paired chat yet.
  const code = read("code");
  const text = update.text.trim();
  if (chat === null && code !== null && (text === code || text === `/start ${code}`)) {
    save(notifierFile("chat"), `${update.chat}\n`);
    rmSync(notifierFile("code"), { force: true });
    on.says(`Paired with chat ${update.chat}.`);
    try {
      await service.send(token, update.chat, PAIRED);
    } catch (error) {
      if (!(error instanceof HiveError)) throw error;
      on.says(error.message);
    }
    return;
  }
  on.says(`Ignored an update from chat ${update.chat}, which isn't paired.`);
}

/** Makes the code that pairs a chat, in place of any before, and gives it back. Throws when a chat is paired already. */
export async function pair(): Promise<string> {
  await findToken(notifier());
  const chat = read("chat");
  if (chat !== null) throw new HiveError(`The chat ${chat} is paired already, and only one can be. To pair another, unpair that one first:\n  hive notifier unpair`);
  hiveFolder("notifier");
  const code = Array.from({ length: CODE_LENGTH }, () => CODE_CHARACTERS[randomInt(CODE_CHARACTERS.length)]).join("");
  save(notifierFile("code"), `${code}\n`);
  return code;
}

/** Forgets the chat that is paired, and gives it back, or null when none was. */
export async function unpair(): Promise<string | null> {
  await findToken(notifier());
  const chat = read("chat");
  rmSync(notifierFile("chat"), { force: true });
  return chat;
}

/** Sends the test message to the chat that is paired, and gives that back. Throws when none is. */
export async function sendTest(): Promise<string> {
  const service = notifier();
  const token = await findToken(service);
  const chat = read("chat");
  if (chat === null) throw new HiveError("No chat is paired, so there is none to send a test message to. Pair one first:\n  hive notifier pair");
  await service.send(token, chat, TEST_MESSAGE);
  return chat;
}

/** What one of the notifier's files holds, or null when it isn't there or is empty. */
function read(name: "chat" | "code" | "offset"): string | null {
  try {
    return readFileSync(notifierFile(name), "utf8").trim() || null;
  } catch {
    return null;
  }
}
