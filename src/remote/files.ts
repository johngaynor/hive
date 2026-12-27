// Where the files of hive remote are, in a folder of their own that no agent's
// Read tool may read.

import { homedir } from "node:os";
import path from "node:path";

/** One of hive remote's files: its lock, or the token that each request has to have. */
export function remoteFile(name: "lock" | "token"): string {
  return path.join(homedir(), ".hive", "remote", name);
}
