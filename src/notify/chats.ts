// Chats with Claude in the paired chat, each in a thread of its own, which /new
// opens and /end ends. The notifier reads each message, and each tap on a button
// under a command that Claude asks for, keeps it, and starts a hive of its own
// for the chat, which chat-answer.ts has. So nothing else that is
// sent to the bot waits for Claude, and the notifier can start itself again
// meanwhile. It also looks for the chats that no hive goes on with though there is
// something to do, as after a restart of the computer.

import { once } from "node:events";
import { closeSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { chatFolder } from "../agent/billing.ts";
import { isIn } from "../agent/claude.ts";
import { hiveApart } from "../card/detach.ts";
import { HiveError, saidBy } from "../error.ts";
import { openOwn, read, save } from "../files.ts";
import { inOneLine } from "../plain.ts";
import { notifierFile } from "../runner/reach.ts";
import { SpacesUnread, eachLink, listSpaces } from "../space/space.ts";
import type { SpaceListing } from "../space/space.ts";
import { ASKED, OUTPUT, UNREAD, askedIn, chatsIn, dropAsked, dropMessage, dropMessages, dropTap, endBy, fileOf, forgetChat, forgetStop, hasEnded, isAnswered, isChats, isDue, isEndedBy, isStopped, keepMessage, noteStop, readChat, saveChat, saveTap, signalTo, standOf, tapOn, turnOf } from "./chat-files.ts";
import type { Tapped } from "./chat-files.ts";
import { cutTo, findToken } from "./notifier.ts";
import type { Button, Notifier, Update } from "./notifier.ts";

/** How often the notifier looks for chats to go on with, in milliseconds. */
const LOOK = 2000;

/** What a chat's thread is told once it has ended. */
const ENDED = "This chat has ended.";

/** The last /new, by the number of its update, with the chat that it came from, and the thread that was made for it, or null until that is there. */
interface New {
  update: number;
  chat: string;
  thread: number | null;
  /** What the thread is called, once it is there. */
  name?: string;
}

/** How each chat stood when this notifier last started a hive for it, so that a look starts no other one for a chat that still stands the same, as when its hive can't go on. */
const stood = new Map<string, string>();

/** Whether `text` is an /end, with the bot's name after it or not. */
export const isEnd = (text: string): boolean => /^\/end(@\w+)?$/.test(text.trim());

/** What is asked by `text` when it is a /new, with the bot's name after that or not, or null when it is none. */
export function newIn(text: string): string | null {
  const found = /^\/new(@\w+)?(?:\s+([\s\S]*))?$/.exec(text.trim());
  return found === null ? null : (found[2] ?? "");
}

/**
 * Opens a thread for the /new of `update`, which asks `asked`, and starts the
 * hive that has Claude answer there. When no chat can start, it opens none and
 * says why in the main thread. The update can come twice, when the notifier was
 * killed before it saved how far it had read. So it notes the update before it
 * asks for the thread, and never asks for a second one. A chat that is kept by
 * then is left to lookAtChats, which goes on with it when its message still waits.
 * Once `chat` isn't paired any more, it gets no thread, but for one that was asked
 * for by then, and is told nothing. Only `says` is told why no chat was started.
 * With several spaces and none named, it starts none and tells the chat nothing.
 * It gives back the spaces' names then, for the human to pick one. `update` is the
 * tap that picked `picked` when there is that, and `asked` then names no space. It
 * gives back whether the chat has started, also when that was by the same update
 * before.
 */
export async function newChat(service: Notifier, token: string, chat: string, update: Update, asked: string, says: (line: string) => void, picked?: string): Promise<boolean | string[]> {
  let thread: number | null = null;
  try {
    const last = readNew();
    let noted = last?.update === update.id && last.chat === chat ? last : null;
    if (noted?.thread === null) {
      await tell(service, token, chat, null, picked === undefined ? "This /new may not have started a chat. If no thread came, send it again." : "This tap may not have started a chat. If no thread came, tap again.", says);
      return false;
    }
    thread = noted?.thread ?? null;
    if (thread !== null && isChats(chat, thread)) {
      readChat(`${chat}-${thread}`); // One that can't be read is told of below, since no hive goes on with it.
      return true;
    }
    const what = whatIs(service, chat, asked, picked);
    if (Array.isArray(what)) return what;
    const { space, message, account } = what;
    await findToken(service); // The chat's hive looks for it too, and with none it couldn't say in the thread why no reply comes. This one can, with the token that it started with.
    checkPaired(chat); // Again, since the keychain can keep it waiting for up to 30 seconds.
    if (noted === null) {
      noted = { update: update.id, chat, thread: null };
      saveNew(noted);
      const opened = await service.openThread!(token, chat, `${space.name}: ${message.split("\n")[0]!.trim()}`);
      thread = opened.thread;
      forgetChat(`${chat}-${thread}`); // Before the thread is noted, since a chat that is kept in a noted thread counts as this one.
      noted = { ...noted, ...opened };
      saveNew(noted);
      checkPaired(chat); // And again, since Telegram can take as long. The thread is there then, and stays empty.
    }
    const id = `${chat}-${thread}`;
    keepMessage(id, update.id, message); // First, so that a chat that is kept has had its message written.
    saveChat(id, { name: noted.name ?? space.name, space: space.folder, session: null, account });
    const pid = await startFor(id, update);
    says(`Started a chat in thread ${thread} for the space ${inOneLine(path.basename(space.folder))}, as process ${pid}.`);
    return true;
  } catch (error) {
    // Any error, as one of a file that can't be written: the notifier goes on with the next update.
    const why = saidBy(error);
    says(`Started no chat: ${why.split("\n")[0]}`);
    await tellPaired(service, token, chat, thread, `${thread === null ? "No chat was started." : "Claude couldn't be started:"} ${why}`, says);
    return false;
  }
}

/** Has the chat with Claude in the thread `thread` of `chat` go on with what `update` says there: it keeps that, and starts the chat's hive, unless one is at work there, which goes on with it by itself. One that has ended is told so in place of that. When it can't go on, the message isn't kept, and the thread is told why. A tap from before it is forgotten then too, since the message was typed in its place. */
export async function sayInChat(service: Notifier, token: string, chat: string, thread: number, update: Update, says: (line: string) => void): Promise<void> {
  const id = `${chat}-${thread}`;
  if (hasEnded(id)) return tell(service, token, chat, thread, `${ENDED} Start another with /new <message>.`, says);
  try {
    try {
      await findToken(service); // As for a /new.
      checkPaired(chat);
      readChat(id);
      const isAtWork = isAnswered(id);
      if (!keepMessage(id, update.id, update.text.trim()) || isAtWork) return; // If that hive has let go of the chat by now, the next look goes on with it.
      says(wentOn(thread, await startFor(id, update)));
    } catch (error) {
      dropTap(id);
      throw error;
    }
  } catch (error) {
    // Any error, as with a /new.
    const why = saidBy(error);
    says(`Didn't go on with the chat in thread ${thread}: ${why.split("\n")[0]}`);
    await tellPaired(service, token, chat, thread, `Claude couldn't be started: ${why}`, says);
  }
}

/** What can become of a command that Claude asked for, as the message with it says then. */
export const OUTCOMES = { approved: "Approved", denied: "Denied", wrote: "Not run: you wrote instead.", ended: "Not run: the chat has ended." };

/** What the message that says `text` says once `outcome` has become of its command. */
export const withOutcome = (text: string, outcome: string): string => `${text}\n\n${outcome}`;

/** A press of a button under a command: the thread of its chat, and the tap. */
interface ChatPress extends Tapped {
  thread: number;
}

/** What the buttons under the command with `key` in `thread` hold. */
export const chatButtons = (thread: number, key: string): Button[][] => [[{ text: "Approve", data: `chat:${thread}:${key}:a` }, { text: "Deny", data: `chat:${thread}:${key}:d` }]];

/** What a press's data asks of which chat, or null when it is no button of chatButtons. */
export function chatPressOf(data: string): ChatPress | null {
  const [, thread, key, letter] = /^chat:(\d+):([\da-f]+):([ad])$/.exec(data) ?? [];
  return thread === undefined || key === undefined ? null : { thread: Number(thread), key, approved: letter === "a" };
}

/**
 * Has the chat with Claude in `chat` go on with the press of a button under a
 * command there, in the message `message`: it keeps the tap, and starts the
 * chat's hive, unless one is at work there, which sees to the tap by itself. While
 * an earlier tap is still kept, which that hive has yet to take or ended before it
 * did, one on Deny takes its place, and one on Approve never does. That hive also
 * sees whether a message was typed in place of the tap. In a chat that has ended,
 * the message is told so in place of that, as when it was still on its way at the
 * /end. When the chat can't go on, no tap is kept, also none from before, so the
 * buttons go on working, and the thread is told why.
 */
export async function pressInChat(service: Notifier, token: string, chat: string, { thread, key, approved }: ChatPress, message: number | null, says: (line: string) => void): Promise<void> {
  const id = `${chat}-${thread}`;
  try {
    const asked = askedIn(id);
    if (asked === UNREAD) return says(`Didn't take a tap in the chat in thread ${thread}: ${unreadIn(id)}`); // The next look starts the chat's hive, which tells the thread, but not once the chat has ended.
    if (asked?.key !== key) return;
    if (hasEnded(id)) return await sayNotRun(service, token, chat, id, message);
    try {
      await findToken(service); // As for a /new.
      checkPaired(chat);
      readChat(id);
      const isAtWork = isAnswered(id);
      const kept = tapOn(id, asked);
      if (!approved || kept === null || kept === UNREAD) saveTap(id, { key, approved });
      if (isAtWork) return; // If that hive has let go of the chat by now, the next look goes on with it.
      says(wentOn(thread, await startHive(id)));
    } catch (error) {
      dropTap(id);
      throw error;
    }
  } catch (error) {
    // Any error, as with a /new.
    const why = saidBy(error);
    says(`Didn't take a tap in the chat in thread ${thread}: ${why.split("\n")[0]}`);
    if (!hasEnded(id)) await tellPaired(service, token, chat, thread, `Claude couldn't be started: ${why}`, says);
  }
}

/** Why nothing can be done with the command that waits in the chat called `id` once askedIn gives UNREAD. */
const unreadIn = (id: string) => `${fileOf(id, ASKED)} can't be read.`;

/** Has the message with the command that waits for a tap in the chat called `id` say that the chat has ended, with no buttons, and then forgets the command. `message` is the id of that message when a tap on it gave that, or null for the one that is kept. When the service can't do that, the command is kept, so that a later tap on it does. It never runs, since the chat has ended. Throws a HiveError when what was kept of the command can't be read. */
async function sayNotRun(service: Notifier, token: string, chat: string, id: string, message: number | null): Promise<void> {
  const asked = askedIn(id);
  if (asked === UNREAD) throw new HiveError(unreadIn(id));
  const under = message ?? asked?.message ?? null;
  if (asked === null || under === null) return; // There is none, or it is on its way to the service.
  await service.edit(token, chat, under, withOutcome(asked.text, OUTCOMES.ended));
  dropAsked(id);
}

/** What the notifier says once `pid` is the hive that goes on with the chat in `thread`. */
const wentOn = (thread: number | string, pid: number) => `Went on with the chat in thread ${thread}, as process ${pid}.`;

/**
 * Ends the chat with Claude in the thread `thread` of `chat`, by the /end of
 * `update`: it stops the reply that is being written, drops the messages that
 * wait and the command that waits for a tap, whose message then says so, and
 * gives the thread another name. What of that fails is only for `says`,
 * since the chat's hive asks and sends nothing once the end is noted. The update
 * can come twice, and then all of it is done again. A chat that another /end
 * ended before is only told that it has ended.
 */
export async function endChat(service: Notifier, token: string, chat: string, thread: number, update: Update, says: (line: string) => void): Promise<void> {
  const id = `${chat}-${thread}`;
  if (hasEnded(id) && !isEndedBy(id, update.id)) return tell(service, token, chat, thread, `${ENDED} Start another with /new <message>.`, says);
  try {
    endBy(id, update.id);
  } catch (error) {
    const why = saidBy(error);
    says(`Didn't end the chat in thread ${thread}: ${why.split("\n")[0]}`);
    return tell(service, token, chat, thread, `This chat couldn't be ended: ${why}`, says);
  }
  const doing: [what: string, work: () => unknown][] = [
    ["stop the hive that answers", () => signalTo(id, "hive", "SIGTERM")], // It hands the signal on to its claude.
    ["stop the claude of", () => signalTo(id, "claude", "SIGTERM")], // Which may be left of a hive that was killed.
    ["remove the messages that wait in", () => dropMessages(id)],
    ["take the buttons away in", () => sayNotRun(service, token, chat, id, null)],
    ["rename the thread of", () => service.renameThread?.(token, chat, thread, `Ended: ${readChat(id).name}`)],
  ];
  for (const [what, work] of doing) {
    try {
      await work();
    } catch (error) {
      says(`Couldn't ${what} the chat in thread ${thread}: ${saidBy(error).split("\n")[0]}`);
    }
  }
  says(`Ended the chat in thread ${thread}.`);
  await tellPaired(service, token, chat, thread, ENDED, says);
}

/**
 * Ends the reply in the thread `thread` of `chat` whose draft has the number
 * `draft`, by a Stop under it: it notes that, and then ends only its claude, so
 * that the chat's hive sends what was written and goes on with the next message.
 * It does nothing in a thread that is no chat's, or for a turn that has ended, as
 * with a second tap, and once Claude has given the whole reply, that is sent. When
 * it ends no claude, it takes the note back, so that nothing that goes wrong with
 * the reply later on is put down to the Stop, but for a note that was there before:
 * another tap ended the claude then. Only `says` is told what came of it.
 */
export function stopReply(chat: string, thread: number, draft: number, says: (line: string) => void): void {
  const id = `${chat}-${thread}`;
  if (!isChats(chat, thread) || hasEnded(id)) return;
  const isItsTurn = () => {
    const turn = turnOf(id);
    return turn?.update === draft && !turn.ended;
  };
  if (!isItsTurn()) return;
  const wasNoted = isStopped(id, draft);
  try {
    noteStop(id, draft);
    let hasEndedIt = false;
    try {
      hasEndedIt = isItsTurn() && signalTo(id, "claude", "SIGTERM") !== null; // The next turn may have begun by now, and its claude is to go on.
    } finally {
      if (!hasEndedIt && !wasNoted) forgetStop(id);
    }
    if (hasEndedIt) says(`Stopped the reply in thread ${thread}.`);
  } catch (error) {
    says(`Couldn't stop the reply in thread ${thread}: ${saidBy(error).split("\n")[0]}`);
  }
}

/**
 * Looks, until `stop`, for the chats with Claude in the paired chat that have
 * something to do while no hive does it: a message that waits, or a reply that was
 * cut off, as after a restart of the computer. It starts a hive for each, but
 * never a second one while the chat stands as it did when the last one was
 * started, so that one that can't go on isn't started over and over. Why it can't
 * look at a chat is said once, until that changes, and holds up no other chat.
 */
export async function lookAtChats(service: Notifier, token: string, says: (line: string) => void, stop: AbortSignal): Promise<void> {
  const said = new Map<string, string>();
  /** Does `work`, and says why it fails, after `what`, unless it said the same the last time. */
  const attempt = async (what: string, work: () => unknown) => {
    try {
      await work();
      said.delete(what);
    } catch (error) {
      const why = saidBy(error).split("\n")[0]!;
      if (said.get(what) !== why) says(`${what}: ${why}`);
      said.set(what, why);
    }
  };
  let last: string | null = null;
  while (!stop.aborted) {
    const chat = pairedChat();
    if (chat !== last) stood.clear(); // What kept a hive from going on may have been that its chat wasn't paired.
    last = chat;
    let ids: string[] = [];
    if (chat !== null) await attempt("Couldn't look for chats with Claude", () => (ids = chatsIn(chat)));
    for (const id of ids) {
      if (stop.aborted) return;
      await attempt(`Didn't go on with the chat in thread ${threadOf(id)}`, () => goOn(service, token, chat!, id, says));
    }
    await wait(LOOK, undefined, { signal: stop }).catch(() => {});
  }
}

const threadOf = (id: string): string => id.split("-")[1]!;

/** Starts the hive of the chat called `id` when there is something for it to do that no hive does, unless the last one was started while the chat stood as it does now. Without the bot's token it starts none, and says so in the thread. */
async function goOn(service: Notifier, token: string, chat: string, id: string, says: (line: string) => void): Promise<void> {
  const isLeft = () => isDue(id) && stood.get(id) !== standOf(id) && !isAnswered(id);
  if (!isLeft()) return;
  readChat(id); // Before the hive starts, so that a chat that can't be read has none.
  const thread = threadOf(id);
  const none = await findToken(service).then(() => null, saidBy);
  checkPaired(chat);
  if (!isLeft()) return; // Another message, whose hive is at work by now, or an /end may have come during that wait.
  if (none !== null) {
    dropTap(id); // The thread is told, so a message there now takes the place of the tap, and another tap counts.
    stood.set(id, standOf(id));
    says(`Didn't go on with the chat in thread ${thread}: ${none.split("\n")[0]}`);
    return tell(service, token, chat, Number(thread), `Claude couldn't be started: ${none}`, says);
  }
  says(wentOn(thread, await startHive(id)));
}

/** The chat that is paired, or null when none is, or that can't be read. */
function pairedChat(): string | null {
  try {
    return read(notifierFile("chat"))?.trim() || null;
  } catch {
    return null;
  }
}

/** Throws a HiveError when `chat` isn't the one that is paired, as once the human has run hive notifier unpair since hive last looked, or when that can't be read. */
export function checkPaired(chat: string): void {
  const file = notifierFile("chat");
  let paired: string | undefined;
  try {
    paired = read(file)?.trim();
  } catch (error) {
    throw new HiveError(`${file} can't be read: ${saidBy(error)}`);
  }
  if (paired !== chat) throw new HiveError(`The chat ${chat} isn't paired any more, so hive sends it nothing.`);
}

/** Starts the hive of the chat called `id` for the message of `update`, and gives back its process. When it can't, that message waits no more, since the thread is told that Claude couldn't be started. */
async function startFor(id: string, update: Update): Promise<number> {
  try {
    return await startHive(id);
  } catch (error) {
    dropMessage(id, update.id);
    throw error;
  }
}

/** Starts the hive of the chat called `id`, and gives back its process. What it prints goes into the chat's folder. */
async function startHive(id: string): Promise<number> {
  stood.set(id, standOf(id));
  const to = openOwn(fileOf(id, OUTPUT), "a");
  const hive = hiveApart([path.join(import.meta.dirname, "../cli.ts"), "notifier", "chat", id], to, homedir());
  closeSync(to);
  if (hive.pid === undefined) throw (await once(hive, "error"))[0];
  hive.unref();
  return hive.pid;
}

/** Sends `text` to the thread `thread` of `chat`, or to its main one with null. When it can't, `says` is told why. */
export async function tell(service: Notifier, token: string, chat: string, thread: number | null, text: string, says: (line: string) => void): Promise<void> {
  try {
    await service.send(token, chat, cutTo(text, service.longest), thread === null ? {} : { thread });
  } catch (error) {
    if (!(error instanceof HiveError)) throw error;
    says(error.message);
  }
}

/** Sends `text` as tell does, unless `chat` isn't paired any more: it may have been unpaired while hive waited for the token or for the service, and is told nothing then. */
async function tellPaired(service: Notifier, token: string, chat: string, thread: number | null, text: string, says: (line: string) => void): Promise<void> {
  if (pairedChat() === chat) await tell(service, token, chat, thread, text, says);
}

/** The last /new, or null when there was none yet, or what was kept of it can't be read, as after a power cut: that is no reason to refuse every /new from then on. */
function readNew(): New | null {
  try {
    return JSON.parse(readFileSync(notifierFile("new"), "utf8")) as New | null;
  } catch {
    return null;
  }
}

function saveNew(noted: New): void {
  save(notifierFile("new"), `${JSON.stringify(noted)}\n`);
}

/** The space, the message and the account of the chat that `asked` in `chat` is to start, in the space `picked` when there is that, or the names of the spaces when the human has to pick one first. Throws a HiveError that says why when none can start. */
function whatIs(service: Notifier, chat: string, asked: string, picked?: string): { space: SpaceListing; message: string; account: string | null } | string[] {
  if (service.openThread === undefined) throw new HiveError(`${service.name} has no threads.`);
  if (!/^\d+$/.test(chat)) throw new HiveError("/new works only in your private chat with the bot, and a group is paired. To pair that chat instead, run hive notifier unpair and then hive notifier pair on the computer.");
  const spaces = orUnread(listSpaces);
  const [first] = spaces;
  const there = spaces.find(({ name }) => name === picked);
  if (picked !== undefined && there === undefined) throw new HiveError(`The space ${inOneLine(picked)} is no longer there.`);
  if (first === undefined) throw new HiveError("There is no space on this computer. Make one with hive space new.");
  const { space, message } = there !== undefined ? { space: there, message: asked } : spaces.length === 1 ? { space: first, message: asked } : spaceIn(asked, spaces);
  if (message === "") throw new HiveError(`Say what to ask after ${space === undefined || spaces.length === 1 ? "/new, as in /new" : `the space's name, as in /new ${space.name}`} What does this repo do?`);
  if (space === undefined) return spaces.map(({ name }) => name);
  reposIn(space.folder);
  return { space, message, account: chatFolder() };
}

/** The space of `spaces` whose name `text` starts with, whatever the capitals, and what comes after it. When several do, as one called web and one called web app, it is the one with the longest name. */
function spaceIn(text: string, spaces: SpaceListing[]): { space?: SpaceListing; message: string } {
  const alike = (name: string) => name.normalize("NFC").toLowerCase();
  // A name can have spaces in it, so each start of the text that ends before white space, or at its end, could be one.
  const starts = [...text.matchAll(/\s|$/g)].map(({ index }) => text.slice(0, index));
  for (const start of starts.reverse()) {
    const space = spaces.find(({ name }) => name === start) ?? spaces.find(({ name }) => alike(name) === alike(start));
    if (space !== undefined) return { space, message: text.slice(start.length).trim() };
  }
  return { message: text };
}

/**
 * The main folder of each repo that the space in `folder` links to, once each,
 * also of one that git can't open now, since its files are there all the same. A
 * link that leads to no repo is passed over. Throws a HiveError when the links
 * can't be read, and for a repo that is in the space's own folder: a chat's
 * sandbox opens that folder, and with it all that is in it.
 */
export function reposIn(folder: string): string[] {
  const mains = orUnread(() => eachLink(folder)).flatMap((link) => (link.main !== null && (link.why === null || link.mayBeRepo) ? [link.main] : []));
  const inside = mains.find((main) => isIn(main, realpathSync.native(folder)));
  if (inside !== undefined) throw new HiveError(`${inside} is in the space's own folder, where its key files can't be hidden from Claude. Move it out, and link to it in ${folder}/repos.`);
  return [...new Set(mains)];
}

/** What `list` gives of the spaces. When they can't be read, it says only that, since the message that SpacesUnread has is about a card's factory. */
function orUnread<T>(list: () => T): T {
  try {
    return list();
  } catch (error) {
    throw error instanceof SpacesUnread ? new HiveError(`hive can't read your spaces: ${error.why}`) : error;
  }
}
