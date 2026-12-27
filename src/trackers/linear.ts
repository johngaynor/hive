// Linear, read, added to, started and closed through its GraphQL API with a personal API
// key. The key is taken from the environment for each request, or else from the
// macOS keychain, unless it is given one to check. It is never put in the environment, and no message ever holds
// it.

import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { HiveError } from "../error.ts";
import { hasLine } from "./tracker.ts";
import type { Issue, IssueName, Mover, PutThere, Todo, Tracker } from "./tracker.ts";

const API = "https://api.linear.app/graphql";
const KEY = "LINEAR_API_KEY";
/** The service name of the key's item in the keychain. */
export const LINEAR_ITEM = "hive-linear";
const NAME = "fragment name on Issue { id identifier title url trashed state { type } }";
const FRAGMENTS = `${NAME}
fragment blockers on IssueRelationConnection { nodes { type issue { ...name } } pageInfo { hasNextPage } }`;
/** What is read of a page of sub-issues. */
const PAGE = `nodes { ...name inverseRelations(first: 20, includeArchived: true) { ...blockers } }
      pageInfo { hasNextPage endCursor }`;
/**
 * Linear leaves out what is archived unless it is asked for, and what is in
 * the trash is archived too. It caps what one question may cost, so fewer
 * relations are read of each sub-issue than of the issue itself, and only the
 * first page of sub-issues.
 */
const QUERY = `query ($id: String!) {
  issue(id: $id) {
    ...name
    description
    team { id }
    labels(first: 50) { nodes { name parent { name } } }
    inverseRelations(first: 50, includeArchived: true) { ...blockers }
    parent { ...name description inverseRelations(first: 50, includeArchived: true) { ...blockers } }
    children(first: 50, includeArchived: true) {
      ${PAGE}
    }
  }
}
${FRAGMENTS}`;
/** The page of an issue's sub-issues that comes after the one that ended at `after`. */
const NEXT_PAGE = `query ($id: String!, $after: String!) {
  issue(id: $id) {
    children(first: 50, after: $after, includeArchived: true) {
      ${PAGE}
    }
  }
}
${FRAGMENTS}`;
/** The types of the statuses that park an issue: one there waits for the user, whatever blocks it, and a merge doesn't start it. */
const PARKS = ["backlog", "triage"];
/** One page of what an issue is to others, those of the type `blocks` being the ones it blocks: the first page, or the one after the cursor `after`. It is asked apart from the issue, since Linear caps what one question may cost. */
const DEPENDENTS = `query ($id: String!, $after: String) {
  issue(id: $id) {
    relations(first: 50, after: $after, includeArchived: true) {
      nodes { type relatedIssue { ...name team { id } state { name type } } }
      pageInfo { hasNextPage endCursor }
    }
  }
}
${NAME}`;
/** Makes a sub-issue in the status `state`, or in the team's default one when that isn't given. */
const ADD = `mutation ($home: String!, $parent: String!, $state: String, $title: String!, $text: String!, $labels: [String!]!) {
  issueCreate(input: { teamId: $home, parentId: $parent, stateId: $state, title: $title, description: $text, labelIds: $labels }) { issue { id identifier title url trashed state { type } } }
}`;
/** Makes an issue that is part of no other, in the status `state` as ADD does. */
const ADD_ALONE = `mutation ($home: String!, $state: String, $title: String!, $text: String!, $labels: [String!]!) {
  issueCreate(input: { teamId: $home, stateId: $state, title: $title, description: $text, labelIds: $labels }) { issue { id identifier title url trashed state { type } } }
}`;
/** The labels with the name `name`, in any group, and of any team or the whole workspace. */
const LABELS = `query ($name: String!) {
  issueLabels(first: 250, filter: { name: { eq: $name } }) { nodes { id name parent { name } team { id } } }
}`;
/** The labels with the name `name` as LABELS has them, with whether each is a group of labels. */
const GROUPS = `query ($name: String!) {
  issueLabels(first: 250, filter: { name: { eq: $name } }) { nodes { id name isGroup parent { name } team { id } } }
}`;
/** Makes a label, in the group with the id `group` when that is given, and of the team with the id `team`, or of the whole workspace when that isn't given. */
const MAKE_LABEL = `mutation ($name: String!, $team: String, $group: String, $isGroup: Boolean) {
  issueLabelCreate(input: { name: $name, teamId: $team, parentId: $group, isGroup: $isGroup }) { success issueLabel { id } }
}`;
/** Gives the label with the id `id` the name `name`, and leaves its group and team as they are. */
const RENAME_LABEL = `mutation ($id: String!, $name: String!) {
  issueLabelUpdate(id: $id, input: { name: $name }) { success }
}`;
/** A relation goes from the issue that blocks to the one it blocks. */
const BLOCK = `mutation ($issue: String!, $blocker: String!) {
  issueRelationCreate(input: { issueId: $blocker, relatedIssueId: $issue, type: blocks }) { success }
}`;
/** A team can have more than one status of a type, such as for done, or for work in hand. */
const STATES = `query ($team: String!, $type: String!) {
  team(id: $team) { states(first: 50, filter: { type: { eq: $type } }) { nodes { id name position } } }
}`;
const MOVE = `mutation ($issue: String!, $state: String!) {
  issueUpdate(id: $issue, input: { stateId: $state }) { success }
}`;
/** How long Linear gets to answer, in milliseconds, and the keychain too, which may ask the human first. */
const PATIENCE = 30_000;

// Each of these ends a message, and is given where the key was found.
const newKey = (place: string) => `in Linear's settings, under Security & access, and put it in ${place}.`;
const canSee = (place: string) => `Check the link or the name, and that the account the key in ${place} belongs to can see the issue.`;
const canChange = (place: string) => `Check that the key in ${place} may write, and that the account it belongs to can change the team's issues.`;

export const linear: Tracker = {
  example: "https://linear.app/acme/issue/LAB-123/export-orders",
  keys: [KEY],
  place: "team",
  readsLabels: true,
  read(link) {
    const at = partsOf(link);
    return at && readIssue(at.id, at.workspace);
  },
  readNamed(name, isIssue = false) {
    if (!/^[a-z]\w*-\d+$/i.test(name)) return null;
    return readIssue(name.toUpperCase()).catch((error) => {
      // Not all that looks like a name is one, such as UTF-8.
      throw error instanceof HiveError && !isIssue ? new HiveError(`${error.message}\nIf ${name} isn't an issue but what you want done, say it in a few more words.`) : error;
    });
  },
  /** It is made in the team's to do, so that the board shows it as about to start, with those of `labels` that the team has, as addIssue gives them. */
  async addSubIssue({ id, home }, title, text, labels) {
    const what = `make the sub-issue ${title}`;
    const state = (await firstState(home, "unstarted", what))?.id;
    const { issueCreate } = await ask<{ issueCreate: { issue: Name } }>(what, canChange, ADD, { home, parent: id, state, title, text, labels: await allLabelsOf(home, labels) });
    return nameOf(issueCreate.issue);
  },
  /** A team's key, such as LAB. */
  isPlace(name) {
    return /^[A-Z][A-Z\d]*$/.test(name);
  },
  /** It is made in the team's to do, as a sub-issue is, with those of `labels` that there are, so that the watch can start it from there too. */
  async addIssue(place, title, text, label, labels) {
    const team = await teamOf(place);
    if (team === null) throw new HiveError(`Linear has no team with the key ${place}, or the account that hive's key belongs to can't see it.`);
    const what = `make the issue ${title}`;
    const state = (await firstState(team.id, "unstarted", what))?.id;
    const own = await labelsOf(team.id, label);
    const others = await allLabelsOf(team.id, labels);
    const { issueCreate } = await ask<{ issueCreate: { issue: Name } }>(what, canChange, ADD_ALONE, { home: team.id, state, title, text, labels: [...own, ...others] });
    return { issue: nameOf(issueCreate.issue), labelled: own.length > 0 };
  },
  /** A label that the team or the whole workspace has will do. Its group is the team's when both have one, and the label is the workspace's only when its group is, as Linear has a group's labels share its owner. */
  async makeLabel(place, label) {
    const team = await teamOf(place);
    if (team === null) throw new HiveError(`Linear has no team with the key ${place}, or the account that hive's key belongs to can't see it.`);
    if ((await labelsOf(team.id, label)).length > 0) return "there";
    const slash = label.indexOf("/");
    const name = label.slice(slash + 1);
    if (slash === -1) {
      await makeOne(`make the label ${label} in the team ${place}`, { name, team: team.id });
      return "made";
    }
    const groupName = label.slice(0, slash);
    const groups = (await labelsNamed(team.id, groupName, `look for the label group ${groupName}`, GROUPS)).filter((one) => one.isGroup === true && one.parent === null);
    const found = groups.find((one) => one.team !== null) ?? groups[0];
    const group = found === undefined ? { id: await makeOne(`make the label group ${groupName} in the team ${place}`, { name: groupName, team: team.id, isGroup: true }), team: team.id } : { id: found.id, team: found.team?.id };
    await makeOne(`make the label ${label} in the team ${place}`, { name, group: group.id, team: group.team });
    return found === undefined ? "made-group" : "made";
  },
  /** The team's own label goes before the whole workspace's, when both have one. Only the name after the group changes, so the label stays in its group. */
  async renameLabel(place, from, to, dryRun = false) {
    const team = await teamOf(place);
    if (team === null) throw new HiveError(`Linear has no team with the key ${place}, or the account that hive's key belongs to can't see it.`);
    const found = (await labelsNamed(team.id, from.slice(from.indexOf("/") + 1), `look for the label ${from}`)).filter((one) => fullName(one) === from);
    const label = found.find((one) => one.team !== null) ?? found[0];
    if (label === undefined) return "none";
    if ((await labelsOf(team.id, to)).length > 0) throw new HiveError(`The Linear team ${place} has the label ${to} already, and the issues with ${from} would have two. Rename or delete one of them in Linear first.`);
    if (dryRun) return "renamed";
    const what = `rename the label ${from} to ${to} in the team ${place}`;
    const { issueLabelUpdate, place: keyPlace } = await ask<{ issueLabelUpdate?: { success: boolean } | null }>(what, canChange, RENAME_LABEL, { id: label.id, name: to.slice(to.indexOf("/") + 1) });
    if (issueLabelUpdate?.success !== true) throw new HiveError(`Linear couldn't ${what}: it gave no reason\n${canChange(keyPlace)}`);
    return "renamed";
  },
  async findOpen(place, line) {
    const { issues } = await ask<{ issues: { nodes: Found[] } }>(`look for the open issue that says "${line}"`, canSeeTeam, WITH_LINE, { team: place, line });
    const found = issues.nodes.filter((issue) => !isClosed(issue) && hasLine(issue.description ?? "", line));
    const [newest] = found.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    return newest === undefined ? null : nameOf(newest);
  },
  async addComment({ id, name, title, link }, text) {
    const what = `add a comment to ${name} ${title}, ${link}`;
    const { commentCreate, place } = await ask<{ commentCreate: { success: boolean } }>(what, canChange, COMMENT, { issue: id, text });
    if (!commentCreate.success) throw new HiveError(`Linear couldn't ${what}: it gave no reason\n${canChange(place)}`);
  },
  async block(issue, blocker) {
    await ask(`mark ${issue.name} as blocked by ${blocker.name}`, canChange, BLOCK, { issue: issue.id, blocker: blocker.id });
  },
  async close(issue) {
    await moveTo(issue, `close ${issue.name}`, "completed", "counts as completed");
  },
  /** Both In Progress and In Review are of the type started, so this is the team's first of them, as the team has them in order, other than Needs Human. */
  start(issue) {
    return moveTo(issue, `move ${issue.name} to In Progress`, "started", "is for work in hand");
  },
  /** The status is the team's started one called Needs Human, whatever its case, which the team makes itself. */
  async ask({ id, name, title, link, home }, text) {
    const what = `add the question to ${name} ${title} as a comment, ${link}`;
    const { commentCreate, place } = await ask<{ commentCreate?: { success: boolean; comment?: { id: string } | null } | null }>(what, canChange, COMMENT, { issue: id, text });
    const comment = commentCreate?.success === true ? commentCreate.comment?.id : undefined;
    if (comment === undefined) throw new HiveError(`Linear couldn't ${what}: it gave no reason\n${canChange(place)}`);
    try {
      const move = `move ${name} to Needs Human`;
      const needs = (await statesOf(home, "started", move)).find(isNeedsHuman);
      if (needs === undefined) return { comment, missing: true };
      await moveOnly(id, move, needs.id);
      return { comment, missing: false };
    } catch (error) {
      return { comment, missing: false, unmoved: error };
    }
  },
  async settle(issue, comment) {
    const settled: { unresolved?: unknown; unmoved?: unknown } = {};
    try {
      const what = `resolve the thread of the question on ${issue.name}`;
      const { commentResolve, place } = await ask<{ commentResolve?: { success: boolean } | null }>(what, canChange, RESOLVE, { id: comment });
      if (commentResolve?.success !== true) throw new HiveError(`Linear couldn't ${what}: it gave no reason\n${canChange(place)}`);
    } catch (error) {
      settled.unresolved = error;
    }
    try {
      await moveTo(issue, `move ${issue.name} to In Progress`, "started", "is for work in hand");
    } catch (error) {
      settled.unmoved = error;
    }
    return settled;
  },
  /** The owner of the key is Linear's viewer. A reply whose user is gone, such as one of an integration, has none. */
  async replyTo(comment) {
    type Reply = { body: string; createdAt: string; user: { id: string } | null };
    const { viewer, comment: question } = await ask<{ viewer: { id: string }; comment: { children: { nodes: Reply[] } } | null }>("read the replies to the card's question", canSeeThread, REPLIES, { id: comment });
    if (question === null) throw new HiveError(`Linear couldn't read the replies to the card's question: it has no such comment any more.`);
    const own = question.children.nodes.filter(({ user }) => user?.id === viewer.id);
    const [first] = own.sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
    return first?.body ?? null;
  },
  async dependents({ id, name }) {
    const found: Dependents["nodes"] = [];
    let after: string | undefined; // The first page has no cursor.
    do {
      const { issue } = await ask<{ issue: { relations: Dependents } }>(`give what ${name} blocks`, canSee, DEPENDENTS, { id, after });
      found.push(...issue.relations.nodes);
      after = issue.relations.pageInfo.hasNextPage ? issue.relations.pageInfo.endCursor : undefined;
    } while (after !== undefined);
    return found
      .filter(({ type }) => type === "blocks")
      .map(({ relatedIssue }) => ({ ...nameOf(relatedIssue), home: relatedIssue.team.id, parked: PARKS.includes(relatedIssue.state.type) ? relatedIssue.state.name : null }));
  },
  async todo(team) {
    const found: Todo[] = [];
    let after: string | undefined; // The first page has no cursor.
    do {
      const { issues } = await ask<{ issues: { nodes: ToDoAnswer[]; pageInfo: { hasNextPage: boolean; endCursor: string } } }>(`list the issues in Todo of the team ${team}`, canSeeTeam, TODO, { team, after });
      found.push(...issues.nodes.map((issue) => ({
        ...nameOf({ ...issue, trashed: null, state: { type: "unstarted" } }),
        blocked: isBlocked(issue),
        canceled: canceledOf(issue).map(({ identifier }) => identifier),
        subIssues: issue.children.nodes.some(({ trashed }) => !trashed),
        parent: issue.parent && { name: issue.parent.identifier, blocked: isBlocked(issue.parent), canceled: canceledOf(issue.parent).map(({ identifier }) => identifier) },
        updatedAt: issue.updatedAt,
        labels: issue.labels.nodes.map(fullName),
      })));
      after = issues.pageInfo.hasNextPage ? issues.pageInfo.endCursor : undefined;
    } while (after !== undefined);
    return found;
  },
  /** The query asks for no others, but what is archived by mistake is out of sight, so each is checked here too. With `archiveDone`, when an issue was completed isn't compared with this computer's clock, which can be behind Linear's. */
  async toArchive(team, archiveDone) {
    const { issues } = await ask<{ issues: { nodes: ClosedAnswer[] } }>(`list the closed issues of the team ${team}`, canSeeTeam, closedQuery(archiveDone), { team });
    const isLongAgo = (at: string | null) => at !== null && Date.now() - Date.parse(at) > DAY;
    return issues.nodes
      .filter(({ state, team: own, completedAt, canceledAt, children }) => {
        const isDoneDue = archiveDone ? completedAt !== null : isLongAgo(completedAt);
        const isDue = state.type === "completed" ? isDoneDue : ["canceled", "duplicate"].includes(state.type) && isLongAgo(canceledAt);
        return own.key === team && isDue && children.nodes.length === 0;
      })
      .map(({ id, identifier, title, url }) => ({ id, name: identifier, title, link: url }));
  },
  async archive({ id, name }) {
    const what = `archive ${name}`;
    const { issueArchive, place } = await ask<{ issueArchive?: { success: boolean } | null }>(what, canChange, ARCHIVE, { id });
    if (issueArchive?.success !== true) throw new HiveError(`Linear couldn't ${what}: it gave no reason\n${canChange(place)}`);
  },
  async statusTypes(links) {
    // Another workspace can have an issue of the same name, so each goes by both.
    const keyOf = ({ workspace, id }: { workspace: string; id: string }) => `${workspace}/${id}`.toLowerCase();
    const wanted = links.flatMap((link) => {
      const at = partsOf(new URL(link));
      return at === null ? [] : [{ link, key: keyOf(at), team: at.id.split("-")[0]!.toUpperCase(), number: Number(at.id.split("-")[1]) }];
    });
    const types = new Map<string, string>();
    if (wanted.length === 0) return types;
    const teams = [...new Set(wanted.map(({ team }) => team))];
    const filter = { or: teams.map((key) => ({ team: { key: { eq: key } }, number: { in: wanted.filter(({ team }) => team === key).map(({ number }) => number) } })) };
    const found = new Map<string, string>();
    let after: string | undefined; // The first page has no cursor.
    do {
      const { issues } = await ask<{ issues: { nodes: Pick<Name, "url" | "state">[]; pageInfo: { hasNextPage: boolean; endCursor: string } } }>("give the statuses of the cards' issues", canSeeIssues, STATUSES, { filter, after });
      for (const { url, state } of issues.nodes) found.set(keyOf(partsOf(new URL(url))!), state.type);
      after = issues.pageInfo.hasNextPage ? issues.pageInfo.endCursor : undefined;
    } while (after !== undefined);
    for (const { link, key } of wanted) if (found.has(key)) types.set(link, found.get(key)!);
    return types;
  },
  whoMovedToTodo(link) {
    const at = partsOf(link);
    return at && moverOf(at.id);
  },
  goesBy: "status",
  whoPutThere(link) {
    const at = partsOf(link);
    return at && putterOf(at.id);
  },
};

/** The types of the statuses that a watch starts an issue in: those to do, as Todo is, and those for work in hand, which a merge starts too. */
const STARTS_IN = ["unstarted", "started"];

/**
 * Who made the newest move of the issue `id`, as whoMovedToTodo gives it. What
 * the issue was moved from doesn't count, since Linear can make one entry of two
 * quick moves. Who made the issue doesn't count either.
 */
async function moverOf(id: string): Promise<Mover> {
  const read = await historyOf(id, `say who moved ${id} to Todo`, ["unstarted"]);
  if (read === null) return null;
  const [newest] = read.moves;
  return newest?.toState?.type !== "unstarted" ? "unnamed" : whoIs(newest.actor, read.owner);
}

/**
 * Who put the issue `id` in its status, as whoPutThere gives it. An issue made in
 * that status has no move in its history, so whoever made it counts then. When
 * that was the owner, it is who changed the text since, if anyone else did, then
 * who put it under the issue that it is part of since, and then who changed the
 * text of that one since, or made that one since. The newest move's own entry counts for that too, since
 * Linear can put several changes in one. An issue that was made under its parent
 * may have no entry for that, and then whoever made it counts.
 */
async function putterOf(id: string): Promise<PutThere | null> {
  const read = await historyOf(id, `say who moved ${id} to its status and who changed its text since`, STARTS_IN);
  if (read === null) return null;
  const { owner, entries, parent } = read;
  const partOf = parent?.id ?? null;
  const status = read.state.name ?? "its status";
  const [newest] = read.moves;
  const by = newest === undefined ? whoIs(read.creator, owner) : newest.toState?.type !== read.state.type ? "unnamed" : whoIs(newest.actor, owner);
  if (by !== "owner") return { by, status, partOf };
  const start = Date.parse(newest?.createdAt ?? read.createdAt);
  const isSince = ({ updatedAt }: Pick<Entry, "updatedAt">) => !(Date.parse(updatedAt) < start); // One whose time can't be read counts, so that no change is missed.
  const since = newest === undefined ? entries : entries.filter(isSince);
  const changer = strangerIn(since.flatMap((entry) => changersOf(entry, owner)));
  if (changer !== undefined) return { by: changer, status, changed: true, partOf };
  if (parent === null) return { by, status, partOf };

  const putter = strangerIn(since.filter(({ toParent }) => toParent?.id === parent.id).map(({ actor }) => whoIs(actor, owner)));
  if (putter !== undefined) return { by: putter, status, parent: parent.identifier };
  const ofParent = await historyOf(parent.id, `say who changed ${parent.identifier}, which ${id} is part of, since ${id} was moved to its status or made there`, null);
  const parentChanger = strangerIn(ofParent.entries.filter(isSince).flatMap((entry) => changersOf(entry, owner)));
  if (parentChanger !== undefined) return { by: parentChanger, status, changed: true, parent: parent.identifier };
  const writer = isSince({ updatedAt: ofParent.createdAt }) ? whoIs(ofParent.creator, owner) : "owner"; // What it said when it was made is in no entry.
  return writer === "owner" ? { by, status, partOf } : { by: writer, status, wrote: true, parent: parent.identifier };
}

/** Which of `users` isn't the owner: someone else, if any of them is, or else one that Linear doesn't name, or undefined when all are the owner. */
function strangerIn(users: Exclude<Mover, null>[]): "other" | "unnamed" | undefined {
  return (["other", "unnamed"] as const).find((one) => users.includes(one));
}

/** Who changed the issue's title or description in the entry `entry` of its history, each as whoIs says it with `owner`, or none when it changed neither. */
function changersOf({ actor, toTitle, updatedDescription, descriptionUpdatedBy }: Entry, owner: string): Exclude<Mover, null>[] {
  const users: ({ id: string } | null)[] = [];
  if (typeof toTitle === "string") users.push(actor);
  if (updatedDescription) {
    const writers = [...(descriptionUpdatedBy ?? []), ...(actor ? [actor] : [])];
    users.push(...(writers.length === 0 ? [null] : writers));
  }
  return users.map((user) => whoIs(user, owner));
}

/** Whether `user` is the owner of hive's key, whose id is `owner`, someone else, or no one that Linear names, as when an integration did it. */
function whoIs(user: { id: string } | null | undefined, owner: string): Exclude<Mover, null> {
  return !user ? "unnamed" : user.id === owner ? "owner" : "other";
}

/** An entry of an issue's history, which can hold several changes of it. `updatedAt` is when the last of them came, as far as Linear says. */
type Entry = {
  createdAt: string;
  updatedAt: string;
  actor: { id: string } | null;
  toState: { type: string } | null;
  toTitle: string | null;
  updatedDescription: boolean | null;
  descriptionUpdatedBy: { id: string }[] | null;
  toParent: { id: string } | null;
};

/** What HISTORY gives of an issue beside its history. */
interface OfIssue {
  state: { name?: string; type: string };
  creator?: { id: string } | null;
  createdAt: string;
  parent: { id: string; identifier: string } | null;
}
interface History extends OfIssue {
  owner: string;
  entries: Entry[];
  moves: Entry[];
}

/**
 * The history of the issue `id`, with all its entries and those that are moves,
 * each the newest first, its status, who made it and when, the issue that it is
 * part of and who owns hive's key, or null when its status isn't of one of
 * `types`. With null for `types`, any status will do. `what` is what it is read
 * for, for a message.
 */
async function historyOf(id: string, what: string, types: null): Promise<History>;
async function historyOf(id: string, what: string, types: string[]): Promise<History | null>;
async function historyOf(id: string, what: string, types: string[] | null): Promise<History | null> {
  type Page = { viewer: { id: string }; issue: OfIssue & { history: { nodes: Entry[]; pageInfo: { hasNextPage: boolean; endCursor: string } } } };
  const entries: Entry[] = [];
  let found: Page;
  let after: string | undefined; // The first page has no cursor.
  do {
    found = await ask<Page>(what, canSee, HISTORY, { id, after });
    if (types !== null && !types.includes(found.issue.state.type)) return null;
    entries.push(...found.issue.history.nodes);
    after = found.issue.history.pageInfo.hasNextPage ? found.issue.history.pageInfo.endCursor : undefined;
  } while (after !== undefined);
  entries.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  const { state, creator, createdAt, parent } = found.issue;
  return { owner: found.viewer.id, state, creator, createdAt, parent, entries, moves: entries.filter(({ toState }) => toState) };
}

/** Who hive's key belongs to, who made the issue `id` and when, the issue that it is part of, and one page of what was changed in it: the first page, or the one after the cursor `after`. A change of its status has the new one as `toState`, one of its title the new one as `toTitle`, and one of its description says so in `updatedDescription`, with who made it in `descriptionUpdatedBy`, which can be null. One that put it under another issue has that one as `toParent`. One that no user made has no `actor`, as an issue that an integration made has no `creator`. */
const HISTORY = `query ($id: String!, $after: String) {
  viewer { id }
  issue(id: $id) {
    state { name type }
    creator { id }
    createdAt
    parent { id identifier }
    history(first: 50, after: $after) {
      nodes { createdAt updatedAt actor { id } toState { type } toTitle updatedDescription descriptionUpdatedBy { id } toParent { id } }
      pageInfo { hasNextPage endCursor }
    }
  }
}`;

/** The workspace and the name of the issue that `link` leads to, or null when it isn't a link to one of Linear's. */
function partsOf({ hostname, pathname }: URL): { workspace: string; id: string } | null {
  const [, workspace, id] = /^\/([^/]+)\/issue\/(\w+-\d+)(?:\/[^/]*)?\/?$/.exec(pathname) ?? [];
  return hostname !== "linear.app" || workspace === undefined || id === undefined ? null : { workspace, id };
}

/** One page of the statuses of the issues that `filter` finds: the first page, or the one after the cursor `after`. Linear archives an issue some time after it was cancelled, and leaves out the archived unless asked. */
const STATUSES = `query ($filter: IssueFilter!, $after: String) {
  issues(first: 250, after: $after, includeArchived: true, filter: $filter) {
    nodes { url state { type } }
    pageInfo { hasNextPage endCursor }
  }
}`;
const canSeeIssues = (place: string) => `Check that the account the key in ${place} belongs to can see the cards' issues.`;

/** What other issues are to one, as the list of a team's issues in Todo reads it. The archived count too, since Linear archives an issue some time after it was cancelled. */
const RELATIONS = "inverseRelations(first: 20, includeArchived: true) { nodes { type issue { identifier trashed state { type } } } pageInfo { hasNextPage } }";
/** One page of a team's issues in Todo: the first page, or the one after the cursor `after`. The pages are small, since Linear caps what one question may cost. The sub-issues are the archived ones too, as the watch archives those that are closed. A few are read of each issue, since some can be in the trash. */
const TODO = `query ($team: String!, $after: String) {
  issues(first: 25, after: $after, filter: { team: { key: { eq: $team } }, state: { type: { eq: "unstarted" } } }) {
    nodes { id identifier title url updatedAt children(first: 5, includeArchived: true) { nodes { trashed } } labels(first: 20) { nodes { name parent { name } } } ${RELATIONS} parent { identifier ${RELATIONS} } }
    pageInfo { hasNextPage endCursor }
  }
}`;

/** What the relations of an issue in Todo are, as Linear gives them. */
interface ToDoRelations {
  inverseRelations: List<{ type: string; issue: Pick<Name, "identifier" | "trashed" | "state"> }>;
}
/** An issue in Todo, as Linear gives it. */
interface ToDoAnswer extends ToDoRelations {
  id: string;
  identifier: string;
  title: string;
  url: string;
  updatedAt: string;
  children: { nodes: { trashed: boolean | null }[] };
  labels: { nodes: Label[] };
  parent: (ToDoRelations & { identifier: string }) | null;
}

/** Whether an open issue blocks this one, as far as its first relations say. When there are more of them, it isn't, so that reading it in full says why it doesn't start. */
function isBlocked({ inverseRelations: { nodes } }: ToDoRelations): boolean {
  return nodes.some(({ type, issue }) => type === "blocks" && !isClosed(issue));
}

const DAY = 24 * 60 * 60_000;
/**
 * Asks for a page of a team's issues that were completed, cancelled or marked as
 * a duplicate more than a day ago, and with `archiveDone` also those completed
 * since, each with an open sub-issue if it has one. A cancelled one always waits,
 * so that a card that was stopped from Linear can still be moved back to Todo. A
 * duplicate waits as long, and Linear gives its time in `canceledAt` too. Linear
 * leaves out the archived unless asked, and takes `-P1D` as a day before now. The
 * types that aren't open are named, so that one that hive doesn't know counts as
 * open.
 */
const closedQuery = (archiveDone: boolean) => `query ($team: String!) {
  issues(first: 250, filter: { team: { key: { eq: $team } }, or: [
    { state: { type: { eq: "completed" } }${archiveDone ? "" : ', completedAt: { lt: "-P1D" }'} }
    { state: { type: { in: ["canceled", "duplicate"] } }, canceledAt: { lt: "-P1D" } }
  ] }) {
    nodes {
      id identifier title url completedAt canceledAt state { type } team { key }
      children(first: 1, filter: { state: { type: { nin: ["completed", "canceled", "duplicate"] } } }) { nodes { id } }
    }
  }
}`;
/** Linear puts an issue in the trash only when it is asked for that too, which this never does. */
const ARCHIVE = `mutation ($id: String!) {
  issueArchive(id: $id) { success }
}`;

/** A closed issue, as Linear gives it, with the first of its open sub-issues. */
interface ClosedAnswer extends Pick<Name, "id" | "identifier" | "title" | "url" | "state"> {
  completedAt: string | null;
  canceledAt: string | null;
  team: { key: string };
  children: { nodes: { id: string }[] };
}

/** The filter for a team's issues that are open. Linear leaves out the archived, and the trashed, unless asked. */
const IN_HAND = 'team: { key: { eq: $team } }, state: { type: { in: ["triage", "backlog", "unstarted", "started"] } }';
/** A team's open issues with `line` in their description, the newest first. One page is enough, since few have it. */
const WITH_LINE = `query ($team: String!, $line: String!) {
  issues(first: 50, orderBy: createdAt, filter: { ${IN_HAND}, description: { contains: $line } }) {
    nodes { id identifier title url trashed state { type } description createdAt }
  }
}`;
const COMMENT = `mutation ($issue: String!, $text: String!) {
  commentCreate(input: { issueId: $issue, body: $text }) { success comment { id } }
}`;
const RESOLVE = `mutation ($id: String!) {
  commentResolve(id: $id) { success }
}`;
/** Who hive's key belongs to, and the replies in the thread of the comment `id`. One page is enough, since a question gets few. */
const REPLIES = `query ($id: String!) {
  viewer { id }
  comment(id: $id) { children(first: 250) { nodes { body createdAt user { id } } } }
}`;
const canSeeThread = (place: string) => `Check that the account the key in ${place} belongs to can see the card's issue.`;
/** One page of a team's open issues, the newest first: the first page, or the one after the cursor `after`. The pages are small, since Linear caps what one question may cost, and each issue comes with up to 50 sub-issues. Those are the archived ones too, as the watch archives those that are closed. */
const OPEN = `query ($team: String!, $after: String) {
  issues(first: 25, after: $after, orderBy: createdAt, filter: { ${IN_HAND} }) {
    nodes { id identifier title url createdAt state { name type position } parent { id } children(first: 50, includeArchived: true) { nodes { trashed state { type } } } labels(first: 20) { nodes { name parent { name } } } inverseRelations(first: 20) { nodes { type issue { id } } } }
    pageInfo { hasNextPage endCursor }
  }
}`;
const TEAM = `query ($key: String!) {
  teams(first: 1, filter: { key: { eq: $key } }) { nodes { id key name } }
}`;
const canSeeTeam = (place: string) => `Check the team's key, and that the account the key in ${place} belongs to can see the team.`;

/** An issue of a team that is open, as the panel lists it. */
export interface OpenIssue {
  id: string;
  identifier: string;
  title: string;
  url: string;
  createdAt: string;
  state: { name: string; type: string; position: number };
  parent: { id: string } | null;
  /** Its labels, each as `Group/name` when it is in a group. Only the first 20 are read. */
  labels: string[];
  /** The issues that block it, in Linear's order, also those that are closed or in another team. Only the first of its relations are read, so a later one can be missing. */
  blockers: { id: string }[];
  /** Its sub-issues, also those that are closed, archived or trashed, each with the type of its status. Only the first 50 are read. */
  subIssues: { type: string; trashed: boolean }[];
}

/** The same as Linear gives it, with its sub-issues and what other issues are to it. */
type OpenAnswer = Omit<OpenIssue, "blockers" | "labels" | "subIssues"> & { labels: { nodes: Label[] }; children: { nodes: Pick<Name, "trashed" | "state">[] }; inverseRelations: { nodes: { type: string; issue: { id: string } }[] } };

/** The open issues of the team with the key `team`, the newest first by when they were created. It reads every page, and fails when any of them can't be read. */
export async function openIssues(team: string): Promise<OpenIssue[]> {
  const found: OpenIssue[] = [];
  let after: string | undefined; // The first page has no cursor.
  do {
    const { issues } = await ask<{ issues: { nodes: OpenAnswer[]; pageInfo: { hasNextPage: boolean; endCursor: string } } }>(`list the open issues of the team ${team}`, canSeeTeam, OPEN, { team, after });
    found.push(...issues.nodes.map(({ inverseRelations, labels, children, ...issue }) => ({
      ...issue,
      labels: labels.nodes.map(fullName),
      blockers: inverseRelations.nodes.filter(({ type }) => type === "blocks").map(({ issue: { id } }) => ({ id })),
      subIssues: children.nodes.map(({ trashed, state: { type } }) => ({ type, trashed: trashed === true })),
    })));
    after = issues.pageInfo.hasNextPage ? issues.pageInfo.endCursor : undefined;
  } while (after !== undefined);
  return found.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
}

/** The team with the key `key`, or null when Linear has none. */
export async function teamOf(key: string): Promise<{ id: string; key: string; name: string } | null> {
  const { teams } = await ask<{ teams: { nodes: { id: string; key: string; name: string }[] } }>(`look for the team ${key}`, canSeeTeam, TEAM, { key });
  return teams.nodes[0] ?? null;
}

/** Has Linear say whose the key `given` is, whatever key hive has itself. It throws a HiveError that says why when the key is no good or that can't be told, with `place` as where the key is. */
export async function checkKey(given: string, place: string): Promise<void> {
  const key = given.trim();
  if (key === "") throw new HiveError(`There is no key in ${place}. Create one ${newKey(place)}`);
  await ask("say whose key this is", () => "Try again in a while.", "query { viewer { id } }", {}, { key, place });
}

/** A label as LABELS gives it, or GROUPS with isGroup. */
type FoundLabel = Label & { id: string; isGroup?: boolean; team: { id: string } | null };

/** The labels with the name `name`, as `query` finds them, that an issue of the team with the id `team` can have: the team's own and the whole workspace's. `what` says what they are looked for, for when that fails. */
async function labelsNamed(team: string, name: string, what: string, query = LABELS): Promise<FoundLabel[]> {
  const { issueLabels } = await ask<{ issueLabels: { nodes: FoundLabel[] } }>(what, canSeeTeam, query, { name });
  return issueLabels.nodes.filter((one) => one.team === null || one.team.id === team);
}

/** The id of the label `label`, written as an issue's `labels` are, that an issue of the team with the id `team` can have, or none when there is no such label. It is the team's own or the whole workspace's. */
async function labelsOf(team: string, label: string): Promise<string[]> {
  const name = label.slice(label.indexOf("/") + 1); // Without its group, if it has one.
  const found = (await labelsNamed(team, name, `look for the label ${label}`)).find((one) => fullName(one) === label);
  return found === undefined ? [] : [found.id];
}

/** The ids of those of `labels` that labelsOf finds, in order. */
async function allLabelsOf(team: string, labels: string[]): Promise<string[]> {
  const found: string[] = [];
  for (const label of labels) found.push(...(await labelsOf(team, label)));
  return found;
}

/** Makes a label with `variables` as MAKE_LABEL takes them, and gives back its id. `what` says what is made, for when that fails. */
async function makeOne(what: string, variables: { name: string; team?: string; group?: string; isGroup?: boolean }): Promise<string> {
  const { issueLabelCreate, place } = await ask<{ issueLabelCreate?: { success: boolean; issueLabel?: { id: string } | null } | null }>(what, canChange, MAKE_LABEL, variables);
  const id = issueLabelCreate?.success === true ? issueLabelCreate.issueLabel?.id : undefined;
  if (id === undefined) throw new HiveError(`Linear couldn't ${what}: it gave no reason\n${canChange(place)}`);
  return id;
}

/** Whether a status is the one that says an issue waits for the human, which hive goes to only when it asks. */
function isNeedsHuman({ name }: { name: string }): boolean {
  return name.trim().toLowerCase() === "needs human";
}

/** The statuses of the type `type` of the team with the id `home`, as the team has them in order. `what` is what they are read for, for a message. */
async function statesOf(home: string, type: string, what: string): Promise<{ id: string; name: string; position: number }[]> {
  const { team } = await ask<{ team: { states: { nodes: { id: string; name: string; position: number }[] } } }>(what, canChange, STATES, { team: home, type });
  return team.states.nodes.sort((a, b) => a.position - b.position);
}

/** The first status of the type `type` of the team with the id `home`, as the team has them in order, since those after it can mean more, such as that it is released. Needs Human is never the one, since an issue goes there only when its card asks. It is undefined when the team has none. `what` is as in statesOf. */
async function firstState(home: string, type: string, what: string): Promise<{ id: string; name: string } | undefined> {
  return (await statesOf(home, type, what)).find((state) => type !== "started" || !isNeedsHuman(state));
}

/** Moves `issue` to the team's first status of the type `type`. Gives back its name. */
async function moveTo({ id, home }: IssueName & { home: string }, what: string, type: string, kind: string): Promise<string> {
  const first = await firstState(home, type, what);
  if (first === undefined) throw new HiveError(`Linear couldn't ${what}: its team has no status that ${kind}.`);
  await moveOnly(id, what, first.id);
  return first.name;
}

/** Moves the issue with the id `issue` to the status with the id `state`. */
async function moveOnly(issue: string, what: string, state: string): Promise<void> {
  const { issueUpdate, place } = await ask<{ issueUpdate?: { success: boolean } | null }>(what, canChange, MOVE, { issue, state });
  if (issueUpdate?.success !== true) throw new HiveError(`Linear couldn't ${what}: it gave no reason\n${canChange(place)}`);
}

/** The parts of an issue that are read. */
interface Name {
  id: string;
  identifier: string;
  title: string;
  url: string;
  trashed: boolean | null;
  state: { type: string };
}
/** An issue that was looked for by a line of its description. */
interface Found extends Name {
  description: string | null;
  createdAt: string;
}
interface Blocked extends Name {
  /** What other issues are to this one. One of the type `blocks` is its blocker. */
  inverseRelations: List<{ type: string; issue: Name }>;
}
interface Whole extends Blocked {
  description: string | null;
  team: { id: string };
  labels: { nodes: Label[] };
  parent: (Blocked & { description: string | null }) | null;
  children: Page;
}
interface Label {
  name: string;
  /** The group that it is in. */
  parent: { name: string } | null;
}
interface List<T> {
  nodes: T[];
  pageInfo: { hasNextPage: boolean };
}
/** One page of an issue's sub-issues, and where the next one goes on from. */
interface Page extends List<Blocked> {
  pageInfo: { hasNextPage: boolean; endCursor: string };
}

/** One page of what an issue is to others, and where the next one goes on from. */
interface Dependents extends List<{ type: string; relatedIssue: Name & { team: { id: string }; state: { name: string; type: string } } }> {
  pageInfo: { hasNextPage: boolean; endCursor: string };
}

/** The parts of Linear's answer that are read. Any of them can be missing. */
interface Answer {
  data?: object | null;
  errors?: { message?: string; extensions?: { code?: string } }[];
}

/** Reads the issue `id`, which a link to it says is in `workspace`. With no link, it is in the key's own. */
async function readIssue(id: string, workspace?: string): Promise<Issue> {
  const { issue, place } = await ask<{ issue: Whole }>(`give ${id}`, canSee, QUERY, { id });
  // Another workspace can have an issue of the same name, and a key reads only its own workspace.
  const found = new URL(issue.url).pathname.split("/")[1]!;
  if (workspace !== undefined && found.toLowerCase() !== workspace.toLowerCase()) {
    throw new HiveError(`The key in ${place} is for the workspace ${found}, and the link is to ${workspace}. Use a key made in ${workspace}.`);
  }
  const { parent } = issue;
  const children = await allChildren(id, issue.children);
  return {
    ...nameOf(issue),
    home: issue.team.id,
    canAdd: true, // A key reads only its own workspace, and Linear says whether it may write when it is asked to.
    closed: isClosed(issue),
    unstarted: ["triage", "backlog", "unstarted"].includes(issue.state.type),
    description: issue.description ?? "",
    labels: issue.labels.nodes.map(fullName),
    blockers: blockersOf(issue),
    canceled: canceledOf(issue).map(nameOf),
    parent: parent && { ...nameOf(parent), description: parent.description ?? "", blockers: blockersOf(parent), canceled: canceledOf(parent).map(nameOf) },
    subIssues: children
      .filter(({ trashed }) => !trashed)
      .map((sub) => ({ ...nameOf(sub), closed: isClosed(sub), blockers: blockersOf(sub) })),
  };
}

/** Every sub-issue of the issue `id`: those on its `first` page, and on each page after that. */
async function allChildren(id: string, first: Page): Promise<Blocked[]> {
  const children = [...first.nodes];
  for (let { pageInfo } = first; pageInfo.hasNextPage; ) {
    const { issue } = await ask<{ issue: { children: Page } }>(`give the sub-issues of ${id}`, canSee, NEXT_PAGE, { id, after: pageInfo.endCursor });
    children.push(...issue.children.nodes);
    pageInfo = issue.children.pageInfo;
  }
  return children;
}

function nameOf({ id, identifier, title, url }: Name): IssueName {
  return { id, name: identifier, title, link: url };
}

/** A label as hive names it, with its group. */
function fullName({ name, parent: group }: Label): string {
  return group === null ? name : `${group.name}/${name}`;
}

/** Whether there is nothing left to do on an issue, as there isn't on one in the trash, whatever its state. */
function isClosed({ state, trashed }: Pick<Name, "state" | "trashed">): boolean {
  return trashed === true || ["completed", "canceled", "duplicate"].includes(state.type);
}

function blockersOf(issue: Blocked): IssueName[] {
  const blockers = allRelations(issue).filter(({ type }) => type === "blocks");
  return blockers.map(({ issue }) => issue).filter((blocker) => !isClosed(blocker)).map(nameOf);
}

/** The blockers of an issue that are cancelled, of those that were read. */
function canceledOf<T extends Pick<Name, "state">>({ inverseRelations: { nodes } }: { inverseRelations: List<{ type: string; issue: T }> }): T[] {
  return nodes.filter(({ type, issue }) => type === "blocks" && issue.state.type === "canceled").map(({ issue }) => issue);
}

/** An issue's relations in full. When there are more than were read, it is refused, since an open blocker may be in the rest. */
function allRelations({ identifier, inverseRelations: { nodes, pageInfo } }: Blocked): Blocked["inverseRelations"]["nodes"] {
  if (pageInfo.hasNextPage) throw new HiveError(`${identifier} has more relations than hive can read. Take those off it that aren't needed, and try again. hive run can also take the card's text in place of the issue.`);
  return nodes;
}

/** The key in the environment, which is empty when that has none. */
function keyInEnvironment(): string {
  return process.env[KEY]?.trim() ?? "";
}

/** Whether the environment has a key, which then goes before the one in the keychain. */
export function hasKeyInEnvironment(): boolean {
  return keyInEnvironment() !== "";
}

/** The key, and the place it was found in, to name in a message. It is empty when there is none. */
async function findKey(): Promise<{ key: string; place: string }> {
  if (hasKeyInEnvironment()) return { key: keyInEnvironment(), place: KEY };
  // Whatever goes wrong, there is no key to be had there, such as with no such item, or on a computer that isn't a Mac.
  const asked = promisify(execFile)("security", ["find-generic-password", "-s", LINEAR_ITEM, "-w"], { timeout: PATIENCE });
  return { key: await asked.then(({ stdout }) => stdout.trim(), () => ""), place: `the keychain item ${LINEAR_ITEM}` };
}

/** Has Linear do what `what` says, and gives back its answer, with the place that the key was found in. When it can't, the error says so, and ends with `hint`. A variable that is undefined isn't sent. `given` is a key to use in place of hive's own. */
async function ask<T extends object>(what: string, hint: (place: string) => string, query: string, variables: Record<string, string | boolean | object | undefined>, given?: { key: string; place: string }): Promise<T & { place: string }> {
  const { key, place } = given ?? (await findKey());
  if (key === "") throw new HiveError(`${KEY} isn't set, and hive found no key in the macOS keychain either, in an item called ${LINEAR_ITEM}. It goes to Linear with one. Create a key ${newKey("either of the two")}`);
  if (!/^[\x21-\x7e]+$/.test(key)) throw new HiveError(`What is in ${place} isn't a key: it has spaces or other characters that no key has. Create a new one ${newKey(place)}`);

  const { status, answer } = await send(key, JSON.stringify({ query, variables }));
  const error = answer.errors?.[0];
  if (status === 401 || error?.extensions?.code === "AUTHENTICATION_ERROR") {
    throw new HiveError(`Linear refused the key in ${place}. Create a new one ${newKey(place)}`);
  }
  if (error !== undefined || !answer.data) {
    const reason = (error?.message ?? (status === 200 ? "it gave no answer" : `HTTP ${status}`)).replaceAll(key, "<the key>");
    throw new HiveError(`Linear couldn't ${what}: ${reason}\n${hint(place)}`);
  }
  return { ...(answer.data as T), place };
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
