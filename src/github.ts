// Reads a card's pull request from GitHub, with the gh sign-in of whoever runs
// hive, turns GitHub's auto-merge on it on and off, and has GitHub bring its
// branch up to date. It changes nothing else.

import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { HiveError, saidBy } from "./error.ts";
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
  /** Whether GitHub is to merge it by itself. */
  autoMerge: boolean;
  /** What GitHub's own rules hold it back for, whatever its checks say here: something that it needs, or commits that its base has and it doesn't. */
  held: "blocked" | "behind" | null;
}

/**
 * The newest pull request of the card's branch, or null when it has none. One
 * opened before `since`, when the card's run began, is of an earlier card that
 * had the same name, so it doesn't count.
 */
export async function readPull({ folder, branch }: Worktree, since = ""): Promise<Pull | null> {
  const pull = await ask<GhPull>(folder, /no pull requests found/, "pr", "view", branch, "--json=url,createdAt,state,baseRefName,headRefOid,mergeable,mergeStateStatus,autoMergeRequest");
  if (pull === null || pull.createdAt < since) return null;
  const { url, state, baseRefName, headRefOid, mergeable, mergeStateStatus, autoMergeRequest } = pull;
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
    autoMerge: autoMergeRequest !== null,
    held: mergeStateStatus === "BLOCKED" ? "blocked" : mergeStateStatus === "BEHIND" ? "behind" : null,
  };
}

/** Has GitHub merge the pull request as a squash once its required checks pass, which is at once when there are none left to wait for. It does nothing when `commit` isn't the newest any more. */
export async function turnOnAutoMerge({ folder }: Worktree, { url, commit }: Pull): Promise<void> {
  await merge(folder, "on", url, "--auto", "--squash", "--match-head-commit", commit);
}

export async function turnOffAutoMerge({ folder }: Worktree, { url }: Pull): Promise<void> {
  await merge(folder, "off", url, "--disable-auto");
}

async function merge(folder: string, way: "on" | "off", ...args: string[]): Promise<void> {
  try {
    await gh(folder, "pr", "merge", ...args);
  } catch (error) {
    throw error instanceof HiveError ? error : new HiveError(`auto-merge couldn't be turned ${way}: ${saidBy(error)}`);
  }
}

/** Whether its base has commits that the pull request doesn't. `held` can't tell when a required check failed, since GitHub then says only that it is blocked. */
export async function isBehind({ folder }: Worktree, { base, commit }: Pull): Promise<boolean> {
  try {
    // gh fills in the owner and the repo itself.
    return Number(await gh(folder, "api", `repos/{owner}/{repo}/compare/${base}...${commit}`, "--jq", ".behind_by")) > 0;
  } catch (error) {
    throw error instanceof HiveError ? error : new HiveError(`GitHub couldn't say whether its branch is behind ${base}: ${saidBy(error)}`);
  }
}

/** Has GitHub merge the base into the pull request's branch. The new commit may show only after a moment. */
export async function updateBranch({ folder }: Worktree, { url, base }: Pull): Promise<void> {
  try {
    await gh(folder, "pr", "update-branch", url);
  } catch (error) {
    throw error instanceof HiveError ? error : new HiveError(`its branch couldn't be brought up to date with ${base}: ${saidBy(error)}`);
  }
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
  /** Such as CLEAN, or BLOCKED, which a required check that runs makes it too. */
  mergeStateStatus: string;
  /** Null while auto-merge is off. */
  autoMergeRequest: object | null;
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
    return JSON.parse(await gh(folder, ...args)) as T;
  } catch (error) {
    if (error instanceof HiveError) throw error;
    if (nothing.test(saidBy(error))) return null;
    throw new HiveError(`GitHub couldn't be asked about its pull request: ${saidBy(error)}`);
  }
}

/** Runs gh, and gives back what it printed. */
async function gh(folder: string, ...args: string[]): Promise<string> {
  try {
    return (await promisify(execFile)("gh", args, { cwd: folder, maxBuffer: Infinity })).stdout;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") throw new HiveError("gh isn't installed, or isn't on your PATH");
    throw error;
  }
}
