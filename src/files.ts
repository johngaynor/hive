// Writes and reads hive's own files: whole or not at all, and only for the user.
// It is the bottom of what was store.ts, and imports nothing of hive's.

import { chmodSync, closeSync, fchmodSync, mkdirSync, openSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

/** Saves a file whole or not at all, since the watch may read it at any moment. */
export function save(file: string, text: string): void {
  writeOwn(`${file}.new`, text);
  renameSync(`${file}.new`, file);
}

/** Writes a file that only the user can read or write. */
export function writeOwn(file: string, text: string, flags = "w"): void {
  const opened = openOwn(file, flags);
  try {
    writeFileSync(opened, text);
  } finally {
    closeSync(opened);
  }
}

/** Opens a file to write it, and has only the user read or write it from then on, also when it was there before. Other users of the computer aren't to read the cards and the code. hive sets no umask for that, since git and the tests would get it too. */
export function openOwn(file: string, flags: string): number {
  const opened = openSync(file, flags, 0o600);
  try {
    fchmodSync(opened, 0o600); // The mode above counts only for a file that is made.
  } catch (error) {
    closeSync(opened);
    throw error;
  }
  return opened;
}

/** The folder `names` in ~/.hive, or that one itself. It is made when it isn't there, and only the user can open ~/.hive from then on, also when others could before. */
export function hiveFolder(...names: string[]): string {
  const all = path.join(homedir(), ".hive");
  const folder = path.join(all, ...names);
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  if ((statSync(all).mode & 0o077) !== 0) chmodSync(all, 0o700);
  return folder;
}

/** Gives null when there is no such file, as when another hive has just removed it. */
export function read(file: string): string | null {
  try {
    return readFileSync(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return null;
  }
}
