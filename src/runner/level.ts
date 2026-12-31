// The level at which the dispatcher rents machines at AWS by itself, as
// ~/.hive/dispatcher/rent-level has it, and what hive says that a level does. It is
// off until the user sets another. scaler.ts goes by it, and figures.ts has the
// figures of each.
//
// The file has a level on each line. Those that were set for a while come first,
// the newest at the top, each with the moment at which it ends, as in
// `low 2026-12-22T16:02:00.000Z`. The last line is the one with no end, in one
// word. Whoever reads the file works out from the clock which one holds, so
// nothing has to run at the moment itself.

import { HiveError } from "../error.ts";
import { hiveFolder, read, save } from "../files.ts";
import { LEVELS, figuresNow, listFigures, resetFigures, saveFigure } from "./figures.ts";
import type { Figures, Level, LevelFigures } from "./figures.ts";
import { afterIdle } from "./idle.ts";
import { mayHaveRented, rentedInstances } from "./instances.ts";
import { momentOf, table } from "./prices.ts";
import { dispatcherFile } from "./reach.ts";
import type { RentingState } from "./reach.ts";
import { count } from "./runs.ts";
import { KEPT, addLine, readScaled } from "./scaler-log.ts";
import { asked } from "./stands.ts";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

export const isLevel = (word: string): word is Level => Object.hasOwn(LEVELS, word);

const WORDS = Object.keys(LEVELS);
const NAMED = `The levels are ${WORDS.slice(0, -1).join(", ")} and ${WORDS.at(-1)}.`;

/** The levels as the file has them: those that were set for a while, the newest first, and then the one with no end. */
interface Levels {
  /** Each with when it ends, in milliseconds since 1970. */
  forAWhile: { level: Level; ends: number }[];
  last: Level;
}

/** The levels of a hive that never had one set. */
export const NEVER_SET: Levels = { forAWhile: [], last: "off" };

/** The level that holds at that moment, with when it ends, or null when it has no end. At the moment itself, it is over. */
export function holdsAt({ forAWhile, last }: Levels, at: number): { level: Level; ends: number | null } {
  return forAWhile.find(({ ends }) => ends > at) ?? { level: last, ends: null };
}

export const levelAt = (levels: Levels, at: number): Level => holdsAt(levels, at).level;

/** The levels in the text of the file, or null when a line can't be understood, or the last one has an end or needs one. */
function levelsIn(text: string): Levels | null {
  const lines = text.trim().split("\n");
  const last = lines.pop()!;
  const forAWhile: Levels["forAWhile"] = [];
  for (const line of lines) {
    const [level, moment, ...more] = line.trim().split(" ");
    const ends = Date.parse(moment ?? "");
    if (!isLevel(level!) || Number.isNaN(ends) || new Date(ends).toISOString() !== moment || more.length > 0) return null;
    forAWhile.push({ level, ends });
  }
  return isLevel(last) && !LEVELS[last].holds ? { forAWhile, last } : null;
}

const asLines = ({ forAWhile, last }: Levels) => [...forAWhile.map(({ level, ends }) => `${level} ${new Date(ends).toISOString()}\n`), `${last}\n`].join("");

/** The levels as the file has them now. It throws a HiveError when the file can't be read or understood. */
export function readLevels(): Levels {
  const file = dispatcherFile("rent-level");
  let text: string | null;
  try {
    text = read(file);
  } catch (error) {
    throw new HiveError(`The level at which the dispatcher rents can't be read from ${file}: ${(error as Error).message}`);
  }
  if (text === null) return NEVER_SET;
  const levels = levelsIn(text);
  if (levels === null) throw new HiveError(`${file} has no level that hive knows. ${NAMED} Set one with hive rent level <level>.`);
  return levels;
}

/** The level that holds now. It throws a HiveError as readLevels does. */
export const levelNow = (): Level => levelAt(readLevels(), Date.now());

/** The ends of the levels that were set for a while and are over at that moment, the earliest first. */
export const endsBy = ({ forAWhile }: Levels, at: number): number[] => forAWhile.map(({ ends }) => ends).filter((ends) => ends <= at).sort((a, b) => a - b);

/** Adds a line to scaler.jsonl for each time of a level that is over at that moment, unless the same level went on. The file has a line of the level that is as late as an end when that end was kept already, and one from before the days that the file keeps gets none. `levels` are to be as the file has them now, since the end of one that was replaced never came. `add` is what adds a line. It throws when scaler.jsonl can't be read or written. */
export function keepEnds(levels: Levels, at: number, add = addLine): void {
  const changes = endsBy(levels, at).filter((ends) => ends >= at - KEPT * DAY).map((ends) => ({ ends, from: levelAt(levels, ends - 1), to: levelAt(levels, ends) })).filter(({ from, to }) => from !== to);
  if (changes.length === 0) return;
  const last = readScaled().reduce((latest, { time, did }) => (did === "level" ? Math.max(latest, Date.parse(time)) : latest), -Infinity);
  for (const { ends, from, to } of changes) if (ends > last) add({ time: new Date(ends).toISOString(), did: "level", from, to, why: "its time ended" });
}

/** When a time such as 30m or 2h is over that starts at `from`, and that was given to hive rent level with --for. It throws a HiveError when it is no such time, or ends after the last date that there is. */
function endOf(time: string, from: number): number {
  const [, many, unit] = /^([1-9][0-9]*)([mh])$/.exec(time) ?? [];
  const ends = new Date(from + Number(many) * (unit === "h" ? 60 : 1) * MINUTE).getTime();
  if (Number.isNaN(ends)) throw new HiveError(`hive rent level can't be set for ${time}. Give a whole number from 1 up with m or h, as in 30m or 2h.`);
  return ends;
}

/** What a rented machine costs for an hour on spot, about, in cents. That is $4.20 for 32, which docs/rented-machines.md has too. */
const CENTS = 420 / 32;

/** Why max is refused with no time, up to what to do instead, which each place that it is set from says in its own way: how many machines it holds, by the figure that is set, and what they cost, or no more than that it needs one when that figure can't be told. */
export function maxNeedsATime(): string {
  const { figures } = figuresNow();
  if (figures === null) return "Max needs a time";
  const { most } = figures.max;
  return `Max holds ${count(most, "machine")}, at about $${(Math.round(CENTS * most) / 100).toFixed(2)} an hour, so it needs a time`;
}

/** Sets the level to the one that the user named, for that `time` or from now on, and says what it does. It keeps the change in scaler.jsonl, unless that level holds already or the one before can't be read, and says why when it can't. It throws a HiveError when there is none of that name, when the time is none, when max has no time, or when the file can't be saved. For a time, it also does when the file can't be read or understood, since the level after it isn't known then. */
export async function setLevel(word: string, time?: string): Promise<string> {
  if (!isLevel(word)) throw new HiveError(`There is no level called ${word}. ${NAMED}`);
  if (LEVELS[word].holds && time === undefined) throw new HiveError(`${maxNeedsATime()}, as in hive rent level max --for 2h.`);
  const now = Date.now();
  let before: Levels | null;
  let levels: Levels = { forAWhile: [], last: word };
  if (time === undefined) before = levelsBefore();
  else {
    const ends = endOf(time, now);
    before = readLevels();
    levels = { forAWhile: [{ level: word, ends }, ...before.forAWhile.filter((one) => one.ends > ends)], last: before.last }; // The others never hold again.
  }
  let unkept: string | null = null;
  const tries = (adds: () => void) => {
    try {
      adds();
    } catch (error) {
      unkept ??= `When the level changed can't be kept in ${dispatcherFile("scaler.jsonl")}: ${(error as Error).message}.`;
    }
  };
  if (before !== null) tries(() => keepEnds(before, now)); // Saving drops the ends that are over.
  const file = dispatcherFile("rent-level");
  try {
    hiveFolder("dispatcher");
    save(file, asLines(levels));
  } catch (error) {
    throw new HiveError(`The level can't be saved to ${file}: ${(error as Error).message}`);
  }
  const from = before === null ? word : levelAt(before, now); // With none to name, there is no line.
  if (from !== word) tries(() => addLine({ time: new Date(now).toISOString(), did: "level", from, to: word, why: time === undefined ? "you set it, from now on" : `you set it, for ${time}` }));
  const { note, forShards } = await asked();
  return [described(levels, now, forShards), ...(unkept === null ? [] : [unkept]), ...note].join("\n");
}

/** The levels as the file has them, or null when it can't be read or understood. */
function levelsBefore(): Levels | null {
  try {
    return readLevels();
  } catch (error) {
    if (!(error instanceof HiveError)) throw error;
    return null;
  }
}

/** What hive rent level says of the level that holds now: what it does, until when it holds if it was set for a while, how many machines are rented, and why that can't be told or a machine couldn't be rented. It asks AWS itself when the dispatcher can't say, but not for a hive that has never rented and is at off. It throws a HiveError as readLevels does. */
export async function levelText(): Promise<string> {
  const [levels, now] = [readLevels(), Date.now()];
  const { note, renting, forShards } = await asked();
  const { rented, why } = renting !== undefined && (renting.rented !== null || renting.why !== null) ? renting : await rentingNow(levelAt(levels, now));
  const many = rented === null ? "How many machines are rented can't be told." : rented === 0 ? "No machine is rented." : `${count(rented, "machine")} ${rented === 1 ? "is" : "are"} rented.`;
  return [described(levels, now, forShards), many, ...(why === null ? [] : [why]), ...note].join("\n");
}

/** What hive rent set alone says: a line for each figure that can be set, level by level, with hive's default beside each one that the user set. It throws a HiveError as listFigures does. */
export const figuresText = (): string => table(listFigures().map(({ level, figure, value, byDefault, isSet }) => [level, figure, value, isSet ? `you set it, and the default is ${byDefault}` : ""]));

/** Sets that figure of that level to a value such as 3m, 10, never or auto, and says what the level does now, whichever one holds. It throws a HiveError as saveFigure does. */
export async function setFigure(level: string, figure: string, value: string): Promise<string> {
  return doesNow(level, saveFigure(level, figure, value));
}

/** Puts that figure of that level back to hive's default, or with none all of the level's, and says what the level does now, as setFigure does. It throws a HiveError as resetFigures does. */
export async function resetFigure(level: string, figure?: string): Promise<string> {
  return doesNow(level, resetFigures(level, figure));
}

/** What to say of a level once its figures were changed to those that `all` has for it, with what there is to say of the dispatcher. */
async function doesNow(level: string, all: LevelFigures): Promise<string> {
  const { note, forShards } = await asked();
  return [`At ${level}, ${does(all[level as Level], forShards)}`, ...note].join("\n"); // Changing them throws for any other word.
}

/** What the level does that holds at that moment, with until when it holds and which one does then, if it was set for a while. When the figures that are set can't be told, a line of its own says why in place of what it does. At off, where only the shards can be set, that line goes under what it does. `forShards` is as `does` takes it. */
function described(levels: Levels, at: number, forShards: boolean): string {
  const { level, ends } = holdsAt(levels, at);
  const start = `The level is ${level}${ends === null ? "" : ` until ${momentOf(ends)}, and then ${levelAt(levels, ends)}`}`;
  const now = figuresNow();
  if (now.figures !== null) return `${start}: ${does(now.figures[level], forShards, now.noIdle[level], now.noShards[level])}`;
  return level === "off" ? `${start}: ${does(LEVELS.off, forShards, undefined, now.why)}` : `${start}. What it does can't be told.\n${now.why}`;
}

/** What a level with those figures does, in words that go after its name, with how a run of hive test is split last, unless that is auto. When its idle time or its shards can't be told, a line of its own says why, which is `whyNoIdle` or `whyNoShards`, and nothing is said of the shards then. `forShards` is as rentsBy takes it. */
function does(figures: Figures, forShards: boolean, whyNoIdle?: string, whyNoShards?: string): string {
  const { shards } = figures;
  const split = shards === "auto" || whyNoShards !== undefined ? "" : shards === "off" ? " No run is split into shards." : ` A run goes as at most ${count(shards, "shard")}.`;
  return [`${rentsBy(figures, forShards, whyNoIdle === undefined)}${split}`, whyNoIdle, whyNoShards].filter((line) => line !== undefined).join("\n");
}

/** How the dispatcher rents at a level with those figures. The words name each shard that waits beside each run only when it rents for each, as `forShards` of asked says. Those on `burst` name runs alone, since the shards of one run count as one there. */
function rentsBy({ most, spares, idle, wait, burst, holds }: Figures, forShards: boolean, isIdleKnown: boolean): string {
  if (most === 0) return "the dispatcher rents no machines, and gives each one that is rented back once it has no run and no run waits for it."; // Only off has that, since none can be set.
  if (holds) return `the dispatcher rents ${count(most, "machine")} at once, on spot only, and gives none back for being idle.`;
  const one = forShards ? "run or shard" : "run";
  const together = wait === 0 || burst === Infinity ? "" : `, or at once when ${burst} or more runs wait`;
  const [beside, stays] = spares === 0 ? ["", ""] : [`${together === "" ? "" : ","} and ${count(spares, "spare")}`, ` The ${spares === 1 ? "spare stays" : "spares stay"} while a run waits or a rented machine has one.`];
  const [waits, atOnce] = wait === 0 ? ["waits", ""] : [`has waited ${count(wait / MINUTE, "minute")}${together}`, ` A ${one} that no busy machine could take doesn't wait.`];
  return `the dispatcher rents a machine for each ${one} that ${waits}${beside}, ${most} at most, and gives each back ${afterIdle(isIdleKnown ? idle : null)}.${stays}${atOnce}`;
}

/** How many machines are rented, by AWS itself. */
async function rentingNow(level: Level): Promise<RentingState> {
  if (level === "off" && !mayHaveRented()) return { rented: 0, why: null };
  try {
    return { rented: (await rentedInstances()).length, why: null };
  } catch (error) {
    if (!(error instanceof HiveError)) throw error;
    return { rented: null, why: error.message };
  }
}

/** What to say of a machine that was just rented by hand, or nothing when the dispatcher keeps it for a while. */
export function rentedByHand(): string | null {
  try {
    return levelNow() === "off" ? "The level is off, so the dispatcher gives each machine back once it has no run and no run waits for it. To have it keep them for longer, set another with hive rent level." : null;
  } catch (error) {
    if (!(error instanceof HiveError)) throw error;
    return `When the dispatcher gives it back can't be told. ${error.message}`;
  }
}
