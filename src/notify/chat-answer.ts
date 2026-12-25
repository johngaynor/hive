// The hive of one chat with Claude in Telegram, which the notifier starts for a
// message there and doesn't wait for. It has Claude answer each message that waits,
// one after the other, shows meanwhile that it is typing, and sends each reply to
// the chat's thread itself. Then it ends, so that nothing runs while nobody writes.

import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { CutOff, SessionGone, runChat } from "../agent/chat.ts";
import { hearInterrupt } from "../card/stop.ts";
import { HiveError, saidBy } from "../error.ts";
import { dropMessage, hasEnded, isClaudeAtWork, isDue, lockChat, noteClaude, readChat, readMessage, saveChat, saveTurn, signalTo, turnOf, waitingIn, waits } from "./chat-files.ts";
import type { Chat } from "./chat-files.ts";
import { checkPaired, reposIn } from "./chats.ts";
import { NOTIFIERS } from "./index.ts";
import { Refused, TokenRefused, cutTo, findToken } from "./notifier.ts";
import type { Notifier } from "./notifier.ts";

/** How long it waits before it tries again to send what couldn't be sent for now, in milliseconds, as the notifier does with an event. */
const AGAIN = 5000;

/** How often typing is shown again, in milliseconds. Telegram shows it for 5 seconds. */
const TYPING = 4000;

/** How long a claude that was left at work has to end after each signal, in milliseconds. */
const ENDING = 10_000;

/** What the chat is told of where it is, after what a chat in Herdr is told. */
const ON_A_PHONE =
  "This chat is in Telegram, and the user reads it on a phone, so keep your replies short. Here you can only read files and run commands that only read: you can change nothing, reach no host and run no hive. For anything else, say what to run at the computer.";

/** What the thread is told of a reply that didn't get there in whole. Claude Code keeps what there was of it in the session. */
const CUT_OFF = "This reply was cut off. The next message goes on from there.";

/** What the thread is told once Claude Code has cleared the chat's session away. */
const GONE = "Claude Code no longer has this chat. Start another with /new <message>.";

/** The chat that this hive answers. */
interface Talk {
  id: string;
  chat: string;
  thread: number;
  service: Notifier;
  /** The bot's token, as it was when this hive began. */
  token: string;
  /** Told what goes wrong. */
  says: (line: string) => void;
}

/** Has Claude answer the messages that wait in the chat called `id`, and sends each reply, or why there is none, to the chat's thread. Says there first when an earlier reply was cut off. Does nothing while another hive answers the chat. `says` is told what goes wrong. Throws a HiveError when the bot's token is refused or the chat isn't paired any more, and when there is no token, so that the thread can't be told anything. */
export async function answerChat(id: string, says: (line: string) => void): Promise<void> {
  const [chat, thread] = id.split("-") as [string, string];
  const service = NOTIFIERS[0]!; // As the notifier has it.
  while (isDue(id)) {
    const free = lockChat(id);
    if (free === null) return; // That hive looks again once it has let go, as this one does, so it sees what was kept before now.
    try {
      const token = await findToken(service);
      checkPaired(chat);
      await answerAll({ id, chat, thread: Number(thread), service, token, says });
    } finally {
      free();
    }
  }
}

/** Sees to the turn that an earlier hive didn't end, and then takes a turn for each message, until none waits or the chat has ended. When the claude of that hive can't be ended, it takes none, and the messages go on waiting. */
async function answerAll(talk: Talk): Promise<void> {
  const { id } = talk;
  try {
    await stopLeft(id);
  } catch (error) {
    await give(talk, [notStarted(error)], "So the thread isn't told why Claude couldn't be started.");
    throw error;
  }
  const left = turnOf(id);
  // A message that still waits was never known to be in the session, and got no reply, so it is asked again below.
  if (left?.ended === false && (left.update === null || !waits(id, left.update))) {
    await give(talk, [CUT_OFF], "So the thread isn't told that its reply was cut off.");
    saveTurn(id, { update: left.update, ended: true });
  }
  while (!hasEnded(id)) {
    const [update] = waitingIn(id);
    if (update === undefined) return;
    const last = turnOf(id);
    if (last?.ended === true && last.update === update) dropMessage(id, update); // It was answered, and the hive that did it was killed right then.
    else await takeTurn(talk, update);
  }
}

/** Ends the claude that an earlier hive left at work when it was killed, since only one may go on with a session at a time. */
async function stopLeft(id: string): Promise<void> {
  for (const signal of ["SIGTERM", "SIGKILL"] as const) {
    if (signalTo(id, "claude", signal) === null) return;
    for (const end = Date.now() + ENDING; Date.now() < end; await wait(100)) if (!isClaudeAtWork(id)) return;
  }
  throw new HiveError("A claude that is left of an earlier reply doesn't end, so this chat can't go on.");
}

/** Has Claude answer the message of `update`, and sends the reply. The turn is noted as it begins and as it ends, so that the next hive knows of a reply that was cut off. */
async function takeTurn(talk: Talk, update: number): Promise<void> {
  const { id, service } = talk;
  const sent = new AbortController();
  const typing = showTyping(talk, sent.signal);
  try {
    const reply = await replyTo(talk, update);
    await give(talk, partsOf(reply, service.longest), "The rest of the reply isn't sent.");
    saveTurn(id, { update, ended: true });
    dropMessage(id, update); // Last, since one that waits while its turn has ended is known to be answered.
  } finally {
    sent.abort();
    await typing;
  }
}

/** What the thread is told when `error` comes before claude is started. */
const notStarted = (error: unknown) => `Claude couldn't be started: ${saidBy(error)}`;

/** What Claude replies to the message of `update`, or why it doesn't. It is empty when the chat has ended meanwhile. Throws a HiveError when the chat isn't paired any more, and the message goes on waiting then. */
async function replyTo({ id, chat, says }: Talk, update: number): Promise<string> {
  let kept: Chat;
  let message: string | null;
  let repos: string[];
  let prompt: string;
  try {
    message = readMessage(id, update);
    saveTurn(id, { update, ended: false });
    kept = readChat(id);
    if (!existsSync(kept.space)) throw new HiveError(`the space's folder ${kept.space} isn't there any more.`);
    if (kept.account !== null && !existsSync(kept.account)) throw new HiveError(`the account's folder ${kept.account} isn't there any more.`);
    repos = reposIn(kept.space); // Read again, since a link may have changed since the notifier looked.
    prompt = await promptFor(kept.space);
  } catch (error) {
    return notStarted(error);
  }
  if (message === null || hasEnded(id)) return "";
  checkPaired(chat); // Again, since the reply before this one, or a claude that was left at work, can have taken a while.
  /** Keeps the session, and then has the message wait no more, since it is in the session from now on. */
  const keepSession = (session: string) => {
    try {
      saveChat(id, { ...kept, session });
      dropMessage(id, update);
    } catch (error) {
      says(`The chat's session isn't kept: ${saidBy(error)}`); // The reply comes all the same.
    }
  };
  try {
    return await runChat({ folder: kept.space, repos, prompt, message, account: kept.account, resume: kept.session, started: (pid) => noteClaude(id, pid), session: keepSession });
  } catch (error) {
    if (error instanceof SessionGone) return GONE;
    await hearInterrupt(); // As the computer shuts down, this hive is killed too. The next one then tells the thread that the reply was cut off, or asks again when Claude Code hadn't said its session.
    return error instanceof CutOff ? CUT_OFF : `Claude gave no reply: ${saidBy(error)}`;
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

/** Shows in the thread that the bot is typing, until `sent`, but never while the chat isn't paired or once it has ended. That it can't be shown is no reason to stop, and is told nowhere. */
async function showTyping({ id, chat, thread, service, token }: Talk, sent: AbortSignal): Promise<void> {
  while (!sent.aborted) {
    try {
      checkPaired(chat);
      if (!hasEnded(id)) await service.showTyping?.(token, chat, thread);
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

/** Sends `parts` to the thread, one after the other. Once the service refuses one, the rest is given up on, and `says` is told so, with `lost`. When it refuses the token, no other part or reply could be sent either, so it throws a HiveError that says the same. */
async function give(talk: Talk, parts: string[], lost: string): Promise<void> {
  try {
    for (const part of parts) await sendPart(talk, part);
  } catch (error) {
    if (error instanceof TokenRefused) throw new HiveError(`${error.message}\n${lost}`);
    if (!(error instanceof Refused)) throw error;
    talk.says(`${error.message}\n${lost}`);
  }
}

/**
 * Sends `part` to the thread, and tries again for as long as the service can't
 * take it for now, which `says` is told once for each reason. The token may have
 * been replaced since this hive began, so it is looked up again for each try.
 * Throws a Refused when the service refuses the part, a TokenRefused when it
 * refuses the token, and a HiveError once the chat isn't paired any more or has
 * ended, since it would otherwise try for ever.
 */
async function sendPart({ id, chat, thread, service, token, says }: Talk, part: string): Promise<void> {
  for (let said = ""; ; await wait(AGAIN)) {
    const newest = await findToken(service).catch(() => token);
    checkPaired(chat);
    if (hasEnded(id)) throw new HiveError(`The chat in thread ${thread} has ended, so hive sends nothing more there.`);
    try {
      await service.send(newest, chat, part, { thread });
      return;
    } catch (error) {
      if (!(error instanceof HiveError) || error instanceof Refused || error instanceof TokenRefused) throw error;
      if (error.message !== said) says(`${error.message}\nIt tries again every ${AGAIN / 1000} seconds.`);
      said = error.message;
    }
  }
}
