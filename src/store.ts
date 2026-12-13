// Keeps a run between commands, so that it can be picked up again. Each
// checkout has one, in a file inside git's own folder, where no commit and no
// agent comes across it. Starting another run there replaces it.

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import type { Handoff } from "./step.ts";

/** A card on its way through a factory. Where it has got to follows from its hand-offs. */
export interface Run {
  /** The factory's folder, as an absolute path. */
  factory: string;
  /** What the human wants done. */
  card: string;
  /** The checkout it works in. */
  folder: string;
  handoffs: Handoff[];
}

/** The checkout that `folder` is in, or null when it isn't in one. */
export function checkoutOf(folder: string): string | null {
  try {
    return git(folder, "rev-parse", "--show-toplevel");
  } catch {
    return null;
  }
}

export function saveRun(run: Run): void {
  writeFileSync(fileOf(run.folder), `${JSON.stringify(run, null, 2)}\n`);
}

/** The run kept in `checkout`, or null when none was started there. */
export function readRun(checkout: string): Run | null {
  const file = fileOf(checkout);
  return existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as Run) : null;
}

function fileOf(checkout: string): string {
  return git(checkout, "rev-parse", "--path-format=absolute", "--git-path", "hive-run.json");
}

function git(folder: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd: folder, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
}
