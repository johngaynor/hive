// Where the files of hive remote are, in a folder of their own that no agent's
// Read tool may read, and whether one runs, by its lock there.

import { homedir } from "node:os";
import path from "node:path";
import { heldSince } from "../lock.ts";

/** What is so while the lock of hive remote is held. */
export const SERVING = "a hive remote is running on this computer";

/** One of hive remote's files: its lock, the token that a request has to have, the one that it has to have instead for a tool that acts, the record of what these tools did, or the bill that AWS last gave. `approvals` is a folder, with a file in it for each approval, and each start of a card, that waits for the human. */
export function remoteFile(name: "lock" | "token" | "act-token" | "acts.jsonl" | "bill.json" | "approvals"): string {
  return path.join(homedir(), ".hive", "remote", name);
}

/** The process of the hive remote that runs on this computer, and since when, or null when none does. */
export function remoteOf(): { pid: number; since: Date } | null {
  return heldSince(remoteFile("lock"), SERVING);
}
