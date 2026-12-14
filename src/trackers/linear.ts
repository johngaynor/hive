// Linear, read and added to through its GraphQL API with a personal API key.
// The key is taken from the environment for each request, and no message ever
// holds it.

import { HiveError } from "../error.ts";
import type { Issue, IssueName, Tracker } from "./tracker.ts";

const API = "https://api.linear.app/graphql";
const KEY = "LINEAR_API_KEY";
/**
 * Linear leaves out what is archived unless it is asked for, and what is in
 * the trash is archived too. It caps what one question may cost, so fewer
 * relations are read of each sub-issue than of the issue itself.
 */
const QUERY = `query ($id: String!) {
  issue(id: $id) {
    ...name
    description
    team { id }
    inverseRelations(first: 50, includeArchived: true) { ...blockers }
    parent { ...name description inverseRelations(first: 50, includeArchived: true) { ...blockers } }
    children(first: 50, includeArchived: true) {
      nodes { ...name inverseRelations(first: 20, includeArchived: true) { ...blockers } }
      pageInfo { hasNextPage }
    }
  }
}
fragment name on Issue { id identifier title url trashed state { type } }
fragment blockers on IssueRelationConnection { nodes { type issue { ...name } } pageInfo { hasNextPage } }`;
const ADD = `mutation ($home: String!, $parent: String!, $title: String!, $text: String!) {
  issueCreate(input: { teamId: $home, parentId: $parent, title: $title, description: $text }) { issue { id identifier title url trashed state { type } } }
}`;
/** A relation goes from the issue that blocks to the one it blocks. */
const BLOCK = `mutation ($issue: String!, $blocker: String!) {
  issueRelationCreate(input: { issueId: $blocker, relatedIssueId: $issue, type: blocks }) { success }
}`;
/** How long Linear gets to answer, in milliseconds. */
const PATIENCE = 30_000;

const NEW_KEY = `in Linear's settings, under Security & access, and put it in ${KEY}.`;
const CAN_SEE = `Check the link or the name, and that the account the key in ${KEY} belongs to can see the issue.`;
const CAN_CHANGE = `Check that the key in ${KEY} may write, and that the account it belongs to can change the team's issues.`;

export const linear: Tracker = {
  example: "https://linear.app/acme/issue/LAB-123/export-orders",
  keys: [KEY],
  read({ hostname, pathname }) {
    const [, workspace, id] = /^\/([^/]+)\/issue\/(\w+-\d+)(?:\/[^/]*)?\/?$/.exec(pathname) ?? [];
    if (hostname !== "linear.app" || workspace === undefined || id === undefined) return null;
    return readIssue(id, workspace);
  },
  readNamed(name) {
    if (!/^[a-z]\w*-\d+$/i.test(name)) return null;
    return readIssue(name.toUpperCase()).catch((error) => {
      // Not all that looks like a name is one, such as UTF-8.
      throw error instanceof HiveError ? new HiveError(`${error.message}\nIf ${name} isn't an issue but what you want done, say it in a few more words.`) : error;
    });
  },
  async addSubIssue({ id, home }, title, text) {
    const { issueCreate } = await ask<{ issueCreate: { issue: Name } }>(`make the sub-issue ${title}`, CAN_CHANGE, ADD, { home, parent: id, title, text });
    return nameOf(issueCreate.issue);
  },
  async block(issue, blocker) {
    await ask(`mark ${issue.name} as blocked by ${blocker.name}`, CAN_CHANGE, BLOCK, { issue: issue.id, blocker: blocker.id });
  },
};

/** The parts of an issue that are read. */
interface Name {
  id: string;
  identifier: string;
  title: string;
  url: string;
  trashed: boolean | null;
  state: { type: string };
}
interface Blocked extends Name {
  /** What other issues are to this one. One of the type `blocks` is its blocker. */
  inverseRelations: List<{ type: string; issue: Name }>;
}
interface Whole extends Blocked {
  description: string | null;
  team: { id: string };
  parent: (Blocked & { description: string | null }) | null;
  children: List<Blocked>;
}
interface List<T> {
  nodes: T[];
  pageInfo: { hasNextPage: boolean };
}

/** The parts of Linear's answer that are read. Any of them can be missing. */
interface Answer {
  data?: object | null;
  errors?: { message?: string; extensions?: { code?: string } }[];
}

/** Reads the issue `id`, which a link to it says is in `workspace`. With no link, it is in the key's own. */
async function readIssue(id: string, workspace?: string): Promise<Issue> {
  const { issue } = await ask<{ issue: Whole }>(`give ${id}`, CAN_SEE, QUERY, { id });
  // Another workspace can have an issue of the same name, and a key reads only its own workspace.
  const found = new URL(issue.url).pathname.split("/")[1]!;
  if (workspace !== undefined && found.toLowerCase() !== workspace.toLowerCase()) {
    throw new HiveError(`The key in ${KEY} is for the workspace ${found}, and the link is to ${workspace}. Use a key made in ${workspace}.`);
  }
  const { parent } = issue;
  return {
    ...nameOf(issue),
    home: issue.team.id,
    canAdd: true, // A key reads only its own workspace, and Linear says whether it may write when it is asked to.
    closed: isClosed(issue),
    description: issue.description ?? "",
    blockers: blockersOf(issue),
    parent: parent && { ...nameOf(parent), description: parent.description ?? "", blockers: blockersOf(parent) },
    subIssues: allOf(issue.children, issue, "sub-issues")
      .filter(({ trashed }) => !trashed)
      .map((sub) => ({ ...nameOf(sub), closed: isClosed(sub), blockers: blockersOf(sub) })),
  };
}

function nameOf({ id, identifier, title, url }: Name): IssueName {
  return { id, name: identifier, title, link: url };
}

/** Whether there is nothing left to do on an issue, as there isn't on one in the trash, whatever its state. */
function isClosed({ state, trashed }: Name): boolean {
  return trashed === true || ["completed", "canceled", "duplicate"].includes(state.type);
}

function blockersOf(issue: Blocked): IssueName[] {
  const blockers = allOf(issue.inverseRelations, issue, "relations").filter(({ type }) => type === "blocks");
  return blockers.map(({ issue }) => issue).filter((blocker) => !isClosed(blocker)).map(nameOf);
}

/** A list in full. One that goes on past what was read is refused, since an open blocker may be in the rest. */
function allOf<T>({ nodes, pageInfo }: List<T>, { identifier }: Name, what: string): T[] {
  if (pageInfo.hasNextPage) throw new HiveError(`${identifier} has more ${what} than hive can read. Paste the card's text in place of the link.`);
  return nodes;
}

/** Has Linear do what `what` says, and gives back its answer. When it can't, the error says so, and ends with `hint`. */
async function ask<T extends object>(what: string, hint: string, query: string, variables: Record<string, string>): Promise<T> {
  const key = process.env[KEY]?.trim() ?? "";
  if (key === "") throw new HiveError(`${KEY} isn't set, and hive goes to Linear with it. Create a key ${NEW_KEY}`);
  if (!/^[\x21-\x7e]+$/.test(key)) throw new HiveError(`${KEY} doesn't hold a key: it has spaces or other characters that no key has. Create a new one ${NEW_KEY}`);

  const { status, answer } = await send(key, JSON.stringify({ query, variables }));
  const error = answer.errors?.[0];
  if (status === 401 || error?.extensions?.code === "AUTHENTICATION_ERROR") {
    throw new HiveError(`Linear refused the key in ${KEY}. Create a new one ${NEW_KEY}`);
  }
  if (error !== undefined || !answer.data) {
    const reason = (error?.message ?? (status === 200 ? "it gave no answer" : `HTTP ${status}`)).replaceAll(key, "<the key>");
    throw new HiveError(`Linear couldn't ${what}: ${reason}\n${hint}`);
  }
  return answer.data as T;
}

async function send(key: string, body: string): Promise<{ status: number; answer: Answer }> {
  let status: number;
  let text: string;
  try {
    const response = await fetch(API, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: key },
      body,
      signal: AbortSignal.timeout(PATIENCE),
    });
    status = response.status;
    text = await response.text();
  } catch {
    // What went wrong isn't passed on, since fetch can quote the key.
    throw new HiveError("Couldn't reach Linear. Check your connection, and try again.");
  }
  try {
    return { status, answer: (JSON.parse(text) as Answer | null) ?? {} };
  } catch {
    return { status, answer: {} }; // Such as a web page that says Linear is down. The status says enough.
  }
}
