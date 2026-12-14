// Gives a card's text, from what the person wrote: the text itself, or the
// link or the name of the issue that holds it.

import { HiveError } from "./error.ts";
import { TRACKERS } from "./trackers/index.ts";
import type { Issue, IssueName, Tracker } from "./trackers/tracker.ts";

export interface Card {
  /** What the human wants done. Its first line names it. */
  card: string;
  /** The link to the issue it came from, when that can be broken down into sub-issues. */
  issue?: string;
}

/** A part of a card that is too big, to be made a sub-issue and then a card of its own. */
export interface Slice {
  title: string;
  text: string;
  /** The slices that have to be merged before it, by their numbers, where the first is 1. */
  needs: number[];
  /** The sub-issue it was made, once it is. */
  made?: IssueName;
  /** Whether that is marked as blocked by those it needs too, so that nothing is left to do. */
  linked?: boolean;
}

/**
 * The card that `text` is, or that it leads to when it is an issue's link or
 * name, such as `#12`, and nothing else. An issue that was broken down into
 * others, or that is closed or blocked, isn't a card to start, and the error
 * says what to do.
 */
export async function readCard(text: string): Promise<Card> {
  const found = await findIssue(text.trim());
  if (found === null) return { card: text };

  const { issue } = found;
  if (issue.subIssues.length > 0) throw new HiveError(brokenDown(issue));
  // It is easy to mistype a number, and get an issue that was done long ago.
  if (issue.closed) throw new HiveError(`${title(issue)} is closed, so hive doesn't start it: ${issue.link}\nIf it is to be built after all, reopen it, and then start this again.`);
  const blocked = whyBlocked(issue);
  if (blocked !== null) throw new HiveError(blocked);
  // Issues are broken down only once, so that a family is easy to follow.
  return { card: cardOf(issue), ...(issue.parent === null && issue.canAdd ? { issue: issue.link } : {}) };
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

/** Whether the sub-issue with the id `id` is what hive made of one of `slices`. */
function isMadeOf(slices: Slice[], id: string): boolean {
  return slices.some(({ made }) => made?.id === id);
}

/** The issue that has `given` as its link or its name, or null when `given` is neither. */
async function findIssue(given: string): Promise<{ tracker: Tracker; issue: Issue } | null> {
  const isLink = /^https?:\/\/\S+$/i.test(given);
  for (const tracker of isLink && !URL.canParse(given) ? [] : TRACKERS) {
    const issue = await (isLink ? tracker.read(new URL(given)) : tracker.readNamed(given));
    if (issue !== null) return { tracker, issue };
  }
  if (!isLink) return null;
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

/**
 * How the sub-issues of an issue stand. They are what gets built, so the issue
 * itself is only the record of the whole. What was made of the slices `before`,
 * as in breakDown, doesn't count, and is for the human to close.
 */
export function brokenDown({ blockers, subIssues: all, ...issue }: Issue, before: Slice[] = []): string {
  const subIssues = all.filter(({ id }) => !isMadeOf(before, id));
  const left = all.filter(({ id, closed }) => isMadeOf(before, id) && !closed);
  // Whatever blocks the issue blocks every part of it.
  const open = subIssues.filter(({ closed }) => !closed).map((sub) => ({ ...sub, blockers: joined(sub.blockers, blockers) }));
  const [free, blocked] = [open.filter((sub) => sub.blockers.length === 0), open.filter((sub) => sub.blockers.length > 0)];
  const none = open.length === 0 ? ", so there is nothing left to start" : "";
  const closed = `Closed so far: ${subIssues.length - open.length} of ${subIssues.length}${none}.`;
  const parts = [`${title(issue)} is broken down into sub-issues, so hive runs those as cards, and never the issue itself. ${closed}`];
  if (free.length > 0) parts.push(`Nothing blocks:\n${free.map((sub) => `- ${linked(sub)}`).join("\n")}`);
  if (blocked.length > 0) parts.push(`Blocked:\n${blocked.map((sub) => `- ${linked(sub)}\n  It waits for ${sub.blockers.map(title).join(" and ")}.`).join("\n")}`);
  if (left.length > 0) parts.push(`Left from before the card was sent back, and still open. Close each one, or it looks like a card to start:\n${left.map((sub) => `- ${linked(sub)}`).join("\n")}`);
  if (free.length > 0) parts.push("To start one that nothing blocks, give hive its link in place of this one.");
  return parts.join("\n\n");
}

/** What an issue waits for, itself or through the issue it is a part of, or null when nothing holds it. */
function whyBlocked({ blockers, parent, ...issue }: Issue): string | null {
  const waits = joined(blockers, parent?.blockers ?? []);
  if (waits.length === 0) return null;
  const lines = waits.map((blocker) => `- ${linked(blocker)}${blockers.includes(blocker) ? "" : `. It blocks ${parent!.name}, which this is a part of.`}`);
  return `${title(issue)} is blocked, so hive doesn't start it yet. It waits for:
${lines.join("\n")}

hive doesn't close issues, so close each one once its work has merged. If one doesn't hold this up after all, take the blocker off the issue. Then start this again.`;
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
