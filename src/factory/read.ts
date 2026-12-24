// Reads the files of a factory, and tells one that isn't there from one that is
// and can't be read, which must not be passed over as if it were missing.

import { existsSync, lstatSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";

/** What reading a file gave: its bytes, why it can't be read, or null when there is no such file. */
type Read = Buffer | { why: string } | null;

/** Reads a file as readFile does, for a caller that also needs to know what was read. */
export type Reader = (file: string) => Read;

/** Reads `file`. One that is a folder, is closed, is in a folder that is closed, or is or goes through a link to nothing is there and can't be read. */
export function readFile(file: string): Read {
  try {
    return readFileSync(file);
  } catch (error) {
    return isMissing(file, error) ? null : { why: (error as Error).message };
  }
}

/** The names in `folder`, in order, or why it can't be read, as for a link to nothing. There are none when it isn't there or is a file. */
export function namesIn(folder: string): string[] | { why: string } {
  try {
    return statSync(folder).isDirectory() ? readdirSync(folder).sort() : [];
  } catch (error) {
    return isMissing(folder, error) ? [] : { why: (error as Error).message };
  }
}

/** Whether there is something at `file`, also when it can't be looked at. It reads nothing of it. */
export function isThere(file: string): boolean {
  try {
    statSync(file);
    return true;
  } catch (error) {
    return !isMissing(file, error);
  }
}

/** Whether `error`, from reading the file or folder `file`, is only that there is none. A link to nothing gives the same error, there or on the way, but something is meant to be there. */
export function isMissing(file: string, error: unknown): boolean {
  if (!["ENOENT", "ENOTDIR"].includes((error as NodeJS.ErrnoException).code ?? "")) return false;
  if (isListed(file)) return false;
  let above = path.dirname(file);
  while (!isListed(above) && above !== path.dirname(above)) above = path.dirname(above);
  return existsSync(above) || !isListed(above);
}

/** Whether `file` itself is there, whatever it leads to if it is a link. */
function isListed(file: string): boolean {
  try {
    lstatSync(file);
    return true;
  } catch {
    return false;
  }
}
