// Reads a card's pull request from GitHub, with its reviews and their comments,
// with the gh sign-in of whoever runs hive, and which account that is, and
// whether a branch requires a check, turns GitHub's auto-merge on the
// pull request on and off, merges it as a squash itself, for the watch where no
// check is required and for the notifier when the paired human asks, and has
// GitHub bring its branch up to date. It also reads the repo's last merged pull
// requests, for a routine. It changes nothing else.

import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { HiveError, saidBy } from "../error.ts";
import { checkPlace } from "./place.ts";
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
  /** Its reviews, oldest first. */
  reviews: Review[];
}

/** A review of a pull request, as GitHub gives it. */
export interface Review {
  /** GitHub's id of it, which stays the same for as long as the review is there. */
  id: string;
  /** The login of who gave it. */
  by: string;
  /** Such as CHANGES_REQUESTED, APPROVED, COMMENTED or DISMISSED. */
  state: string;
  body: string;
}

/** A comment of a review on a line of a file, or on the file, where `line` is null. */
export interface ReviewComment {
  path: string;
  line: number | null;
  body: string;
}

/**
 * The newest pull request of the card's branch, or null when it has none. One
 * opened before `since`, when the card's run began, is of an earlier card that
 * had the same name, so it doesn't count.
 */
export async function readPull({ folder, branch }: Worktree, since = ""): Promise<Pull | null> {
  const pull = await ask<GhPull>(folder, /no pull requests found/, "pr", "view", branch, "--json=url,createdAt,state,baseRefName,headRefOid,mergeable,mergeStateStatus,autoMergeRequest,reviews");
  if (pull === null || pull.createdAt < since) return null;
  const { url, state, baseRefName, headRefOid, mergeable, mergeStateStatus, autoMergeRequest, reviews = [] } = pull;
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
    reviews: reviews.map(({ id, author, state: was, body }) => ({ id, by: author?.login ?? "", state: was, body: body ?? "" })),
  };
}

/** The login of the account that gh is signed in as. */
export async function signedInAs({ folder }: Pick<Worktree, "folder">): Promise<string> {
  try {
    const login = (await gh(folder, "api", "user", "--jq", ".login")).trim();
    if (login === "") throw new HiveError("GitHub gave no login for the account that gh is signed in as");
    return login;
  } catch (error) {
    throw error instanceof HiveError ? error : new HiveError(`GitHub couldn't say which account gh is signed in as: ${saidBy(error)}`);
  }
}

const REVIEW_COMMENTS = "query($id: ID!) { node(id: $id) { ... on PullRequestReview { comments(first: 100) { nodes { path line originalLine body } } } } }";

/** The comments of the review with GitHub's id `id` on lines of files, in the order they were made. */
export async function reviewComments({ folder }: Pick<Worktree, "folder">, id: string): Promise<ReviewComment[]> {
  try {
    const { data } = JSON.parse(await gh(folder, "api", "graphql", "-f", `query=${REVIEW_COMMENTS}`, "-f", `id=${id}`)) as GhReviewComments;
    return (data?.node?.comments?.nodes ?? []).map(({ path, line, originalLine, body }) => ({ path, line: line ?? originalLine ?? null, body }));
  } catch (error) {
    throw error instanceof HiveError ? error : new HiveError(`GitHub couldn't give the comments of the review: ${saidBy(error)}`);
  }
}

/** Has GitHub merge the pull request as a squash once its required checks pass, which is at once when there are none left to wait for. It does nothing when `commit` isn't the newest any more. */
export async function turnOnAutoMerge({ folder }: Worktree, { url, commit }: Pull): Promise<void> {
  await merge(folder, "on", url, "--auto", "--squash", "--match-head-commit", commit);
}

/** Merges the pull request as a squash now, with no auto-merge, unless `commit` isn't its newest any more. The branch stays, for the watch to clear away with the card. `by` is who merges, as an error names them. */
export async function mergePull({ folder }: Pick<Worktree, "folder">, { url, commit }: Pick<Pull, "url" | "commit">, by = "the watch"): Promise<void> {
  try {
    await gh(folder, "pr", "merge", url, "--squash", "--match-head-commit", commit);
  } catch (error) {
    throw error instanceof HiveError ? error : new HiveError(`${by} couldn't merge it: ${saidBy(error)}`);
  }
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

/**
 * Whether GitHub merges nothing into `branch` before a check has passed, by a
 * ruleset or by a branch protection rule. Neither call tells of the other kind,
 * and what GitHub says of one counts even when the other fails.
 */
export async function requiresCheck({ folder }: Pick<Worktree, "folder">, branch: string): Promise<boolean> {
  const name = encodeURIComponent(branch);
  const read = async <T>(path: string): Promise<T> => JSON.parse(await gh(folder, "api", path)) as T;
  const byRuleset = async () => {
    try {
      const rules = await read<GhRule[]>(`repos/{owner}/{repo}/rules/branches/${name}?per_page=100`);
      return rules.some(({ type, parameters }) => type === "required_status_checks" && hasAny(parameters?.required_status_checks));
    } catch (error) {
      if (NO_RULESETS.test(saidBy(error))) return false;
      throw error;
    }
  };
  const byProtection = async () => {
    // Its `protected` is true for a ruleset too, also for one that requires no check.
    const { protection } = await read<GhBranch>(`repos/{owner}/{repo}/branches/${name}`);
    const checks = protection?.required_status_checks;
    return hasAny(checks?.contexts) || hasAny(checks?.checks);
  };
  let wrong: unknown;
  for (const requires of [byRuleset, byProtection]) {
    try {
      if (await requires()) return true;
    } catch (error) {
      wrong ??= error;
    }
  }
  if (wrong === undefined) return false;
  throw wrong instanceof HiveError ? wrong : new HiveError(`GitHub couldn't say whether ${branch} requires a check: ${saidBy(wrong)}`);
}

const hasAny = (list: unknown[] | undefined) => list !== undefined && list.length > 0;

/** How gh fails for the rulesets of a private repo whose plan has none, whichever plan it names. */
const NO_RULESETS = /upgrade to .+ to enable this feature.*\(HTTP 403\)/i;

/** Has GitHub merge the base into the pull request's branch. The new commit may show only after a moment. */
export async function updateBranch({ folder }: Worktree, { url, base }: Pull): Promise<void> {
  try {
    await gh(folder, "pr", "update-branch", url);
  } catch (error) {
    throw error instanceof HiveError ? error : new HiveError(`its branch couldn't be brought up to date with ${base}: ${saidBy(error)}`);
  }
}

/** A merged pull request, with what its description says. */
export interface Merged {
  number: number;
  title: string;
  /** In UTC, such as 2026-12-13T10:00:00Z. */
  mergedAt: string;
  body: string;
}

/** The last `count` pull requests merged in the repo that `folder` is a checkout of, the newest first, as gh lists them. */
export async function readMerged(folder: string, count: number): Promise<Merged[]> {
  try {
    return JSON.parse(await gh(folder, "pr", "list", "--state", "merged", "--limit", String(count), "--json", "number,title,mergedAt,body")) as Merged[];
  } catch (error) {
    throw new HiveError(`The merged pull requests couldn't be read: ${saidBy(error)}`); // Also when gh isn't there, or prints what isn't JSON.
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
  /** Its reviews, oldest first. A pull request read by a fake from before hive asked for them has none. */
  reviews?: { id: string; author: { login: string } | null; state: string; body: string | null }[];
}

/** What GitHub gives of the comments of a review. */
interface GhReviewComments {
  data?: { node?: { comments?: { nodes: { path: string; line: number | null; originalLine: number | null; body: string }[] } } | null };
}

/** What gh prints of a check. Its state is how it ended, or else how far it is. */
interface GhCheck {
  name: string;
  state: string;
}

/** What GitHub gives of a ruleset's rule that holds for a branch. */
interface GhRule {
  type: string;
  parameters?: { required_status_checks?: unknown[] };
}

/** What GitHub gives of a branch. Its protection is by a branch protection rule alone. */
interface GhBranch {
  protection?: { required_status_checks?: { contexts?: unknown[]; checks?: unknown[] } };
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

/** Runs gh, and gives back what it printed. It runs git in `folder` itself, so it isn't started where hive's own git wouldn't be. */
async function gh(folder: string, ...args: string[]): Promise<string> {
  checkPlace(folder);
  try {
    return (await promisify(execFile)("gh", args, { cwd: folder, maxBuffer: Infinity })).stdout;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") throw new HiveError("gh isn't installed, or isn't on your PATH");
    throw error;
  }
}
