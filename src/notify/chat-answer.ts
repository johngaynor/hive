// The hive of one chat with Claude in Telegram, which the notifier starts for a
// message or a tap there and doesn't wait for. It has Claude answer each message
// that waits, one after the other, shows the reply as it is written, and sends
// each reply to the chat's thread itself. When Claude asks for a command, or for a
// change to a file, it sends that with two buttons. What is said of a command here
// goes for a change too. Then it ends, so that nothing runs while nobody writes,
// also while a tap is awaited, however long that takes. Only this hive decides
// what becomes of such a command, but for the /end of the chat, which the notifier
// sees to.

import { randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { aboutSpace } from "../agent/chat-prompt.ts";
import { CutOff, SessionGone, runChat } from "../agent/chat.ts";
import type { Reply } from "../agent/chat.ts";
import type { Tap } from "../agent/chat-guard.ts";
import { hearInterrupt } from "../card/stop.ts";
import { HiveError, saidBy } from "../error.ts";
import { plain } from "../plain.ts";
import { UNREAD, askedIn, chatsIn, dropAsked, dropMessage, dropTap, forgetStop, hasEnded, isAnswered, isClaudeAtWork, isDue, isStopped, isWrittenInstead, lockChat, noteClaude, readChat, readMessage, saveAsked, saveChat, saveTurn, signalTo, tapOn, turnOf, waitingIn, waits } from "./chat-files.ts";
import type { Asked, Chat } from "./chat-files.ts";
import { OUTCOMES, chatButtons, checkPaired, reposIn, withOutcome } from "./chats.ts";
import { NOTIFIERS } from "./index.ts";
import { MustWait, Refused, TokenRefused, cutTo, findToken } from "./notifier.ts";
import type { Button, Notifier } from "./notifier.ts";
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

/** The characters that the longest of OUTCOMES takes under a command. */
const ROOM = Math.max(...Object.values(OUTCOMES).map((outcome) => withOutcome("", outcome).length));

/** The characters that a phone shows nothing of, or that turn the text around, beside the control characters that plain() has signs for, and those that look like a space or a line break and are none to a shell, such as U+00A0, U+2028 and U+2800. Something could be hidden in them, which the user would approve without seeing it. A few emoji have one in them too, and show it. */
const UNSEEN = /[\p{Cf}\p{Default_Ignorable_Code_Point}\u2800]|(?! )\p{Z}/gu;

/** What the chat is told of where it is, after what a chat in Herdr is told. */
const ON_A_PHONE = [
  "This chat is in Telegram, and the user reads it on a phone, so keep your replies short. Your Markdown is shown there, with its headings, lists, tables and code blocks, but no images and no HTML. You can read files and run commands that only read. A change to a repo goes through a card, so propose one. Only once the user has said yes to a change in the checkout, by the rules above, make it with Edit or Write, in the repo's main folder and by its full path there. The user then gets the whole change with the buttons Approve and Deny, and it is made only once they have tapped Approve. That tap comes after their typed yes, and doesn't replace it. Make one change at a time. When the user taps Deny, don't make it in another form, and ask what they want instead.",
  "A command that needs more, such as `hive run`, `hive answer` or a call to Linear, has to leave the sandbox: run it with Bash and `dangerouslyDisableSandbox` set to true. The user then gets the whole command with the buttons Approve and Deny, and it runs only once they have tapped Approve.",
  "Right before each such command, say in a line or two what it does and why, such as which card it starts and what that asks for. That tap is the yes that the rules above ask for, so don't ask for a typed one too. Run one such command at a time, and write it plainly. When the user taps Deny, don't run it in another form, and ask what they want instead.",
  "A few commands that only look at cards and pull requests have to leave the sandbox too, so set `dangerouslyDisableSandbox` for them as well, but they run with no tap and need no word before them: `hive log`, `hive log --repo <name>`, `hive watching`, `hive factories`, `hive factories --json`, `git fetch origin`, `gh pr view` and `gh pr checks`. The last two can have the number of a pull request or a branch, and flags such as `--comments` for `gh pr view`, and `--json` and `--jq` for both. Run each as the whole command, on its own or as `cd \"<main folder>\" && <command>`, with the main folder of a repo of the space. In the worktree of a card, run it only as `cd \"<worktree>\" && hive log > /dev/null && <command>`, with one of `gh pr view` and `gh pr checks` as above, `git branch --show-current`, `git rev-parse --path-format=absolute --git-path hive-run.json`, the same with `hive-pull.json`, and `git rev-parse --path-format=absolute --git-common-dir`. `git worktree list` in a repo's main folder gives its worktrees. Write each folder out in full, just as this prompt or git gives it. In any other form, such as with a pipe, a redirection, a variable or another command beside it, the user is asked.",
  "For Linear, call https://api.linear.app/graphql with curl in such a command, which reads the key itself and gives it to curl on stdin, since any program can read a command's arguments, as in `printf 'Authorization: %s\\n' \"$(security find-generic-password -s hive-linear -w)\" | curl -sS -H @- -H 'Content-Type: application/json' --data '{\"query\":\"{ viewer { name } }\"}' https://api.linear.app/graphql`. Never print the key.",
  "A command that has to do with the bot's token or its pairing, or that runs `hive notifier`, is refused, and the user isn't asked.",
].join(" ");

/** What the thread is told of a reply that didn't get there in whole. Claude Code keeps what there was of it in the session. */
const CUT_OFF = "This reply was cut off. The next message goes on from there.";

/** What the thread is told of a reply that the human ended with Stop, after what was written of it. */
const STOPPED = "Stopped.";

/** What the thread is told once Claude Code has cleared the chat's session away. */
const GONE = "Claude Code no longer has this chat. Start another with /new <message>.";

/** What the thread is told when what was kept of the command or the change that waits can't be read, and so neither which of the two it is nor which message has its buttons. */
const ASKED_LOST = "hive can't read what it kept of what Claude last asked for, so that isn't done and its buttons do nothing. Ask Claude for it again.";

/** What the thread is told when a tap can't be read. */
const TAP_LOST = "Your tap can't be read, so nothing was done. Tap Approve or Deny again.";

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

/** Something that the thread is to be sent: Markdown of Claude's, or text that is shown as it is, such as hive's own. */
interface Part {
  text: string;
  isRich: boolean;
}

const asIs = (text: string): Part => ({ text, isRich: false });

/** What the thread is sent of a turn: what Claude said, or what hive says in its place, and the command that Claude asks for, or null when it asks for none. */
interface Answer {
  parts: Part[];
  asks: Reply["asks"];
}

/** An answer that only says `text`, which is hive's. */
const only = (text: string): Answer => ({ parts: [asIs(text)], asks: null });

/** How far a reply is, for what the thread shows of it meanwhile. */
interface Live {
  /** What Claude has written of the piece that it writes now. */
  written: string;
  /** Whether Claude has ended, so that only the sending is left. */
  isOver: boolean;
  /** The draft that was begun last. It never rejects. */
  drafting: Promise<void>;
}

/** Has Claude answer the messages that wait in the chat called `id`, or go on after a tap there, and sends each reply, or why there is none, to the chat's thread. Says there first when an earlier reply was cut off. Does nothing while another hive answers the chat. `says` is told what goes wrong. Throws a HiveError when the bot's token is refused or the chat isn't paired any more, and when there is no token, so that the thread can't be told anything. */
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

/** Sees to the turn that an earlier hive didn't end, and then takes a turn for each message, and for a tap, until nothing is left to do or the chat has ended. While a command waits for a tap, the messages that waited before its buttons came wait too. When the claude of that hive can't be ended, it takes none, and all goes on waiting. */
async function answerAll(talk: Talk): Promise<void> {
  const { id } = talk;
  try {
    await stopLeft(id);
  } catch (error) {
    await give(talk, [asIs(notStarted(error))], "So the thread isn't told why Claude couldn't be started.");
    dropTap(id); // The buttons go on working, and a message that is typed now takes the place of the tap.
    throw error;
  }
  await endLeft(talk);
  while (!hasEnded(id)) {
    const waiting = waitingIn(id);
    const last = turnOf(id);
    if (last?.ended === true && last.update !== null && waiting.includes(last.update)) {
      dropMessage(id, last.update); // It was answered, and the hive that did it was killed right then.
      continue;
    }
    const asked = askedIn(id);
    if (asked === null) {
      if (waiting.length === 0) return;
      await takeTurn(talk, waiting.slice(0, 1));
      continue;
    }
    if (asked === UNREAD) {
      await give(talk, [asIs(ASKED_LOST)], "So the thread isn't told that what Claude asked for can't be read.");
      dropAsked(id);
      continue;
    }
    const answer = answerTo(id, asked, waiting);
    if (answer === null) return;
    if (answer === UNREAD) {
      await give(talk, [asIs(TAP_LOST)], "So the thread isn't told that a tap can't be read.");
      dropTap(id);
    } else if (answer === "wrote") {
      await sayOutcome(talk, asked, OUTCOMES.wrote);
      dropAsked(id);
      await takeTurn(talk, waiting);
    } else await takeTap(talk, asked, answer);
  }
}

/** What the user answered to the command of `asked` so far, by the messages that wait and the tap that is kept, or null for nothing yet. A message that was typed in the tap's place counts over a tap, whichever came first, so that the command isn't run. */
function answerTo(id: string, asked: Asked, waiting = waitingIn(id)): "wrote" | "approved" | "denied" | typeof UNREAD | null {
  if (isWrittenInstead(asked, waiting)) return "wrote";
  const tap = tapOn(id, asked);
  if (tap === null || tap === UNREAD) return tap;
  return tap.approved ? "approved" : "denied";
}

/** Ends the turn that an earlier hive didn't, when there is one, and tells the thread when its reply was stopped or cut off. A message that still waits was never known to be in the session, and got no reply, so its turn is left for it to be asked again. */
async function endLeft(talk: Talk): Promise<void> {
  const { id } = talk;
  const left = turnOf(id);
  if (left?.ended !== false) return;
  const asked = askedIn(id);
  if (asked !== UNREAD && (asked === null || asked.message === null)) {
    dropAsked(id); // Its buttons may never have come.
    if (left.update !== null && waits(id, left.update)) return;
    const wasStopped = isStopped(id, left.update);
    await give(talk, [asIs(wasStopped ? STOPPED : CUT_OFF)], `So the thread isn't told that its reply was ${wasStopped ? "stopped" : "cut off"}.`);
  } // Otherwise the command came with its buttons, and with that all of the reply, or answerAll tells the thread that it can't be read.
  saveTurn(id, { update: left.update, ended: true });
}

/** Ends the claude that an earlier hive left at work when it was killed, since only one may go on with a session at a time. */
async function stopLeft(id: string): Promise<void> {
  for (const signal of ["SIGTERM", "SIGKILL"] as const) {
    if (signalTo(id, "claude", signal) === null) return;
    for (const end = Date.now() + ENDING; Date.now() < end; await wait(100)) if (!isClaudeAtWork(id)) return;
  }
  throw new HiveError("A claude that is left of an earlier reply doesn't end, so this chat can't go on.");
}

/** Has Claude answer the messages of `updates` as one, and sends the reply. The turn is noted as it begins and as it ends, by the last of them, so that the next hive knows of a reply that was cut off. */
async function takeTurn(talk: Talk, updates: number[]): Promise<void> {
  const { id } = talk;
  const update = updates.at(-1)!;
  await whileShowing(talk, update, async (live) => {
    await sendAnswer(talk, live, await replyTo(talk, updates, live));
    saveTurn(id, { update, ended: true });
    for (const one of updates) dropMessage(id, one); // Last, since one that waits while its turn has ended is known to be answered.
  });
}

/**
 * Has Claude go on after the user's tap on `asked`, and sends the reply. When
 * readyFor says that Claude can't be started, the thread is told why and the tap
 * is forgotten, so that the buttons go on working. Otherwise the message with the
 * command says what was tapped, and the command is forgotten before claude is
 * started. So it runs once at most, whenever this hive is killed: the next one
 * takes the tap again while the command is still kept, and after that says that
 * the reply was cut off. When claude itself can't be started then, as when it
 * isn't on the PATH, the thread is told that, the command isn't run, and its
 * buttons are gone. When the user has answered otherwise by the time that the
 * command would be forgotten, this does nothing more, and that answer counts. When
 * there is no answer to read by then, the buttons come back.
 */
async function takeTap(talk: Talk, asked: Asked, answer: "approved" | "denied"): Promise<void> {
  const { id, chat } = talk;
  let ready: Ready;
  try {
    ready = await readyFor(id);
  } catch (error) {
    await give(talk, [asIs(notStarted(error))], "So the thread isn't told why Claude couldn't be started.");
    return dropTap(id);
  }
  checkPaired(chat);
  if (answerTo(id, asked) !== answer) return; // That took a while.
  await sayOutcome(talk, asked, OUTCOMES[answer]);
  const now = answerTo(id, asked); // So did this, when the service couldn't be reached.
  if (now === null || now === UNREAD) return changeAsked(talk, asked, asked.text, chatButtons(talk.thread, asked.key)); // The notifier forgot the tap, as when a later one failed there, or it can't be read. It takes another one.
  if (now !== answer) return;
  const update = turnOf(id)?.update ?? null;
  await whileShowing(talk, update, async (live) => {
    forgetStop(id); // One of the same number is of what came before the command, and none can come until the turn goes on.
    saveTurn(id, { update, ended: false });
    dropAsked(id);
    await sendAnswer(talk, live, await askClaude(talk, ready, live, update, null, { call: asked.call, approved: answer === "approved", seen: asked.seen }));
    saveTurn(id, { update, ended: true });
  });
}

/** Does `work` while the thread shows how far the reply of the turn of `update` is, which `work` keeps in the Live that it is given. */
async function whileShowing(talk: Talk, update: number | null, work: (live: Live) => Promise<void>): Promise<void> {
  const live: Live = { written: "", isOver: false, drafting: Promise.resolve() };
  const sent = new AbortController();
  const showing = showWriting(talk, update, live, sent.signal);
  try {
    await work(live);
  } finally {
    sent.abort();
    await showing;
  }
}

/** What the thread is told when `error` comes before claude is started. */
const notStarted = (error: unknown) => `Claude couldn't be started: ${saidBy(error)}`;

/** What claude is started with. */
interface Ready {
  kept: Chat;
  repos: string[];
  prompt: string;
}

/** What claude is started with in the chat called `id`. Throws an error that says why it can't be. */
async function readyFor(id: string): Promise<Ready> {
  const kept = readChat(id);
  if (!existsSync(kept.space)) throw new HiveError(`the space's folder ${kept.space} isn't there any more.`);
  if (kept.account !== null && !existsSync(kept.account)) throw new HiveError(`the account's folder ${kept.account} isn't there any more.`);
  const repos = reposIn(kept.space); // Read again, since a link may have changed since the notifier looked.
  return { kept, repos, prompt: await promptFor(kept.space) };
}

/** What Claude replies to the messages of `updates`, in one with a blank line between them, as askClaude gives it, or why it doesn't. Throws a HiveError when the chat isn't paired any more, and the messages go on waiting then. */
async function replyTo(talk: Talk, updates: number[], live: Live): Promise<Answer> {
  const { id, says } = talk;
  const last = updates.at(-1)!;
  let messages: string[];
  let ready: Ready;
  try {
    messages = updates.map((update) => readMessage(id, update)).filter((message) => message !== null);
    saveTurn(id, { update: last, ended: false });
    ready = await readyFor(id);
  } catch (error) {
    return only(notStarted(error));
  }
  if (messages.length === 0) return only("");
  return askClaude(talk, ready, live, last, messages.join("\n\n"), undefined, () => {
    // They are in the session from now on. The last one goes last, since the turn is known by it.
    try {
      for (const update of updates) dropMessage(id, update);
    } catch (error) {
      says(`A message that Claude has still waits: ${saidBy(error)}`);
    }
  });
}

/** What Claude says to `message`, or, with none, to the `tap` on the command that it asked for, what it had written when the human stopped the turn, which is that of `update`, or why it says nothing. It is empty when the chat has ended meanwhile. `live` gets what is written of it, and `taken` is told once the session is known, which is kept by then. Throws a HiveError when the chat isn't paired any more. */
async function askClaude({ id, chat, says }: Talk, { kept, repos, prompt }: Ready, live: Live, update: number | null, message: string | null, tap?: Tap, taken = () => {}): Promise<Answer> {
  if (hasEnded(id)) return only("");
  checkPaired(chat); // Again, since the reply before this one, or a claude that was left at work, can have taken a while.
  const keepSession = (session: string) => {
    try {
      saveChat(id, { ...kept, session });
    } catch (error) {
      return says(`The chat's session isn't kept: ${saidBy(error)}`); // The reply comes all the same.
    }
    taken();
  };
  try {
    const { said, asks } = await runChat({
      folder: kept.space,
      repos,
      prompt,
      message,
      tap,
      account: kept.account,
      resume: kept.session,
      started: (pid) => noteClaude(id, pid),
      session: keepSession,
      wrote: (written) => void (live.written = written),
    });
    return { parts: [{ text: said, isRich: true }], asks };
  } catch (error) {
    if (error instanceof SessionGone) return only(GONE);
    await hearInterrupt(); // As the computer shuts down, this hive is killed too. The next one then tells the thread that the reply was cut off, or asks again when Claude Code hadn't said its session.
    if (isStopped(id, update)) return { parts: [{ text: live.written, isRich: true }, asIs(STOPPED)], asks: null };
    return only(error instanceof CutOff ? CUT_OFF : `Claude gave no reply: ${saidBy(error)}`);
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
 * Shows in the thread, until `sent`, what is in `live` of the reply of the turn of
 * `update`, as a draft with a Stop, or else that the bot is typing: until there is
 * a draft, when the last one failed, once Claude has ended, and all the time when
 * `update` is null, since a Stop couldn't name the turn then. It never does while
 * the chat isn't paired or once it has ended. Each chat asks at most once in as
 * many seconds as there are chats being answered, so that all of them together ask
 * about once a second. That it can't be shown is no reason to stop, and is told
 * nowhere.
 */
async function showWriting({ id, chat, thread, service, token }: Talk, update: number | null, live: Live, sent: AbortSignal): Promise<void> {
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
      const text = isDraftDue && (!isTypingDue || isAfterTyping) && rich !== undefined && update !== null ? richMessages(written, rich).at(-1)?.markdown : undefined;
      if (hasEnded(id)) {
        // Nothing more is shown there.
      } else if (text === undefined && isTypingDue) {
        [typingAt, isAfterTyping] = [now, true];
        await service.showTyping?.(token, chat, thread);
      } else if (text !== undefined) {
        [done, isShown, draftAt, isAfterTyping] = [null, false, now, false];
        const draft = rich!.draft(token, chat, thread, update!, text);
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

/**
 * Sends the answer to the thread, once the draft that is on its way has had a
 * while to get there. The command that it asks for comes after what Claude said,
 * whole and not as Markdown, with a visible sign in place of each character that a
 * phone wouldn't show or that would turn the text around, and with the buttons
 * under its last part. That goes for each carriage return too, which plain() takes
 * for a part of a line break, since a shell doesn't: a `\` before it no longer has
 * the next line go on from this one. The command is kept before that part is sent,
 * so that a fast tap finds it, and again with the id of the message. When the
 * service refuses a part, no button comes. All of this goes for a change too.
 */
async function sendAnswer(talk: Talk, live: Live, { parts, asks }: Answer): Promise<void> {
  const { id, chat, thread, service } = talk;
  live.isOver = true;
  await Promise.race([live.drafting, wait(DRAFTING, undefined, { ref: false })]);
  if (asks === null) return void (await give(talk, parts, "The rest of the reply isn't sent."));
  const [what, whole, seen] = "change" in asks ? ["change", asks.change, asks.seen] : ["command", asks.command];
  const lost = `The ${what} that Claude asks for isn't sent in full, so it can't be approved.`;
  const shown = partsOf(plain(whole.replaceAll("\r", "␍")).replace(UNSEEN, "�"), service.longest - ROOM);
  const text = shown.pop()!; // There is one, since runChat gives no blank command, and a change has its file's path.
  if (!(await give(talk, [...parts, ...shown.map(asIs)], lost))) return;
  const asked: Asked = { key: randomBytes(4).toString("hex"), call: asks.call, message: null, text, waited: waitingIn(id), seen };
  saveAsked(id, asked);
  const message = await unlessRefused(talk, lost, () => keepTrying(talk, (token) => service.send(token, chat, text, { thread, buttons: chatButtons(thread, asked.key) })));
  if (message === null) dropAsked(id);
  else saveAsked(id, { ...asked, message });
}

/** Sends `parts` to the thread, one after the other, and gives back whether it did. Once the service refuses one, the rest is given up on, and `says` is told so, with `lost`. */
async function give(talk: Talk, parts: Part[], lost: string): Promise<boolean> {
  const given = await unlessRefused(talk, lost, async () => {
    for (const { text, isRich } of parts) await (isRich ? sendRich(talk, text) : sendPlain(talk, text));
    return true;
  });
  return given !== null;
}

/** Has the message with the command of `asked` say what has become of it, with no buttons. */
const sayOutcome = (talk: Talk, asked: Asked, outcome: string): Promise<void> => changeAsked(talk, asked, withOutcome(asked.text, outcome));

/** Has the message with the command of `asked` say `text`, with `buttons` under it. One that the service refuses to change stays as it is, which `says` is told. */
async function changeAsked(talk: Talk, { message }: Asked, text: string, buttons: Button[][] = []): Promise<void> {
  if (message === null) return;
  const { chat, service } = talk;
  await unlessRefused(talk, "So the message with what Claude asked for doesn't say what became of it.", () => keepTrying(talk, (token) => service.edit(token, chat, message, text, buttons)));
}

/** What `work` gives back, or null when the service refuses it, which `says` is told, with `lost`. When it refuses the token, nothing else could be sent either, so it throws a HiveError that says the same. */
async function unlessRefused<T>(talk: Talk, lost: string, work: () => Promise<T>): Promise<T | null> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof TokenRefused) throw new HiveError(`${error.message}\n${lost}`);
    if (!(error instanceof Refused)) throw error;
    talk.says(`${error.message}\n${lost}`);
    return null;
  }
}

/** Sends the Markdown `text` to the thread, in as many messages as it needs. One whose Markdown the service refuses is sent as plain text, as Claude wrote it, and `says` is told why. Throws as keepTrying does. */
async function sendRich(talk: Talk, text: string): Promise<void> {
  const { chat, thread, service, says } = talk;
  const { rich } = service;
  if (rich === undefined) return sendPlain(talk, text);
  for (const { markdown, source } of richMessages(text, rich)) {
    try {
      await keepTrying(talk, (token) => rich.send(token, chat, thread, markdown));
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
      says(`${error.message}\nIt is sent as plain text instead.`);
      await sendPlain(talk, source);
    }
  }
}

/** Sends `text` to the thread as it is, in as many messages as it needs. Throws as keepTrying does. */
async function sendPlain(talk: Talk, text: string): Promise<void> {
  const { chat, thread, service } = talk;
  for (const part of partsOf(text, service.longest)) await keepTrying(talk, (token) => service.send(token, chat, part, { thread }));
}

/**
 * Does `work` with the bot's token, and tries again for as long as the service
 * can't take it for now, which `says` is told once for each reason. When the
 * service says how long to wait, it waits that long. The token may have been
 * replaced since this hive began, so it is looked up again for each try. Throws a
 * Refused when the service refuses it, a TokenRefused when it refuses the token,
 * and a HiveError once the chat isn't paired any more or has ended, since it would
 * otherwise try for ever.
 */
async function keepTrying<T>({ id, chat, thread, service, token, says }: Talk, work: (token: string) => Promise<T>): Promise<T> {
  for (let [said, pause] = ["", AGAIN]; ; await wait(Math.min(pause, LONGEST_WAIT))) {
    const newest = await findToken(service).catch(() => token);
    checkPaired(chat);
    if (hasEnded(id)) throw new HiveError(`The chat in thread ${thread} has ended, so hive sends nothing more there.`);
    try {
      return await work(newest);
    } catch (error) {
      if (!(error instanceof HiveError) || error instanceof Refused || error instanceof TokenRefused) throw error;
      pause = error instanceof MustWait ? error.seconds * 1000 : AGAIN;
      if (error.message !== said) says(`${error.message}\nIt tries again ${error instanceof MustWait ? "in" : "every"} ${pause / 1000} seconds.`);
      said = error.message;
    }
  }
}
