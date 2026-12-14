// Reads a card's pull request from GitHub, with the gh sign-in of whoever runs
// hive. It only reads.

import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { HiveError } from "./error.ts";
import { saidBy } from "./worktree.ts";
import type { Worktree } from "./worktree.ts";

export interface Pull {
  url: string;
  state: "OPEN" | "MERGED" | "CLOSED";
  /** The branch it goes into. */
  base: string;
  /** Its newest commit. */
  commit: string;
  /** Whether it conflicts with its base, or null while GitHub is still working that out. */
  conflicts: boolean | null;
  /** How the checks on its newest commit stand. They count as running until every one has ended. */
  checks: "none" | "running" | "passed" | "failed";
  /** The names of the checks that failed. */
  failed: string[];
}

/**
 * The newest pull request of the card's branch, or null when it has none. One
 * opened before `since`, when the card's run began, is of an earlier card that
 * had the same name, so it doesn't count.
 */
export async function readPull({ folder, branch }: Worktree, since = ""): Promise<Pull | null> {
  const pull = await ask<GhPull>(folder, /no pull requests found/, "pr", "view", branch, "--json=url,createdAt,state,baseRefName,headRefOid,mergeable");
  if (pull === null || pull.createdAt < since) return null;
  const { url, state, baseRefName, headRefOid, mergeable } = pull;
  // gh pr view lists the checks too, but not whether each ran for a push or for the pull request, so one could hide the other.
  // Here gh keeps those apart, and leaves out a run that a later one took the place of.
  const checks = state === "OPEN" ? ((await ask<GhCheck[]>(folder, /no checks reported/, "pr", "checks", url, "--json=name,state")) ?? []) : [];
  const running = checks.some(({ state }) => RUNNING.includes(state));
  const failed = running ? [] : checks.filter(({ state }) => !PASSED.includes(state)).map(({ name }) => name);
  return {
    url,
    state,
    base: baseRefName,
    commit: headRefOid,
    conflicts: mergeable === "UNKNOWN" ? null : mergeable === "CONFLICTING",
    checks: checks.length === 0 ? "none" : running ? "running" : failed.length > 0 ? "failed" : "passed",
    failed,
  };
}

/** What gh prints of a pull request. */
interface GhPull {
  url: string;
  /** In UTC, such as 2026-12-13T10:00:00Z. */
  createdAt: string;
  state: Pull["state"];
  baseRefName: string;
  headRefOid: string;
  mergeable: "MERGEABLE" | "CONFLICTING" | "UNKNOWN";
}

/** What gh prints of a check. Its state is how it ended, or else how far it is. */
interface GhCheck {
  name: string;
  state: string;
}

const PASSED = ["SUCCESS", "NEUTRAL", "SKIPPED"];
const RUNNING = ["EXPECTED", "REQUESTED", "WAITING", "QUEUED", "PENDING", "IN_PROGRESS"];

/** What gh prints, which is JSON, or null when it fails with `nothing`, which is how it says that there is none of what it was asked for. */
async function ask<T>(folder: string, nothing: RegExp, ...args: string[]): Promise<T | null> {
  try {
    const { stdout } = await promisify(execFile)("gh", args, { cwd: folder, maxBuffer: Infinity });
    return JSON.parse(stdout) as T;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") throw new HiveError("gh isn't installed, or isn't on your PATH");
    if (nothing.test(saidBy(error))) return null;
    throw new HiveError(`GitHub couldn't be asked about its pull request: ${saidBy(error)}`);
  }
}
