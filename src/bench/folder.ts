// Where the repos of a benchmark's trials are, and which trial a folder there is
// of. src/bench/run.ts makes and removes them. This imports nothing of hive's, so
// that any module can import it.

import { realpathSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

/** The folder that has a folder for each benchmark that is running, by its id, with one in it for each of its trials that is under way. */
export function benchesFolder(): string {
  return path.join(homedir(), "hive-bench");
}

/** The trial that `folder`, an absolute path, is somewhere in: its benchmark's id and its own name there. Or null when it is in none. */
export function trialAt(folder: string): { id: string; name: string } | null {
  // git gives a worktree by where it really is, which differs when the home folder is reached by a link.
  for (const benches of [benchesFolder(), realOf(benchesFolder())]) {
    const [id = "", name, ...within] = path.relative(benches, folder).split(path.sep);
    if (id !== ".." && name !== undefined && within.length > 0) return { id, name };
  }
  return null;
}

/** Where a folder really is, or its path as given when nothing is there. */
function realOf(folder: string): string {
  try {
    return realpathSync(folder);
  } catch {
    return folder;
  }
}
