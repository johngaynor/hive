// What is kept of each chat with Claude in Telegram, in a folder of its own. The
// notifier and the chat's own hive are at work there side by side, so each file
// is written by one of them alone: the messages that wait, the turn that the human
// stopped and the end of the chat by the notifier, and how far its turns are by the
// chat's hive, which holds the lock meanwhile. Only chat.json has both, the
// notifier before that hive is there.

import { existsSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import path from "node:path";
import { HiveError, saidBy } from "../error.ts";
import { hiveFolder, read, save, writeOwn } from "../files.ts";
import { heldBy, holder, isHeld, lock } from "../lock.ts";
import { notifierFile } from "../runner/reach.ts";

/** What `chat.json` in a chat's folder keeps. */
export interface Chat {
  /** What its thread was called when it was opened. */
  name: string;
  /** The folder of its space. */
  space: string;
  /** Its session, or null until Claude Code has said which it is. */
  session: string | null;
  /** The folder of the account that it runs on, or null for the sign-in that claude itself has. */
  account: string | null;
}

/** A turn of a chat: the message that Claude answers, by the number of its update, or null when that was lost, and whether the turn has ended. */
export interface Turn {
  update: number | null;
  ended: boolean;
}

/** The files in a chat's folder: what is kept of it, the folder of the messages that wait, each by the number of its update, how far its last turn is, the turn that a Stop ended last, the update that ended it, the hive that has its turn, that hive's claude, and what its hives print. */
const CHAT = "chat.json";
const WAITING = "waiting";
const TURN = "turn";
const STOPPED = "stopped";
const ENDED = "ended";
const LOCK = "lock";
const CLAUDE = "claude";
export const OUTPUT = "output";

/** What is so while a chat's lock, or its claude, is held. */
const ANSWERING = "this chat is being answered";

/** The file `names` in the folder of the chat with Claude called `id`, which is the paired chat's id and the thread's, as in `111-7`. */
export const fileOf = (id: string, ...names: string[]): string => path.join(notifierFile("chats"), id, ...names);

/** Whether the chat with Claude called `id` is kept. */
const isKept = (id: string): boolean => existsSync(fileOf(id, CHAT));

/** Whether the thread `thread` of the paired chat is that of a chat with Claude. */
export const isChats = (chat: string, thread: number): boolean => isKept(`${chat}-${thread}`);

/** Every chat with Claude in the paired chat `chat`, by what fileOf calls it. A group's id starts with a `-`, and it has none. */
export function chatsIn(chat: string): string[] {
  const all = namesIn(notifierFile("chats"));
  return all.filter((id) => /^\d+-\d+$/.test(id) && id.startsWith(`${chat}-`) && isKept(id));
}

/** What the folder has, or nothing when it isn't there. */
function namesIn(folder: string): string[] {
  try {
    return readdirSync(folder);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return [];
  }
}

/** What is kept of the chat called `id`. Throws a HiveError that names the file when that can't be read. */
export function readChat(id: string): Chat {
  const file = fileOf(id, CHAT);
  try {
    return JSON.parse(readFileSync(file, "utf8")) as Chat;
  } catch (error) {
    throw new HiveError(`${file} can't be read: ${saidBy(error)}`);
  }
}

/** Keeps `chat` as the chat called `id`, whose folder is there. */
export function saveChat(id: string, chat: Chat): void {
  save(fileOf(id, CHAT), `${JSON.stringify(chat)}\n`);
}

/** Clears away what is kept of an older chat called `id`, when there is one. Another bot numbers its threads from the start again, so a new thread can have the number of one that the last bot opened. */
export function forgetChat(id: string): void {
  if (existsSync(fileOf(id))) rmSync(fileOf(id), { recursive: true, force: true });
}

/** Keeps `text`, the message of `update`, until the chat's hive has given it to Claude, and gives back whether it did. It doesn't when that message waits already, or was the last one that Claude was given, since the notifier can read an update twice. Its number is never compared by size: after a week with no updates, Telegram goes on from any other. */
export function keepMessage(id: string, update: number, text: string): boolean {
  if (waits(id, update) || turnOf(id)?.update === update) return false;
  hiveFolder("notifier", "chats", id, WAITING);
  save(fileOf(id, WAITING, String(update)), text); // Whole or not at all, since the chat's hive may look at any moment.
  return true;
}

/** Whether the message of `update` waits. */
export const waits = (id: string, update: number): boolean => existsSync(fileOf(id, WAITING, String(update)));

/** The messages that wait, by the numbers of their updates, in the order that they came. */
export function waitingIn(id: string): number[] {
  const messages = namesIn(fileOf(id, WAITING)).filter((name) => /^\d+$/.test(name)).map(Number); // One that is being saved has another name.
  const came = messages.flatMap((update) => {
    const at = statSync(fileOf(id, WAITING, String(update)), { bigint: true, throwIfNoEntry: false })?.mtimeNs;
    return at === undefined ? [] : [{ update, at }]; // It was dropped just now.
  });
  return came.sort((one, other) => (one.at < other.at ? -1 : one.at > other.at ? 1 : one.update - other.update)).map(({ update }) => update);
}

/** What the message of `update` says, or null when it waits no more. */
export const readMessage = (id: string, update: number): string | null => read(fileOf(id, WAITING, String(update)));

/** Has the message of `update` wait no more. */
export function dropMessage(id: string, update: number): void {
  rmSync(fileOf(id, WAITING, String(update)), { recursive: true, force: true }); // Also when something unreadable, such as a folder, is in its place.
}

/** Has no message wait any more. */
export function dropMessages(id: string): void {
  rmSync(fileOf(id, WAITING), { recursive: true, force: true });
}

/** The chat's last turn, or null before its first. One that can't be read, as after a power cut, counts as one that hasn't ended. */
export function turnOf(id: string): Turn | null {
  try {
    const text = read(fileOf(id, TURN));
    if (text === null) return null;
    const { update, ended } = JSON.parse(text) as Partial<Turn>;
    return { update: typeof update === "number" ? update : null, ended: ended === true };
  } catch {
    return { update: null, ended: false };
  }
}

export function saveTurn(id: string, turn: Turn): void {
  save(fileOf(id, TURN), `${JSON.stringify(turn)}\n`);
}

/** Notes that a Stop is to end the turn that answers the message of `update`, before its claude is ended, so that the chat's hive knows why that ended. */
export function noteStop(id: string, update: number): void {
  save(fileOf(id, STOPPED), `${update}\n`);
}

/** Takes that note back, when the Stop ended nothing. */
export function forgetStop(id: string): void {
  rmSync(fileOf(id, STOPPED), { force: true });
}

/** Whether a Stop was noted for the turn that answers the message of `update`. When that can't be read, it counts as none. */
export function isStopped(id: string, update: number | null): boolean {
  try {
    return update !== null && read(fileOf(id, STOPPED))?.trim() === String(update);
  } catch {
    return false;
  }
}

/** Whether the chat has ended, by /end. */
export const hasEnded = (id: string): boolean => existsSync(fileOf(id, ENDED));

/** Whether it is the /end of `update` that ended the chat. When that can't be read, it counts as another one. */
export function isEndedBy(id: string, update: number): boolean {
  try {
    return read(fileOf(id, ENDED))?.trim() === String(update);
  } catch {
    return false;
  }
}

/** Ends the chat, by the /end of `update`. Its hive then neither asks nor sends anything more. */
export function endBy(id: string, update: number): void {
  save(fileOf(id, ENDED), `${update}\n`);
}

/** Whether there is something for the chat's hive to do: a message that waits, or a turn that hasn't ended. */
export function isDue(id: string): boolean {
  return !hasEnded(id) && (turnOf(id)?.ended === false || waitingIn(id).length > 0);
}

/** How the chat stands, to tell whether that has changed. */
export const standOf = (id: string): string => JSON.stringify([turnOf(id), waitingIn(id)]);

/** Has this process answer the chat, until the function that it gives back is called, or gives null when another one does. Throws as lock does. */
export const lockChat = (id: string): (() => void) | null => lock(fileOf(id, LOCK), ANSWERING);

/** Whether a hive answers the chat now. Throws as isHeld does. */
export const isAnswered = (id: string): boolean => isHeld(fileOf(id, LOCK), ANSWERING);

/** Notes that `pid` is the claude of the chat's hive, so that it is known when that hive is killed and leaves it at work. Throws a HiveError when ps can't say when it started. */
export function noteClaude(id: string, pid: number): void {
  writeOwn(fileOf(id, CLAUDE), holder(pid));
}

/** Whether the claude that is noted is still at work. Throws as isHeld does. */
export const isClaudeAtWork = (id: string): boolean => isHeld(fileOf(id, CLAUDE), ANSWERING);

/** Sends `signal` to the hive that answers the chat, or to the claude that is noted, and gives back its process, or null when there is none. Throws as heldBy does. */
export function signalTo(id: string, which: "hive" | "claude", signal: NodeJS.Signals): number | null {
  const pid = heldBy(fileOf(id, which === "hive" ? LOCK : CLAUDE), ANSWERING);
  if (pid === null) return null;
  try {
    process.kill(pid, signal);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
    return null; // It ended by itself just now.
  }
  return pid;
}
