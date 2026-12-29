// What the notifier tells the paired chat of an event, with the buttons that do
// what the Dashboard's do, and what it does when one is pressed or a message is
// replied to. How a card stands is read as the Dashboard reads it, so that a
// button does here only what it would do there, and only while the card still
// stands as it did when the message was sent.

import { execFile } from "node:child_process";
import type { Event, EventName } from "../card/events.ts";
import type { Card } from "../card/overview.ts";
import { unprovenRun } from "../card/run-file.ts";
import { NOTIFIERS } from "./index.ts";
import { heldLines } from "./merge.ts";
import type { Offer } from "./merge.ts";
import type { Button, Sending } from "./notifier.ts";

/** The events that the human is pinged for, with sound. The others come with none. */
const PINGS: EventName[] = ["needs-human", "failed", "waiting-on-you", "cant-rent", "cant-start"];

/** What a button does, by the letter that its data ends with. No button of an event's message is made with `g` or `x` any more: they are the Merge and Cancel under the question that Merge asked before it merged in one tap, which older messages may still show. The brief's Help all is `h`, which asks first, and the Help all under that question is `d`, beside its Cancel, `x`. */
const ACTIONS = { y: "Yes", a: "Approve", r: "Resume", s: "Stop", m: "Merge", g: "Merge", x: "Cancel", h: "Help all", d: "Help all" } as const;
export type Letter = keyof typeof ACTIONS;

/** The letters of the buttons that merge, or of an older message's Cancel, which act on the pull request and run no command. */
export const MERGING: Letter[] = ["m", "g", "x"];

/** The buttons of `letters` under the message with number `n`, in a row. */
export const buttonsOf = (n: number, letters: Letter[]): Button[] => letters.map((letter) => ({ text: ACTIONS[letter], data: `${n}:${letter}` }));

/** What tells whether the card still stands as it did when its message was sent: the keys of the Dashboard's ways to go on with it, or to stop it. */
interface Keys {
  /** Of the question or the gate that it waits at. */
  asks?: string;
  /** Of the stop that `hive answer` tells what to do differently. */
  answer?: string;
  /** Of the stop that `hive resume` goes on from. */
  resume?: string;
  /** Of the card while it is running. */
  stop?: string;
}

/** A message that the notifier sent of an event, as it keeps it. */
export interface Sent {
  /** Its own number, which its buttons hold. */
  n: number;
  /** The chat it went to, and its id there. */
  chat: string;
  message: number;
  /** When it was sent, in milliseconds since 1970. */
  at: number;
  /** What it said, and its links, which stay under it once it has been acted on. */
  text: string;
  links: Button[];
  /** The card's worktree, or null when the event is of no card. */
  worktree: string | null;
  keys: Keys;
  /** The buttons it was sent with that act, which the Cancel of an older message puts back. A message sent before hive kept them has none. */
  actions?: Letter[];
  /** What it offers to merge, when it does. */
  merge?: Omit<Offer, "held">;
  /** Set once a tap on its Merge has merged, so that another tap is passed over. */
  merged?: true;
  /** Of the brief: each card that it lists, in its order, which its buttons hold the index of. A brief is of no card itself, so its `worktree` is null. */
  cards?: Listed[];
  /** Of the brief: set once its Help all has run, so that another tap is passed over. */
  helped?: true;
  /** Of the question which space a /new is for: what its buttons go by. It is of no card, so its `worktree` is null. */
  question?: Question;
  /** Of that question: the space that a tap has started the chat in, so that another tap starts none. */
  started?: string;
}

/** What is kept of the question which space a /new is for. */
interface Question {
  /** The number of the update that the /new came in, and what it asks. */
  update: number;
  message: string;
  /** The names of the spaces as the question was sent, which its buttons hold the index of. */
  spaces: string[];
}

/** A card that the brief lists, as it is kept. */
export interface Listed {
  worktree: string;
  name: string;
  /** What its button is named: the card's issue, or else its name. A brief from before hive kept it has none. */
  label?: string;
  /** Its keys and the one safe action that Help all takes on it, from the message that it had as the brief was sent. A card with none has no `action`. */
  keys?: Keys;
  action?: Helping;
}

/** The letters of the actions that Help all takes: Yes, Approve and Resume. It never merges, and never stops a card. */
type Helping = "y" | "a" | "r";
export const HELPING: Helping[] = ["y", "a", "r"];

/** What Help all says it would do with the letter `action`, such as `Yes on LAB-12`. */
export const helpingOf = (action: Helping, label: string): string => `${ACTIONS[action]} on ${label}`;

/** How the card in `worktree` stands now, as the Dashboard reads it, or null when there is none there or it can't be read. The code that reads it is loaded only then, so that a notifier starts without it. */
export async function standOf(worktree: string): Promise<Card | null> {
  try {
    const { cardsOf } = await import("../card/overview.ts");
    return cardsOf([worktree]).cards.find(({ folder }) => folder === worktree) ?? null;
  } catch {
    return null;
  }
}

/** The first line of the message of `event`: its card, its routine, or that the dispatcher can't rent or a repo's watch can't start claude, which are about neither. */
function headOf(event: Event): string {
  const repo = event.repo?.split("/").at(-1) ?? "hive";
  if (event.event === "cant-rent") return "The dispatcher can't rent";
  if (event.event === "cant-start") return `The watch of ${repo} can't start claude`;
  if (event.card !== undefined) return `${event.card}: ${event.title ?? ""}`.trim();
  if (event.routine !== undefined) return `Routine ${event.routine}`;
  return repo;
}

/** What is sent of `event`, given how its card stands now and what it offers to merge, as the message with number `n`: its text, how it is sent, its links, its keys and its buttons that act. Only a message of a pull request that waits for the human offers a merge. */
export function messageOf(event: Event, card: Card | null, n: number, offer: Offer | null = null): { text: string; sending: Sending; links: Button[]; keys: Keys; actions: Letter[]; merge?: Omit<Offer, "held"> } {
  const merges = event.event === "waiting-on-you" ? offer : null;
  const text = `${headOf(event)}\n${event.summary}${merges === null ? "" : `\n\n${heldLines(merges)}`}`;
  const links: Button[] = [
    ...(event.pull === undefined ? [] : [{ text: "Open PR", url: event.pull }]),
    ...(event.issue === undefined ? [] : [{ text: /^https:\/\/linear\.app\//.test(event.issue) ? "Open in Linear" : "Open issue", url: event.issue }]),
  ];
  const keys: Keys = {};
  const actions: Letter[] = [];
  if (card !== null) {
    if (event.event === "needs-human" && card.asks !== null) {
      keys.asks = card.asks.key;
      if (card.status === "Asking" && event.recommends === true) actions.push("y");
      if (card.status === "Approve?") actions.push("a");
    }
    if (event.event === "failed" && card.answer !== null) keys.answer = card.answer.key;
    if (card.resume !== null) {
      keys.resume = card.resume.key;
      actions.push("r");
    }
    const stop = stopKeyOf(card);
    if (stop !== null) {
      keys.stop = stop;
      actions.push("s");
    }
  }
  if (merges !== null) actions.push("m");
  const buttons = [buttonsOf(n, actions), links];
  const merge = merges === null ? {} : { merge: { url: merges.url, commit: merges.commit, base: merges.base, name: merges.name } };
  return { text, sending: { silent: !PINGS.includes(event.event), buttons }, links, keys, actions, ...merge };
}

/** The data of the brief's button, under the message with number `n`, that sends the message of the card it lists at `index`. */
export const cardDataOf = (n: number, index: number): string => `${n}:c${index}`;

/** The data of the button, under the question with number `n`, that picks the space it lists at `index`. */
export const spaceDataOf = (n: number, index: number): string => `${n}:p${index}`;

/** What a press's data asks of which message: a button that acts, one of the brief's, by the index of its card, or one that picks a space, by its index. Null when it is no such data. */
export function pressOf(data: string): { n: number; letter: Letter } | { n: number; card: number } | { n: number; space: number } | null {
  const [, n, letter] = /^(\d+):([yarsmgxhd])$/.exec(data) ?? [];
  if (n !== undefined) return { n: Number(n), letter: letter as Letter };
  const [, of, kind, index] = /^(\d+):([cp])(\d+)$/.exec(data) ?? [];
  if (of === undefined) return null;
  return kind === "c" ? { n: Number(of), card: Number(index) } : { n: Number(of), space: Number(index) };
}

/** What the human asked of a message: a button, or a reply with its text. */
export type Asked = { letter: Letter } | { reply: string };

/** The command that does what was asked of `sent`, in the card's worktree, and how it is shown, or why it isn't run, as the card stands now. */
export function wayOf(sent: Pick<Sent, "worktree" | "keys">, asked: Asked, card: Card | null): { command: string[]; shown: string } | { not: string } {
  if (sent.worktree === null) return { not: "Not sent: this message is of no card." };
  if (card === null) return { not: "Not sent: the card is no longer there." };
  const stands = `${card.status}${card.text === "" ? "" : `: ${card.text}`}`;
  const now = ` It is now ${stands}${/[.?!]$/.test(stands) ? "" : "."}`;
  const stale = (why: string) => ({ not: `Not sent: ${why}.${now}` });
  const way = (command: string[], shown: string) => ({ command, shown });
  const answers = (answer: string) => `hive answer ${/^\w+$/.test(answer) ? answer : JSON.stringify(answer)}`;
  if ("reply" in asked) {
    if (sent.keys.asks !== undefined) return card.asks?.key === sent.keys.asks ? way([...card.asks.command, asked.reply], answers(asked.reply)) : stale("this was already answered");
    if (sent.keys.answer !== undefined) return card.answer?.key === sent.keys.answer ? way([...card.answer.command, asked.reply], answers(asked.reply)) : stale("the card is no longer stuck where it was");
    return { not: "Not sent: a reply to this message answers nothing." };
  }
  switch (asked.letter) {
    case "y":
    case "a": {
      const status = asked.letter === "y" ? "Asking" : "Approve?";
      const answer = asked.letter === "y" ? "yes" : "approve";
      return sent.keys.asks !== undefined && card.status === status && card.asks?.key === sent.keys.asks ? way([...card.asks.command, answer], answers(answer)) : stale("this was already answered");
    }
    case "r":
      return sent.keys.resume !== undefined && card.resume?.key === sent.keys.resume ? way(card.resume.command, "hive resume") : stale("the card is no longer stuck where it was");
    case "s":
      // It has no way to stop while the human has its step, and still works, so what is said of any other card wouldn't be true.
      if (card.yours) return stale(`you have its step, so there is nothing to stop. Leave its session with /exit${card.pid === null ? "" : `, or end it with: kill ${card.pid}`}`);
      return sent.keys.stop !== undefined && card.stop !== null && stopKeyOf(card) === sent.keys.stop ? way(card.stop.command, "hive stop") : stale("the card is no longer working where it was");
    default:
      return { not: "Not sent: this button runs no command." }; // Those that merge are seen to by themselves.
  }
}

/**
 * What tells this working of the card from a later one, or null when it isn't
 * working. The Dashboard's key of a working card is its worktree alone, since
 * its button is always of the card as it stands now. A message stays, so its
 * key has the run's start and how many hand-offs it has too: a Stop sent as the
 * card started doesn't stop it once a step has handed off, or it runs again. A
 * run that something other than hive changed has a key too, since Stop only
 * stops the card. One that can't be read has none.
 */
function stopKeyOf(card: Card): string | null {
  const run = card.stop === null ? null : unprovenRun(card.folder);
  return run === null ? null : [card.stop!.key, run.started, run.handoffs.length].join(" ");
}

/** How long a command may take, in milliseconds. hive stop waits for the card's agent to end. */
const PATIENCE = 120_000;

/**
 * Runs `command` in `folder`, as the Dashboard does, and gives back what it
 * printed and whether it ended well. It is run as from a chat, so that a card
 * that it goes on with runs on by itself, and the command ends once that is
 * under way. It is given no notifier's token, which it has no need of.
 */
export async function runIn(folder: string, command: string[]): Promise<{ ok: boolean; said: string }> {
  const [program, ...args] = command;
  const env: NodeJS.ProcessEnv = { ...process.env, HIVE_CHAT: "1" };
  for (const key of NOTIFIERS.flatMap(({ keys }) => keys)) delete env[key];
  return new Promise((resolve) => {
    execFile(program === "node" ? process.execPath : program!, args, { cwd: folder, env, encoding: "utf8", timeout: PATIENCE }, (error, stdout, stderr) => {
      const said = `${stderr.trim()}\n${stdout.trim()}`.trim();
      resolve({ ok: error === null, said: error !== null && said === "" ? error.message : said });
    });
  });
}
