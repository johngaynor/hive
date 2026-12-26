// What is kept of each chat with Claude in Telegram, in a folder of its own. The
// notifier and the chat's own hive are at work there side by side, so each file
// is written by one of them alone: the messages that wait, the user's tap, the turn
// that the user stopped and the end of the chat by the notifier, and how far its
// turns are and the command that waits for a tap by the chat's hive, which holds
// the lock meanwhile. Only chat.json has both, the notifier before that hive is
// there. The chat's hive takes away what it has seen to, and the notifier what is
// left as the chat ends.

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

/** A command, or a change to a file, that Claude asks for, which waits for the user's tap. What is said of such a command here and in what uses this goes for a change too. */
export interface Asked {
  /** What its buttons hold, so that a tap on those of an earlier one counts for none. */
  key: string;
  /** The id of Claude's call. */
  call: string;
  /** The id of the message that the buttons are under, or null until the service has given it. */
  message: number | null;
  /** What that message says. */
  text: string;
  /** The messages that waited right before it was sent, by the numbers of their updates. They wait for the tap too. Any other was typed in the tap's place. */
  waited: number[];
  /** Of a change, what tells its file from another version of it, as Tap has it. */
  seen?: string | undefined;
}

/** The user's tap on one of the buttons with `key`. */
export interface Tapped {
  key: string;
  approved: boolean;
}

/** The files in a chat's folder: what is kept of it, the folder of the messages that wait, each by the number of its update, how far its last turn is, the turn that a Stop ended last, the command that waits for a tap, that tap, the update that ended it, the hive that has its turn, that hive's claude, and what its hives print. */
const CHAT = "chat.json";
const WAITING = "waiting";
const TURN = "turn";
const STOPPED = "stopped";
export const ASKED = "asked";
const TAP = "tap";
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

/** Takes that note back, when the Stop ended nothing, or when the turn goes on after a tap on a command. */
export function forgetStop(id: string): void {
  rmSync(fileOf(id, STOPPED), { recursive: true, force: true }); // As with dropMessage.
}

/** Whether a Stop was noted for the turn that answers the message of `update`. When that can't be read, it counts as none. */
export function isStopped(id: string, update: number | null): boolean {
  try {
    return update !== null && read(fileOf(id, STOPPED))?.trim() === String(update);
  } catch {
    return false;
  }
}

/** In place of what a file holds: the file is there, but can't be read, as after a power cut. */
export const UNREAD = "unread";

/** The JSON object in the file, or null when the file isn't there. One with other JSON in it is an empty one. */
function jsonIn(file: string): Record<string, unknown> | null | typeof UNREAD {
  try {
    const text = read(file);
    return text === null ? null : Object(JSON.parse(text));
  } catch {
    return UNREAD;
  }
}

/** The command that waits for a tap in the chat, or null when none does. */
export function askedIn(id: string): Asked | null | typeof UNREAD {
  const kept = jsonIn(fileOf(id, ASKED));
  if (kept === null || kept === UNREAD) return kept;
  const { key, call, message, text, waited, seen } = kept;
  if (typeof key !== "string" || typeof call !== "string" || typeof text !== "string" || !Array.isArray(waited)) return UNREAD;
  return { key, call, message: typeof message === "number" ? message : null, text, waited: waited as number[], ...(typeof seen === "string" && { seen }) };
}

export function saveAsked(id: string, asked: Asked): void {
  save(fileOf(id, ASKED), `${JSON.stringify(asked)}\n`);
}

/** Has the command that waits for a tap wait no more, and forgets the tap on it. */
export function dropAsked(id: string): void {
  rmSync(fileOf(id, ASKED), { recursive: true, force: true }); // First, since a tap on what isn't there counts for nothing.
  dropTap(id);
}

/** The tap on the buttons of `asked`, or null when there was none. One on those of another command is none. */
export function tapOn(id: string, asked: Asked): Tapped | null | typeof UNREAD {
  const kept = jsonIn(fileOf(id, TAP));
  if (kept === null || kept === UNREAD) return kept;
  const { key, approved } = kept;
  if (typeof key !== "string" || typeof approved !== "boolean") return UNREAD;
  return key === asked.key ? { key, approved } : null;
}

export function saveTap(id: string, tap: Tapped): void {
  save(fileOf(id, TAP), `${JSON.stringify(tap)}\n`);
}

/** Forgets the tap, so that another one counts. */
export function dropTap(id: string): void {
  rmSync(fileOf(id, TAP), { recursive: true, force: true });
}

/** Whether a message waits that came once the buttons of `asked` were there, and so in the place of a tap. `waiting` are those that wait. */
export const isWrittenInstead = (asked: Asked, waiting: number[]): boolean => waiting.some((update) => !asked.waited.includes(update));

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

/** Whether there is something for the chat's hive to do: a turn that hasn't ended, or a message that waits. While a command waits for a tap, that is the tap, or a message that was typed in its place. When what was kept of the command or of the tap can't be read, it is to tell the thread so. */
export function isDue(id: string): boolean {
  if (hasEnded(id)) return false;
  if (turnOf(id)?.ended === false) return true;
  const waiting = waitingIn(id);
  const asked = askedIn(id);
  if (asked === UNREAD) return true;
  return asked === null ? waiting.length > 0 : tapOn(id, asked) !== null || isWrittenInstead(asked, waiting);
}

/** How the chat stands, to tell whether that has changed. */
export function standOf(id: string): string {
  const asked = askedIn(id);
  return JSON.stringify([turnOf(id), waitingIn(id), ...(asked === null || asked === UNREAD ? [asked] : [asked.key, tapOn(id, asked)])]);
}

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
