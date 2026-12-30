// What hive needs of a place that issues are kept in. Each tracker is a file of
// its own beside this one, and index.ts lists them.

export interface Tracker {
  /** What a link to one of its issues looks like, to show someone whose link doesn't work. */
  example: string;
  /** The environment variables that hold its keys. No agent's session is given them, nor are the tests. */
  keys: string[];
  /** What it calls the place that an issue is in, whose id is the issue's `home`. */
  place: "repo" | "team";
  /** Whether read and readNamed give an issue's labels, which say at which step its card starts. */
  readsLabels: boolean;
  /** Reads the issue that `link` leads to, or gives null when it isn't a link to one of this tracker's. Throws a HiveError that says what to do when the issue can't be read. */
  read(link: URL): Promise<Issue> | null;
  /** Reads the issue that this tracker calls `name`, or gives null when that isn't what it calls one. Throws as read does. Without `isIssue`, `name` can also be a card's own text that only looks like a name, and the error may say what to do then. Where a name is of a repo, it is of the one that `folder` is in, or with none, of the one that hive is run in. */
  readNamed(name: string, isIssue?: boolean, folder?: string): Promise<Issue> | null;
  /** Makes a sub-issue of `parent`. Where the tracker reads labels, as readsLabels says, it gets each of `labels`, such as `Space/hive` and `Repo/hive`, that there is. */
  addSubIssue(parent: Issue, title: string, text: string, labels: string[]): Promise<IssueName>;
  /** Whether `name` can be what a repo calls one of its places, such as the key of a team. It asks no one whether there is such a place. */
  isPlace(name: string): boolean;
  /** Makes an issue that is part of no other in the place that isPlace takes as `place`. It gets the label `label`, such as `Flow/research`, when there is one, and `labelled` says whether there was. Where the tracker reads labels, it also gets each of `labels`, such as `Space/hive` and `Repo/hive`, that there is, which `labelled` says nothing of. */
  addIssue(place: string, title: string, text: string, label: string, labels: string[]): Promise<{ issue: IssueName; labelled: boolean }>;
  /** Finds the newest open issue in such a place that has `line` as a line of its description, or gives null when there is none. Where anyone can open an issue, only one that hive's own account wrote counts. Throws as read does when it can't tell, or when hive may not change the issues there. */
  findOpen(place: string, line: string): Promise<IssueName | null>;
  /** Adds `text` to `issue` as a comment. */
  addComment(issue: IssueName, text: string): Promise<void>;
  /** Marks `issue` as blocked by `blocker`. */
  block(issue: IssueName, blocker: IssueName): Promise<void>;
  /** Closes `issue` as done. */
  close(issue: Issue): Promise<void>;
  /** Moves `issue` to the status for work in hand, and gives back that status's name. A tracker with no such status leaves this out. */
  start?(issue: Issue): Promise<string>;
  /**
   * Posts a card's question on `issue` as a comment, and then moves the issue to
   * the status that says it waits for the human. Gives back the comment's id,
   * whether the team has no such status, and why the move failed, if it did.
   * Throws a HiveError that says why when the comment can't be posted, and moves
   * nothing then. A tracker with no such status leaves this out.
   */
  ask?(issue: Issue, text: string): Promise<{ comment: string; missing: boolean; unmoved?: unknown }>;
  /** Resolves the thread of the question that `ask` posted as `comment`, and moves `issue` back to the status for work in hand, as start does. Gives back why each failed, if it did, and never throws. */
  settle?(issue: Issue, comment: string): Promise<{ unresolved?: unknown; unmoved?: unknown }>;
  /**
   * Reads the thread of the question that `ask` posted as `comment`, and gives
   * back the text of its first reply that the owner of hive's key wrote, or null
   * when there is none. A reply by anyone else never counts, since it becomes an
   * instruction to the agent. Throws a HiveError that says why when the thread
   * can't be read. A tracker that leaves out ask leaves this out too.
   */
  replyTo?(comment: string): Promise<string | null>;
  /** Reads every issue that is to do in such a place that isPlace takes as `place`, as in Todo, for the watch to start those that are free. Throws as read does. A tracker with no such status leaves this out. */
  todo?(place: string): Promise<Todo[]>;
  /**
   * Makes sure that such a place that isPlace takes as `place` has the label
   * `label`, written as an issue's `labels` are, such as `Space/acme`. It makes
   * the label when neither the place nor the whole workspace has it, and its
   * group too when that is missing. Gives back whether the label was there, was
   * made, or was made with its group. Throws a HiveError that says why when the
   * label can't be looked for or made. A tracker that leaves out todo leaves this
   * out too.
   */
  makeLabel?(place: string, label: string): Promise<"there" | "made" | "made-group">;
  /**
   * Renames the label `from` that an issue of such a place that isPlace takes as
   * `place` can have, written as an issue's `labels` are, such as `Space/acme`,
   * to `to`, in the same group, such as `Space/shop`, so that the issues that
   * have it keep it. Gives back "none" when there is no such label, and changes
   * nothing then. With `dryRun`, it looks as it would and changes nothing. Throws
   * a HiveError that says why when the place already has `to`, or the label
   * can't be looked for or renamed. A tracker that leaves out makeLabel leaves
   * this out too.
   */
  renameLabel?(place: string, from: string, to: string, dryRun?: boolean): Promise<"renamed" | "none">;
  /**
   * Lists the issues in such a place that the watch is to archive, which are
   * those that were completed, cancelled or marked as a duplicate more than a day
   * ago, and with `archiveDone` also those completed since. One that still has an
   * open sub-issue is left out, since hive reads the parent of that, and so is
   * one that is archived already. It lists no more than one page, so there can be
   * others. Throws as read does. A tracker that archives nothing leaves this out.
   */
  toArchive?(place: string, archiveDone: boolean): Promise<IssueName[]>;
  /** Archives `issue`, which deletes nothing. Throws as read does when it can't. A tracker that leaves out toArchive leaves this out too. */
  archive?(issue: IssueName): Promise<void>;
  /**
   * Reads the type of the status of each issue that one of `links` leads to, such
   * as `canceled`, all with one query, and gives it back by that link. A link that
   * isn't to one of this tracker's is left out, and so is an issue that the
   * tracker doesn't list. Nothing is sent when no link is left. Throws as read
   * does. A tracker whose issues have no such statuses leaves this out.
   */
  statusTypes?(links: string[]): Promise<Map<string, string>>;
  /**
   * Asks how the closed issue that `link` leads to was closed. Gives null in
   * place of a promise when it isn't a link to one of this tracker's. Throws as
   * read does. A tracker with statusTypes leaves this out, since those say it.
   */
  closedAs?(link: URL): Promise<ClosedAs> | null;
  /**
   * Asks who moved the issue that `link` leads to to its present status, when
   * that is one of those that are to do, as Todo is. Gives null in place of a
   * promise when it isn't a link to one of this tracker's. Throws as read does. A
   * tracker that leaves out statusTypes leaves this out too.
   */
  whoMovedToTodo?(link: URL): Promise<Mover> | null;
  /** What whoPutThere goes by: who put an issue in its status, or, for a tracker with no such statuses, who wrote its text. */
  goesBy: "status" | "text";
  /**
   * Asks who had the issue that `link` leads to come to where a watch starts it,
   * since it starts one by itself only when that was the owner. By its status,
   * that is whoever put it in the present one: whoever made the newest move of
   * it, or whoever made it when it was never moved. When that was the owner and
   * the title or description was changed since, by someone else or by no one that
   * the tracker names, it is whoever changed it, and otherwise whoever put it
   * under the issue that it is part of since, and then whoever changed that one's
   * title or description since, or made that one since. It is null when that isn't a
   * status that a watch starts an issue in, which is one that is to do, as Todo
   * is, or one for work in hand, as In Progress is. By its text, it is whoever
   * wrote it, then whoever was the last to edit it, and then whoever was the last
   * to change its title, and then whoever changed the issue that it is part of
   * since it was made, or wrote that since: the first of them that isn't the
   * owner. Gives null in place of a promise when it isn't a link to one of this
   * tracker's. Throws as read does.
   */
  whoPutThere(link: URL): Promise<PutThere | null> | null;
  /**
   * Reads every issue that `issue` blocks, the closed ones too, for the watch to
   * start once `issue` is closed. Each has `parked`, the name of its status when
   * that parks it, as the backlog and triage do, or else null. Throws as read does.
   */
  dependents(issue: Issue): Promise<(IssueName & Pick<Issue, "home"> & { parked: string | null })[]>;
}

/** How an issue was closed: as done, or with nothing merged, such as when it was canceled or is a duplicate. */
export type ClosedAs = "done" | "dropped";

/** Who moved an issue to Todo: the owner of hive's key, someone else, or someone that the tracker doesn't name. Null when the issue isn't in Todo any more. */
export type Mover = "owner" | "other" | "unnamed" | null;

/**
 * Who put an issue in its present status, as Mover says it, and that status's
 * name, such as Todo. With `changed`, the owner put it there, and `by` is who
 * changed its title or description since. With `parent`, which is the name of the
 * issue that it is part of, such as `LAB-10`, the owner put it there too, and
 * `by` is who changed that one's title or description since, with `changed`, who
 * made that one since, with `wrote`, or else who put it under that one since. Or who wrote an issue's text, was the
 * last to edit it, or was the last to change its title, whichever of the three
 * `did` says. The owner is then the account that hive goes to the tracker with.
 * With `parent` there, such as `#10`, or `acme/plans#10` when that is in another
 * repo, it is who wrote that one or changed its text or title since the issue was
 * made. In either, `partOf` is the id of the issue that it was part of by then,
 * or null, which is the one that was looked at.
 */
export type PutThere = { by: Exclude<Mover, null> } & ({ status: string; changed?: true; partOf: string | null; parent?: undefined } | { status: string; changed?: true; wrote?: true; parent: string } | { did: "wrote" | "edited" | "renamed"; partOf: string | null; parent?: undefined } | { did: "wrote" | "changed"; parent: string });

/** Whether `text` has `line` as a whole line, with any spaces around it. */
export function hasLine(text: string, line: string): boolean {
  return text.split("\n").some((one) => one.trim() === line);
}

/** An issue, as far as another one names it. */
export interface IssueName {
  /** What its tracker's API knows it by. */
  id: string;
  /** What its tracker calls it, such as `#12`. */
  name: string;
  title: string;
  link: string;
}

/** An issue that is to do, as far as a list of them tells. Only what is read in full of it counts, so this only says which may be free. */
export interface Todo extends IssueName {
  /** Whether an open issue blocks it, as far as its first relations say. */
  blocked: boolean;
  /** The names of its blockers that are cancelled, which aren't open, as far as its first relations say. */
  canceled: string[];
  /** Whether it has a sub-issue. */
  subIssues: boolean;
  /** The issue it is a part of, by its name, and what blocks that, as above, or null. */
  parent: { name: string; blocked: boolean; canceled: string[] } | null;
  /** When it was last changed, as the tracker says it, so that what was found of it holds until then. */
  updatedAt: string;
  /** Its own labels, as far as the list reads them, each as `Group/name`, or only its name when it is in no group. */
  labels: string[];
}

export interface Issue extends IssueName {
  /** The repo or the team it is in, by its id. Its sub-issues are made there too. */
  home: string;
  /** Whether sub-issues can be made of it, as far as the tracker says. */
  canAdd: boolean;
  closed: boolean;
  /** Whether its status says that no one is at work on it yet, as in a backlog. */
  unstarted: boolean;
  /** Empty when it has none. */
  description: string;
  /** Its own labels, each as `Group/name`, or only its name when it is in no group. Empty for a tracker that doesn't read them. */
  labels: string[];
  /** The open issues that have to be closed before it can start. */
  blockers: IssueName[];
  /** Its blockers that are cancelled, which aren't open. Empty for a tracker that has no such status. */
  canceled: IssueName[];
  /** The issue it is a part of, with what blocks that, as above, or null. */
  parent: (IssueName & { description: string; blockers: IssueName[]; canceled: IssueName[] }) | null;
  /** The issues it was broken down into. `blockers` are only those that are open, as above. */
  subIssues: (IssueName & { closed: boolean; blockers: IssueName[] })[];
}
