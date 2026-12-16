// GitHub Issues, read, added to and closed with gh and its sign-in.

import { execFileSync } from "node:child_process";
import { HiveError } from "../error.ts";
import type { Issue, IssueName, Tracker } from "./tracker.ts";

export const github: Tracker = {
  example: "https://github.com/acme/api/issues/12",
  keys: [],
  place: "repo",
  read({ hostname, pathname }) {
    const [, owner, repo, number] = /^\/([\w.-]+)\/([\w.-]+)\/issues\/(\d+)\/?$/.exec(pathname) ?? [];
    if (!/^(www\.)?github\.com$/.test(hostname) || number === undefined) return null;
    return readIssue(number, "-f", `owner=${owner}`, "-f", `repo=${repo}`);
  },
  readNamed(name) {
    const [, number] = /^#(\d+)$/.exec(name) ?? [];
    // gh fills these in with the repo that hive is run from. In a fork, that is the one that the remote upstream leads to, if there is one.
    return number === undefined ? null : readIssue(number, "-F", "owner={owner}", "-F", "repo={repo}");
  },
  async addSubIssue({ id, home }, title, text) {
    const answer = gh(`make the sub-issue ${title}`, CAN_CHANGE, ...graphql(ADD, { home, parent: id, title, text }));
    return nameOf((JSON.parse(answer) as { data: { createIssue: { issue: Name } } }).data.createIssue.issue);
  },
  async block(issue, blocker) {
    gh(`mark ${issue.name} as blocked by ${blocker.name}`, CAN_CHANGE, ...graphql(BLOCK, { issue: issue.id, blocker: blocker.id }));
  },
  async close(issue) {
    gh(`close ${issue.name}`, CAN_CHANGE, ...graphql(CLOSE, { issue: issue.id }));
  },
  async dependents({ id, name }) {
    const found: Dependents["nodes"] = [];
    let after: string | undefined; // The first page has no cursor.
    do {
      const answer = gh(`read what ${name} blocks`, CAN_SEE, ...graphql(DEPENDENTS, { id, after }));
      const { nodes, pageInfo } = (JSON.parse(answer) as { data: { node: { blocking: Dependents } } }).data.node.blocking;
      found.push(...nodes);
      after = pageInfo.hasNextPage ? pageInfo.endCursor : undefined;
    } while (after !== undefined);
    return found.map((issue) => ({ ...nameOf(issue), home: issue.repository.id }));
  },
};

/** The exit code gh keeps for when it needs a sign-in. */
const SIGNED_OUT = 4;

const NAME = "fragment name on Issue { id number title url state }";
/** It reads as many sub-issues as an issue can have, and as many blockers. */
const QUERY = `query ($owner: String!, $repo: String!, $number: Int!) {
  repository(owner: $owner, name: $repo) {
    nameWithOwner
    issueOrPullRequest(number: $number) {
      __typename
      ... on Issue {
        ...name
        ...blockers
        body
        repository { id viewerPermission }
        parent { ...name ...blockers body }
        subIssues(first: 100) { nodes { ...name ...blockers } }
      }
    }
  }
}
${NAME}
fragment blockers on Issue { blockedBy(first: 50) { nodes { ...name } } }`;
/** One page of the issues that an issue blocks: the first page, or the one after the cursor `after`. */
const DEPENDENTS = `query ($id: ID!, $after: String) {
  node(id: $id) {
    ... on Issue {
      blocking(first: 50, after: $after) {
        nodes { ...name repository { id } }
        pageInfo { hasNextPage endCursor }
      }
    }
  }
}
${NAME}`;
const ADD = `mutation ($home: ID!, $parent: ID!, $title: String!, $text: String!) {
  createIssue(input: { repositoryId: $home, parentIssueId: $parent, title: $title, body: $text }) { issue { id number title url state } }
}`;
const BLOCK = `mutation ($issue: ID!, $blocker: ID!) {
  addBlockedBy(input: { issueId: $issue, blockingIssueId: $blocker }) { issue { id } }
}`;
const CLOSE = `mutation ($issue: ID!) {
  closeIssue(input: { issueId: $issue, stateReason: COMPLETED }) { issue { id } }
}`;

const CAN_SEE = "Check the link or the name, and that the account gh is signed in as can see the issue: gh auth status";
const CAN_CHANGE = "Check that the account gh is signed in as can change the repo's issues: gh auth status";

/** The parts of GitHub's answer that are read. */
interface Name {
  id: string;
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
  repository: { id: string; viewerPermission: string | null };
  parent: (Blocked & { body: string }) | null;
  subIssues: { nodes: Blocked[] };
}
/** One page of the issues that an issue blocks, and where the next one goes on from. */
interface Dependents {
  nodes: (Name & { repository: { id: string } })[];
  pageInfo: { hasNextPage: boolean; endCursor: string };
}

/** Reads the issue `number` of the repo that the arguments `repo` tell gh of. */
async function readIssue(number: string, ...repo: string[]): Promise<Issue> {
  const answer = gh("read the issue", CAN_SEE, ...graphql(QUERY), ...repo, "-F", `number=${number}`);
  const { data } = JSON.parse(answer) as { data: { repository: { nameWithOwner: string; issueOrPullRequest: Whole | { __typename: "PullRequest" } } } };
  const { nameWithOwner, issueOrPullRequest: issue } = data.repository;
  // GitHub numbers issues and pull requests together.
  if (issue.__typename === "PullRequest") throw new HiveError(`${nameWithOwner}#${number} is a pull request, not an issue. Give an issue, or the card's text.`);
  const { parent } = issue;
  return {
    ...nameOf(issue),
    home: issue.repository.id,
    // Anyone can open an issue in a public repo, and hive shouldn't in one that someone else runs.
    canAdd: ["ADMIN", "MAINTAIN", "WRITE", "TRIAGE"].includes(issue.repository.viewerPermission ?? ""),
    closed: issue.state === "CLOSED",
    unstarted: false, // GitHub has only open and closed.
    description: issue.body,
    labels: [], // GitHub has no groups of labels.
    blockers: blockersOf(issue),
    parent: parent && { ...nameOf(parent), description: parent.body, blockers: blockersOf(parent) },
    subIssues: issue.subIssues.nodes.map((sub) => ({ ...nameOf(sub), closed: sub.state === "CLOSED", blockers: blockersOf(sub) })),
  };
}

function nameOf({ id, number, title, url }: Name): IssueName {
  return { id, name: `#${number}`, title, link: url };
}

function blockersOf({ blockedBy }: Blocked): IssueName[] {
  return blockedBy.nodes.filter(({ state }) => state === "OPEN").map(nameOf);
}

/** What gh is given to ask GitHub's API `query`, with variables that are all text. One that is undefined isn't sent. */
function graphql(query: string, variables: Record<string, string | undefined> = {}): string[] {
  return ["api", "graphql", "--hostname=github.com", ...Object.entries({ query, ...variables }).flatMap(([name, value]) => (value === undefined ? [] : ["-f", `${name}=${value}`]))];
}

/** Runs gh to do what `what` says. When it can't, the error says so, and ends with `hint`. */
function gh(what: string, hint: string, ...args: string[]): string {
  try {
    return execFileSync("gh", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  } catch (error) {
    const { code, status, stderr, message } = error as Error & { code?: string; status?: number; stderr?: string };
    if (code === "ENOENT") throw new HiveError("gh isn't installed, or isn't on your PATH, and hive goes to GitHub with it. Get it from https://cli.github.com");
    if (status === SIGNED_OUT) throw new HiveError("gh isn't signed in to GitHub. Sign in with: gh auth login");
    throw new HiveError(`gh couldn't ${what}: ${stderr?.trim() || message}\n${hint}`);
  }
}
