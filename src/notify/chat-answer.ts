// The hive of one chat with Claude in Telegram, which the notifier starts for a
// message there and doesn't wait for. It has Claude answer each message that waits,
// one after the other, shows the reply as it is written, and sends each reply to
// the chat's thread itself. Then it ends, so that nothing runs while nobody writes.

import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { aboutSpace } from "../agent/chat-prompt.ts";
import { CutOff, SessionGone, runChat } from "../agent/chat.ts";
import { hearInterrupt } from "../card/stop.ts";
import { HiveError, saidBy } from "../error.ts";
import { chatsIn, dropMessage, hasEnded, isAnswered, isClaudeAtWork, isDue, isStopped, lockChat, noteClaude, readChat, readMessage, saveChat, saveTurn, signalTo, turnOf, waitingIn, waits } from "./chat-files.ts";
import type { Chat } from "./chat-files.ts";
import { checkPaired, reposIn } from "./chats.ts";
import { NOTIFIERS } from "./index.ts";
import { MustWait, Refused, TokenRefused, cutTo, findToken } from "./notifier.ts";
import type { Notifier } from "./notifier.ts";
import { richMessages } from "./rich.ts";

/** How long it waits before it tries again to send what couldn't be sent for now, in milliseconds, as the notifier does with an event. */
const AGAIN = 5000;

/** How often typing is shown again, in milliseconds. Telegram shows it for 5 seconds. */
const TYPING = 4000;

/** How long a draft stands before it is shown again though Claude has written no more, in milliseconds. Telegram shows it for 30 seconds. */
const DRAFT = 20_000;

/** How long the reply waits for a draft that is on its way, in milliseconds, so that Telegram doesn't show the draft after the reply. */
const DRAFTING = 3000;

/** The longest that a timer of Node.js can wait, in milliseconds. */
const LONGEST_WAIT = 2 ** 31 - 1;

/** How long a claude that was left at work has to end after each signal, in milliseconds. */
const ENDING = 10_000;

/** What the chat is told of where it is, after what a chat in Herdr is told. */
const ON_A_PHONE =
  "This chat is in Telegram, and the user reads it on a phone, so keep your replies short. Your Markdown is shown there, with its headings, lists, tables and code blocks, but no images and no HTML. Here you can only read files and run commands that only read: you can change nothing, reach no host and run no hive. For anything else, say what to run at the computer.";

/** What the thread is told of a reply that didn't get there in whole. Claude Code keeps what there was of it in the session. */
const CUT_OFF = "This reply was cut off. The next message goes on from there.";

/** What the thread is told of a reply that the human ended with Stop, after what was written of it. */
const STOPPED = "Stopped.";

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

/** Something that the thread is to be sent: Markdown of Claude's, or plain text of hive's. */
interface Part {
  text: string;
  isRich: boolean;
}

const plain = (text: string): Part => ({ text, isRich: false });

/** How far a reply is, for what the thread shows of it meanwhile. */
interface Live {
  /** What Claude has written of the piece that it writes now. */
  written: string;
  /** Whether Claude has ended, so that only the sending is left. */
  isOver: boolean;
  /** The draft that was begun last. It never rejects. */
  drafting: Promise<void>;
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
    await give(talk, [plain(notStarted(error))], "So the thread isn't told why Claude couldn't be started.");
    throw error;
  }
  const left = turnOf(id);
  // A message that still waits was never known to be in the session, and got no reply, so it is asked again below.
  if (left?.ended === false && (left.update === null || !waits(id, left.update))) {
    const wasStopped = isStopped(id, left.update);
    await give(talk, [plain(wasStopped ? STOPPED : CUT_OFF)], `So the thread isn't told that its reply was ${wasStopped ? "stopped" : "cut off"}.`);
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
  const { id } = talk;
  const live: Live = { written: "", isOver: false, drafting: Promise.resolve() };
  const sent = new AbortController();
  const showing = showWriting(talk, update, live, sent.signal);
  try {
    const reply = await replyTo(talk, update, live);
    live.isOver = true;
    await Promise.race([live.drafting, wait(DRAFTING, undefined, { ref: false })]);
    await give(talk, reply, "The rest of the reply isn't sent.");
    saveTurn(id, { update, ended: true });
    dropMessage(id, update); // Last, since one that waits while its turn has ended is known to be answered.
  } finally {
    sent.abort();
    await showing;
  }
}

/** What the thread is told when `error` comes before claude is started. */
const notStarted = (error: unknown) => `Claude couldn't be started: ${saidBy(error)}`;

/** What Claude replies to the message of `update`, what it had written when the human stopped it, or why it doesn't reply. There is nothing when the chat has ended meanwhile. `live` gets what is written of it. Throws a HiveError when the chat isn't paired any more, and the message goes on waiting then. */
async function replyTo({ id, chat, says }: Talk, update: number, live: Live): Promise<Part[]> {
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
    return [plain(notStarted(error))];
  }
  if (message === null || hasEnded(id)) return [];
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
    const text = await runChat({
      folder: kept.space,
      repos,
      prompt,
      message,
      account: kept.account,
      resume: kept.session,
      started: (pid) => noteClaude(id, pid),
      session: keepSession,
      wrote: (written) => void (live.written = written),
    });
    return [{ text, isRich: true }];
  } catch (error) {
    if (error instanceof SessionGone) return [plain(GONE)];
    await hearInterrupt(); // As the computer shuts down, this hive is killed too. The next one then tells the thread that the reply was cut off, or asks again when Claude Code hadn't said its session.
    if (isStopped(id, update)) return [{ text: live.written, isRich: true }, plain(STOPPED)];
    return [plain(error instanceof CutOff ? CUT_OFF : `Claude gave no reply: ${saidBy(error)}`)];
  }
}

/** What Claude is told of the chat: what a chat in Herdr is told of itself and of the space in `folder`, and ON_A_PHONE. */
async function promptFor(folder: string): Promise<string> {
  const { oneRepoOf } = await import("../card/overview.ts");
  const about = aboutSpace({ space: folder, ...oneRepoOf(folder) });
  const prompt = readFileSync(path.join(import.meta.dirname, "../agent/chat-prompt.md"), "utf8").trim();
  return [prompt, ...(about === null ? [] : [about]), ON_A_PHONE].join("\n\n");
}

/**
 * Shows in the thread, until `sent`, what is in `live` of the reply to the message
 * of `update`, as a draft with a Stop, or else that the bot is typing: until there
 * is a draft, when the last one failed, and once Claude has ended. It never does
 * while the chat isn't paired or once it has ended. Each chat asks at most once in
 * as many seconds as there are chats being answered, so that all of them together
 * ask about once a second. That it can't be shown is no reason to stop, and is told
 * nowhere.
 */
async function showWriting({ id, chat, thread, service, token }: Talk, update: number, live: Live, sent: AbortSignal): Promise<void> {
  const { rich } = service;
  let done: string | null = ""; // The text that Telegram took last, or refused, as it would again. After any other failure it is null, so that the text is tried again.
  let [isShown, draftAt, typingAt] = [false, 0, 0];
  let isAfterTyping = false; // Whether it showed typing last. With many chats typing is due each time, and a draft would never get its turn.
  let beat = 1;
  while (!sent.aborted) {
    let pause = 0;
    try {
      beat = answeredIn(chat);
    } catch {
      // As when ps fails: it goes on at the last beat.
    }
    try {
      checkPaired(chat);
      const now = Date.now();
      const { written, isOver } = live;
      if (isOver && isShown) [isShown, typingAt] = [false, now]; // The draft still stands, and the reply most likely comes next.
      const isTypingDue = !isShown && now - typingAt >= TYPING - 100; // A timer can end a little early.
      const isDraftDue = !isOver && (written !== done || (isShown && now - draftAt >= DRAFT));
      const text = isDraftDue && (!isTypingDue || isAfterTyping) && rich !== undefined ? richMessages(written, rich).at(-1)?.markdown : undefined;
      if (hasEnded(id)) {
        // Nothing more is shown there.
      } else if (text === undefined && isTypingDue) {
        [typingAt, isAfterTyping] = [now, true];
        await service.showTyping?.(token, chat, thread);
      } else if (text !== undefined) {
        [done, isShown, draftAt, isAfterTyping] = [null, false, now, false];
        const draft = rich!.draft(token, chat, thread, update, text);
        live.drafting = draft.catch(() => {});
        await draft.catch((error: unknown) => {
          if (error instanceof Refused) done = written;
          throw error;
        });
        [done, isShown] = [written, true];
      }
    } catch (error) {
      // The reply still comes, or its own sending says why not.
      if (error instanceof MustWait) pause = error.seconds * 1000;
    }
    await wait(Math.min(Math.max(beat * 1000, pause), LONGEST_WAIT), undefined, { signal: sent }).catch(() => {});
  }
}

/** How many chats in `chat` are being answered now, and at least 1. Throws as isAnswered does. */
const answeredIn = (chat: string): number => Math.max(1, chatsIn(chat).filter((id) => !hasEnded(id) && isAnswered(id)).length);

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
async function give(talk: Talk, parts: Part[], lost: string): Promise<void> {
  try {
    for (const { text, isRich } of parts) await (isRich ? sendRich(talk, text) : sendPlain(talk, text));
  } catch (error) {
    if (error instanceof TokenRefused) throw new HiveError(`${error.message}\n${lost}`);
    if (!(error instanceof Refused)) throw error;
    talk.says(`${error.message}\n${lost}`);
  }
}

/** Sends the Markdown `text` to the thread, in as many messages as it needs. One whose Markdown the service refuses is sent as plain text, as Claude wrote it, and `says` is told why. Throws as sendPart does. */
async function sendRich(talk: Talk, text: string): Promise<void> {
  const { chat, thread, service, says } = talk;
  const { rich } = service;
  if (rich === undefined) return sendPlain(talk, text);
  for (const { markdown, source } of richMessages(text, rich)) {
    try {
      await sendPart(talk, (token) => rich.send(token, chat, thread, markdown));
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
      says(`${error.message}\nIt is sent as plain text instead.`);
      await sendPlain(talk, source);
    }
  }
}

/** Sends `text` to the thread as it is, in as many messages as it needs. Throws as sendPart does. */
async function sendPlain(talk: Talk, text: string): Promise<void> {
  const { chat, thread, service } = talk;
  for (const part of partsOf(text, service.longest)) await sendPart(talk, (token) => service.send(token, chat, part, { thread }));
}

/**
 * Sends one message to the thread with `send`, which is given the token, and tries
 * again for as long as the service can't take it for now, which `says` is told once
 * for each reason. When the service says how long to wait, it waits that long. The
 * token may have been replaced since this hive began, so it is looked up again for
 * each try. Throws a Refused when the service refuses the message, a TokenRefused
 * when it refuses the token, and a HiveError once the chat isn't paired any more or
 * has ended, since it would otherwise try for ever.
 */
async function sendPart({ id, chat, thread, service, token, says }: Talk, send: (token: string) => Promise<unknown>): Promise<void> {
  for (let [said, pause] = ["", AGAIN]; ; await wait(Math.min(pause, LONGEST_WAIT))) {
    const newest = await findToken(service).catch(() => token);
    checkPaired(chat);
    if (hasEnded(id)) throw new HiveError(`The chat in thread ${thread} has ended, so hive sends nothing more there.`);
    try {
      await send(newest);
      return;
    } catch (error) {
      if (!(error instanceof HiveError) || error instanceof Refused || error instanceof TokenRefused) throw error;
      pause = error instanceof MustWait ? error.seconds * 1000 : AGAIN;
      if (error.message !== said) says(`${error.message}\nIt tries again ${error instanceof MustWait ? "in" : "every"} ${pause / 1000} seconds.`);
      said = error.message;
    }
  }
}
