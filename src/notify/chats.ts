// Chats with Claude in the paired chat, each in a thread of its own, which /new
// opens. The notifier reads the message, opens the thread and starts a hive of its
// own for the chat, which chat-answer.ts has. So nothing else that is sent to the
// bot waits for Claude, and the notifier can start itself again meanwhile.

import { once } from "node:events";
import { closeSync, existsSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { chatFolder } from "../agent/billing.ts";
import { isIn } from "../agent/claude.ts";
import { hiveApart } from "../card/detach.ts";
import { HiveError, saidBy } from "../error.ts";
import { hiveFolder, openOwn, read, save, writeOwn } from "../files.ts";
import { inOneLine } from "../plain.ts";
import { notifierFile } from "../runner/reach.ts";
import { SpacesUnread, eachLink, listSpaces } from "../space/space.ts";
import type { SpaceListing } from "../space/space.ts";
import { cutTo, findToken } from "./notifier.ts";
import type { Notifier, Update } from "./notifier.ts";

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

/** The last /new, by the number of its update, with the chat that it came from, and the thread that was made for it, or null until that is there. */
interface New {
  update: number;
  chat: string;
  thread: number | null;
  /** What the thread is called, once it is there. */
  name?: string;
}

/** The files in a chat's folder: what is kept of it, what the human asked, until the chat's own hive takes that, and what that hive prints. */
const CHAT = "chat.json";
export const MESSAGE = "message";
const OUTPUT = "output";

/** The file `name` in the folder of the chat with Claude called `id`, which is the paired chat's id and the thread's, as in `111-7`. */
export const fileOf = (id: string, name: string): string => path.join(notifierFile("chats"), id, name);

/** Whether the thread `thread` of the paired chat is that of a chat with Claude. */
export const isChats = (chat: string, thread: number): boolean => existsSync(fileOf(`${chat}-${thread}`, CHAT));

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
 * then only has its hive started, unless one has taken its message. Once `chat`
 * isn't paired any more, it gets no thread, but for one that was asked for by
 * then, and is told nothing. Only `says` is told why no chat was started.
 */
export async function newChat(service: Notifier, token: string, chat: string, update: Update, asked: string, says: (line: string) => void): Promise<void> {
  let thread: number | null = null;
  try {
    const last = readNew();
    let noted = last?.update === update.id && last.chat === chat ? last : null;
    if (noted?.thread === null) return await tell(service, token, chat, null, "This /new may not have started a chat. If no thread came, send it again.", says);
    thread = noted?.thread ?? null;
    const isKept = thread !== null && isChats(chat, thread);
    if (isKept && !existsSync(fileOf(`${chat}-${thread}`, MESSAGE))) return;
    const what = isKept ? null : whatIs(service, chat, asked);
    await findToken(service); // The chat's hive looks for it too, and with none it couldn't say in the thread why no reply comes. This one can, with the token that it started with.
    checkPaired(chat); // Again, since the keychain can keep it waiting for up to 30 seconds.
    if (what !== null) {
      const { space, message, account } = what;
      if (noted === null) {
        noted = { update: update.id, chat, thread: null };
        saveNew(noted);
        const opened = await service.openThread!(token, chat, `${space.name}: ${message.split("\n")[0]!.trim()}`);
        thread = opened.thread;
        noted = { ...noted, ...opened };
        saveNew(noted);
        checkPaired(chat); // And again, since Telegram can take as long. The thread is there then, and stays empty.
      }
      const id = `${chat}-${thread}`;
      hiveFolder("notifier", "chats", id);
      writeOwn(fileOf(id, MESSAGE), message); // First, so that a chat that is kept has had its message written.
      saveChat(id, { name: noted.name ?? space.name, space: space.folder, session: null, account });
    }
    const id = `${chat}-${thread}`;
    const { space } = readChat(id); // Before the hive starts, so that a chat that can't be read has none.
    const pid = await startHive(id);
    says(`Started a chat in thread ${thread} for the space ${inOneLine(path.basename(space))}, as process ${pid}.`);
  } catch (error) {
    // Any error, as one of a file that can't be written: the notifier goes on with the next update.
    const why = saidBy(error);
    says(`Started no chat: ${why.split("\n")[0]}`);
    try {
      checkPaired(chat);
    } catch {
      return; // It may have been unpaired during any wait above, for the token or for the thread, and is told nothing then.
    }
    await tell(service, token, chat, thread, `${thread === null ? "No chat was started." : "Claude couldn't be started:"} ${why}`, says);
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

/** Starts the hive of the chat called `id`, and gives back its process. What it prints goes into the chat's folder. */
async function startHive(id: string): Promise<number> {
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

/** The space, the message and the account of the chat that `asked` in `chat` is to start. Throws a HiveError that says why when none can. */
function whatIs(service: Notifier, chat: string, asked: string): { space: SpaceListing; message: string; account: string | null } {
  if (service.openThread === undefined) throw new HiveError(`${service.name} has no threads.`);
  if (!/^\d+$/.test(chat)) throw new HiveError("/new works only in your private chat with the bot, and a group is paired. To pair that chat instead, run hive notifier unpair and then hive notifier pair on the computer.");
  const spaces = orUnread(listSpaces);
  const [first] = spaces;
  if (first === undefined) throw new HiveError("There is no space on this computer. Make one with hive space new.");
  const { space, message } = spaces.length === 1 ? { space: first, message: asked } : spaceIn(asked, spaces);
  if (space === undefined) throw new HiveError(`Say which space it is for after /new, as in /new ${first.name} <message>. The spaces are:\n${spaces.map(({ name }) => name).join("\n")}`);
  if (message === "") throw new HiveError(`Say what to ask after ${spaces.length === 1 ? "/new, as in /new" : `the space's name, as in /new ${space.name}`} What does this repo do?`);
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
