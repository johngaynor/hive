// GitHub Issues, read with gh and its sign-in.

import { execFileSync } from "node:child_process";
import { HiveError } from "../error.ts";
import type { Issue, Tracker } from "./tracker.ts";

export const github: Tracker = {
  example: "https://github.com/acme/api/issues/12",
  keys: [],
  read({ hostname, pathname }) {
    const [, repo, number] = /^\/([\w.-]+\/[\w.-]+)\/issues\/(\d+)\/?$/.exec(pathname) ?? [];
    if (!/^(www\.)?github\.com$/.test(hostname) || repo === undefined || number === undefined) return null;
    return readIssue(repo, number);
  },
};

/** The exit code gh keeps for when it needs a sign-in. */
const SIGNED_OUT = 4;

async function readIssue(repo: string, number: string): Promise<Issue> {
  const issue = JSON.parse(gh("issue", "view", number, `--repo=github.com/${repo}`, "--json=number,title,body,url")) as {
    number: number;
    title: string;
    body: string;
    url: string;
  };
  // GitHub numbers issues and pull requests together, and gh gives either.
  if (issue.url.endsWith(`/pull/${issue.number}`)) throw new HiveError(`${repo}#${number} is a pull request, not an issue. Give a link to an issue.`);
  return { name: `#${issue.number}`, title: issue.title, description: issue.body, link: issue.url };
}

function gh(...args: string[]): string {
  try {
    return execFileSync("gh", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  } catch (error) {
    const { code, status, stderr, message } = error as Error & { code?: string; status?: number; stderr?: string };
    if (code === "ENOENT") throw new HiveError("gh isn't installed, or isn't on your PATH, and hive reads GitHub's issues with it. Get it from https://cli.github.com");
    if (status === SIGNED_OUT) throw new HiveError("gh isn't signed in to GitHub. Sign in with: gh auth login");
    throw new HiveError(`gh couldn't read the issue: ${stderr?.trim() || message}\nCheck the link, and that the account gh is signed in as can see the issue: gh auth status`);
  }
}
