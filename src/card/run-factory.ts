// Reads the factory that a run goes through. The folder that a run is saved with
// can come to extend an import while its card is under way, and it has no steps
// of its own then. Or it can get its first skill, which only an expanded factory
// gives a worker. So hive reads what that folder expands to, and saves the run
// with that once a pass of the watch, or a command that goes on with the card,
// comes to it: its `factory` is then the expanded folder, and its `from` the one
// that it had, as startCard saves a card that starts there.
//
// What is wrong with the foreman of a run's factory is let be. The run may have
// started before hive checked that, and an expanded folder never changes, so it
// could never go on. A new card is still refused such a factory.

import { expanded } from "../factory/expand.ts";
import { FactoryError, readFactory } from "../factory/factory.ts";
import type { Factory } from "../factory/factory.ts";
import { position } from "./position.ts";
import { resaveRun } from "./run-file.ts";
import type { Run } from "./run-types.ts";

/** Why each folder couldn't be expanded, by its path. A fetch that gets no answer takes about a minute and a half, so it isn't tried again for each place that reads the run. */
const failed = new Map<string, FactoryError>();

/** Has a factory that couldn't be expanded tried again when it is next read, as each pass of the watch does. */
export function tryAgain(): void {
  failed.clear();
}

/** The folder to read the factory of `run` from: its `factory`, or what that expands to when it has come to extend an import or to have a skill. It throws a FactoryError when that can't be expanded, also when it couldn't before and tryAgain hasn't been called since. With `fetch` false, an import that isn't fetched yet is a problem, and nothing is remembered, since each try is quick: so what reads it again and again without a pass asks for that. */
export function plainOf(run: Run, { fetch = true }: { fetch?: boolean } = {}): string {
  if (run.from !== undefined) return run.factory; // It was expanded before the run was saved with it.
  if (!fetch) return expanded(run.factory, { fetch, anyForeman: true });
  const before = failed.get(run.factory);
  if (before !== undefined) throw before;
  try {
    return expanded(run.factory, { anyForeman: true });
  } catch (error) {
    if (error instanceof FactoryError) failed.set(run.factory, error);
    throw error;
  }
}

/** Reads the factory of `run`, and changes nothing of the run. It throws as plainOf does, and when the factory can't be used. */
export function factoryFor(run: Run, options?: { fetch?: boolean }): Factory {
  return readFactory(plainOf(run, options), { anyForeman: true });
}

/**
 * Reads the factory of `run`, and has the run go through what that expands to
 * from here on when it has come to extend an import or to have a skill. `save`
 * makes that change to the run and saves it, and without one, this process has to
 * have the run locked. When the factory can't be read, or what it expands to lacks a step
 * that the run names, it throws and the run stays as it was. An expanded folder
 * never changes, so a run that was saved with one like that could never go on.
 */
export function moveRun(run: Run, save?: (move: () => void) => void): Factory {
  const plain = plainOf(run);
  const factory = readFactory(plain, { anyForeman: true });
  if (plain === run.factory) return factory;
  position(factory, run);
  const move = () => {
    run.from = run.factory;
    run.factory = plain;
  };
  if (save !== undefined) save(move);
  else {
    move();
    resaveRun(run);
  }
  return factory;
}
