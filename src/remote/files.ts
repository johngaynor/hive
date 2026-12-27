// Where the files of hive remote are, in a folder of their own that no agent's
// Read tool may read, and whether one runs, by its lock there.

import { homedir } from "node:os";
import path from "node:path";
import { heldSince } from "../lock.ts";

/** What is so while the lock of hive remote is held. */
export const SERVING = "a hive remote is running on this computer";

/** One of hive remote's files: its lock, or the token that each request has to have. */
export function remoteFile(name: "lock" | "token"): string {
  return path.join(homedir(), ".hive", "remote", name);
}

/** The process of the hive remote that runs on this computer, and since when, or null when none does. */
export function remoteOf(): { pid: number; since: Date } | null {
  return heldSince(remoteFile("lock"), SERVING);
}
