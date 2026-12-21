// The notifier: the one process on a computer that reads what is sent to hive's
// bot, since a service such as Telegram lets only one program read a bot's
// updates at a time. It is kept to one by a lock, as the dispatcher is. Pairing,
// unpairing and the test message need no update, so they only read and write the
// notifier's files, whether or not it runs.

import { randomInt } from "node:crypto";
import { readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { AlreadyRuns } from "../tests/dispatcher.ts";
import { HiveError } from "../error.ts";
import { EVENTS } from "../card/events.ts";
import type { Event } from "../card/events.ts";
import { readLines } from "../card/log.ts";
import { NOTIFYING, notifierFile } from "../tests/reach.ts";
import { hiveFolder, save } from "../files.ts";
import { lock } from "../lock.ts";
import { wrongWith } from "../git/worktree.ts";
import { reposOfSpaces } from "../spec/space.ts";
import { accountsOf, briefOf, cardsOfRepos, isBrief } from "./brief.ts";
import { MERGING, buttonsOf, messageOf, pressOf, runIn, standOf, wayOf } from "./cards.ts";
import type { Asked, Letter, Sent } from "./cards.ts";
import { NOTIFIERS } from "./index.ts";
import { mergeOffered, offerOf } from "./merge.ts";
import { Refused, findToken } from "./notifier.ts";
import type { Button, Notifier, Update } from "./notifier.ts";
import { readSwitches } from "./switches.ts";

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

/** How often the notifier looks for new events, in milliseconds. */
const LOOK = 500;

/** How long a card that an event says has stopped may still show as running, as its hive ends, in milliseconds. */
const SETTLE = 10_000;

/** How long a message's buttons and replies are kept, in days, as long as the events file keeps its lines. */
const KEPT_DAYS = 8;
const DAY = 24 * 60 * 60 * 1000;

/** Reads the bot's updates until `stop`, pairs the first chat that sends the code, and sends the paired chat each new event, with buttons that act on its card. Throws AlreadyRuns when another notifier runs on this computer. */
export async function notify(on: Told, stop: AbortSignal, { again = AGAIN } = {}): Promise<void> {
  hiveFolder("notifier");
  const free = lock(notifierFile("lock"), NOTIFYING);
  if (free === null) throw new AlreadyRuns("A notifier is running already on this computer, and only one can read the bot's updates. To run it here instead, stop that one first.");
  try {
    const service = notifier();
    const token = await findToken(service);
    const bot = await service.check(token);
    startCursor(); // Before it says that it runs, so that it sends each event written after that.
    on.listening?.(bot);
    // Each goes on by itself, so that neither waits while the other tries again, and both end when either fails.
    const ended = new AbortController();
    const both = AbortSignal.any([stop, ended.signal]);
    const loops = [readUpdates(service, token, on, both, again), sendEvents(service, token, on, both, again)].map((loop) => loop.catch((error: unknown) => (ended.abort(), Promise.reject(error))));
    const [failed] = (await Promise.allSettled(loops)).flatMap((result) => (result.status === "rejected" ? [result.reason as unknown] : []));
    if (failed !== undefined) throw failed;
  } finally {
    free();
  }
}

/** Takes the bot's updates, in turn, until `stop`. */
async function readUpdates(service: Notifier, token: string, on: Told, stop: AbortSignal, again: number): Promise<void> {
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
async function sendEvents(service: Notifier, token: string, on: Told, stop: AbortSignal, again: number): Promise<void> {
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
            on.says(`${error.message}\nIt tries again in ${again / 1000} seconds.`);
            pause = again;
            break;
          }
          on.says(`${error.message}\nThe ${event.event} event of ${event.card ?? event.routine ?? event.repo} isn't sent.`);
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
  const offer = await offerOf(event, card).catch((error: unknown) => {
    on.says(`The ${event.event} message of ${event.card ?? event.repo} offers no merge, since ${wrongWith(error).replace(/[^.]$/, "$&.")}`);
    return null;
  });
  const n = readSent().next;
  const { text, sending, links, keys, actions, merge } = messageOf(event, card, n, offer);
  const message = await service.send(token, chat, text, sending);
  const now = Date.now();
  const sent: Sent = { n, chat, message, at: now, text, links, worktree: event.worktree ?? null, keys, actions, ...(merge !== undefined && { merge }) };
  // Read again, since a tap that merged may have marked a message while this one was sent.
  saveSent({ next: n + 1, sent: [...readSent().sent.filter(({ at }) => at > now - KEPT_DAYS * DAY), sent] });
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

/** Does what the paired chat asked: a press of one of a message's buttons, a reply to a message, or the brief, by /brief or /executive_brief. Anything else from that chat is passed over. */
async function fromPaired(service: Notifier, token: string, chat: string, update: Update, on: Told): Promise<void> {
  if (update.press === null && update.replyTo === null && isBrief(update.text)) return sendBrief(service, token, chat, on);
  const all = readSent().sent.filter((sent) => sent.chat === chat);
  let sent: Sent | undefined;
  let asked: Asked;
  if (update.press !== null) {
    await service.answerPress(token, update.press.id).catch((error: unknown) => {
      if (!(error instanceof HiveError)) throw error;
      on.says(error.message);
    });
    const press = pressOf(update.press.data);
    if (press === null) return;
    sent = all.find(({ n }) => n === press.n);
    if (sent !== undefined && MERGING.includes(press.letter)) return seeToMerge(service, token, sent, press.letter, on);
    asked = { letter: press.letter };
  } else if (update.replyTo !== null && update.text.trim() !== "") {
    sent = all.find(({ message }) => message === update.replyTo);
    asked = { reply: update.text.trim() };
  } else return;
  if (sent === undefined) return; // A message from before what is kept, or of no event.
  const way = wayOf(sent, asked, sent.worktree === null ? null : await standOf(sent.worktree));
  let outcome: string;
  if ("not" in way) outcome = way.not;
  else {
    const { ok, said } = await runIn(sent.worktree!, way.command);
    outcome = ok ? `Sent: ${way.shown}` : `Not sent: ${way.shown} failed: ${said}`;
    on.says(`${ok ? "Ran" : "Couldn't run"} ${way.shown.split(" ").slice(0, 2).join(" ")} in ${sent.worktree}.`);
  }
  await editSent(service, token, sent, `${sent.text}\n\n${outcome}`, [sent.links], on);
}

/** Sends the paired chat the brief of the cards of every repo of every space, and of the usage of each Claude account, which it waits for while the cards are read. It isn't kept with the messages of events, so a reply to it finds nothing, and does nothing. When the spaces can't be read, the chat and the notifier's output are told why in its place. When it can't be sent, the notifier says why, and goes on. */
async function sendBrief(service: Notifier, token: string, chat: string, on: Told): Promise<void> {
  const usage = accountsOf(); // It never rejects: it gives why the accounts can't be read in their place.
  let text: string;
  try {
    text = briefOf(await cardsOfRepos(reposOfSpaces(), (line) => on.says(line)), await usage);
  } catch (error) {
    if (!(error instanceof HiveError)) throw error;
    on.says(error.message);
    text = error.message; // The chat is told why it gets no brief, as the notifier's output is.
  }
  try {
    await service.send(token, chat, text);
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

/** Pairs the chat of `update` when it sends the code and no chat is paired yet, and does what the paired chat asks. Any other chat gets no answer, and is noted by its id alone, since its text can be anything. */
async function take(service: Notifier, token: string, update: Update, on: Told): Promise<void> {
  if (update.chat === null) return;
  const chat = read("chat");
  if (update.chat === chat) return fromPaired(service, token, chat, update, on);
  if (update.press !== null) return void on.says(`Ignored an update from chat ${update.chat}, which isn't paired.`);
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
function read(name: "chat" | "code" | "offset" | "events"): string | null {
  try {
    return readFileSync(notifierFile(name), "utf8").trim() || null;
  } catch {
    return null;
  }
}
