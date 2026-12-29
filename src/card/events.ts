// Notes each moment that a human may care about, as one JSON line in
// ~/.hive/events.jsonl, for whatever gets them to the human's phone. It is one
// file for the whole computer, which every hive appends to in one write, as the
// log is written, so that several can write at once. Nothing here asks the
// network, and nothing here fails: an event that can't be written is lost, and
// the card goes on, or the dispatcher or the watch, which each write one that is
// of no card.

import { randomUUID } from "node:crypto";
import { closeSync, openSync, readSync } from "node:fs";
import path from "node:path";
import { headOf } from "./card.ts";
import { sourceOf } from "./source.ts";
import { readLines } from "./log.ts";
import { hiveFolder, save, writeOwn } from "../files.ts";
import { lock } from "../lock.ts";
import { plain } from "../plain.ts";
import type { Run } from "./run-types.ts";
import { readSeen } from "../watch/file.ts";
import { worktreesOf, wrongWith } from "../git/worktree.ts";

/** Each moment that an event is written at. */
export type EventName = "started" | "needs-human" | "failed" | "pr-opened" | "waiting-on-you" | "limit-wait" | "cant-rent" | "cant-start" | "merged" | "routine-ended";

/** One line of the events file. */
export interface Event {
  /** Unique to this line. */
  id: string;
  /** When it was written, in UTC. */
  time: string;
  event: EventName;
  /** The main folder of the repo that it is about. Only cant-rent has none, since it is about the dispatcher. */
  repo?: string;
  /** One short line on what happened. */
  summary: string;
  /** The card's name, which is its worktree's. */
  card?: string;
  /** The card's title. */
  title?: string;
  /** The card's worktree. */
  worktree?: string;
  /** The link to the card's issue, when it came from one. */
  issue?: string;
  /** The link to the card's pull request, when it is known to have one. */
  pull?: string;
  /** Of needs-human: what the human is asked. */
  question?: string;
  /** Of needs-human: whether a plain yes takes what the step recommends. */
  recommends?: boolean;
  /** Of merged: the folder of the card's factory, its own when it was expanded into another. A line from before hive kept it has none. */
  factory?: string;
  /** Of routine-ended: the routine's name. */
  routine?: string;
}

/** What an event is given, beside what noteEvent adds. */
export type EventFields = Omit<Event, "id" | "time" | "event">;

/** The file, in ~/.hive. */
export const EVENTS = "events.jsonl";

/** How long a line is kept, and how old the oldest may get before the file is trimmed, in days. */
const KEPT_DAYS = 7;
const TRIM_DAYS = 8;
const DAY = 24 * 60 * 60 * 1000;

/** Whether this process has said already that it couldn't write an event. */
let said = false;

/**
 * Appends the event to the events file, with the fields that `fields` gives,
 * and trims the file first when its oldest line is old enough. It never
 * throws: when anything fails, as with a full disk, it says so on stderr once
 * for this process, and the event is lost.
 */
export function noteEvent(event: EventName, fields: () => EventFields): void {
  let file = EVENTS;
  try {
    file = path.join(hiveFolder(), EVENTS);
    const line: Event = { id: randomUUID(), time: new Date().toISOString(), event, ...fields() };
    trim(file);
    writeOwn(file, `${JSON.stringify(line)}\n`, "a"); // In one write, since several hives may be at it at once.
  } catch (error) {
    if (said) return;
    said = true;
    console.error(plain(`hive couldn't write to ${file}, so it notes no events for now: ${wrongWith(error)}`));
  }
}

/** Notes an event about the card in `run`, with its name, title, worktree, repo and links, and what is in `more`. It notes none about a benchmark's trial, which isn't the human's to see to. */
export function noteCardEvent(event: EventName, run: Run, more: () => Pick<EventFields, "summary"> & Partial<EventFields>): void {
  if (run.trial !== undefined) return;
  noteEvent(event, () => ({ ...cardFields(run), ...more() }));
}

/** What every event about the card in `run` has, from what is kept on this computer alone. */
function cardFields(run: Run): Omit<EventFields, "summary"> {
  const issue = sourceOf(run.card)?.link;
  const pull = pullOf(run);
  return {
    repo: worktreesOf(run.folder).repo,
    card: path.basename(run.folder),
    title: headOf(run.card).title,
    worktree: run.folder,
    ...(issue !== undefined && { issue }),
    ...(pull !== null && { pull }),
  };
}

/** The pull request that the run's steps last handed off with, or else the one that the watch last saw, or null when neither is known. */
export function pullOf({ folder, handoffs }: Pick<Run, "folder" | "handoffs">): string | null {
  for (const handoff of handoffs.toReversed()) {
    const link = pullIn(handoff.text);
    if (handoff.next !== null && !handoff.needsHuman && link !== null) return link;
  }
  try {
    return readSeen(folder)?.url ?? null;
  } catch {
    return null; // A note of the watch that can't be read says nothing of it.
  }
}

/** The link to a pull request in `text`, the last when there are several, or null when it has none. */
function pullIn(text: string): string | null {
  return text.match(/https?:\/\/[^\s<>()[\]`'"]+\/pull\/\d+/g)?.at(-1) ?? null;
}

/** Whether the run's last hand-off is done to its end with a pull request that no earlier hand-off of the run gave, and that link if so. */
export function newPull({ handoffs }: Run, end: string): string | null {
  const last = handoffs.at(-1);
  if (last === undefined || last.next !== end || last.needsHuman) return null;
  const link = pullIn(last.text);
  if (link === null) return null;
  return handoffs.slice(0, -1).some(({ text, next, needsHuman }) => next !== null && !needsHuman && pullIn(text) === link) ? null : link;
}

/** The first line of `text`, for a summary. */
export function firstLine(text: string): string {
  return text.trim().split("\n")[0]!.trim();
}

/** Drops the lines older than a week once the oldest is older than TRIM_DAYS, so that the file doesn't grow without end. One hive trims at a time. */
function trim(file: string): void {
  const oldest = firstTime(file);
  if (oldest === undefined || oldest > Date.now() - TRIM_DAYS * DAY) return;
  const free = lock(`${file}.lock`, "the events file is being trimmed");
  if (free === null) return; // Another hive is trimming it.
  try {
    const since = Date.now() - KEPT_DAYS * DAY;
    const kept = readLines<Partial<Event>>(file).filter(({ time }) => typeof time === "string" && Date.parse(time) >= since);
    save(file, kept.map((line) => `${JSON.stringify(line)}\n`).join(""));
  } finally {
    free();
  }
}

/** When the file's first line was written, in milliseconds, 0 when that line is damaged, or undefined when the file is empty or isn't there. */
function firstTime(file: string): number | undefined {
  let opened: number;
  try {
    opened = openSync(file, "r");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
  try {
    const buffer = Buffer.alloc(4096);
    const read = readSync(opened, buffer, 0, buffer.length, 0);
    if (read === 0) return undefined;
    // Each line has its time near its start, and a line can be longer than what is read, so the time is found by itself.
    const first = buffer.subarray(0, read).toString("utf8").split("\n")[0]!;
    const time = Date.parse(/"time":"([^"]+)"/.exec(first)?.[1] ?? "");
    return Number.isNaN(time) ? 0 : time; // A damaged line is dropped by trimming.
  } finally {
    closeSync(opened);
  }
}
