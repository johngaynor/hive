// What each level at which the dispatcher rents machines does, in figures: hive's own,
// which are the defaults, and over them those that the user set with hive rent set.
//
// ~/.hive/dispatcher/rent-figures.json has only what was set, by level and figure,
// as in `{"low":{"wait":3,"most":10}}`, so that a default that changes later counts
// for all who didn't set that figure. hive rent reset takes a figure out again.
// level.ts has which level holds, and scaler.ts goes by its figures, but for the
// shards, which only hive test goes by, as tests.ts says. A spike goes by the most of
// max.
//
// ~/.hive/dispatcher/rent-idle is from before each level had an idle time of its own.
// It has one for low, moderate and aggressive, as a whole number of minutes, such as
// `5`. While it is there, each of them goes by it that has none in rent-figures.json.
// Whatever writes rent-figures.json takes that time over there, and removes rent-idle.
//
// ~/.hive/dispatcher/rent-shards is the same for the shards, from before each level had
// its own, and counts for all five levels. It has them on its last line, as `8`, `auto`
// or `off`. The lines above that are for numbers that an older hive set for a while,
// and are passed over, and so is the time in `8 over 10m`, which a still older one
// saved for long runs alone.

import { rmSync } from "node:fs";
import { HiveError } from "../error.ts";
import { hiveFolder, read, save } from "../files.ts";
import { MOST } from "./instances.ts";
import { dispatcherFile } from "./reach.ts";
import { count } from "./runs.ts";

const MINUTE = 60_000;

export type Level = "low" | "moderate" | "aggressive" | "max" | "off";

export type Shards = number | "auto" | "off";

export interface Figures {
  /** How many machines are rented at most. */
  most: number;
  /** How many of them are spare while the rented ones are in use. */
  spares: number;
  /** How long one has no run before it is given back, in milliseconds. */
  idle: number;
  /** How long a run that a busy machine could take has to wait before one is rented for it, in milliseconds. */
  wait: number;
  /** From so many runs that wait at once, none of them has to. */
  burst: number;
  /** As how many shards a run of hive test goes at most, or auto for by how long its tests took and how many machines could take it alone, or off for never as shards. */
  shards: Shards;
  /** Whether it has all of its machines rented whether runs wait or not. Such a level is only ever set for a while. */
  holds: boolean;
}

export type LevelFigures = Record<Level, Figures>;

/** What each level does as long as the user sets none of its figures. docs/rented-machines.md and the usage have it too. */
export const LEVELS: LevelFigures = {
  low: { most: 5, spares: 0, idle: MINUTE, wait: 10 * MINUTE, burst: Infinity, shards: "auto", holds: false },
  moderate: { most: 8, spares: 0, idle: MINUTE, wait: 5 * MINUTE, burst: 5, shards: "auto", holds: false },
  aggressive: { most: 32, spares: 1, idle: MINUTE, wait: 0, burst: Infinity, shards: "auto", holds: false },
  max: { most: 32, spares: 0, idle: Infinity, wait: 0, burst: Infinity, shards: "auto", holds: true },
  off: { most: 0, spares: 0, idle: 0, wait: 0, burst: Infinity, shards: "auto", holds: false },
};

/** A figure as the file has it. */
type SavedFigure = number | "never" | "auto" | "off";

/** One as Figures has it. */
type Figure = number | Shards;

/** How a figure can be set. */
interface Settable {
  /** The levels at which it can be. */
  levels: Level[];
  /** Which values it takes at a level with those figures, in words. */
  takes: (its: Figures) => string;
  /** How the command has one, in words that go right after those, or "" when it has them as they are, and one of those values as an example. */
  typed: string;
  example: (its: Figures) => string;
  /** What the file has for a value as the command has it, or null when the text is none. isAllowed says whether it can be set, whatever the level's other figures are. goTogether has what goes by those. */
  savedOf: (value: string) => SavedFigure | null;
  isAllowed: (saved: unknown) => boolean;
  /** What Figures has for that. */
  figureOf: (saved: SavedFigure) => Figure;
  /** How the command has what Figures has, such as 3m. */
  written: (figure: Figure) => string;
}

/** How many spares can be set at most, at a level whose most allows as many. */
const MOST_SPARES = 8;

const isWhole = (saved: unknown, least: number, most: number) => Number.isInteger(saved) && (saved as number) >= least && (saved as number) <= most;

/** How a time from `least` to 60 minutes can be set at the levels that rent for the runs that wait. */
const minutesFrom = (least: number, example: string): Settable => ({
  levels: ["low", "moderate", "aggressive"],
  takes: () => `a whole number of minutes from ${least} to 60`,
  typed: " with m",
  example: () => example,
  savedOf: (value) => (/^(0|[1-9][0-9]*)m$/.test(value) ? Number(value.slice(0, -1)) : null),
  isAllowed: (saved) => isWhole(saved, least, 60),
  figureOf: (saved) => Number(saved) * MINUTE,
  written: (figure) => `${Number(figure) / MINUTE}m`,
});

const IDLE = minutesFrom(1, "5m");

const SHARDS: Settable = {
  levels: ["low", "moderate", "aggressive", "max", "off"],
  takes: () => `a whole number from 2 to ${MOST}, auto or off`, // 1 would be no split, which is off.
  typed: "",
  example: () => "8",
  savedOf: (value) => (value === "auto" || value === "off" ? value : /^[1-9][0-9]*$/.test(value) ? Number(value) : null),
  isAllowed: (saved) => saved === "auto" || saved === "off" || isWhole(saved, 2, MOST),
  figureOf: (saved) => saved as Shards, // The file has it as it is.
  written: String,
};

/** Each figure that can be set, by its name in Figures, which is also the one that the command and the file have for it. */
const SETTABLE: Partial<Record<keyof Figures, Settable>> = {
  wait: minutesFrom(0, "3m"),
  idle: IDLE,
  burst: {
    levels: ["low", "moderate", "aggressive"],
    takes: () => "a whole number from 2 to 32 or never",
    typed: "",
    example: () => "4",
    savedOf: (value) => (value === "never" ? value : /^[1-9][0-9]*$/.test(value) ? Number(value) : null),
    isAllowed: (saved) => saved === "never" || isWhole(saved, 2, 32),
    figureOf: (saved) => (saved === "never" ? Infinity : saved),
    written: (figure) => (figure === Infinity ? "never" : String(figure)),
  },
  most: {
    levels: ["low", "moderate", "aggressive", "max"],
    // More than the level's spares, or there would be no room for all of them beside a machine that has a run.
    takes: ({ spares }) => `a whole number from ${spares + 1} to ${MOST}${spares === 0 ? "" : ` while the level has ${count(spares, "spare")}`}`,
    typed: "",
    example: () => "10",
    savedOf: (value) => (/^[1-9][0-9]*$/.test(value) ? Number(value) : null),
    isAllowed: (saved) => isWhole(saved, 1, MOST),
    figureOf: Number,
    written: String,
  },
  spares: {
    levels: ["low", "moderate", "aggressive"],
    takes: ({ most }) => (most > MOST_SPARES ? `a whole number from 0 to ${MOST_SPARES}` : `a whole number from 0 to ${most - 1} while its most is ${most}`),
    typed: "",
    example: ({ most }) => String(Math.min(2, most - 1)),
    savedOf: (value) => (/^(0|[1-9][0-9]*)$/.test(value) ? Number(value) : null),
    isAllowed: (saved) => isWhole(saved, 0, MOST_SPARES),
    figureOf: Number,
    written: String,
  },
  shards: SHARDS,
};

/** Whether a level can have those figures together, each of which is allowed by itself. Its spares are below its most, so that a machine is left for a run. Off has none of either. */
const goTogether = ({ most, spares }: Figures) => spares === 0 || spares < most;

/** How each figure that can be set at that level is, by its name, with none for a level that has no such figure or that hive doesn't know. */
const settableAt = (level: string): Map<string, Settable> => new Map(Object.entries(SETTABLE).filter(([, { levels }]) => (levels as string[]).includes(level)));

/** The first of those, for a level that has one, which stands for them in an example. */
const firstAt = (level: string) => [...settableAt(level)][0]!;

/** The levels that have a figure that can be set. */
const SET_AT = (Object.keys(LEVELS) as Level[]).filter((level) => settableAt(level).size > 0);

/** The levels that have an idle time that can be set. */
export const IDLE_AT: readonly Level[] = IDLE.levels;

export const listed = (words: Iterable<string>): string => [...words].join(", ").replace(/, (?=[^,]*$)/, " and ");

/** What the file has: each figure that was set, by its level. */
type Saved = Record<string, Record<string, SavedFigure>>;

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** Why what the file has can't be used, or null when all of it is allowed. */
function wrongIn(saved: unknown): string | null {
  if (!isObject(saved)) return 'it isn\'t an object of levels, as in {"low":{"wait":3}}';
  for (const [level, its] of Object.entries(saved)) {
    const settable = settableAt(level);
    if (settable.size === 0) return `it has ${level}, and only ${listed(SET_AT)} have figures that can be set`;
    if (!isObject(its)) {
      const [figure, how] = firstAt(level);
      return `${level} in it isn't an object of figures, as in ${JSON.stringify({ [figure]: how.savedOf(how.example(LEVELS[level as Level])) })}`;
    }
    // The level's figures with those of the file that are allowed by themselves, which the words on what a figure takes go by.
    const allowed = Object.fromEntries(Object.entries(its).filter(([figure, value]) => settable.get(figure)?.isAllowed(value))) as Saved[string];
    const figures = withSaved({ [level]: allowed })[level as Level];
    for (const [figure, value] of Object.entries(its)) {
      const how = settable.get(figure);
      if (how === undefined) return `it has ${figure} at ${level}, where only ${listed(settable.keys())} can be set`;
      if (!how.isAllowed(value)) return `it has ${JSON.stringify(value)} as ${figure} at ${level}, which takes ${how.takes(figures)}`;
    }
    if (!goTogether(figures)) {
      // The spares are named when the file has them, and else the most, which it then has.
      const figure = Object.hasOwn(its, "spares") ? "spares" : "most";
      return `it has ${figures[figure]} as ${figure} at ${level}, which takes ${SETTABLE[figure]!.takes(figures)}`;
    }
  }
  return null;
}

/** The minutes that rent-idle has, or null when there is no such file. It throws a HiveError when the file can't be read or understood. */
function readOldIdle(): SavedFigure | null {
  const file = dispatcherFile("rent-idle");
  let text: string | null;
  try {
    text = read(file);
  } catch (error) {
    throw new HiveError(`The idle time can't be read from ${file}: ${(error as Error).message}`);
  }
  if (text === null) return null;
  const minutes = IDLE.savedOf(`${text.trim()}m`);
  if (minutes === null || !IDLE.isAllowed(minutes)) throw new HiveError(`${file} has no idle time that hive knows. Set one with hive rent idle <time>, as in hive rent idle 1m.`);
  return minutes;
}

/** The shards that rent-shards has on its last line, or null when there is no such file. It throws a HiveError when the file can't be read, or that line can't be understood. */
function readOldShards(): SavedFigure | null {
  const file = dispatcherFile("rent-shards");
  let text: string | null;
  try {
    text = read(file);
  } catch (error) {
    throw new HiveError(`The shards can't be read from ${file}: ${(error as Error).message}`);
  }
  if (text === null) return null;
  const [word, ...rest] = text.trim().split("\n").at(-1)!.trim().split(" ");
  const shards = SHARDS.savedOf(word!);
  const isUnderstood = SHARDS.isAllowed(shards) && (rest.length === 0 || (typeof shards === "number" && isOver(rest)));
  if (!isUnderstood) throw new HiveError(`${file} has no shards that hive knows. Put ${SHARDS.takes(LEVELS.off)} on its last line, or remove it for auto at each level where none is set.`);
  return shards;
}

/** Whether those words are the time that an older hive saved after a number of shards, such as `over 10m`, which was from 1 to 60 minutes. */
const isOver = ([over, time = "", ...rest]: string[]) => over === "over" && /^[1-9][0-9]*m$/.test(time) && Number(time.slice(0, -1)) <= 60 && rest.length === 0;

/** Those of the levels that have no such figure of their own in what was set. */
const without = (figure: "idle" | "shards", saved: Saved): Level[] => SETTABLE[figure]!.levels.filter((level) => !Object.hasOwn(saved[level] ?? {}, figure));

/** What was set, with that figure at each of those levels. */
const setAt = (saved: Saved, levels: readonly Level[], figure: "idle" | "shards", to: SavedFigure): Saved => ({ ...saved, ...Object.fromEntries(levels.map((level) => [level, { ...saved[level], [figure]: to }])) });

/** What was set, with the time of rent-idle and the shards of rent-shards at each level that has none of its own, and why each of those two files can't be used, or null when it can or isn't there. It throws a HiveError as readSaved does. */
function readEach(): { saved: Saved; whyNoIdle: string | null; whyNoShards: string | null } {
  // Before rent-figures.json, or a command that takes one of them over between the reads would have it in neither.
  const [idle, shards] = [oldOr(readOldIdle), oldOr(readOldShards)];
  let saved = readSaved();
  if (idle.has !== null) saved = setAt(saved, without("idle", saved), "idle", idle.has);
  if (shards.has !== null) saved = setAt(saved, without("shards", saved), "shards", shards.has);
  return { saved, whyNoIdle: idle.why, whyNoShards: shards.why };
}

/** What `reads` gives of an old file, or why it can't be used. */
function oldOr(reads: () => SavedFigure | null): { has: SavedFigure | null; why: string | null } {
  try {
    return { has: reads(), why: null };
  } catch (error) {
    if (!(error instanceof HiveError)) throw error;
    return { has: null, why: error.message };
  }
}

/** What was set, as readEach has it, for what lists all of it or starts from it to change some. It throws a HiveError when one of the files can't be used. For rent-idle and rent-shards, that is so also when each level has a figure of its own, and none goes by that file. */
function readAll(): Saved {
  const { saved, whyNoIdle, whyNoShards } = readEach();
  const why = whyNoIdle ?? whyNoShards;
  if (why !== null) throw new HiveError(why);
  return saved;
}

/** What was set, as rent-figures.json has it now. It throws a HiveError when the file can't be read, or has anything that isn't allowed. */
function readSaved(): Saved {
  const file = dispatcherFile("rent-figures.json");
  let text: string | null;
  try {
    text = read(file);
  } catch (error) {
    throw new HiveError(`The figures of the rent levels can't be read from ${file}: ${(error as Error).message}`);
  }
  if (text === null) return {};
  let saved: unknown;
  try {
    saved = JSON.parse(text);
  } catch {
    // It stays undefined, which no JSON gives.
  }
  const why = saved === undefined ? "it isn't JSON" : wrongIn(saved);
  if (why !== null) throw new HiveError(`${file} can't be used, since ${why}. Put it right, or remove it for hive's own figures.`);
  return saved as Saved;
}

/** The figures of every level, with those that were set over the defaults. */
function withSaved(saved: Saved): LevelFigures {
  const figures = structuredClone(LEVELS);
  for (const [level, its] of Object.entries(saved)) {
    for (const [figure, how] of settableAt(level)) if (Object.hasOwn(its, figure)) Object.assign(figures[level as Level], { [figure]: how.figureOf(its[figure]!) });
  }
  return figures;
}

/** The figures of every level as they hold now. */
export interface FiguresNow {
  figures: LevelFigures;
  /** Why the idle time can't be told, by each level at which it can't: those that have none of their own while rent-idle can't be used. `figures` has the default there. */
  noIdle: Partial<Record<Level, string>>;
  /** The same for the shards and rent-shards. */
  noShards: Partial<Record<Level, string>>;
}

/** The figures of every level as they hold now. It throws a HiveError when rent-figures.json can't be read, or has anything that isn't allowed. */
export function readFigures(): FiguresNow {
  const { saved, whyNoIdle, whyNoShards } = readEach();
  const whyAt = (figure: "idle" | "shards", why: string | null) => (why === null ? {} : Object.fromEntries(without(figure, saved).map((level) => [level, why])));
  return { figures: withSaved(saved), noIdle: whyAt("idle", whyNoIdle), noShards: whyAt("shards", whyNoShards) };
}

/** The same, or null for the figures with why they can't be told. */
export function figuresNow(): (FiguresNow & { why: null }) | { figures: null; why: string } {
  try {
    return { ...readFigures(), why: null };
  } catch (error) {
    if (!(error instanceof HiveError)) throw error;
    return { figures: null, why: error.message };
  }
}

/** A figure that can be set at that level, with its value now and hive's default as hive rent set has them, such as 3m. */
export interface ListedFigure {
  level: Level;
  figure: string;
  value: string;
  byDefault: string;
  /** Whether the user set it, also when it was to the default, or in rent-idle or rent-shards. */
  isSet: boolean;
}

/** Every figure that can be set, level by level, as they hold now. It throws a HiveError as readAll does. */
export function listFigures(): ListedFigure[] {
  const saved = readAll();
  const now = withSaved(saved);
  return SET_AT.flatMap((level) =>
    [...settableAt(level)].map(([figure, { written }]) => {
      const [value, byDefault] = [now, LEVELS].map((all) => written(all[level][figure as keyof Figures] as Figure)) as [string, string];
      return { level, figure, value, byDefault, isSet: Object.hasOwn(saved[level] ?? {}, figure) };
    }),
  );
}

/** The refusal of a value that `command` doesn't take, in the words for a level with those figures. */
const refusalOf = (command: string, { takes, typed, example }: Settable, its: Figures) => new HiveError(`${command} takes ${takes(its)}${typed}, as in ${example(its)}.`);

/** Sets that figure of that level to a value as the command has it, such as 3m, never or 2, and gives back the figures of every level. It throws a HiveError, having saved nothing, when one of the three isn't allowed, also when the value doesn't go together with the level's other figures, or when a file can't be used. It also does as saveAll does. */
export function saveFigure(level: string, figure: string, value: string): LevelFigures {
  const how = howFor("set", level, figure);
  const before = readAll(); // Before the value is judged, since which ones are allowed can go by the level's other figures.
  const set = how.savedOf(value);
  const saved = set === null || !how.isAllowed(set) ? null : { ...before, [level]: { ...before[level], [figure]: set } };
  if (saved === null || !goTogether(withSaved(saved)[level as Level])) throw refusalOf(`hive rent set ${level} ${figure}`, how, withSaved(before)[level as Level]);
  return saveAll(saved);
}

/** Sets the idle time of low, moderate and aggressive at once to a value as the command has it, such as 5m, and gives back the figures of every level. What rent-idle has doesn't matter then, also when it can't be used. It throws a HiveError, having saved nothing, when the value isn't allowed, or when rent-figures.json or rent-shards can't be used. It also does as saveAll does. */
export function saveIdle(value: string): LevelFigures {
  const minutes = IDLE.savedOf(value);
  if (minutes === null || !IDLE.isAllowed(minutes)) throw refusalOf("hive rent idle", IDLE, LEVELS[IDLE_AT[0]!]);
  const { saved, whyNoShards } = readEach();
  if (whyNoShards !== null) throw new HiveError(whyNoShards); // Saving removes rent-shards.
  return saveAll(setAt(saved, IDLE_AT, "idle", minutes));
}

/** Puts that figure of that level back to hive's default, or with none all that were set there, and gives back the figures of every level. When none of them was set, it writes no file. It throws a HiveError, having saved nothing, when one of the two isn't allowed, or when a file can't be used. It also does as saveAll does. */
export function resetFigures(level: string, figure?: string): LevelFigures {
  if (figure === undefined) settableFor("reset", level);
  else howFor("reset", level, figure);
  const before = readAll();
  const { [level]: its = {}, ...others } = before;
  const kept = Object.entries(its).filter(([name]) => figure !== undefined && name !== figure);
  if (kept.length === Object.keys(its).length) return withSaved(before);
  return saveAll(kept.length === 0 ? others : { ...before, [level]: Object.fromEntries(kept) });
}

/** Has rent-figures.json have that, in which the time of rent-idle and the shards of rent-shards are to be by then, removes those two files, and gives back the figures of every level. It throws a HiveError, having saved nothing, when any of it isn't allowed or the file can't be saved. It also does when one of the two can't be removed, and has saved the figures then, and removed the other if that can be. */
function saveAll(saved: Saved): LevelFigures {
  const file = dispatcherFile("rent-figures.json");
  const why = wrongIn(saved);
  if (why !== null) throw new HiveError(`${file} can't be saved so, since ${why}. Nothing was changed.`);
  try {
    hiveFolder("dispatcher");
    save(file, `${JSON.stringify(saved)}\n`);
  } catch (error) {
    throw new HiveError(`The figures of the rent levels can't be saved to ${file}: ${(error as Error).message}`);
  }
  const left: string[] = [];
  for (const [name, figure] of [["rent-idle", "no idle time"], ["rent-shards", "no shards"]] as const) {
    const old = dispatcherFile(name);
    try {
      rmSync(old, { force: true });
    } catch (error) {
      left.push(`The figures were saved to ${file}, but ${old} can't be removed, and a level with ${figure} of its own still goes by it: ${(error as Error).message}`);
    }
  }
  if (left.length > 0) throw new HiveError(left.join("\n"));
  return withSaved(saved);
}

/** The commands of hive rent that change a figure. */
type Changes = "set" | "reset";

/** What settableAt gives. It throws a HiveError that says which levels the command takes when the level has no figure that can be set. */
function settableFor(command: Changes, level: string): Map<string, Settable> {
  const settable = settableAt(level);
  if (settable.size === 0) throw new HiveError(`hive rent ${command} takes the levels ${listed(SET_AT)}, as in ${exampleOf(command, SET_AT[0]!)}.`);
  return settable;
}

/** How that figure can be set at that level. It throws a HiveError that says what the command takes when it can't be. */
function howFor(command: Changes, level: string, figure: string): Settable {
  const settable = settableFor(command, level);
  const how = settable.get(figure);
  if (how === undefined) throw new HiveError(`hive rent ${command} ${level} takes the figure${settable.size === 1 ? "" : "s"} ${listed(settable.keys())}, as in ${exampleOf(command, level)}.`);
  return how;
}

/** That command with a figure of that level, as an example. */
function exampleOf(command: Changes, level: string): string {
  const [figure, { example }] = firstAt(level);
  return `hive rent ${command} ${level} ${figure}${command === "set" ? ` ${example(LEVELS[level as Level])}` : ""}`;
}
