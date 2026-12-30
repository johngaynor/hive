// Gives a card's text, from what the person wrote: the text itself, or the
// link or the name of the issue that holds it. Breaks that issue down into the
// slices that a step gave, moves it to In Progress as the card starts, closes
// it once the card has merged, and each issue above it once the one below was
// its last open part, and says what they blocked. Reads the statuses of the
// issues of many cards at once. Also puts the card that a routine ends in, or
// that a step gives for a failed case, in an issue: the open one of an earlier
// run or failure, or a new one.

import { createHash } from "node:crypto";
import { HiveError } from "../error.ts";
import type { Gate } from "../factory/factory.ts";
import type { Closing, Run, Slice } from "./run-types.ts";
import { sourceOf } from "./source.ts";
import { TRACKERS } from "../trackers/index.ts";
import type { ClosedAs, Issue, IssueName, Mover, PutThere, Tracker } from "../trackers/tracker.ts";
import { wrongWith } from "../git/worktree.ts";

export interface Card {
  /** What the human wants done. Its first line names it. */
  card: string;
  /** The labels of the issue it came from, as its tracker gives them. Typed text has none. */
  labels: string[];
  /** The step that it starts at, whatever its labels. Only the card of an automation has one, and any other starts where its labels lead. */
  start?: string;
  /** The link to the issue it came from, when that can be broken down into sub-issues. */
  issue?: string;
  /** The id of the issue that the one it came from is part of, whose title and text are in `card`, or null when that is part of none. Typed text has none. */
  partOf?: string | null;
  /**
   * Moves the issue to the status for work in hand, once the card has started.
   * Only for an issue that no one is at work on yet, in a tracker that has such
   * a status. It never throws, and gives the line to say what became of it.
   */
  begin?: () => Promise<string>;
}

/** A card that a routine's agent wrote, for whoever runs the routine to make. */
export interface ReportCard {
  title: string;
  text: string;
  /** The label to give it. */
  label: string;
  /** Where the repo's hive.yaml says to make it an issue, or null when it doesn't. */
  place: string | null;
  /** The line that says which routine it came from, and of which repo, for its issue to have. It is plain text, since a tracker may rewrite Markdown. */
  from: string;
}

/** Why an issue isn't a card to start. Its message says what to do, to whoever tried to start it. */
export class NotACard extends HiveError {
  /** The same in a few words, to come after `since`, such as `it is closed`. */
  reason: string;

  constructor(message: string, reason: string) {
    super(message);
    this.reason = reason;
  }
}

/**
 * The card that `text` is, or that it leads to when it is an issue's link or
 * name, such as `#12`, and nothing else. An issue that was broken down into
 * others, or that is closed or blocked, isn't a card to start, and it throws a
 * NotACard. A cancelled blocker is closed, and blocks only when `stillBlocks`
 * says so of it. A name such as `#12` is of the repo that `folder` is in, or
 * with none, of the one that hive is run in.
 */
export async function readCard(text: string, stillBlocks: (blocker: IssueName) => boolean = () => false, folder?: string): Promise<Card> {
  const found = await findIssue(text.trim(), folder);
  return found === null ? { card: text, labels: [] } : cardToStart(found, stillBlocks);
}

/** As readCard, but only for an issue in a tracker whose labels hive reads. Anything else gives null, such as typed text or a GitHub issue, and no tracker is asked for it. */
export async function readLabelled(text: string): Promise<Card | null> {
  const found = await lookUp(text.trim(), TRACKERS.filter(({ readsLabels }) => readsLabels));
  return found === null ? null : cardToStart(found, () => false);
}

/** The issue that `given` is the link or the name of, and the text of its card without the line with its link, also when it is closed or blocked, for a card that has been built. It is only for an issue in a tracker whose labels hive reads, and anything else gives null. */
export async function readPast(given: string): Promise<{ issue: Issue; text: string } | null> {
  const found = await lookUp(given.trim(), TRACKERS.filter(({ readsLabels }) => readsLabels), true);
  return found === null ? null : { issue: found.issue, text: cardOf(found.issue, false) };
}

/** The card of an issue that was found. It throws a NotACard as readCard says. */
function cardToStart({ tracker, issue: read }: { tracker: Tracker; issue: Issue }, stillBlocks: (blocker: IssueName) => boolean): Card {
  const issue = withCanceled(read, stillBlocks);
  if (issue.subIssues.length > 0) throw new NotACard(brokenDown(issue), "it has sub-issues of its own");
  // It is easy to mistype a number, and get an issue that was done long ago.
  if (issue.closed) throw new NotACard(`${title(issue)} is closed, so hive doesn't start it: ${issue.link}\nIf it is to be built after all, reopen it, and then start this again.`, "it is closed");
  const waits = waitsFor(issue);
  if (waits.length > 0) throw new NotACard(whyBlocked(issue, waits), `it waits for ${waits.map(({ name }) => name).join(" and ")}`);
  // Issues are broken down only once, so that a family is easy to follow.
  return {
    card: cardOf(issue),
    labels: issue.labels,
    partOf: issue.parent?.id ?? null,
    ...(issue.parent === null && issue.canAdd ? { issue: issue.link } : {}),
    ...(issue.unstarted && tracker.start !== undefined ? { begin: () => begin(tracker, issue) } : {}),
  };
}

/** Moves the issue to the status for work in hand, and says so in a line, or says in one line why it couldn't. */
async function begin(tracker: Tracker, issue: Issue): Promise<string> {
  try {
    return `${issue.name} is now ${await tracker.start!(issue)}.`;
  } catch (error) {
    return notBegun(issue, error);
  }
}

function notBegun({ name, link }: { name: string; link: string }, error: unknown): string {
  return `hive couldn't move ${name} to In Progress, so move it yourself: ${link}. ${oneLine(error)}`;
}

/** Moves the issue that a card came from to the status for work in hand, as the card goes on. It never throws, and gives the line to say, or null when its tracker has no such status. */
export async function beginAgain(card: string): Promise<string | null> {
  const asked = withTracker(card, "start");
  if (asked === null) return null;
  try {
    const { tracker, issue } = await asked.found();
    return await begin(tracker, issue);
  } catch (error) {
    return notBegun(asked.source, error);
  }
}

/** How long a question may be in one comment on an issue, in characters. A longer one is cut, and said where it is whole. */
const MOST_IN_COMMENT = 20_000;

/**
 * Posts what the run's last step asked, or what the gate `gate` after it asks,
 * as a comment on the card's issue, and moves the issue to Needs Human. Only an
 * issue in a tracker that can do that is asked: no other card sends a request.
 * It records the question in the hand-off, and that the team has no Needs Human
 * when it says so, which it does once a card. The caller saves the run. It never
 * throws, and gives the lines to say.
 */
export async function askOnIssue(run: Run, gate: Gate): Promise<string[]> {
  const asked = withTracker(run.card, "ask");
  if (asked === null) return [];
  const { source } = asked;
  const last = run.handoffs.at(-1)!;
  let posted: Awaited<ReturnType<NonNullable<Tracker["ask"]>>>;
  try {
    const { tracker, issue } = await asked.found();
    posted = await tracker.ask!(issue, questionText(run, gate, issue.name));
  } catch (error) {
    return [`hive couldn't post the question on ${source.name}, so it is only in Herdr and here: ${source.link}. ${oneLine(error)}`];
  }
  last.question = { comment: posted.comment, answers: last.answers.length };
  if (posted.unmoved !== undefined) return [`hive posted the question on ${source.name}, but couldn't move it to Needs Human, so move it yourself: ${source.link}. ${oneLine(posted.unmoved)}`];
  if (!posted.missing || run.toldNoNeedsHuman) return [];
  run.toldNoNeedsHuman = true;
  return [`hive posted the question on ${source.name}, but its team has no started status called Needs Human, so the issue stays where it is. Make one in the team's settings, under Issue statuses, among those that are Started.`];
}

/**
 * Once the human has answered the question that askOnIssue posted for the run's
 * last hand-off, resolves its thread and moves the issue back to In Progress.
 * It records that it did, so that a later answer does neither again. The caller
 * saves the run. It never throws, and gives the lines to say.
 */
export async function settleQuestion(run: Run): Promise<string[]> {
  const { question, answers } = run.handoffs.at(-1) ?? {};
  if (question === undefined || question.settled || answers!.length <= question.answers) return [];
  question.settled = true;
  const asked = withTracker(run.card, "settle");
  if (asked === null) return [];
  const { source } = asked;
  try {
    const { tracker, issue } = await asked.found();
    const { unresolved, unmoved } = await tracker.settle!(issue, question.comment);
    return [
      ...(unresolved === undefined ? [] : [`hive couldn't resolve the question's thread on ${source.name}, so resolve it yourself: ${source.link}. ${oneLine(unresolved)}`]),
      ...(unmoved === undefined ? [] : [`hive couldn't move ${source.name} back to In Progress, so move it yourself: ${source.link}. ${oneLine(unmoved)}`]),
    ];
  } catch (error) {
    return [`hive couldn't resolve the question's thread on ${source.name}, or move it back to In Progress, so do both yourself: ${source.link}. ${oneLine(error)}`];
  }
}

/**
 * The first reply that the owner of hive's key wrote in the thread of the
 * question that the run waits at, or null when there is none, or when the
 * question wasn't posted, or is answered already. Nothing is sent then. The
 * issue isn't read, so that a watch asks for no more than the thread each pass:
 * only a tracker with `ask` posts a question, and the one that has `replyTo` too
 * is that one. Throws a HiveError that says why when the thread can't be read.
 */
export async function replyToQuestion(run: Run): Promise<string | null> {
  const last = run.handoffs.at(-1);
  const question = last?.question;
  if (question === undefined || question.settled || question.answers !== last!.answers.length) return null;
  const tracker = TRACKERS.find((one) => one.ask !== undefined && one.replyTo !== undefined);
  return tracker === undefined ? null : tracker.replyTo!(question.comment);
}

/**
 * Marks the issue that a card came from as blocked by each of `blockers`, the
 * issues that it waits for, where that is in the same tracker as they are. A
 * card from no issue gets no relation, and nor does one whose issue is in
 * another tracker than all of them, and nothing is asked then. A blocker that
 * the issue has already isn't marked again. It never throws, and gives back why
 * it couldn't mark one, if it couldn't.
 */
export async function blockOnIssues(card: string, blockers: IssueName[]): Promise<{ why?: string }> {
  const source = sourceOf(card);
  if (source === null || !URL.canParse(source.link)) return {};
  const home = new URL(source.link).host;
  const own = blockers.filter(({ link }) => URL.canParse(link) && new URL(link).host === home);
  const asked = own.length === 0 ? null : withTracker(card, "block");
  if (asked === null) return {};
  const couldnt = (names: string, error: unknown) => `hive couldn't mark ${source.name} as blocked by ${names}, so mark it yourself: ${source.link}. ${oneLine(error)}`;
  let found: { tracker: Tracker; issue: Issue };
  try {
    found = await asked.found();
  } catch (error) {
    return { why: couldnt(own.map(({ name }) => name).join(" and "), error) };
  }
  const failed: string[] = [];
  for (const blocker of own) {
    if (found.issue.blockers.some(({ id }) => id === blocker.id)) continue;
    try {
      await found.tracker.block(found.issue, blocker);
    } catch (error) {
      failed.push(couldnt(blocker.name, error));
    }
  }
  return failed.length === 0 ? {} : { why: failed.join("\n") };
}

/** How each of `issues` stands, in their order, each read from its own tracker: open, or as ClosedAs has it. Throws a HiveError that says why when one can't be read. */
export async function endsOf(issues: IssueName[]): Promise<("open" | ClosedAs)[]> {
  return Promise.all(
    issues.map(async ({ name, link }) => {
      const at = URL.canParse(link) ? new URL(link) : null;
      for (const tracker of at === null ? [] : TRACKERS) {
        const reading = tracker.read(at!);
        if (reading === null) continue;
        if (!(await reading).closed) return "open";
        const closedAs = tracker.closedAs?.(at!) ?? null;
        if (closedAs !== null) return closedAs;
        const type = (await tracker.statusTypes?.([link]))?.get(link);
        return type === "completed" ? "done" : "dropped"; // One in the trash can have any other type.
      }
      throw new HiveError(`hive can't tell whether ${name} is closed, since it knows no tracker that has ${link}`);
    }),
  );
}

/**
 * The issue that a card came from, when that is in a tracker that can do `can`,
 * and how to read it. Which tracker that is goes by the link alone, so that no
 * other card sends a request, and nothing is read until `found` is called.
 */
function withTracker(card: string, can: "ask" | "settle" | "start" | "block"): { source: { name: string; link: string }; found: () => Promise<{ tracker: Tracker; issue: Issue }> } | null {
  const source = sourceOf(card);
  if (source === null || !URL.canParse(source.link)) return null;
  for (const tracker of TRACKERS.filter((one) => one[can] !== undefined)) {
    const reading = tracker.read(new URL(source.link));
    if (reading === null) continue;
    reading.catch(() => {}); // What went wrong is heard once found is called.
    return { source, found: async () => ({ tracker, issue: await reading }) };
  }
  return null;
}

/** The question in full, as a comment: what the last step handed off, with what the gate asks when that is one of the factory's, cut where it is too long, and the line that says it is hive's. */
function questionText({ folder, handoffs }: Run, gate: Gate, name: string): string {
  const last = handoffs.at(-1)!;
  const whole = last.needsHuman ? last.text : `${last.text}\n\n${gate.prompt}`;
  return `${cutToFit(whole, folder)}\n\nAsked by hive for ${name}, at its ${last.step} step. Reply in this thread to answer. Only a reply by the owner of hive's Linear key counts.`;
}

/** `text` as it is, or when it is longer than a comment may be, cut at its last line break before that, with a line that says where it is whole. */
function cutToFit(text: string, folder: string): string {
  if (text.length <= MOST_IN_COMMENT) return text;
  const at = text.lastIndexOf("\n", MOST_IN_COMMENT);
  const kept = text.slice(0, at > 0 ? at : MOST_IN_COMMENT).trimEnd();
  return `${kept}\n\nThe question goes on from here, longer than a comment may be. It is whole in Herdr's Dashboard, or with \`hive resume\` in the card's worktree, ${folder}`;
}

/** What went wrong, in one line. */
function oneLine(error: unknown): string {
  return wrongWith(error).replace(/\s+/g, " ");
}

/**
 * Makes each slice a sub-issue of the issue at `link`, blocked by those it
 * needs, and gives back the issue with them. It notes in each slice how far it
 * got and calls `save`, so that the next try goes on from there, and never
 * makes one again that a human has renamed, closed or deleted since. `before`
 * are the slices the card was to be broken down into at first, if a human sent
 * it back. What was made of those is never taken for one of these. Each new
 * sub-issue gets each of `labels`, as issueLabels gives them, that the tracker
 * has, where it reads them.
 */
export async function breakDown(link: string, slices: Slice[], before: Slice[], save: () => void, labels: string[]): Promise<Issue> {
  const { tracker, issue } = (await findIssue(link))!;
  const open = ({ made }: Slice) => issue.subIssues.find((sub) => sub.id === made?.id && !sub.closed);
  for (const slice of slices.filter(({ linked }) => !linked)) {
    if (slice.made === undefined) {
      // When hive was stopped before it noted one that it made, the title tells.
      let sub = issue.subIssues.find(({ id, title }) => title === slice.title && !isMadeOf([...before, ...slices], id));
      if (sub === undefined) {
        sub = { ...(await tracker.addSubIssue(issue, slice.title, slice.text, labels)), closed: false, blockers: [] };
        issue.subIssues.push(sub);
      }
      slice.made = { id: sub.id, name: sub.name, title: sub.title, link: sub.link };
      save();
    }
    const sub = open(slice);
    for (const blocker of slice.needs.map((number) => open(slices[number - 1]!))) {
      if (sub === undefined || blocker === undefined || sub.blockers.some(({ id }) => id === blocker.id)) continue;
      await tracker.block(sub, blocker);
      sub.blockers.push(blocker);
    }
    slice.linked = true;
    save();
  }
  return issue;
}

/** The issue that a routine's card went to: a new one, or the open one that an earlier run made. */
type Put = NewIssue | { issue: IssueName; isNew: false };

/** An issue that hive made of a routine's card. */
export interface NewIssue {
  issue: IssueName;
  isNew: true;
  /** Whether it got its label. */
  labelled: boolean;
  /** Whether hive reads the labels of such an issue when someone starts its card. */
  readsLabels: boolean;
}

/** What to add to "To start it" for `hive run` on an issue that hive made with the label `label`, when its card couldn't be started: why it starts elsewhere, or what to do first. */
export function startHint({ labelled, readsLabels }: Pick<NewIssue, "labelled" | "readsLabels">, label: string): string {
  if (!readsLabels) return `, at the factory's first step and not at the one that the label ${label} leads to, since hive run reads no labels of this issue`;
  return labelled ? "" : `, give the issue the label ${label} first, since hive run goes by the issue's own labels`;
}

/**
 * Puts a routine's card, or one for a failed case or for a run that failed many, in an issue in `place`, as the repo's hive.yaml has it.
 * That is a comment on the open issue with the line `from`, which says where a
 * card came from. With no such issue, it is a new one, with that line as its
 * last. `labelled` is false when `label` isn't there, since hive makes none.
 * A new issue also gets each of `labels`, as issueLabels gives them, that the
 * tracker has, where it reads them. A comment gets none of these.
 * Throws a HiveError that says why when it can't, and never makes an issue then,
 * since that could be a second one.
 */
export async function putInIssue(place: string, { title, text, from, label }: Omit<ReportCard, "place">, labels: string[]): Promise<Put> {
  const tracker = TRACKERS.find((tracker) => tracker.isPlace(place))!; // hive.yaml is refused when there is none.
  const open = await tracker.findOpen(place, from);
  if (open !== null) {
    await tracker.addComment(open, text);
    return { issue: open, isNew: false };
  }
  return { ...(await tracker.addIssue(place, title, `${text}\n\n${from}`, label, labels)), isNew: true, readsLabels: tracker.readsLabels };
}

/**
 * The line that says which failed case of the repo called `repo` a step's card
 * is for, for its issue to have, so that putInIssue finds the open one by it. It
 * is plain text, with a short hash of the case, since a tracker may rewrite the
 * Markdown characters in a test's name. Spaces don't count in the case.
 */
export function fromOfCase(repo: string, testCase: string): string {
  const hash = createHash("sha256").update(evenCase(testCase)).digest("hex").slice(0, 12);
  return `Made by hive for the failed case ${hash}, in the repo ${repo}.`;
}

/** The line for the one issue of a run that failed many tests of the repo called `repo`. It is the same whichever tests and card those were, so that putInIssue finds the open one for the next such run. */
export function fromOfMany(repo: string): string {
  return `Made by hive for a run that failed many tests, in the repo ${repo}.`;
}

/** A case with its spaces made even, as fromOfCase goes by it. */
export function evenCase(testCase: string): string {
  return testCase.trim().replace(/\s+/g, " ");
}

/** The name of the issue that a card came from, or null when it came from none, and its title. The text of one that came from an issue starts with both, and then its link, as cardOf writes it. */
export function headOf(card: string): { id: string | null; title: string } {
  const issue = /^(\S+) (.+)\n\nLink: /.exec(card);
  return issue === null ? { id: null, title: card.trim().split("\n")[0]!.replace(/^#+ /, "") } : { id: issue[1]!, title: issue[2]! };
}

/**
 * The type of the status of the issue that each of `cards` came from, such as
 * `canceled`, by the issue's link as sourceOf gives it. Each tracker that has
 * such statuses is asked once for all of its own, and not at all when none is.
 * An issue that its tracker doesn't list is left out. Throws a HiveError that
 * says why when they can't be read.
 */
export async function statusTypesOf(cards: string[]): Promise<Map<string, string>> {
  const links = [...new Set(cards.flatMap((card) => sourceOf(card)?.link ?? []))].filter((link) => URL.canParse(link));
  const types = await Promise.all(TRACKERS.map((tracker) => tracker.statusTypes?.(links)));
  return new Map(types.flatMap((some) => [...(some ?? [])]));
}

/** Who moved the issue at `link` to Todo, or null when it isn't there any more, or is in a tracker that has no Todo. Throws a HiveError that says why when that can't be read. */
export async function whoMovedToTodo(link: string): Promise<Mover> {
  for (const tracker of TRACKERS) {
    const asked = tracker.whoMovedToTodo?.(new URL(link)) ?? null;
    if (asked !== null) return asked;
  }
  return null;
}

/**
 * Who put the issue at `link` in its present status, or who wrote it, whichever
 * its tracker goes by. `put` says it as the tracker's whoPutThere does, and is
 * null when the issue isn't in a status that a watch starts one in any more. It
 * throws a HiveError that says why when that can't be read. This throws one
 * itself when no tracker has the link, so that no issue starts unchecked.
 */
export function whoPutThere(link: string): { goesBy: Tracker["goesBy"]; put: Promise<PutThere | null> } {
  for (const tracker of TRACKERS) {
    const put = tracker.whoPutThere(new URL(link));
    if (put !== null) return { goesBy: tracker.goesBy, put };
  }
  throw new HiveError(`hive can't tell whose issue it is, since it knows no tracker that has ${link}`);
}

/** An issue that another one blocked. */
export interface Dependent extends IssueName {
  /** What its tracker calls the place it is in, such as a repo, when that is another one than that of the merged card's issue, or else null. */
  elsewhere: Tracker["place"] | null;
  /** The name of its status when that parks it, as the backlog and triage do, so that only a move to Todo or a direct start starts it, or else null. */
  parked: string | null;
  /** Whether its tracker reads labels, so that a `Repo/` label can say which repo of the space it is for. */
  readsLabels: boolean;
}

/** What became of an issue once a card had merged, how to read what it blocked, and how to go on to the one above it. */
export interface Closed {
  closing: Closing;
  /** Reads what the issue blocked, and throws a HiveError when it can't. It is there only once the issue is closed. */
  dependents?: () => Promise<Dependent[]>;
  /** Does what the function of that name says. It is there only once the issue is closed, when it is a part of another. */
  closeParent?: () => Promise<Closed | null>;
}

/**
 * Closes the issue that a card came from, as done, unless it is closed already.
 * Gives null for a card that came from none. It never throws, since the rest of
 * what a merge calls for goes on without it.
 */
export async function closeIssue(card: string): Promise<Closed | null> {
  const source = sourceOf(card);
  if (source === null) return null;
  try {
    const found = await lookUp(source.link);
    return found === null ? null : await closeFound(source, found, found.issue.home);
  } catch (error) {
    return { closing: { ...source, closed: null, why: wrongWith(error) } };
  }
}

/**
 * Closes `parent` as done, once its sub-issue `part` has been closed, unless it
 * is closed already. Gives null when another of its sub-issues is open, and
 * leaves it alone then. `home` is that of the merged card's issue. It never
 * throws, as closeIssue doesn't.
 */
async function closeParent({ name, link }: IssueName, part: Issue, home: string): Promise<Closed | null> {
  try {
    const found = (await findIssue(link))!;
    // The tracker may still have the part as open, so soon after it was closed.
    if (found.issue.subIssues.some(({ id, closed }) => !closed && id !== part.id)) return null;
    return await closeFound({ name, link }, found, home);
  } catch (error) {
    return { closing: { name, link, closed: null, why: wrongWith(error) } };
  }
}

/** Closes the issue that was `found`, unless it is closed already. `named` is how it was named, and `home` that of the merged card's issue. Throws when it can't. */
async function closeFound(named: Pick<Closing, "name" | "link">, found: { tracker: Tracker; issue: Issue }, home: string): Promise<Closed> {
  const { tracker, issue } = found;
  if (!issue.closed) await tracker.close(issue);
  const { parent } = issue;
  return {
    closing: { ...named, closed: issue.closed ? "before" : "now" },
    dependents: () => dependentsOf(found, home),
    ...(parent === null ? {} : { closeParent: () => closeParent(parent, issue, home) }),
  };
}

/**
 * What closeIssue gives, for a card whose issue it has closed earlier, and what
 * closeParent gave for each of `parents`, the issues above it that were closed
 * then too. This changes nothing, also when an issue has been reopened since,
 * and looks them up only once `dependents` is called.
 */
export function closedBefore(card: string, parents: Pick<Closing, "name" | "link">[]): { issue: Closed; parents: Closed[] } | null {
  const source = sourceOf(card);
  if (source === null) return null;
  let looked: ReturnType<typeof lookUp> | undefined;
  const merged = () => (looked ??= lookUp(source.link)); // Once, since what any of them blocked calls for it.
  const ofIssue = async () => {
    const found = await merged();
    return found === null ? [] : dependentsOf(found, found.issue.home);
  };
  const ofParent = async ({ link }: Pick<Closing, "link">) => {
    const part = await merged();
    return part === null ? [] : dependentsOf((await findIssue(link))!, part.issue.home);
  };
  return {
    issue: { closing: { ...source, closed: "before" }, dependents: ofIssue },
    parents: parents.map((parent) => ({ closing: { ...parent, closed: "before" }, dependents: () => ofParent(parent) })),
  };
}

/** What the issue blocks. `home` is that of the merged card's issue, which the issue's own can differ from when it is above that. */
async function dependentsOf({ tracker, issue }: { tracker: Tracker; issue: Issue }, home: string): Promise<Dependent[]> {
  const found = await tracker.dependents(issue);
  return found.map(({ home: own, ...dependent }) => ({ ...dependent, elsewhere: own === home ? null : tracker.place, readsLabels: tracker.readsLabels }));
}

/** Whether the sub-issue with the id `id` is what hive made of one of `slices`. */
function isMadeOf(slices: Slice[], id: string): boolean {
  return slices.some(({ made }) => made?.id === id);
}

const LINK = /^https?:\/\/\S+$/i;

/** The issue that has `given` as its link or its name, or null when none of `trackers` knows `given` as either. `isIssue` and `folder` are as in the tracker's readNamed. */
async function lookUp(given: string, trackers = TRACKERS, isIssue = false, folder?: string): Promise<{ tracker: Tracker; issue: Issue } | null> {
  const isLink = LINK.test(given);
  for (const tracker of isLink && !URL.canParse(given) ? [] : trackers) {
    const issue = await (isLink ? tracker.read(new URL(given)) : tracker.readNamed(given, isIssue, folder));
    if (issue !== null) return { tracker, issue };
  }
  return null;
}

/** As lookUp, but a link that isn't an issue's is an error, since no card is only that. */
async function findIssue(given: string, folder?: string): Promise<{ tracker: Tracker; issue: Issue } | null> {
  const found = await lookUp(given, TRACKERS, false, folder);
  if (found !== null || !LINK.test(given)) return found;
  const examples = TRACKERS.map(({ example }) => `  ${example}`).join("\n");
  throw new HiveError(`hive can't read a card from ${given}. It can from a link to an issue, such as:\n${examples}\nFor anything else, paste the card's text in place of the link.`);
}

/** The text of an issue's card, with the line that has its link unless `withLink` is false. */
function cardOf({ name, title, link, description, parent }: Issue, withLink = true): string {
  const card = `${name} ${title}\n\n${withLink ? `Link: ${link}\n\n` : ""}${description}`.trim();
  if (parent === null) return card;
  const about = `This card is one part of ${linked(parent)}. Do only what the card asks. The other parts are cards of their own.`;
  const context = parent.description.trim() === "" ? "" : ` Below is what ${parent.name} says, to show what the card is for.\n\n${parent.description}`;
  return `${card}\n\n## The issue this card is a part of\n\n${about}${context}`.trim();
}

/** An open sub-issue. */
interface Part extends IssueName {
  /** What it waits for, itself or through its parent. */
  blockers: IssueName[];
  /** Whether it waits only through its parent. No merge starts it then, since one that frees the parent goes no further than that. */
  onlyByParent: boolean;
}

/** The sub-issues of an issue that are open, by how they stand, and how many there are in all. */
interface Parts {
  free: Part[];
  blocked: Part[];
  /** What was made of the slices from before the card was sent back, which is in none of the others. */
  left: IssueName[];
  total: number;
}

/** How the sub-issues of an issue stand. `before` is as in breakDown. */
export function partsOf({ blockers, subIssues: all }: Issue, before: Slice[]): Parts {
  const subIssues = all.filter(({ id }) => !isMadeOf(before, id));
  const left = all.filter(({ id, closed }) => isMadeOf(before, id) && !closed);
  // Whatever blocks the issue blocks every part of it.
  const open = subIssues.filter(({ closed }) => !closed).map((sub) => ({ ...sub, blockers: joined(sub.blockers, blockers), onlyByParent: sub.blockers.length === 0 && blockers.length > 0 }));
  return { free: open.filter((sub) => sub.blockers.length === 0), blocked: open.filter((sub) => sub.blockers.length > 0), left, total: subIssues.length };
}

/**
 * How the sub-issues of an issue stand, and how to start one. They are what
 * gets built, so the issue itself is only the record of the whole.
 */
function brokenDown(issue: Issue): string {
  const parts = partsOf(issue, []);
  const text = listed(issue, parts, () => "");
  return parts.free.length === 0 ? text : `${text}\n\nTo start one that nothing blocks, give hive its link in place of this one.`;
}

function hasStarted(slices: Slice[], { id }: Part): boolean {
  return slices.some(({ made, start }) => made?.id === id && start === "started");
}

/**
 * The same once hive has started what it could of `slices`: which of them have
 * started, and which are the human's to start. `yours` is whether any is. What
 * was made of the slices `before`, as in breakDown, doesn't count, and is for
 * the human to close.
 */
export function afterStarts(issue: Issue, before: Slice[], slices: Slice[]): { stands: string; yours: boolean } {
  const parts = partsOf(issue, before);
  const note = (part: Part) => {
    if (part.onlyByParent) return " No merge starts this one, so start it yourself once nothing blocks it any more.";
    if (part.blockers.length > 0) return "";
    return hasStarted(slices, part) ? "\n  It has started." : "\n  hive didn't start it, so start it yourself.";
  };
  return { stands: listed(issue, parts, note), yours: parts.free.some((part) => !hasStarted(slices, part)) || parts.blocked.some(({ onlyByParent }) => onlyByParent) };
}

/** The sub-issues of an issue in a list, each with what `note` adds to it. */
function listed(issue: Issue, { free, blocked, left, total }: Parts, note: (part: Part) => string): string {
  const open = free.length + blocked.length;
  const closed = `Closed so far: ${total - open} of ${total}${open === 0 ? ", so there is nothing left to start" : ""}.`;
  const parts = [`${title(issue)} is broken down into sub-issues, so hive runs those as cards, and never the issue itself. ${closed}`];
  if (free.length > 0) parts.push(`Nothing blocks:\n${free.map((sub) => `- ${linked(sub)}${note(sub)}`).join("\n")}`);
  if (blocked.length > 0) parts.push(`Blocked:\n${blocked.map((sub) => `- ${linked(sub)}\n  It waits for ${sub.blockers.map(title).join(" and ")}.${note(sub)}`).join("\n")}`);
  if (left.length > 0) parts.push(`Left from before the card was sent back, and still open. Close each one, or it looks like a card to start:\n${left.map((sub) => `- ${linked(sub)}`).join("\n")}`);
  return parts.join("\n\n");
}

/** The issue with those of its cancelled blockers that `stillBlocks` finds among its blockers, and so for its parent. */
function withCanceled(issue: Issue, stillBlocks: (blocker: IssueName) => boolean): Issue {
  const all = ({ blockers, canceled }: Pick<Issue, "blockers" | "canceled">) => [...blockers, ...canceled.filter(stillBlocks)];
  return { ...issue, blockers: all(issue), parent: issue.parent && { ...issue.parent, blockers: all(issue.parent) } };
}

/** What an issue waits for, itself or through the issue it is a part of. */
function waitsFor({ blockers, parent }: Issue): IssueName[] {
  return joined(blockers, parent?.blockers ?? []);
}

/** Says that an issue is blocked by `waits`, which is what waitsFor gives for it. */
function whyBlocked({ blockers, parent, ...issue }: Issue, waits: IssueName[]): string {
  const lines = waits.map((blocker) => `- ${linked(blocker)}${blockers.includes(blocker) ? "" : `. It blocks ${parent!.name}, which this is a part of.`}`);
  return `${title(issue)} is blocked, so hive doesn't start it yet. It waits for:
${lines.join("\n")}

hive watch closes an issue once the pull request of its own card has merged, and one that was broken down once that of its last open sub-issue has. Close any other yourself once its work is done. If one doesn't hold this up after all, take the blocker off the issue. Then start this again.`;
}

/** Both lists as one, with each issue once. */
function joined(some: IssueName[], more: IssueName[]): IssueName[] {
  return [...some, ...more.filter(({ link }) => !some.some((issue) => issue.link === link))];
}

function title({ name, title }: IssueName): string {
  return `${name} ${title}`;
}

export function linked(issue: IssueName): string {
  return `${title(issue)}, ${issue.link}`;
}
