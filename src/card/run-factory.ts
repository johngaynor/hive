// Reads the factory that a run goes through. The folder that a run is saved with
// can come to extend an import while its card is under way, and it has no steps
// of its own then. So hive reads what that folder expands to, and moves the run
// there as its card goes on: its `factory` is then the expanded folder, and its
// `from` the one that it had, as startCard saves a card that starts there.

import { expanded } from "../factory/expand.ts";
import { FactoryError, readFactory } from "../factory/factory.ts";
import type { Factory } from "../factory/factory.ts";
import { saveRun } from "./run-file.ts";
import type { Run } from "./run-types.ts";

/** Why each folder couldn't be expanded, by its path. A fetch that gets no answer takes about a minute and a half, so it isn't tried again for each place that reads the run. */
const failed = new Map<string, FactoryError>();

/** Has a factory that couldn't be expanded tried again when it is next read, as each pass of the watch does. */
export function tryAgain(): void {
  failed.clear();
}

/** The folder to read the factory of `run` from: its `factory`, or what that expands to when it has come to extend an import. It throws a FactoryError when that can't be expanded, also when it couldn't before and tryAgain hasn't been called since. With `fetch` false, an import that isn't fetched yet is a problem, and nothing is remembered, since each try is quick. */
export function plainOf(run: Run, { fetch = true }: { fetch?: boolean } = {}): string {
  if (run.from !== undefined) return run.factory; // It was expanded before the run was saved with it.
  if (!fetch) return expanded(run.factory, { fetch });
  const before = failed.get(run.factory);
  if (before !== undefined) throw before;
  try {
    return expanded(run.factory);
  } catch (error) {
    if (error instanceof FactoryError) failed.set(run.factory, error);
    throw error;
  }
}

/** Reads the factory of `run`, and changes nothing of the run. It throws as plainOf does, and when the factory can't be used. */
export function factoryFor(run: Run, options?: { fetch?: boolean }): Factory {
  return readFactory(plainOf(run, options));
}

/** Has `run` go through `plain`, which plainOf gave for it, from here on. It doesn't save the run. */
export function goThrough(run: Run, plain: string): void {
  if (plain === run.factory) return;
  run.from = run.factory;
  run.factory = plain;
}

/** Reads the factory of `run`, which this process has locked, and saves the run with what its factory expands to when that has come to extend an import. When it can't be read, it throws, and the run stays as it was. */
export function moveRun(run: Run): Factory {
  const plain = plainOf(run);
  const factory = readFactory(plain);
  if (plain !== run.factory) {
    goThrough(run, plain);
    saveRun(run);
  }
  return factory;
}
