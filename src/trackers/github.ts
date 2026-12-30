// GitHub Issues, read, made, added to and closed with gh and its sign-in.

import { execFileSync } from "node:child_process";
import { HiveError } from "../error.ts";
import { checkPlace } from "../git/place.ts";
import { hasLine } from "./tracker.ts";
import type { ClosedAs, Issue, IssueName, PutThere, Tracker } from "./tracker.ts";

export const github: Tracker = {
  example: "https://github.com/acme/api/issues/12",
  keys: [],
  place: "repo",
  readsLabels: false, // GitHub has no groups of labels.
  read(link) {
    const at = partsOf(link);
    return at && readIssue(at.number, at.repo);
  },
  closedAs(link) {
    const at = partsOf(link);
    return at && closedAs(at.number, ...at.repo);
  },
  readNamed(name, _, folder) {
    const [, number] = /^#(\d+)$/.exec(name) ?? [];
    return number === undefined ? null : readIssue(number, HERE, folder);
  },
  /** It gets no label of a space or a repo, since hive reads none on GitHub. */
  async addSubIssue({ id, home }, title, text) {
    const answer = gh(`make the sub-issue ${title}`, CAN_CHANGE, ...graphql(ADD, { home, parent: id, title, text }));
    return nameOf((JSON.parse(answer) as { data: { createIssue: { issue: Name } } }).data.createIssue.issue);
  },
  /** Only the repo that hive is run from. */
  isPlace(name) {
    return name === "github";
  },
  /** It gets no label of a space or a repo, since hive reads none on GitHub. */
  async addIssue(_, title, text, label) {
    const home = repoIn<{ id: string; label: { id: string; name: string } | null }>(gh(`look for the label ${label}`, CAN_SEE_REPO, ...graphql(HOME, { label }), ...HERE));
    // GitHub may find a label whatever its capitals are.
    const labels = home.label?.name === label ? home.label.id : undefined;
    const answer = gh(`make the issue ${title}`, CAN_CHANGE, ...graphql(ADD_ALONE, { home: home.id, title, text, labels }));
    return { issue: nameOf((JSON.parse(answer) as { data: { createIssue: { issue: Name } } }).data.createIssue.issue), labelled: labels !== undefined };
  },
  /** It goes through the open issues themselves, the newest first, since what GitHub's search finds can be behind. */
  async findOpen(_, line) {
    let after: string | undefined; // The first page has no cursor.
    do {
      const { issues } = repoIn<{ issues: Open }>(gh(`look for the open issue that says "${line}"`, CAN_SEE_REPO, ...graphql(OPEN, { after }), ...HERE));
      // Anyone can open an issue with that line in a public repo.
      const found = issues.nodes.find(({ body, viewerDidAuthor }) => viewerDidAuthor && hasLine(body, line));
      if (found !== undefined) return nameOf(found);
      after = issues.pageInfo.hasNextPage ? issues.pageInfo.endCursor : undefined;
    } while (after !== undefined);
    return null;
  },
  async addComment({ id, name, title, link }, text) {
    gh(`add a comment to ${name} ${title}, ${link}`, CAN_CHANGE, ...graphql(COMMENT, { issue: id, text }));
  },
  async block(issue, blocker) {
    gh(`mark ${issue.name} as blocked by ${blocker.name}`, CAN_CHANGE, ...graphql(BLOCK, { issue: issue.id, blocker: blocker.id }));
  },
  async close(issue) {
    gh(`close ${issue.name}`, CAN_CHANGE, ...graphql(CLOSE, { issue: issue.id }));
  },
  goesBy: "text",
  whoPutThere(link) {
    const at = partsOf(link);
    return at && writerOf(at.number, ...at.repo);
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
    return found.map((issue) => ({ ...nameOf(issue), home: issue.repository.id, parked: null })); // An issue has no status that parks it, only open and closed.
  },
};

/** The exit code gh keeps for when it needs a sign-in. */
const SIGNED_OUT = 4;

/** gh fills these in with the repo that hive is run from. In a fork, that is the one that the remote upstream leads to, if there is one. */
const HERE = ["-F", "owner={owner}", "-F", "repo={repo}"];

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
const REASON = `query ($owner: String!, $repo: String!, $number: Int!) {
  repository(owner: $owner, name: $repo) { issue(number: $number) { stateReason } }
}`;
/** Who wrote an issue and when, who was the last to edit its text, and when, which is null when no one has, and the same of the issue that it is part of. A change of a title isn't an edit, so the newest of those is asked for too. */
const WRITER = `query ($owner: String!, $repo: String!, $number: Int!) {
  viewer { login }
  repository(owner: $owner, name: $repo) {
    issueOrPullRequest(number: $number) {
      ... on Issue { ...written parent { id number ...written } }
    }
  }
}
fragment written on Issue {
  repository { nameWithOwner }
  viewerDidAuthor
  author { login }
  createdAt
  editor { login }
  lastEditedAt
  timelineItems(last: 1, itemTypes: [RENAMED_TITLE_EVENT]) { nodes { ... on RenamedTitleEvent { actor { login } createdAt } } }
}`;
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
/** A repo, and its label with the name `label`. */
const HOME = `query ($owner: String!, $repo: String!, $label: String!) {
  repository(owner: $owner, name: $repo) { id nameWithOwner viewerPermission label(name: $label) { id name } }
}`;
/** Makes an issue that is part of no other. `labels` is the id of one label, which GraphQL takes as a list of one, or isn't sent. */
const ADD_ALONE = `mutation ($home: ID!, $title: String!, $text: String!, $labels: [ID!]) {
  createIssue(input: { repositoryId: $home, title: $title, body: $text, labelIds: $labels }) { issue { id number title url state } }
}`;
/** One page of a repo's open issues, the newest first: the first page, or the one after the cursor `after`. */
const OPEN = `query ($owner: String!, $repo: String!, $after: String) {
  repository(owner: $owner, name: $repo) {
    nameWithOwner
    viewerPermission
    issues(states: OPEN, first: 50, after: $after, orderBy: { field: CREATED_AT, direction: DESC }) {
      nodes { ...name body viewerDidAuthor }
      pageInfo { hasNextPage endCursor }
    }
  }
}
${NAME}`;
const COMMENT = `mutation ($issue: ID!, $text: String!) {
  addComment(input: { subjectId: $issue, body: $text }) { subject { id } }
}`;
const BLOCK = `mutation ($issue: ID!, $blocker: ID!) {
  addBlockedBy(input: { issueId: $issue, blockingIssueId: $blocker }) { issue { id } }
}`;
const CLOSE = `mutation ($issue: ID!) {
  closeIssue(input: { issueId: $issue, stateReason: COMPLETED }) { issue { id } }
}`;

const CAN_SEE = "Check the link or the name, and that the account gh is signed in as can see the issue: gh auth status";
const CAN_SEE_REPO = "Check that this is a checkout of a repo on GitHub, and that the account gh is signed in as can see that repo: gh auth status";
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
  repository: { id: string } & Allowed;
  parent: (Blocked & { body: string }) | null;
  subIssues: { nodes: Blocked[] };
}
interface Written {
  repository: { nameWithOwner: string };
  viewerDidAuthor: boolean;
  author: { login: string } | null;
  createdAt: string;
  editor: { login: string } | null;
  lastEditedAt: string | null;
  /** The newest change of its title, or none when it was never changed. */
  timelineItems: { nodes: { actor: { login: string } | null; createdAt: string }[] };
}
/** One page of the issues that an issue blocks, and where the next one goes on from. */
interface Dependents {
  nodes: (Name & { repository: { id: string } })[];
  pageInfo: { hasNextPage: boolean; endCursor: string };
}
/** One page of a repo's open issues, and where the next one goes on from. */
interface Open {
  nodes: (Name & { body: string; viewerDidAuthor: boolean })[];
  pageInfo: { hasNextPage: boolean; endCursor: string };
}
/** The role in a repo of the account that gh is signed in as, or null when it has none. */
interface Allowed {
  viewerPermission: string | null;
}

/** Whether that account can manage the repo's issues. Anyone can open an issue in a public repo, and hive shouldn't in one that someone else runs. */
function canManage({ viewerPermission }: Allowed): boolean {
  return ["ADMIN", "MAINTAIN", "WRITE", "TRIAGE"].includes(viewerPermission ?? "");
}

/** The repo in GitHub's answer, when hive may make and change issues there. */
function repoIn<T>(answer: string): T {
  const { repository } = (JSON.parse(answer) as { data: { repository: T & Allowed & { nameWithOwner: string } } }).data;
  if (canManage(repository)) return repository;
  throw new HiveError(`The account gh is signed in as can't manage the issues of ${repository.nameWithOwner}, so hive makes and changes none there. It needs at least the role Triage in that repo. To see which account it is: gh auth status`);
}

/** The number of the issue that `link` leads to, and the arguments that tell gh of its repo, or null when it isn't a link to an issue on GitHub. */
function partsOf({ hostname, pathname }: URL): { number: string; repo: string[] } | null {
  const [, owner, repo, number] = /^\/([\w.-]+)\/([\w.-]+)\/issues\/(\d+)\/?$/.exec(pathname) ?? [];
  if (!/^(www\.)?github\.com$/.test(hostname) || number === undefined) return null;
  return { number, repo: ["-f", `owner=${owner}`, "-f", `repo=${repo}`] };
}

/** How the closed issue `number` was closed, in the repo that the arguments `repo` tell gh of. GitHub's other reasons are NOT_PLANNED and DUPLICATE. */
async function closedAs(number: string, ...repo: string[]): Promise<ClosedAs> {
  const answer = gh("read why the issue is closed", CAN_SEE, ...graphql(REASON), ...repo, "-F", `number=${number}`);
  const { issue } = (JSON.parse(answer) as { data: { repository: { issue: { stateReason: string | null } } } }).data.repository;
  return issue.stateReason === "COMPLETED" ? "done" : "dropped";
}

/**
 * Who wrote the issue `number`, in the repo that the arguments `repo` tell gh of,
 * or, when that is the account that gh is signed in as, who was the last to edit
 * its text, or, when that is that account too, who was the last to change its
 * title. When none of that stops it, it is who changed the issue that it is part
 * of since it was made, or wrote that since, when that isn't the same account.
 * What was in the parent before then counts as trusted. GitHub names no one whose
 * account is gone.
 */
async function writerOf(number: string, ...repo: string[]): Promise<PutThere> {
  const answer = gh(`read who wrote and last changed #${number} and any issue that it is part of`, CAN_SEE, ...graphql(WRITER), ...repo, "-F", `number=${number}`);
  const { viewer, repository } = (JSON.parse(answer) as { data: { viewer: { login: string }; repository: { issueOrPullRequest: Written & { parent: (Written & Pick<Name, "id" | "number">) | null } } } }).data;
  const { viewerDidAuthor, author, createdAt, editor, lastEditedAt, timelineItems, parent } = repository.issueOrPullRequest;
  const whose = (who: { login: string } | null) => (who === null ? "unnamed" : who.login === viewer.login ? "owner" : "other");
  const partOf = parent?.id ?? null;
  if (!viewerDidAuthor) return { by: author === null ? "unnamed" : "other", did: "wrote", partOf };
  const edited = lastEditedAt === null ? null : whose(editor);
  if (edited !== null && edited !== "owner") return { by: edited, did: "edited", partOf };
  const [rename] = timelineItems.nodes;
  const renamed = rename === undefined ? "owner" : whose(rename.actor);
  if (renamed !== "owner") return { by: renamed, did: "renamed", partOf };
  if (parent !== null) {
    const { nameWithOwner } = parent.repository;
    const name = `${nameWithOwner === repository.issueOrPullRequest.repository.nameWithOwner ? "" : nameWithOwner}#${parent.number}`; // A parent can be in another repo, where the number alone would name another issue.
    const isSince = (time: string) => !(Date.parse(time) < Date.parse(createdAt)); // A time that can't be read counts as since.
    const edits = parent.lastEditedAt === null ? [] : [{ actor: parent.editor, createdAt: parent.lastEditedAt }];
    const changes = [...edits, ...parent.timelineItems.nodes];
    for (const change of changes.filter((one) => isSince(one.createdAt))) {
      const by = whose(change.actor);
      if (by !== "owner") return { by, did: "changed", parent: name };
    }
    if (changes.length === 0 && !parent.viewerDidAuthor && isSince(parent.createdAt)) return { by: parent.author === null ? "unnamed" : "other", did: "wrote", parent: name };
  }
  return { by: "owner", did: edited === null ? "wrote" : "edited", partOf };
}

/** Reads the issue `number` of the repo that the arguments `repo` tell gh of. */
async function readIssue(number: string, repo: string[], folder?: string): Promise<Issue> {
  const answer = ghIn(folder, "read the issue", CAN_SEE, ...graphql(QUERY), ...repo, "-F", `number=${number}`);
  const { data } = JSON.parse(answer) as { data: { repository: { nameWithOwner: string; issueOrPullRequest: Whole | { __typename: "PullRequest" } } } };
  const { nameWithOwner, issueOrPullRequest: issue } = data.repository;
  // GitHub numbers issues and pull requests together.
  if (issue.__typename === "PullRequest") throw new HiveError(`${nameWithOwner}#${number} is a pull request, not an issue. Give an issue, or the card's text.`);
  const { parent } = issue;
  return {
    ...nameOf(issue),
    home: issue.repository.id,
    canAdd: canManage(issue.repository),
    closed: issue.state === "CLOSED",
    unstarted: false, // GitHub has only open and closed.
    description: issue.body,
    labels: [], // As readsLabels says.
    blockers: blockersOf(issue),
    canceled: [], // GitHub has only open and closed.
    parent: parent && { ...nameOf(parent), description: parent.body, blockers: blockersOf(parent), canceled: [] },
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

/** Runs gh in the folder that hive is run in, as ghIn does. */
const gh = (what: string, hint: string, ...args: string[]): string => ghIn(undefined, what, hint, ...args);

/** How long gh may take in a folder that it is given, in seconds. hive remote gives one, and answers nothing else while gh runs. */
const PATIENCE = 15;

/** Runs gh in `folder`, or with none, in the one that hive is run in, to do what `what` says. When it can't, the error says so, and ends with `hint`. gh may run git there, so in a worktree that no longer leads to its own git folders, or in a main folder whose git folder has a commondir, it isn't started, and checkPlace says why. */
function ghIn(folder: string | undefined, what: string, hint: string, ...args: string[]): string {
  checkPlace(folder ?? ".");
  try {
    // A page of issues with their text can be more than the 1 MB that Node allows by default.
    return execFileSync("gh", args, { ...(folder !== undefined && { cwd: folder, timeout: PATIENCE * 1000 }), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: Infinity });
  } catch (error) {
    const { code, status, stderr, message } = error as Error & { code?: string; status?: number; stderr?: string };
    if (code === "ENOENT") throw new HiveError("gh isn't installed, or isn't on your PATH, and hive goes to GitHub with it. Get it from https://cli.github.com");
    if (code === "ETIMEDOUT") throw new HiveError(`gh couldn't ${what}: it gave no answer in ${PATIENCE} seconds.\n${hint}`);
    if (status === SIGNED_OUT) throw new HiveError("gh isn't signed in to GitHub. Sign in with: gh auth login");
    throw new HiveError(`gh couldn't ${what}: ${stderr?.trim() || message}\n${hint}`);
  }
}
