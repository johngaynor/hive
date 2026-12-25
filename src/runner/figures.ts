// What each level at which the dispatcher rents machines does, in figures: hive's own,
// which are the defaults, and over them those that the user set with hive rent set.
//
// ~/.hive/dispatcher/rent-figures.json has only what was set, by level and figure,
// as in `{"low":{"wait":3}}`, so that a default that changes later counts for all
// who didn't set that figure. level.ts has which level holds, and scaler.ts goes by
// its figures.

import { HiveError } from "../error.ts";
import { hiveFolder, read, save } from "../files.ts";
import { dispatcherFile } from "./reach.ts";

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

/** How a figure can be set. The file has it as a number. */
interface Settable {
  /** The levels at which it can be. */
  levels: Level[];
  /** Which values it takes at a level with those figures, in words. */
  takes: (its: Figures) => string;
  /** How the command has one, in words that go right after those, or none when it has the number alone, and one as an example. */
  typed: string;
  example: string;
  /** The number that the file has for a value as the command has it, or null when the text is none. isAllowed says whether it can be set, whatever the level's other figures are. goTogether has what goes by those. */
  savedOf: (value: string) => number | null;
  isAllowed: (saved: number) => boolean;
  /** What Figures has for that number. */
  figureOf: (saved: number) => number;
}

/** How many spares can be set at most, at a level whose most allows as many. */
const MOST_SPARES = 8;

/** Each figure that can be set, by its name in Figures, which is also the one that the command and the file have for it. */
const SETTABLE: Partial<Record<keyof Figures, Settable>> = {
  wait: {
    levels: ["low", "moderate", "aggressive"],
    takes: () => "a whole number of minutes from 0 to 60",
    typed: " with m",
    example: "3m",
    savedOf: (value) => (/^(0|[1-9][0-9]*)m$/.test(value) ? Number(value.slice(0, -1)) : null),
    isAllowed: (saved) => Number.isInteger(saved) && saved >= 0 && saved <= 60,
    figureOf: (saved) => saved * MINUTE,
  },
  spares: {
    levels: ["low", "moderate", "aggressive"],
    takes: ({ most }) => (most > MOST_SPARES ? `a whole number from 0 to ${MOST_SPARES}` : `a whole number from 0 to ${most - 1} while its most is ${most}`),
    typed: "",
    example: "2",
    savedOf: (value) => (/^(0|[1-9][0-9]*)$/.test(value) ? Number(value) : null),
    isAllowed: (saved) => Number.isInteger(saved) && saved >= 0 && saved <= MOST_SPARES,
    figureOf: (saved) => saved,
  },
};

/** Whether a level can have those figures together, each of which is allowed by itself. Its spares are below its most, so that a machine is left for a run. */
const goTogether = ({ most, spares }: Figures) => spares < most;

/** How each figure that can be set at that level is, by its name, with none for a level that has no such figure or that hive doesn't know. */
const settableAt = (level: string): Map<string, Settable> => new Map(Object.entries(SETTABLE).filter(([, { levels }]) => (levels as string[]).includes(level)));

/** The levels that have a figure that can be set. */
const SET_AT = Object.keys(LEVELS).filter((level) => settableAt(level).size > 0);

const listed = (words: Iterable<string>) => [...words].join(", ").replace(/, (?=[^,]*$)/, " and ");

/** What the file has: the number of each figure that was set, by its level. */
type Saved = Record<string, Record<string, number>>;

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** Why what the file has can't be used, or null when all of it is allowed. */
function wrongIn(saved: unknown): string | null {
  if (!isObject(saved)) return 'it isn\'t an object of levels, as in {"low":{"wait":3}}';
  for (const [level, its] of Object.entries(saved)) {
    const settable = settableAt(level);
    if (settable.size === 0) return `it has ${level}, and only ${listed(SET_AT)} have figures that can be set`;
    if (!isObject(its)) return `${level} in it isn't an object of figures, as in {"wait":3}`;
    for (const [figure, value] of Object.entries(its)) {
      const how = settable.get(figure);
      if (how === undefined) return `it has ${figure} at ${level}, where only ${listed(settable.keys())} can be set`;
      if (typeof value !== "number" || !how.isAllowed(value)) return `it has ${JSON.stringify(value)} as ${figure} at ${level}, which takes ${how.takes(LEVELS[level as Level])}`;
    }
    const figures = withSaved({ [level]: its as Saved[string] })[level as Level];
    if (!goTogether(figures)) return `it has ${figures.spares} as spares at ${level}, which takes ${SETTABLE.spares!.takes(figures)}`;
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

/** Sets that figure of that level to a value as the command has it, such as 3m or 2, and gives back the figures of every level. It throws a HiveError, having saved nothing, when one of the three isn't allowed, also when the value doesn't go together with the level's other figures, or when the file can't be used or saved. */
export function saveFigure(level: string, figure: string, value: string): LevelFigures {
  const settable = settableAt(level);
  if (settable.size === 0) throw new HiveError(`hive rent set takes the levels ${listed(SET_AT)}, as in ${exampleAt(SET_AT[0]!)}.`);
  const how = settable.get(figure);
  if (how === undefined) throw new HiveError(`hive rent set ${level} takes the figure${settable.size === 1 ? "" : "s"} ${listed(settable.keys())}, as in ${exampleAt(level)}.`);
  const before = readSaved(); // Before the value is judged, since which ones are allowed can go by the level's other figures.
  const number = how.savedOf(value);
  const saved = number === null || !how.isAllowed(number) ? null : { ...before, [level]: { ...before[level], [figure]: number } };
  if (saved === null || !goTogether(withSaved(saved)[level as Level])) throw new HiveError(`hive rent set ${level} ${figure} takes ${how.takes(withSaved(before)[level as Level])}${how.typed}, as in ${how.example}.`);
  const file = dispatcherFile("rent-figures.json");
  try {
    hiveFolder("dispatcher");
    save(file, `${JSON.stringify(saved)}\n`);
  } catch (error) {
    throw new HiveError(`The figures of the rent levels can't be saved to ${file}: ${(error as Error).message}`);
  }
  return withSaved(saved);
}

/** A command that sets a figure at that level, as an example. */
function exampleAt(level: string): string {
  const [[figure, { example }]] = [...settableAt(level)] as [[string, Settable]];
  return `hive rent set ${level} ${figure} ${example}`;
}
