// The notifier: the one process on a computer that reads what is sent to hive's
// bot, since a service such as Telegram lets only one program read a bot's
// updates at a time. It is kept to one by a lock, as the dispatcher is. Pairing,
// unpairing, the test message and switching threads on need no update, so they
// work whether or not it runs, and of its files touch only those of the pairing.
// The bot's menu of commands goes with the pairing: only the paired chat has it.

import { randomInt, randomUUID } from "node:crypto";
import { existsSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { AlreadyRuns } from "../runner/dispatcher.ts";
import { HiveError } from "../error.ts";
import { EVENTS } from "../card/events.ts";
import type { Event, EventName } from "../card/events.ts";
import type { Card } from "../card/overview.ts";
import { readRun } from "../card/run-file.ts";
import { readLines } from "../card/log.ts";
import { runIn } from "../card/stop-way.ts";
import { NOTIFYING, notifierFile } from "../runner/reach.ts";
import { hiveFolder, save } from "../files.ts";
import { lock } from "../lock.ts";
import { inOneLine } from "../plain.ts";
import { worktreesOf, wrongWith } from "../git/worktree.ts";
import { reposOfSpaces } from "../space/space.ts";
import { accountsOf, briefOf, cardsOfRepos, isBrief, neededOf, testsOf } from "./brief.ts";
import { HELPING, MERGING, buttonsOf, cardDataOf, helpingOf, messageOf, pressOf, spaceDataOf, standOf, wayOf } from "./cards.ts";
import type { Asked, Letter, Listed, Sent } from "./cards.ts";
import { isChats } from "./chat-files.ts";
import { chatPressOf, endChat, isEnd, lookAtChats, newChat, newIn, pressInChat, sayInChat, stopReply, tell } from "./chats.ts";
import { NOTIFIERS } from "./index.ts";
import { mergeOffered, offerOf } from "./merge.ts";
import { Refused, findToken, sentence } from "./notifier.ts";
import type { Button, Command, Notifier, Update } from "./notifier.ts";
import { readSwitches } from "./switches.ts";

/** The letters of the brief's Help all, of the Help all under its question, and of its Cancel. */
const HELPS: Letter[] = ["h", "d", "x"];

/** What pairs a chat, and what its sender is told then. */
export const PAIRED = "Paired with hive";

/** What the test message says. */
export const TEST_MESSAGE = "This is a test message from hive.";

/** What the bot's menu lists in the paired chat. */
const COMMANDS: Command[] = [
  { command: "new", description: "Start a chat with Claude" },
  { command: "end", description: "End this chat" },
  { command: "brief", description: "How your cards stand" },
];

/** What a code is made of: letters and digits, but for those that look alike. */
const CODE_CHARACTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const CODE_LENGTH = 8;

/** How long the notifier waits after it couldn't read the updates, before it tries again, in milliseconds. */
const AGAIN = 5000;

/** What is told of a notifier while it runs. */
interface Told {
  /** It reads the updates of the bot called `bot`. */
  listening?: (bot: string) => void;
  /** What it did, or what went wrong, which it tries again. */
  says: (text: string) => void;
}

/** The service that hive tells the human through. There is only Telegram yet. */
const notifier = (): Notifier => NOTIFIERS[0]!;

/** How often the notifier looks for new events, in milliseconds. */
const LOOK = 500;

/** How long a card that an event says has stopped may still show as running, as its hive ends, in milliseconds. */
const SETTLE = 10_000;

/** How long a message's buttons and replies are kept, in days, as long as the events file keeps its lines. */
const KEPT_DAYS = 8;
const DAY = 24 * 60 * 60 * 1000;

/** Reads the bot's updates until `stop`, pairs the first chat that sends the code, and sends the paired chat each new event, with buttons that act on its card. Throws AlreadyRuns when another notifier runs on this computer. */
export async function notify(on: Told, stop: AbortSignal): Promise<void> {
  hiveFolder("notifier");
  const free = lock(notifierFile("lock"), NOTIFYING);
  if (free === null) throw new AlreadyRuns("A notifier is running already on this computer, and only one can read the bot's updates. To run it here instead, stop that one first.");
  try {
    const service = notifier();
    const token = await findToken(service);
    const bot = await service.check(token);
    startCursor(); // Before it says that it runs, so that it sends each event written after that.
    await showMenu(service, token, on);
    on.listening?.(bot);
    // Each goes on by itself, so that none waits while another tries again, and all end when one fails.
    const ended = new AbortController();
    const any = AbortSignal.any([stop, ended.signal]);
    const loops = [readUpdates(service, token, on, any), sendEvents(service, token, on, any), lookAtChats(service, token, on.says, any)].map((loop) => loop.catch((error: unknown) => (ended.abort(), Promise.reject(error))));
    const [failed] = (await Promise.allSettled(loops)).flatMap((result) => (result.status === "rejected" ? [result.reason as unknown] : []));
    if (failed !== undefined) throw failed;
  } finally {
    free();
  }
}

/** Whether `chat` is a private chat, whose id is its person's. A group's is negative. */
const isPrivate = (chat: string): boolean => /^\d+$/.test(chat);

/** Has the bot's menu list its commands in the paired chat, when that is a private one. When the chat isn't paired any more once that is done, the menu is taken away again: hive notifier unpair first forgets the chat and then takes the menu away, so one of the two comes after the menu was set. When it can't be set, the notifier says why, and goes on. */
async function showMenu(service: Notifier, token: string, on: Told): Promise<void> {
  const chat = read("chat");
  if (chat === null || !isPrivate(chat)) return;
  let why: string | null = null;
  try {
    await service.showCommands?.(token, chat, COMMANDS);
  } catch (error) {
    if (!(error instanceof HiveError)) throw error;
    why = sentence(error.message);
  }
  if (read("chat") === chat) {
    if (why !== null) on.says(`The bot's menu couldn't be set in the chat ${chat}: ${why} The notifier tries again the next time that it starts.`);
    return;
  }
  // Also after a failure, since Telegram may have set it all the same.
  const left = await hideMenu(service, token, chat);
  if (left !== null) on.says(`The bot's menu may still be in the chat ${chat}, which isn't paired any more: ${left}`);
}

/** Takes the bot's menu away in `chat`, when that is a private one, and gives back null, or why it couldn't. */
async function hideMenu(service: Notifier, token: string, chat: string): Promise<string | null> {
  if (!isPrivate(chat)) return null;
  try {
    await service.hideCommands?.(token, chat);
    return null;
  } catch (error) {
    if (!(error instanceof HiveError)) throw error;
    return sentence(error.message);
  }
}

/** Takes the bot's updates, in turn, until `stop`. */
async function readUpdates(service: Notifier, token: string, on: Told, stop: AbortSignal): Promise<void> {
  let offset = Number(read("offset") ?? 0) || 0;
  while (!stop.aborted) {
    let updates: Update[];
    try {
      updates = await service.updates(token, offset, stop);
    } catch (error) {
      if (stop.aborted) break;
      if (!(error instanceof HiveError)) throw error;
      on.says(`${error.message}\nIt tries again in ${AGAIN / 1000} seconds.`);
      await wait(AGAIN, undefined, { signal: stop }).catch(() => {});
      continue;
    }
    for (const update of updates) {
      await take(service, token, update, on);
      offset = update.id + 1;
      save(notifierFile("offset"), `${offset}\n`);
    }
  }
}

/** The last event that the notifier has seen to, by its id and time. */
interface Cursor {
  id: string;
  time: string;
}

/** A notifier that has never read the events starts after the last one there is, so that it sends nothing from before it ran. */
function startCursor(): void {
  if (read("events") !== null) return;
  const last = readLines<Partial<Event>>(eventsFile()).at(-1);
  const cursor: Cursor = typeof last?.id === "string" && typeof last.time === "string" ? { id: last.id, time: last.time } : { id: "", time: new Date().toISOString() };
  save(notifierFile("events"), `${JSON.stringify(cursor)}\n`);
}

/** The events written after the cursor: those after its line, or, once that has been trimmed away, those written from its time on, since another hive may have written one in the same millisecond. */
function eventsAfter(cursor: Cursor): Event[] {
  const lines = readLines<Event>(eventsFile()).filter((line) => typeof line?.id === "string" && typeof line.time === "string" && typeof line.event === "string");
  const at = lines.findIndex(({ id }) => id === cursor.id);
  return at >= 0 ? lines.slice(at + 1) : lines.filter(({ time }) => Date.parse(time) >= Date.parse(cursor.time));
}

const eventsFile = () => path.join(hiveFolder(), EVENTS);

/** Sends the paired chat each event once, in order, until `stop`. One that can't be sent for now is tried again, and one that Telegram refuses is passed over. With no chat paired, and for an event that `~/.hive/notify` switches off, which it reads on each pass, the events are passed over. Why that file can't be followed is said once, until it changes. */
async function sendEvents(service: Notifier, token: string, on: Told, stop: AbortSignal): Promise<void> {
  let said: string | null = null;
  while (!stop.aborted) {
    let pause = LOOK;
    const switches = readSwitches();
    if (switches.problem !== null && switches.problem !== said) on.says(switches.problem);
    said = switches.problem;
    const cursor = JSON.parse(read("events") ?? "null") as Cursor | null ?? { id: "", time: new Date(0).toISOString() };
    for (const event of eventsAfter(cursor)) {
      if (stop.aborted) return;
      const chat = read("chat");
      if (chat !== null && switches.on.has(event.event)) {
        try {
          await sendEvent(service, token, chat, event, stop, on);
        } catch (error) {
          if (stop.aborted) return;
          if (!(error instanceof HiveError)) throw error;
          if (!(error instanceof Refused)) {
            on.says(`${error.message}\nIt tries again in ${AGAIN / 1000} seconds.`);
            pause = AGAIN;
            break;
          }
          const about = event.card ?? event.routine ?? event.repo;
          on.says(`${error.message}\nThe ${event.event} event${about === undefined ? "" : ` of ${about}`} isn't sent.`);
        }
      }
      save(notifierFile("events"), `${JSON.stringify({ id: event.id, time: event.time } satisfies Cursor)}\n`);
    }
    await wait(pause, undefined, { signal: stop }).catch(() => {});
  }
}

/** Sends `event` to `chat`, and keeps what it sent. A card that the event says has stopped is given a moment to show so, as its hive ends, since its buttons go by how it stands. A pull request that waits for the human is offered to merge when it could merge now. When GitHub or git can't be asked that, the message goes without the offer, and the notifier says why. */
async function sendEvent(service: Notifier, token: string, chat: string, event: Event, stop: AbortSignal, on: Told): Promise<void> {
  let card = event.worktree === undefined ? null : await standOf(event.worktree);
  if (event.event === "needs-human" || event.event === "failed") {
    for (const end = Date.now() + SETTLE; card?.status === "Working" && Date.now() < end && !stop.aborted; card = await standOf(event.worktree!)) await wait(250);
  }
  await sendCard(service, token, chat, event, card, on);
}

/** Sends `chat` the message of `event`, as its card stands now, and keeps what it sent, but for one that the dispatcher can't rent or that a watch can't start claude, so that a reply to it is passed over. A pull request that waits for the human is offered to merge when it could merge now. When GitHub or git can't be asked that, the message goes without the offer, and the notifier says why. */
async function sendCard(service: Notifier, token: string, chat: string, event: Event, card: Card | null, on: Told): Promise<void> {
  const offer = await offerOf(event, card).catch((error: unknown) => {
    on.says(`The ${event.event} message of ${event.card ?? event.repo} offers no merge, since ${wrongWith(error).replace(/[^.]$/, "$&.")}`);
    return null;
  });
  const n = reserve();
  const { text, sending, links, keys, actions, merge } = messageOf(event, card, n, offer);
  const message = await service.send(token, chat, text, sending);
  if (event.event !== "cant-rent" && event.event !== "cant-start") keep({ n, chat, message, at: Date.now(), text, links, worktree: event.worktree ?? null, keys, actions, ...(merge !== undefined && { merge }) });
}

/**
 * Takes the number of the next message that is kept, and saves the one after
 * it as the next, at once, with no wait in between. The events and the updates
 * are seen to side by side, so one message may be sent while another is, and
 * each has to have a number of its own before it waits for Telegram: a press
 * finds its message by that number alone.
 */
function reserve(): number {
  const all = readSent();
  saveSent({ ...all, next: all.next + 1 });
  return all.next;
}

/** Keeps `sent` with the messages sent, whose number `reserve` gave, and forgets those older than KEPT_DAYS. */
function keep(sent: Sent): void {
  // Read again, since another message may have been kept, or a tap that merged may have marked one, while this one was sent.
  const all = readSent();
  saveSent({ next: Math.max(all.next, sent.n + 1), sent: [...all.sent.filter(({ at }) => at > sent.at - KEPT_DAYS * DAY), sent] });
}

/** The event that a card's message is sent as, when the brief's button of it is tapped: what an event of it would be, as it stands now. */
function eventOf(card: Card): Event {
  const event: EventName = card.status === "Asking" || card.status === "Approve?" ? "needs-human" : card.status === "Stuck" || card.status === "No PR" ? "failed" : card.status === "See PR" ? "waiting-on-you" : "started";
  let recommends = false;
  try {
    recommends = readRun(card.folder)?.handoffs.at(-1)?.recommends === true;
  } catch {
    // A run that can't be read recommends nothing, so the message has no Yes.
  }
  return {
    id: randomUUID(),
    time: new Date().toISOString(),
    event,
    repo: worktreesOf(card.folder).repo,
    summary: card.text === "" ? card.status : `${card.status}: ${card.text}`,
    card: card.name,
    title: card.title,
    worktree: card.folder,
    ...(card.issue !== null && { issue: card.issue }),
    ...(card.link !== null && { pull: card.link }),
    recommends,
  };
}

/** Sends `chat` the message of the card that the brief `sent` lists at `index`, as it stands now, with the buttons that it has now, or that it is no longer there. A press of no card the brief lists does nothing. When it can't be sent, the notifier says why, and goes on. */
async function sendListed(service: Notifier, token: string, chat: string, sent: Sent, index: number, on: Told): Promise<void> {
  const listed = sent.cards?.[index];
  if (listed === undefined) return;
  try {
    const card = await standOf(listed.worktree);
    if (card === null) await service.send(token, chat, `${listed.name} is no longer there.`);
    else await sendCard(service, token, chat, eventOf(card), card, on);
  } catch (error) {
    // Any error, as one from git that reads the repo: the notifier goes on with the next update.
    on.says(`The message of ${listed.name} isn't sent: ${error instanceof Error ? error.message.trim() : String(error)}`);
  }
}

/** The messages sent of events, and the number of the next. */
interface AllSent {
  next: number;
  sent: Sent[];
}

function readSent(): AllSent {
  try {
    const all = JSON.parse(readFileSync(notifierFile("sent"), "utf8")) as AllSent;
    if (Number.isInteger(all.next) && Array.isArray(all.sent)) return all;
  } catch {
    // None was sent yet, or what was kept can't be read, so a press of an old button finds nothing.
  }
  return { next: 1, sent: [] };
}

function saveSent(all: AllSent): void {
  save(notifierFile("sent"), `${JSON.stringify(all)}\n`);
}

/** Does what the person who paired the chat asked there: a press of one of a message's buttons, of the brief's, of a space under the question which one a /new is for, or of those under a command that Claude asks for in a chat, a reply to a message, the brief, by /brief or /executive_brief, or a chat with Claude, by /new. The brief and /new are taken from any thread, and a /new also as a reply, but for one to a message of a card or a routine that is still kept, which is taken as any reply to that is. In the thread of a chat with Claude, /end ends that chat, and any other text there, a reply too, is its next message. A Stop under a reply that is being written there ends that reply. An /end anywhere else, whatever it replies to, is only told where to send it. What becomes of a chat is told in its own thread, and all else is answered in the main one. Any other reply to the brief or to the question which space a /new is for, and anything else from that chat, is passed over. */
async function fromPaired(service: Notifier, token: string, chat: string, update: Update, on: Told): Promise<void> {
  if (update.stopped !== null) return update.thread === null ? undefined : stopReply(chat, update.thread, update.stopped, on.says);
  const all = readSent().sent.filter((sent) => sent.chat === chat);
  if (update.press === null) {
    const inChat = update.thread !== null && isChats(chat, update.thread);
    const isReply = update.replyTo !== null && !inChat; // No message of a card's is in such a thread.
    if (isEnd(update.text)) {
      if (inChat) return endChat(service, token, chat, update.thread!, update, on.says);
      return tell(service, token, chat, null, "Send /end in the thread of the chat that it is to end.", on.says);
    }
    if (!isReply && isBrief(update.text)) return sendBrief(service, token, chat, on);
    const asked = newIn(update.text);
    const isCards = isReply && all.some(({ message, cards, question }) => message === update.replyTo && cards === undefined && question === undefined);
    if (asked !== null && !isCards) {
      const spaces = await newChat(service, token, chat, update, asked, on.says);
      return Array.isArray(spaces) ? askSpace(service, token, chat, { update: update.id, message: asked, spaces }, on) : undefined;
    }
    if (inChat) {
      if (update.text.trim() === "") return;
      return sayInChat(service, token, chat, update.thread!, update, on.says);
    }
  }
  let sent: Sent | undefined;
  let asked: Asked;
  if (update.press !== null) {
    await service.answerPress(token, update.press.id).catch((error: unknown) => {
      if (!(error instanceof HiveError)) throw error;
      on.says(error.message);
    });
    const inChat = chatPressOf(update.press.data);
    if (inChat !== null) return pressInChat(service, token, chat, inChat, update.press.message, on.says);
    const press = pressOf(update.press.data);
    if (press === null) return;
    sent = all.find(({ n }) => n === press.n);
    if ("card" in press) return sent === undefined ? undefined : sendListed(service, token, chat, sent, press.card, on);
    if ("space" in press) return sent === undefined ? undefined : startIn(service, token, sent, press.space, update, on);
    if (sent?.question !== undefined) return; // It has no buttons but its spaces.
    if (sent?.cards !== undefined && HELPS.includes(press.letter)) return helpAll(service, token, sent, press.letter, on);
    if (sent !== undefined && MERGING.includes(press.letter)) return seeToMerge(service, token, sent, press.letter, on);
    asked = { letter: press.letter };
  } else if (update.replyTo !== null && update.text.trim() !== "") {
    sent = all.find(({ message }) => message === update.replyTo);
    asked = { reply: update.text.trim() };
  } else return;
  if (sent === undefined || sent.cards !== undefined || sent.question !== undefined) return; // A message from before what is kept, or of no event, or the brief, or the question which space a /new is for.
  const outcome = await doneBy(sent, asked, on);
  await editSent(service, token, sent, `${sent.text}\n\n${outcome}`, [sent.links], on);
}

/** Asks `chat` which space the /new of `question` is for, with a button on its own row for each, and keeps that. One that Telegram hands over again once its question is kept isn't asked about again. A notifier that is killed after Telegram took the question and before it is kept asks a second time, and the buttons of the first then do nothing. When the question can't be sent, the notifier says why, and goes on. */
async function askSpace(service: Notifier, token: string, chat: string, question: NonNullable<Sent["question"]>, on: Told): Promise<void> {
  const isSame = (sent: Sent) => sent.chat === chat && sent.question?.update === question.update && sent.question.message === question.message;
  if (readSent().sent.some(isSame)) return;
  const text = "Which space is this chat for?";
  const n = reserve();
  try {
    const message = await service.send(token, chat, text, { buttons: question.spaces.map((name, index) => [{ text: name, data: spaceDataOf(n, index) }]) });
    keep({ n, chat, message, at: Date.now(), text, links: [], worktree: null, keys: {}, question });
  } catch (error) {
    if (!(error instanceof HiveError)) throw error;
    on.says(error.message);
  }
}

/** Starts the chat that the question `sent` is about in the space that it lists at `index`, by the tap of `update`, and has the question say so, with no buttons. When none starts, newChat has told why, and the question stays as it is, for another tap. Once one has started, another tap only has the question say so again, in case that failed before. A press of no space the question lists does nothing. */
async function startIn(service: Notifier, token: string, sent: Sent, index: number, update: Update, on: Told): Promise<void> {
  const name = sent.question?.spaces[index];
  if (sent.question === undefined || name === undefined) return;
  if (sent.started === undefined) {
    if ((await newChat(service, token, sent.chat, update, sent.question.message, on.says, name)) !== true) return;
    const all = readSent();
    saveSent({ ...all, sent: all.sent.map((kept) => (kept.n === sent.n ? { ...kept, started: name } : kept)) });
  }
  await editSent(service, token, sent, `Started in ${inOneLine(sent.started ?? name)}.`, [], on);
}

/** Runs what was asked of `sent` in its card's worktree, as `wayOf` says, and gives back what was sent, or why not. The notifier's output notes the command that it ran or couldn't run. */
async function doneBy(sent: Pick<Sent, "worktree" | "keys">, asked: Asked, on: Told): Promise<string> {
  const way = wayOf(sent, asked, sent.worktree === null ? null : await standOf(sent.worktree));
  if ("not" in way) return way.not;
  const { ok, said } = await runIn(sent.worktree!, way.command);
  on.says(`${ok ? "Ran" : "Couldn't run"} ${way.shown.split(" ").slice(0, 2).join(" ")} in ${sent.worktree}.`);
  return ok ? `Sent: ${way.shown}` : `Not sent: ${way.shown} failed: ${said}`;
}

/** What the brief keeps of `card`, which it lists as the message with number `n`: its keys, and the one safe action that Help all takes on it, from the message that its button would send now. A See PR card has none, and nor does one whose message can't be made. */
function listedOf(card: Card, n: number): Listed {
  const listed: Listed = { worktree: card.folder, name: card.name, label: card.id ?? card.name };
  if (card.status === "See PR") return listed;
  try {
    const { keys, actions } = messageOf(eventOf(card), card, n);
    const action = HELPING.find((letter) => actions.includes(letter));
    return { ...listed, keys, ...(action !== undefined && { action }) };
  } catch {
    return listed; // Any error, as one from git that reads the repo: the card is still listed, with nothing for Help all to do.
  }
}

/** The buttons of the brief with number `n` that lists `cards`: one on its own row for each card, and Help all on a row of its own after them when `help` and any card has an action for it. */
function briefRows(n: number, cards: Listed[], help = true): Button[][] {
  const rows = cards.map((card, index) => [{ text: card.label ?? card.name, data: cardDataOf(n, index) }]);
  return help && cards.some(({ action }) => action !== undefined) ? [...rows, buttonsOf(n, ["h"])] : rows;
}

/**
 * Does what the brief's Help all asks. Its first tap runs nothing, and asks
 * whether to do each safe action that the brief keeps, with Cancel and Help all
 * under it. Cancel puts the brief back as it was sent. Help all runs each, one
 * card after another, only while its card still stands as it did when the
 * brief was sent, and the brief then says what was sent of each, or why not,
 * with only its cards' buttons. Once it has run, another tap is passed over.
 */
async function helpAll(service: Notifier, token: string, sent: Sent, letter: Letter, on: Told): Promise<void> {
  const cards = sent.cards ?? [];
  const helping = cards.flatMap((card) => (card.action === undefined ? [] : [{ card, action: card.action }]));
  if (helping.length === 0) return; // A brief that offered no Help all.
  // Read again, since the taps are taken in turn, and one before this may have run it.
  if (readSent().sent.find(({ n }) => n === sent.n)?.helped === true) return void on.says("Passed over another tap on Help all of the brief, which ran already.");
  if (letter === "x") return editSent(service, token, sent, sent.text, briefRows(sent.n, cards), on);
  const label = (card: Listed) => card.label ?? card.name;
  if (letter === "h") {
    const asks = helping.length === 1 ? "Do this 1 thing?" : `Do these ${helping.length} things?`;
    return editSent(service, token, sent, `${sent.text}\n\n${asks}\n${helping.map(({ card, action }) => helpingOf(action, label(card))).join("\n")}`, [buttonsOf(sent.n, ["x", "d"])], on);
  }
  const all = readSent();
  saveSent({ ...all, sent: all.sent.map((kept) => (kept.n === sent.n ? { ...kept, helped: true } : kept)) });
  const lines: string[] = [];
  for (const { card, action } of helping) lines.push(`${label(card)}: ${await doneBy({ worktree: card.worktree, keys: card.keys ?? {} }, { letter: action }, on)}`);
  await editSent(service, token, sent, `${sent.text}\n\n${lines.join("\n")}`, briefRows(sent.n, cards, false), on);
}

/** Sends the paired chat the brief of the cards of every repo of every space, of the usage of each Claude account, which it waits for while the cards are read, and of how the dispatcher's machines stand, which it waits for before that, with a button on its own row for each card that it lists, which sends that card's message again, and Help all after them when a card has a safe action. It is kept with the messages of events, with the cards it lists, but a reply to it does nothing. When the spaces can't be read, the chat and the notifier's output are told why in its place, and nothing is kept. When it can't be sent, the notifier says why, and goes on. */
async function sendBrief(service: Notifier, token: string, chat: string, on: Told): Promise<void> {
  // Neither rejects: each gives why it can't be read in its place.
  const usage = accountsOf();
  const tests = testsOf();
  let text: string;
  let listed: Card[] = [];
  try {
    const repos = reposOfSpaces((line) => on.says(line));
    // Before the cards, which are read with a git that holds up this process: no answer could be taken in meanwhile, so the dispatcher's 5 seconds could run out though it had answered.
    const stands = await tests;
    const cards = await cardsOfRepos(repos, (line) => on.says(line));
    text = briefOf(cards, await usage, stands);
    listed = neededOf(cards);
  } catch (error) {
    if (!(error instanceof HiveError)) throw error;
    on.says(error.message);
    text = error.message; // The chat is told why it gets no brief, as the notifier's output is.
  }
  try {
    const n = listed.length > 0 ? reserve() : 0; // A brief that lists no card has no buttons, and isn't kept.
    const cards = listed.map((card) => listedOf(card, n));
    const message = await service.send(token, chat, text, { buttons: briefRows(n, cards) });
    if (listed.length > 0) keep({ n, chat, message, at: Date.now(), text, links: [], worktree: null, keys: {}, cards });
  } catch (error) {
    if (!(error instanceof HiveError)) throw error;
    on.says(error.message);
  }
}

/** Puts `text` and `buttons` in place of what the message `sent` had. When it can't, the notifier says why, and goes on. */
async function editSent(service: Notifier, token: string, sent: Sent, text: string, buttons: Button[][], on: Told): Promise<void> {
  try {
    await service.edit(token, sent.chat, sent.message, text.slice(0, 4096), buttons);
  } catch (error) {
    if (!(error instanceof HiveError)) throw error;
    on.says(error.message);
  }
}

/**
 * Does what a button that merges asks of the message `sent`. Merge reads the
 * pull request again, merges it only when it is still as the message showed
 * it, and the message then says whether it merged, or why not. Once it has
 * merged, another tap is passed over, so that the message goes on saying so.
 * An older message may still ask whether to merge, with Cancel and a Merge of
 * its own: that Merge merges as Merge does, and Cancel puts the message back as
 * it was sent.
 */
async function seeToMerge(service: Notifier, token: string, sent: Sent, letter: Letter, on: Told): Promise<void> {
  const offered = sent.merge;
  if (offered === undefined || sent.worktree === null) return editSent(service, token, sent, `${sent.text}\n\nNot merged: this message offers no merge.`, [sent.links], on);
  // Read again, since the taps are taken in turn, and one before this may have merged it.
  if (readSent().sent.find(({ n }) => n === sent.n)?.merged === true) return void on.says(`Passed over another tap on Merge of ${offered.url}, which merged already.`);
  if (letter === "x") return editSent(service, token, sent, sent.text, [buttonsOf(sent.n, sent.actions ?? ["m"]), sent.links], on);
  const { merged, outcome } = await mergeOffered(sent.worktree, offered);
  on.says(merged ? `Merged ${offered.url}, as the paired chat asked.` : `Didn't merge ${offered.url}, as the paired chat asked. ${outcome}`);
  if (merged) {
    const all = readSent();
    saveSent({ ...all, sent: all.sent.map((kept) => (kept.n === sent.n ? { ...kept, merged: true } : kept)) });
  }
  await editSent(service, token, sent, `${sent.text}\n\n${outcome}`, [sent.links], on);
}

/**
 * Pairs the chat of `update` when one person sends the code there and no chat
 * is paired yet, and keeps who that was. Does what the paired chat asks, when
 * that person asks it. Anyone else, in the paired chat or any other, gets no
 * answer, and is noted by the ids alone, since their text can be anything. A
 * chat that a hive paired before it kept who paired it acts for its one person
 * when it is a private chat, whose id is that person's, and for no one when it
 * is a group.
 */
async function take(service: Notifier, token: string, update: Update, on: Told): Promise<void> {
  if (update.chat === null) return;
  const chat = read("chat");
  if (update.chat === chat) {
    const paired = pairedPerson(chat);
    if (update.from !== null && "person" in paired && update.from === paired.person) return fromPaired(service, token, chat, update, on);
    if (update.from === null) return void on.says(`Ignored an update in chat ${chat} that no one person sent.`);
    if ("person" in paired) return void on.says(`Ignored an update from user ${update.from} in chat ${chat}, who didn't pair it.`);
    return void on.says(`Ignored an update from user ${update.from} in chat ${chat}, ${paired.not} To act from it, pair it again:\n  hive notifier unpair\n  hive notifier pair`);
  }
  if (update.press !== null) return void on.says(`Ignored an update from chat ${update.chat}, which isn't paired.`);
  const code = read("code");
  const text = update.text.trim();
  if (chat === null && code !== null && (text === code || text === `/start ${code}`)) {
    if (update.from === null) return void on.says(`Ignored the code from chat ${update.chat}, since it was sent as a chat, as an anonymous admin's is, and not by one person. Send it as yourself.`);
    save(notifierFile("user"), `${update.from}\n`);
    save(notifierFile("chat"), `${update.chat}\n`);
    rmSync(notifierFile("code"), { force: true });
    on.says(`Paired with chat ${update.chat}.`);
    try {
      await service.send(token, update.chat, PAIRED);
    } catch (error) {
      if (!(error instanceof HiveError)) throw error;
      on.says(error.message);
    }
    return showMenu(service, token, on);
  }
  on.says(`Ignored an update from chat ${update.chat}, which isn't paired.`);
}

/**
 * The one person whom the paired `chat` acts for: the user kept in `user`, or,
 * with no such file, as a hive pairs that kept none, the chat's own id when it
 * is a private chat's, which is its person's. Else why it acts for no one: a
 * group paired so, or a `user` file that can't be read or is empty.
 */
function pairedPerson(chat: string): { person: string } | { not: string } {
  const user = read("user");
  if (user !== null) return { person: user };
  if (existsSync(notifierFile("user"))) return { not: `since who paired it can't be read from ~/.hive/notifier/user.` };
  if (isPrivate(chat)) return { person: chat };
  return { not: "which an older hive paired without keeping who paired it." };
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

/** Forgets the chat that is paired, and who paired it, and then takes the bot's menu away there. Gives back the chat, and why its menu may be left, or null when it isn't. Gives back null when no chat was paired. */
export async function unpair(): Promise<{ chat: string; menuLeft: string | null } | null> {
  const service = notifier();
  const token = await findToken(service);
  const chat = read("chat");
  rmSync(notifierFile("chat"), { force: true });
  rmSync(notifierFile("user"), { force: true, recursive: true }); // Also when something unreadable, such as a folder, is in its place.
  return chat === null ? null : { chat, menuLeft: await hideMenu(service, token, chat) };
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

/** Switches threads on for the bot, and keeps its users from opening any, whether or not a chat is paired. Throws when the service doesn't say afterwards that both are so. */
export async function threadsOn(): Promise<void> {
  const service = notifier();
  const token = await findToken(service);
  if (service.switchThreadsOn === undefined) throw new HiveError(`${service.name} has no threads.`);
  await service.switchThreadsOn(token);
}

/** What one of the notifier's files holds, or null when it isn't there or is empty. */
function read(name: "chat" | "user" | "code" | "offset" | "events"): string | null {
  try {
    return readFileSync(notifierFile(name), "utf8").trim() || null;
  } catch {
    return null;
  }
}
