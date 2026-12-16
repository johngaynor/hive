// Gives a card's text, from what the person wrote: the text itself, or the
// link or the name of the issue that holds it. Breaks that issue down into the
// slices that a step gave, moves it to In Progress as the card starts, closes
// it once the card has merged, and each issue above it once the one below was
// its last open part, and says what they blocked. Also puts the card that a
// routine ends in in an issue: the open one of an earlier run, or a new one.

import { HiveError } from "./error.ts";
import type { ReportCard } from "./routine.ts";
import { TRACKERS } from "./trackers/index.ts";
import type { Issue, IssueName, Tracker } from "./trackers/tracker.ts";
import { wrongWith } from "./worktree.ts";

export interface Card {
  /** What the human wants done. Its first line names it. */
  card: string;
  /** The labels of the issue it came from, as its tracker gives them. Typed text has none. */
  labels: string[];
  /** The link to the issue it came from, when that can be broken down into sub-issues. */
  issue?: string;
  /**
   * Moves the issue to the status for work in hand, once the card has started.
   * Only for an issue that no one is at work on yet, in a tracker that has such
   * a status. It never throws, and gives the line to say what became of it.
   */
  begin?: () => Promise<string>;
}

/** A part of a card that is broken down, to be made a sub-issue and then a card of its own. */
export interface Slice {
  title: string;
  text: string;
  /** The slices that have to be merged before it, by their numbers, where the first is 1. */
  needs: number[];
  /** The sub-issue it was made, once it is. */
  made?: IssueName;
  /** Whether that is marked as blocked by those it needs too, so that nothing is left to do. */
  linked?: boolean;
  /** What came of its start, once the breakdown has seen to that: it has a card, or it was left, to the human or to a merge. Neither is tried again. */
  start?: "started" | "left";
}

/** What became of the issue that a card came from, or of one above that, once the card had merged. */
export interface Closing {
  /** What its tracker calls it, such as `#12`. */
  name: string;
  link: string;
  /** Whether hive closed it just then, or it was closed before that. Null when it is still open. */
  closed: "now" | "before" | null;
  /** Why hive couldn't close it, when it couldn't. */
  why?: string;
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
 * NotACard.
 */
export async function readCard(text: string): Promise<Card> {
  const found = await findIssue(text.trim());
  if (found === null) return { card: text, labels: [] };

  const { tracker, issue } = found;
  if (issue.subIssues.length > 0) throw new NotACard(brokenDown(issue), "it has sub-issues of its own");
  // It is easy to mistype a number, and get an issue that was done long ago.
  if (issue.closed) throw new NotACard(`${title(issue)} is closed, so hive doesn't start it: ${issue.link}\nIf it is to be built after all, reopen it, and then start this again.`, "it is closed");
  const waits = waitsFor(issue);
  if (waits.length > 0) throw new NotACard(whyBlocked(issue, waits), `it waits for ${waits.map(({ name }) => name).join(" and ")}`);
  // Issues are broken down only once, so that a family is easy to follow.
  return {
    card: cardOf(issue),
    labels: issue.labels,
    ...(issue.parent === null && issue.canAdd ? { issue: issue.link } : {}),
    ...(issue.unstarted && tracker.start !== undefined ? { begin: () => begin(tracker, issue) } : {}),
  };
}

/** Moves the issue to the status for work in hand, and says so in a line, or says in one line why it couldn't. */
async function begin(tracker: Tracker, issue: Issue): Promise<string> {
  try {
    return `${issue.name} is now ${await tracker.start!(issue)}.`;
  } catch (error) {
    return `hive couldn't move ${issue.name} to In Progress, so move it yourself: ${issue.link}. ${wrongWith(error).replace(/\s+/g, " ")}`;
  }
}

/**
 * Makes each slice a sub-issue of the issue at `link`, blocked by those it
 * needs, and gives back the issue with them. It notes in each slice how far it
 * got and calls `save`, so that the next try goes on from there, and never
 * makes one again that a human has renamed, closed or deleted since. `before`
 * are the slices the card was to be broken down into at first, if a human sent
 * it back. What was made of those is never taken for one of these.
 */
export async function breakDown(link: string, slices: Slice[], before: Slice[], save: () => void): Promise<Issue> {
  const { tracker, issue } = (await findIssue(link))!;
  const open = ({ made }: Slice) => issue.subIssues.find((sub) => sub.id === made?.id && !sub.closed);
  for (const slice of slices.filter(({ linked }) => !linked)) {
    if (slice.made === undefined) {
      // When hive was stopped before it noted one that it made, the title tells.
      let sub = issue.subIssues.find(({ id, title }) => title === slice.title && !isMadeOf([...before, ...slices], id));
      if (sub === undefined) {
        sub = { ...(await tracker.addSubIssue(issue, slice.title, slice.text)), closed: false, blockers: [] };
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
export type Put = NewIssue | { issue: IssueName; isNew: false };

/** An issue that hive made of a routine's card. */
export interface NewIssue {
  issue: IssueName;
  isNew: true;
  /** Whether it got its label. */
  labelled: boolean;
  /** Whether hive reads the labels of such an issue when someone starts its card. */
  readsLabels: boolean;
}

/**
 * Puts a routine's card in an issue in `place`, as the repo's hive.yaml has it.
 * That is a comment on the open issue with the line `from`, which says where a
 * card came from. With no such issue, it is a new one, with that line as its
 * last. `labelled` is false when the label isn't there, since hive makes none.
 * Throws a HiveError that says why when it can't, and never makes an issue then,
 * since that could be a second one.
 */
export async function putInIssue(place: string, { title, text, from, label }: Omit<ReportCard, "place">): Promise<Put> {
  const tracker = TRACKERS.find((tracker) => tracker.isPlace(place))!; // hive.yaml is refused when there is none.
  const open = await tracker.findOpen(place, from);
  if (open !== null) {
    await tracker.addComment(open, text);
    return { issue: open, isNew: false };
  }
  return { ...(await tracker.addIssue(place, title, `${text}\n\n${from}`, label)), isNew: true, readsLabels: tracker.readsLabels };
}

/** The name of the issue that a card came from, or null when it came from none, and its title. The text of one that came from an issue starts with both, and then its link, as cardOf writes it. */
export function headOf(card: string): { id: string | null; title: string } {
  const issue = /^(\S+) (.+)\n\nLink: /.exec(card);
  return issue === null ? { id: null, title: card.trim().split("\n")[0]!.replace(/^#+ /, "") } : { id: issue[1]!, title: issue[2]! };
}

/**
 * The issue that a card came from, or null when it came from none. That goes by
 * the card's text, as cardOf writes it, since a run keeps the issue's link only
 * when that can be broken down.
 */
export function sourceOf(card: string): { name: string; link: string } | null {
  const [, name, link] = /^(\S+) .*\n\nLink: (\S+)(?:\n\n|$)/.exec(card) ?? [];
  // Someone can write such a line in a card of their own, about an issue that isn't the card.
  return name === undefined || link === undefined || !link.split("/").includes(name.replace("#", "")) ? null : { name, link };
}

/** An issue that another one blocked. */
export interface Dependent extends IssueName {
  /** What its tracker calls the place it is in, such as a repo, when that is another one than that of the merged card's issue, or else null. */
  elsewhere: Tracker["place"] | null;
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
  return found.map(({ home: own, ...dependent }) => ({ ...dependent, elsewhere: own === home ? null : tracker.place }));
}

/** Whether the sub-issue with the id `id` is what hive made of one of `slices`. */
function isMadeOf(slices: Slice[], id: string): boolean {
  return slices.some(({ made }) => made?.id === id);
}

const LINK = /^https?:\/\/\S+$/i;

/** The issue that has `given` as its link or its name, or null when no tracker knows `given` as either. */
async function lookUp(given: string): Promise<{ tracker: Tracker; issue: Issue } | null> {
  const isLink = LINK.test(given);
  for (const tracker of isLink && !URL.canParse(given) ? [] : TRACKERS) {
    const issue = await (isLink ? tracker.read(new URL(given)) : tracker.readNamed(given));
    if (issue !== null) return { tracker, issue };
  }
  return null;
}

/** As lookUp, but a link that isn't an issue's is an error, since no card is only that. */
async function findIssue(given: string): Promise<{ tracker: Tracker; issue: Issue } | null> {
  const found = await lookUp(given);
  if (found !== null || !LINK.test(given)) return found;
  const examples = TRACKERS.map(({ example }) => `  ${example}`).join("\n");
  throw new HiveError(`hive can't read a card from ${given}. It can from a link to an issue, such as:\n${examples}\nFor anything else, paste the card's text in place of the link.`);
}

function cardOf({ name, title, link, description, parent }: Issue): string {
  const card = `${name} ${title}\n\nLink: ${link}\n\n${description}`.trim();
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
 * gets built, so the issue itself is only the record of the whole. What was
 * made of the slices `before`, as in breakDown, doesn't count, and is for the
 * human to close. `slices` tell which of them a watch has started already.
 */
export function brokenDown(issue: Issue, before: Slice[] = [], slices: Slice[] = []): string {
  const parts = partsOf(issue, before);
  const text = listed(issue, parts, (part) => (hasStarted(slices, part) ? STARTED : ""));
  return parts.free.length === 0 ? text : `${text}\n\nTo start one that nothing blocks, give hive its link in place of this one.`;
}

const STARTED = "\n  It has started.";

function hasStarted(slices: Slice[], { id }: Part): boolean {
  return slices.some(({ made, start }) => made?.id === id && start === "started");
}

/**
 * The same once the watch has started what it could of `slices`: which of them
 * have started, and which are the human's to start. `yours` is whether any is.
 */
export function afterStarts(issue: Issue, before: Slice[], slices: Slice[]): { stands: string; yours: boolean } {
  const parts = partsOf(issue, before);
  const note = (part: Part) => {
    if (part.onlyByParent) return " No merge starts this one, so start it yourself once nothing blocks it any more.";
    if (part.blockers.length > 0) return "";
    return hasStarted(slices, part) ? STARTED : "\n  hive didn't start it, so start it yourself.";
  };
  return { stands: listed(issue, parts, note), yours: parts.free.some((part) => !hasStarted(slices, part)) || parts.blocked.some(({ onlyByParent }) => onlyByParent) };
}

/** The sub-issues of an issue in a list, each with what `note` adds to it. */
function listed(issue: Issue, { free, blocked, left, total }: Parts, note: (part: Part) => string = () => ""): string {
  const open = free.length + blocked.length;
  const closed = `Closed so far: ${total - open} of ${total}${open === 0 ? ", so there is nothing left to start" : ""}.`;
  const parts = [`${title(issue)} is broken down into sub-issues, so hive runs those as cards, and never the issue itself. ${closed}`];
  if (free.length > 0) parts.push(`Nothing blocks:\n${free.map((sub) => `- ${linked(sub)}${note(sub)}`).join("\n")}`);
  if (blocked.length > 0) parts.push(`Blocked:\n${blocked.map((sub) => `- ${linked(sub)}\n  It waits for ${sub.blockers.map(title).join(" and ")}.${note(sub)}`).join("\n")}`);
  if (left.length > 0) parts.push(`Left from before the card was sent back, and still open. Close each one, or it looks like a card to start:\n${left.map((sub) => `- ${linked(sub)}`).join("\n")}`);
  return parts.join("\n\n");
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
