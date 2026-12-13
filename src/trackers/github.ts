// GitHub Issues, read with gh and its sign-in.

import { execFileSync } from "node:child_process";
import { HiveError } from "../error.ts";
import type { Issue, IssueName, Tracker } from "./tracker.ts";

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

/** It reads as many sub-issues as an issue can have, and as many blockers. */
const QUERY = `query ($owner: String!, $repo: String!, $number: Int!) {
  repository(owner: $owner, name: $repo) {
    issueOrPullRequest(number: $number) {
      __typename
      ... on Issue {
        ...name
        ...blockers
        body
        parent { ...name ...blockers body }
        subIssues(first: 100) { nodes { ...name ...blockers } }
      }
    }
  }
}
fragment name on Issue { number title url state }
fragment blockers on Issue { blockedBy(first: 50) { nodes { ...name } } }`;

/** The parts of GitHub's answer that are read. */
interface Name {
  number: number;
  title: string;
  url: string;
  state: "OPEN" | "CLOSED";
}
interface Blocked extends Name {
  blockedBy: { nodes: Name[] };
}
interface Whole extends Blocked {
  __typename: "Issue";
  body: string;
  parent: (Blocked & { body: string }) | null;
  subIssues: { nodes: Blocked[] };
}

async function readIssue(path: string, number: string): Promise<Issue> {
  const [owner, repo] = path.split("/");
  const answer = gh("api", "graphql", "--hostname=github.com", "-f", `query=${QUERY}`, "-f", `owner=${owner}`, "-f", `repo=${repo}`, "-F", `number=${number}`);
  const { data } = JSON.parse(answer) as { data: { repository: { issueOrPullRequest: Whole | { __typename: "PullRequest" } } } };
  const issue = data.repository.issueOrPullRequest;
  // GitHub numbers issues and pull requests together.
  if (issue.__typename === "PullRequest") throw new HiveError(`${path}#${number} is a pull request, not an issue. Give a link to an issue.`);
  const { parent } = issue;
  return {
    ...nameOf(issue),
    description: issue.body,
    blockers: blockersOf(issue),
    parent: parent && { ...nameOf(parent), description: parent.body, blockers: blockersOf(parent) },
    subIssues: issue.subIssues.nodes.map((sub) => ({ ...nameOf(sub), closed: sub.state === "CLOSED", blockers: blockersOf(sub) })),
  };
}

function nameOf({ number, title, url }: Name): IssueName {
  return { name: `#${number}`, title, link: url };
}

function blockersOf({ blockedBy }: Blocked): IssueName[] {
  return blockedBy.nodes.filter(({ state }) => state === "OPEN").map(nameOf);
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
