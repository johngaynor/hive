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
  const fields = "url,createdAt,state,baseRefName,headRefOid,mergeable,statusCheckRollup";
  let stdout: string;
  try {
    ({ stdout } = await promisify(execFile)("gh", ["pr", "view", branch, `--json=${fields}`], { cwd: folder, maxBuffer: Infinity }));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") throw new HiveError("gh isn't installed, or isn't on your PATH");
    if (/no pull requests found/.test(saidBy(error))) return null;
    throw new HiveError(`GitHub couldn't be asked about its pull request: ${saidBy(error)}`);
  }
  const { url, createdAt, state, baseRefName, headRefOid, mergeable, statusCheckRollup } = JSON.parse(stdout) as GhPull;
  if (createdAt < since) return null;
  const checks = newest(statusCheckRollup);
  const ended = checks.map(({ status, state }) => (status === undefined ? state !== "PENDING" && state !== "EXPECTED" : status === "COMPLETED"));
  const failed = checks.filter(({ conclusion, state }) => !PASSED.includes(conclusion ?? state ?? "")).map(nameOf);
  return {
    url,
    state,
    base: baseRefName,
    commit: headRefOid,
    conflicts: mergeable === "UNKNOWN" ? null : mergeable === "CONFLICTING",
    checks: checks.length === 0 ? "none" : ended.includes(false) ? "running" : failed.length > 0 ? "failed" : "passed",
    failed: ended.includes(false) ? [] : failed,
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
  statusCheckRollup: GhCheck[];
}

/** A check run has a status and a conclusion. A commit status, the older kind, has a context and a state. */
interface GhCheck {
  name?: string;
  workflowName?: string;
  startedAt?: string;
  status?: string;
  conclusion?: string;
  context?: string;
  state?: string;
}

const PASSED = ["SUCCESS", "NEUTRAL", "SKIPPED"];

function nameOf({ name, context }: GhCheck): string {
  return name ?? context ?? "";
}

/** The newest run of each check, since GitHub lists those before it too, such as one that a later run cancelled. */
function newest(checks: GhCheck[]): GhCheck[] {
  const byName = new Map<string, GhCheck>();
  for (const check of checks) {
    const key = `${check.workflowName ?? ""}/${nameOf(check)}`;
    const before = byName.get(key);
    if (before === undefined || (check.startedAt ?? "") >= (before.startedAt ?? "")) byName.set(key, check);
  }
  return [...byName.values()];
}
