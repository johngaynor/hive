// What each level at which the dispatcher rents machines does, in figures: hive's own,
// which are the defaults, and over them those that the user set with hive rent set.
//
// ~/.hive/dispatcher/rent-figures.json has only what was set, by level and figure,
// as in `{"low":{"wait":3,"most":10}}`, so that a default that changes later counts
// for all who didn't set that figure. hive rent reset takes a figure out again.
// level.ts has which level holds, and scaler.ts goes by its figures. A spike goes by
// the most of max.

import { HiveError } from "../error.ts";
import { hiveFolder, read, save } from "../files.ts";
import { MOST } from "./instances.ts";
import { dispatcherFile } from "./reach.ts";
import { count } from "./runs.ts";

const MINUTE = 60_000;

export type Level = "low" | "moderate" | "aggressive" | "max" | "off";

export interface Figures {
  /** How many machines are rented at most. */
  most: number;
  /** How many of them are spare while the rented ones are in use. */
  spares: number;
  /** How long one has no run before it is given back, in milliseconds, or null for the idle time that the user sets, which idle.ts has. */
  idle: number | null;
  /** How long a run that a busy machine could take has to wait before one is rented for it, in milliseconds. */
  wait: number;
  /** From so many runs that wait at once, none of them has to. */
  burst: number;
  /** Whether it has all of its machines rented whether runs wait or not. Such a level is only ever set for a while. */
  holds: boolean;
}

export type LevelFigures = Record<Level, Figures>;

/** What each level does as long as the user sets none of its figures. docs/rented-machines.md and the usage have it too. */
export const LEVELS: LevelFigures = {
  low: { most: 5, spares: 0, idle: null, wait: 10 * MINUTE, burst: Infinity, holds: false },
  moderate: { most: 8, spares: 0, idle: null, wait: 5 * MINUTE, burst: 5, holds: false },
  aggressive: { most: 32, spares: 1, idle: null, wait: 0, burst: Infinity, holds: false },
  max: { most: 32, spares: 0, idle: Infinity, wait: 0, burst: Infinity, holds: true },
  off: { most: 0, spares: 0, idle: 0, wait: 0, burst: Infinity, holds: false },
};

/** A figure as the file has it. */
type SavedFigure = number | "never";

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
  figureOf: (saved: SavedFigure) => number;
  /** How the command has what Figures has, such as 3m. */
  written: (figure: number) => string;
}

/** How many spares can be set at most, at a level whose most allows as many. */
const MOST_SPARES = 8;

const isWhole = (saved: unknown, least: number, most: number) => Number.isInteger(saved) && (saved as number) >= least && (saved as number) <= most;

/** Each figure that can be set, by its name in Figures, which is also the one that the command and the file have for it. */
const SETTABLE: Partial<Record<keyof Figures, Settable>> = {
  wait: {
    levels: ["low", "moderate", "aggressive"],
    takes: () => "a whole number of minutes from 0 to 60",
    typed: " with m",
    example: () => "3m",
    savedOf: (value) => (/^(0|[1-9][0-9]*)m$/.test(value) ? Number(value.slice(0, -1)) : null),
    isAllowed: (saved) => isWhole(saved, 0, 60),
    figureOf: (saved) => Number(saved) * MINUTE,
    written: (figure) => `${figure / MINUTE}m`,
  },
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
};

/** Whether a level can have those figures together, each of which is allowed by itself. Its spares are below its most, so that a machine is left for a run. */
const goTogether = ({ most, spares }: Figures) => spares < most;

/** How each figure that can be set at that level is, by its name, with none for a level that has no such figure or that hive doesn't know. */
const settableAt = (level: string): Map<string, Settable> => new Map(Object.entries(SETTABLE).filter(([, { levels }]) => (levels as string[]).includes(level)));

/** The first of those, for a level that has one, which stands for them in an example. */
const firstAt = (level: string) => [...settableAt(level)][0]!;

/** The levels that have a figure that can be set. */
const SET_AT = (Object.keys(LEVELS) as Level[]).filter((level) => settableAt(level).size > 0);

const listed = (words: Iterable<string>) => [...words].join(", ").replace(/, (?=[^,]*$)/, " and ");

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

/** What was set, as the file has it now. It throws a HiveError when the file can't be read, or has anything that isn't allowed. */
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

/** The figures of every level as they hold now. It throws a HiveError when the file can't be read, or has anything that isn't allowed. */
export const readFigures = (): LevelFigures => withSaved(readSaved());

/** The figures of every level as they hold now, or null with why they can't be told. */
export function figuresNow(): { figures: LevelFigures; why: null } | { figures: null; why: string } {
  try {
    return { figures: readFigures(), why: null };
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
  /** Whether the user set it, also when it was to the default. */
  isSet: boolean;
}

/** Every figure that can be set, level by level, as they hold now. It throws a HiveError when the file can't be read, or has anything that isn't allowed. */
export function listFigures(): ListedFigure[] {
  const saved = readSaved();
  const now = withSaved(saved);
  return SET_AT.flatMap((level) =>
    [...settableAt(level)].map(([figure, { written }]) => {
      const [value, byDefault] = [now, LEVELS].map((all) => written(all[level][figure as keyof Figures] as number)) as [string, string];
      return { level, figure, value, byDefault, isSet: Object.hasOwn(saved[level] ?? {}, figure) };
    }),
  );
}

/** Sets that figure of that level to a value as the command has it, such as 3m, never or 2, and gives back the figures of every level. It throws a HiveError, having saved nothing, when one of the three isn't allowed, also when the value doesn't go together with the level's other figures, or when the file can't be used or saved. */
export function saveFigure(level: string, figure: string, value: string): LevelFigures {
  const how = howFor("set", level, figure);
  const before = readSaved(); // Before the value is judged, since which ones are allowed can go by the level's other figures.
  const set = how.savedOf(value);
  const saved = set === null || !how.isAllowed(set) ? null : { ...before, [level]: { ...before[level], [figure]: set } };
  if (saved === null || !goTogether(withSaved(saved)[level as Level])) {
    const its = withSaved(before)[level as Level];
    throw new HiveError(`hive rent set ${level} ${figure} takes ${how.takes(its)}${how.typed}, as in ${how.example(its)}.`);
  }
  return saveAll(saved);
}

/** Puts that figure of that level back to hive's default, or with none all that were set there, and gives back the figures of every level. When none of them was set, it writes no file. It throws a HiveError, having saved nothing, when one of the two isn't allowed, or when the file can't be used or saved. */
export function resetFigures(level: string, figure?: string): LevelFigures {
  if (figure === undefined) settableFor("reset", level);
  else howFor("reset", level, figure);
  const before = readSaved();
  const { [level]: its = {}, ...others } = before;
  const kept = Object.entries(its).filter(([name]) => figure !== undefined && name !== figure);
  if (kept.length === Object.keys(its).length) return withSaved(before);
  return saveAll(kept.length === 0 ? others : { ...before, [level]: Object.fromEntries(kept) });
}

/** Has the file have that, and gives back the figures of every level. It throws a HiveError, having saved nothing, when any of it isn't allowed or the file can't be saved. */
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
